'use strict';

/**
 * Momiji Casino for callers of the BBS. They sit at the same tables as the players on the website: the same workers, the same
 * coins, the same rules (src/workers/engines). Nothing about money is decided here or on the BBS. The BBS only says
 * "this person wants to hit"; bets and payouts are made by the workers, as for everybody else.
 *
 * Questions (from door.js):
 *   { do: 'lobby', person }                               -> { balance, games: { slots: [{ table, name, players: [names], max }], ... } }
 *   { do: 'look', person, game, table }                   -> { balance, state }        state: the worker's `state` command, or null = empty table
 *   { do: 'act', person, name, game, table, act, ... }    -> { balance, state }        or a Refusal
 * person: a Discord id as text, or null for a guest, who may only watch.
 */

const { cpuLimitMessage } = require('../workers/engines/holdem/cpu');
const { manager } = require('../workers/workerManager');
const { tableNames } = require('../workers/dbBroker');
const store = require('../sadgirlEconomyStore');
const { logger } = require('../logger');
const { Refusal } = require('./door');

// Tables that are always there, with a name. More (from the website) show up while somebody sits at them.
const GAMES = {
  slots:       { list: 'listLobbies', key: 'lobbies', max: 3, tables: ['Lucky Paw', 'Red Maple', 'Moon Rabbit'] },
  blackjack:   { list: 'listTables', key: 'tables', max: 3, tables: ['The Waterfall', 'Tengu Corner', 'Bamboo Room'] },
  holdem:      { list: 'listTables', key: 'tables', max: 6, tables: ['Youkai Mountain', 'The Long Table'] },
  horseracing: { list: 'listLobbies', key: 'lobbies', max: 0, tables: ['Myouren Track'] },
  pachinko:    { list: 'listTables', key: 'tables', max: 6, tables: ['Silver Rain', 'Golden Rain'] },
};

const AWAY_MS = 25_000;                                        // a BBS line that asked nothing for this long has dropped (it asks every second or two)
const SWEEP_MS = 5_000;                                        // how often we look for dropped lines
const PERSON = /^\d{17,20}$/u;                                 // a Discord id, always as text
const TABLE = /^[a-z]+-[0-9a-f]{12}$/u;                        // the website's shape of a lobby id
const NOT_HERE = ['no_table', 'no_lobby', 'not_playing', 'not_at_table', 'not_seated', 'not_in_lobby']; // "you don't sit there anyway"

const seats = new Map();                                       // "game table person" -> { game, table, person, seen }: who came in through the BBS

const houseId = (game, n) => `${game}-${String(n + 1).padStart(12, '0')}`; // the fixed id of a house table
const channelOf = (game, table) => `games:web:${game}:${table}`;          // the same channels as gameWebServer.js, so both see each other
const command = (game, table, cmd, args = {}) => { const channelId = channelOf(game, table); return manager.sendCommand(game, cmd, { channelId, ...args }, { channelId }); };

/** Why something didn't work, for people. The codes come from the workers. */
function refuse(result, act) {
  const need = result.bet ?? result.amount ?? result.need ?? result.minBet;
  const words = {
    insufficient: `You have ${result.balance} SGC, that takes ${need}.`,
    insufficient_to_join: `You need at least ${result.minBet} SGC to play here.`,
    cannot_afford_bet: `You have ${result.balance} SGC, your bet is ${need}.`,
    cannot_call: `Staying in costs ${need} SGC, you have ${result.balance}.`,
    cpu_limit: cpuLimitMessage(result.room),
    rebuilding: 'One moment: the hazards are being moved.',
    rebuilt: 'The machine was just rebuilt. Look again, then drop.',
    full: 'All seats are taken. You can watch, or try another table.',
    table_full: 'All seats are taken. You can watch, or try another table.',
    between_hands: 'The hand is just over. Sit down when the next one starts.',
    resolving: 'The hand is just over.',
    not_your_turn: "It isn't your turn.",
    turn_changed: 'Too late: the turn moved on. Your coins are back.',
    busy: act === 'drop' ? 'Your ball is still falling.' : 'One moment.',
    cannot_surrender: 'Only with your first two cards.',
    spinning: 'The reels are still turning.',
    not_betting: 'The race is on. Bet on the next one.',
    not_active: "You aren't in this hand.",
    not_playing: "You can't do that right now.",
    already_playing: 'You sit here already.', already_seated: 'You sit here already.', already_joined: 'You sit here already.',
    bad_amount: 'That bet is not possible here.', bad_bet: 'That bet is not possible here.', bad_peg: 'There is no such peg.', bad_horse: 'There is no such horse.',
  };
  return new Refusal(result.reason || 'refused', words[result.reason] || (NOT_HERE.includes(result.reason) ? 'Sit down first.' : "That didn't work."), 409);
}

/** A whole number of coins, or a refusal. */
function coins(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Refusal('bad_amount', 'A bet is a whole number of coins.');
  return value;
}

// What people can do: act -> (question, who) => [worker command, its arguments]. Anything else is refused.
const sitWithBet = (q, who) => ['play', { ...who, bet: coins(q.bet) }];
const nextBet = (cmd) => (q, who) => [cmd, { ...who, amount: coins(q.bet) }];
const plain = (cmd) => (q, who) => [cmd, who];
const ACTS = {
  slots:       { sit: plain('join'), leave: plain('leave'), bet: nextBet('setBet'), spin: plain('spin') },
  blackjack:   { sit: sitWithBet, leave: plain('leave'), bet: nextBet('setBet'), hit: plain('hit'), stay: plain('stay'), surrender: plain('surrender') },
  holdem:      { sit: sitWithBet, leave: plain('leave'), bet: nextBet('bet'), check: plain('check'), fold: plain('fold'), raise: nextBet('raise') },
  horseracing: { sit: plain('join'), leave: plain('leave'), bet: nextBet('setBet'), horse: (q, who) => ['pickHorse', { ...who, horse: String(q.horse) }] },
  pachinko:    { sit: plain('join'), leave: plain('leave'), drop: (q, who) => ['machineDrop', { ...who, bet: coins(q.bet), peg: q.peg, build: q.build }] },
};
const NEEDS_SEAT = { slots: ['bet', 'spin'], horseracing: ['bet', 'horse'] }; // here the worker would sit people down by itself; at the BBS only "sit" does

const seatKey = (game, table, person) => `${game} ${table} ${person}`;
const isIn = (state) => Boolean(state && state.players.some((p) => p.you));

/** Checks who asks. -> the Discord id, or null for a guest */
function personOf(q) {
  if (q.person === null || q.person === undefined) return null;
  if (typeof q.person !== 'string' || !PERSON.test(q.person)) throw new Refusal('bad_person', 'person must be a Discord id, as text.');
  return q.person;
}

/** Checks which table. Only house tables and tables somebody sits at exist: nobody can fill the memory with others. */
function placeOf(q) {
  if (typeof q.game !== 'string' || !Object.hasOwn(GAMES, q.game)) throw new Refusal('bad_game', 'There is no such game.');
  if (typeof q.table !== 'string' || !TABLE.test(q.table) || !q.table.startsWith(`${q.game}-`)) throw new Refusal('bad_table', 'There is no such table.');
  if (!manager.engines.has(q.game)) throw new Refusal('closed', 'This game is closed right now.', 409);
  return { game: q.game, table: q.table, house: GAMES[q.game].tables.some((_, n) => houseId(q.game, n) === q.table) };
}

// Old terminals only know plain ASCII: cards become two letters ("TH" = ten of hearts), and texts lose their dashes, accents and emoji.
const SUITS = { '♠': 'S', '♥': 'H', '♦': 'D', '♣': 'C' };
const ascii = (text) => text.replace(/[–—]/gu, '-').replace(/[‘’]/gu, "'").normalize('NFKD').replace(/[^\x20-\x7e]/gu, '').trim();
function plainly(value) {
  if (typeof value === 'string') return ascii(value);
  if (Array.isArray(value)) return value.map(plainly);
  if (!value || typeof value !== 'object') return value;       // numbers, true, null
  if (value.rank && value.suit) return `${value.rank === '10' ? 'T' : value.rank}${SUITS[value.suit] || value.suit}`; // a card
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, key === 'name' ? plainly(v) || 'Somebody' : plainly(v)])); // a name of emoji only
}

const balanceOf = (person) => (person ? store.getBalance(person) : null);

/** All tables of all games. */
async function lobby(person) {
  const games = {};
  await Promise.all(Object.entries(GAMES).filter(([game]) => manager.engines.has(game)).map(async ([game, g]) => {
    const live = (await manager.askAll(game, g.list)).flatMap((r) => r[g.key]).map((t) => t.channelId).filter((id) => id.startsWith(channelOf(game, ''))).map((id) => id.slice(channelOf(game, '').length));
    const house = g.tables.map((name, n) => ({ table: houseId(game, n), name }));
    const others = live.filter((id) => TABLE.test(id) && !house.some((h) => h.table === id)).map((id, n) => ({ table: id, name: `Website table ${n + 1}` }));
    games[game] = await Promise.all([...house, ...others].map(async (t) => {
      const state = live.includes(t.table) ? await command(game, t.table, 'state') : null; // empty tables needn't be asked
      return { ...t, players: state ? plainly(state).players.map((p) => p.name) : [], max: g.max };
    }));
  }));
  return { balance: balanceOf(person), games };
}

/** The table as this person sees it. */
async function look(q, person) {
  const { game, table } = placeOf(q);
  const state = await command(game, table, 'state', { userId: person || '' }); // '' is nobody
  const key = seatKey(game, table, person);
  if (seats.has(key)) { if (isIn(state)) seats.get(key).seen = Date.now(); else seats.delete(key); } // the line is alive, or the seat is gone (out of coins, removed)
  return { balance: balanceOf(person), state: plainly(state) };
}

/** Somebody does something. */
async function act(q, person) {
  if (!person) throw new Refusal('guest', 'Guests can only watch. Sign in with Discord to play.', 403);
  const { game, table, house } = placeOf(q);
  if (typeof q.act !== 'string' || !Object.hasOwn(ACTS[game], q.act)) throw new Refusal('bad_act', "You can't do that here.");
  const name = String(q.name || '').replace(/[^A-Za-z0-9 ._-]/gu, '').trim().slice(0, 20) || 'Somebody'; // goes on every screen, the website's too
  const before = await command(game, table, 'state', { userId: person });
  if (q.act === 'sit' && !house && !before) throw new Refusal('gone', 'Nobody sits there any more.', 409);
  if ((NEEDS_SEAT[game] || []).includes(q.act) && !isIn(before)) throw new Refusal('not_seated', 'Sit down first.', 409);
  if (q.act === 'sit') {
    if (!store.getAccountInfo(person)) store.ensureAccount(person, name); // somebody new to the coins: then the account has a name, too
    tableNames.set(person, name);                              // the name at the table; the account keeps its own (dbBroker.js)
  }
  const [cmd, args] = ACTS[game][q.act](q, { userId: person, username: name });
  const result = await command(game, table, cmd, args);
  if (!result || !result.ok) throw refuse(result || {}, q.act);
  const key = seatKey(game, table, person);
  if (q.act === 'sit') {
    seats.set(key, { game, table, person, seen: Date.now() });
    if (game === 'holdem' && result.isNew) await command(game, table, 'tableReady'); // deals the first hand
  }
  if (q.act === 'leave') seats.delete(key);
  return look(q, person);
}

/**
 * Lines that dropped: their seats become free. A blackjack hand isn't thrown away: the player stands, and leaves when it's over.
 * In hold'em leaving folds, as it does when somebody walks away.
 */
async function sweep(now = Date.now()) {
  for (const [key, s] of [...seats]) {
    if (now - s.seen < AWAY_MS) continue;                      // still on the line
    try {
      const who = { userId: s.person };
      const state = await command(s.game, s.table, 'state', who); // (for the worker they count as here until we let them go)
      const me = state && state.players.find((p) => p.you);
      if (me && s.game === 'blackjack' && state.phase === 'play') {
        if (me.status === 'playing') await command(s.game, s.table, 'stay', who);
        continue;                                              // the next sweeps see how it ends
      }
      if (me) { const gone = await command(s.game, s.table, 'leave', who); if (!gone.ok && gone.reason === 'spinning') continue; } // the reels first
      if (seats.get(key) === s && now - s.seen >= AWAY_MS) seats.delete(key);
    } catch (error) {
      logger.warn(`BBS casino: couldn't free a seat (${s.game}): ${error.message}`); // the next sweep tries again
    }
  }
}
setInterval(() => { void sweep(); }, SWEEP_MS).unref();

/** The way in from door.js. */
async function answer(q) {
  const person = personOf(q);
  if (q.do === 'lobby') return lobby(person);
  if (q.do === 'look') return look(q, person);
  if (q.do === 'act') return act(q, person);
  throw new Refusal('bad_question', "I don't know that question.");
}

module.exports = { answer, sweep, houseId, AWAY_MS, GAMES };
