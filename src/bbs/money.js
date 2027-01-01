'use strict';

/**
 * The menu "Money" of the BBS: LumiStocks and the SadGirlCoin bank, for callers. The same market, accounts and rules as in Discord:
 * buyShares, sellShares and transferCoins do the work and decide everything; this file asks them, and puts the answers into plain words.
 *
 * LOOKING MUST NOT MOVE PRICES. getAllStocks(), getStockByTicker() and getUserPortfolio() call syncStockUniverse(), which reprices the whole
 * market every time. A BBS screen asks every few seconds, so everything that only looks reads the tables itself. Only a trade syncs.
 *
 * Questions (from door.js):
 *   { do: 'market', person }                          -> { balance, stocks: [{ id, ticker, name, price, change, line, shares }] }
 *   { do: 'stock', person, id, days }                 -> { balance, stock, line, mine, holders }     days: how far the line goes back
 *   { do: 'shares', person }                          -> { balance, shares: [...], total }
 *   { do: 'account', person }                         -> { balance, invested, rows, tax }
 *   { do: 'top', person }                             -> { balance, people, houses }
 *   { do: 'raffle', person }                          -> { balance, cost, tickets, all, prize, over }
 *   { do: 'find', person, text }                      -> { people: [{ id, name }] }          somebody to send coins to
 *   { do: 'quote', person, side, id, amount | shares | all }  or  { side: 'send', amount, check: true }   -> what it would cost or bring; nothing moves
 *   { do: 'buy' | 'sell' | 'send' | 'ticket', person, name, order, ... }                     -> what happened
 *   { do: 'order', person, order }                    -> { done: that answer, or null }      when an answer got lost on the way
 * person: a Discord id as text, or null for a guest, who may only see the market. order: any text of ours, new for every deal; the same one never counts twice.
 */

const store = require('../sadgirlEconomyStore');
const stock = require('../privateStockStore');
const { getSetting } = require('../panelSettings');
const { logger } = require('../logger');
const { Refusal } = require('./door');

const PERSON = /^\d{17,20}$/u;                                 // a Discord id, always as text
const ORDER = /^[A-Za-z0-9]{16,40}$/u;                         // an order number of the BBS
const DAY = 86_400_000;
const POINTS = 60;                                             // how many points a line has
const SMALL = 12;                                              // ... and the little ones in the list
const MOVED = 0.05;                                            // a trade may be this much worse than the price they saw (a calm market moves 0%, after a big trade a few percent); more, and nothing is traded
const FEE_PERCENT = 5;                                         // Doll Street's fee, as in buyShares; only for the quote
const KEEP_MS = 20 * 60_000;                                   // how long we remember what an order did
const HOUSES = [['__CENTRAL_BANK__', 'Central Bank'], ['__DOLL_STREET__', 'Doll Street'], ['__MOMIJI_CASINO__', 'Momiji Casino'], ['__TOUHOU_MGMT__', 'Touhou Management'], ['__TAYS_TOBACCO__', "Tay's Tobacco"], ['__LUMI_HOLDINGS__', 'Lumi Holdings'], ['__SADGIRLCOMM__', 'SadGirlComm']];   // (SadGirlComm: what calls, faxes, minutes and new names bring in)

const db = () => store.getEconomyDb();
const round = (n, digits = 2) => Number(Number(n || 0).toFixed(digits));
const when = (text) => Date.parse(`${String(text).replace(' ', 'T')}Z`) || 0;   // SQLite's "2026-12-30 05:00:00" is UTC
const sqlTime = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

/** Old terminals know plain ASCII only. */
const ascii = (text) => String(text ?? '').replace(/[–—]/gu, '-').replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').normalize('NFKD').replace(/[^\x20-\x7e]/gu, '').replace(/\s+/gu, ' ').trim();

// ---------------- who asks

function personOf(q) {
  if (q.person === null || q.person === undefined) return null;
  if (typeof q.person !== 'string' || !PERSON.test(q.person)) throw new Refusal('bad_person', 'person must be a Discord id, as text.');
  return q.person;
}
function member(q) {
  const person = personOf(q);
  if (!person) throw new Refusal('guest', 'That takes a subscriber with a linked Discord account.', 403);
  return person;
}
const balanceOf = (person) => (person ? store.getBalance(person) : null);

/** The name of an account. A trade writes a name into it, so it gets the one it has; a new account gets the caller's. */
function nameFor(person, given) {
  const known = store.getAccountInfo(person);
  return (known && known.username) || ascii(given).replace(/[^A-Za-z0-9 ._-]/gu, '').trim().slice(0, 32) || 'Somebody';
}
/** What people are called on the BBS's screen. */
function nameOf(id) {
  if (!id || id === '__ADMIN__') return '';
  const house = HOUSES.find(([key]) => key === id);
  if (house) return house[1];
  if (/^__.*__$/u.test(id)) return ascii(id.replace(/_/gu, ' ')).toLowerCase().replace(/\b[a-z]/gu, (c) => c.toUpperCase()).replace(/ \d{15,}/u, '');
  const known = store.getAccountInfo(id);
  return ascii(known && known.username) || `Somebody ..${id.slice(-4)}`;
}

// ---------------- the market

const listed = () => db().prepare("SELECT * FROM bb_stocks WHERE status = 'active' AND is_listed = 1 ORDER BY display_order, business_name").all();

function stockOf(q) {
  if (!Number.isSafeInteger(q.id)) throw new Refusal('bad_stock', 'There is no such stock.');
  const s = stock.getStockById(q.id);
  if (!s) throw new Refusal('bad_stock', 'There is no such stock.');
  return s;
}

/** The price over time, `points` numbers from `days` ago until now. Each is the price at the end of its slice. */
function lineOf(s, days, points, now = Date.now()) {
  const born = when(s.ipo_date) || now, start = Math.max(now - days * DAY, Math.min(born, now - 3_600_000)), slice = (now - start) / points;
  const before = db().prepare("SELECT price_per_share AS p FROM bb_transactions WHERE stock_id = ? AND type = 'price_change' AND created_at <= ? ORDER BY id DESC LIMIT 1").get(s.id, sqlTime(start));
  // one row per slice, the last one in it: a busy market has many thousands of price changes
  const rows = db().prepare(`
    SELECT price_per_share AS p, CAST((strftime('%s', created_at) * 1000.0 - ?) / ? AS INTEGER) AS n, MAX(id)
    FROM bb_transactions WHERE stock_id = ? AND type = 'price_change' AND created_at > ? GROUP BY n ORDER BY n
  `).all(start, slice, s.id, sqlTime(start));
  let price = before ? before.p : s.initial_price, i = 0;
  const line = [];
  for (let n = 0; n < points; n++) { while (i < rows.length && rows[i].n <= n) price = rows[i++].p; line.push(round(price)); }
  line[points - 1] = round(s.share_price);                     // the last one is what it costs now
  return { line, first: round(before ? before.p : s.initial_price), days: round((now - start) / DAY, 1) };
}
const percent = (from, to) => (from > 0 ? round(((to - from) / from) * 100, 1) : 0);

function market(q) {
  const person = personOf(q), mine = new Map(person ? db().prepare('SELECT stock_id, shares FROM bb_shareholders WHERE user_id = ? AND shares > 0.0001').all(person).map((h) => [h.stock_id, h.shares]) : []);
  return {
    balance: balanceOf(person),
    stocks: listed().map((s) => {
      const day = lineOf(s, 1, SMALL);
      return { id: s.id, ticker: ascii(s.ticker), name: ascii(s.business_name) || ascii(s.ticker), price: round(s.share_price), change: percent(day.first, s.share_price), line: day.line, shares: round(mine.get(s.id), 4) };
    }),
  };
}

/** What somebody has of one stock. lock: until then a sale brings no more than they paid (24 hours after buying). */
function holding(h, price, now = Date.now()) {
  const v = stock.getShareholderValue(h, price), lock = Number(h.sell_lock_until) > now && Number(h.sell_lock_price) > 0;
  return { shares: round(v.shares, 4), worth: Math.floor(v.marketValue), paid: Math.round(v.totalInvested), dividends: Math.floor(v.totalDividends), gain: Math.round(v.profitLoss), percent: round(v.profitPct, 1),
    ...(lock && Number(h.sell_lock_price) < price ? { lockPrice: round(h.sell_lock_price), lockHours: Math.ceil((Number(h.sell_lock_until) - now) / 3_600_000) } : {}) };
}

function look(q) {
  const person = personOf(q), s = stockOf(q), days = [1, 7, 30, 365].includes(q.days) ? q.days : 7;
  const sum = stock.getStockSummary(s.id), h = person && stock.getUserHolding(person, s.id), line = lineOf(s, days, POINTS);
  return {
    balance: balanceOf(person), line: line.line, days: line.days, change: percent(line.first, s.share_price),
    stock: { id: s.id, ticker: ascii(s.ticker), name: ascii(s.business_name) || ascii(s.ticker), kind: sum.isLumi ? 'Lumi-Town' : sum.isSynthetic ? 'a made-up company' : 'a Discord server', price: round(s.share_price), first: round(s.initial_price), value: Math.floor(sum.treasuryBalance),
      holders: sum.shareholderCount, shares: round(sum.totalSharesOutstanding, 1), dividend: round((sum.isLumi ? sum.lumiPolicy.dividendRate : s.dividend_rate) * 100, 1), paid: Math.floor(s.total_dividends_paid), mood: sum.metrics.sentiment, open: s.status === 'active' && Number(s.is_listed) === 1 },
    mine: h ? holding(h, s.share_price) : null,
    holders: stock.getStockShareholders(s.id).slice(0, 5).map((o) => ({ name: nameOf(o.user_id), shares: round(o.shares, 2), you: o.user_id === person })),
  };
}

function shares(q) {
  const person = member(q);
  const rows = db().prepare(`SELECT sh.*, s.ticker, s.business_name, s.share_price, s.is_listed FROM bb_shareholders sh JOIN bb_stocks s ON s.id = sh.stock_id
    WHERE sh.user_id = ? AND sh.shares > 0.0001 ORDER BY sh.shares * s.share_price DESC`).all(person);
  const list = rows.map((h) => ({ id: h.stock_id, ticker: ascii(h.ticker), name: ascii(h.business_name) || ascii(h.ticker), price: round(h.share_price), listed: Boolean(h.is_listed), ...holding(h, h.share_price) }));
  const add = (key) => list.reduce((n, x) => n + x[key], 0);
  return { balance: balanceOf(person), shares: list, total: { worth: add('worth'), paid: add('paid'), dividends: add('dividends'), gain: add('gain') } };
}

// ---------------- the bank

const WORDS = { reward: 'Reward', transfer: 'Sent', weekly_lottery: 'Weekly lottery', yearly_raffle_ticket: 'Raffle ticket', yearly_raffle_win: 'You won the raffle!', monthly_tax: 'Monthly tax', stock_buy: 'LumiBets', stock_payout: 'LumiBets payout', stock_activation: 'Star vote' };

/** One line of the statement: what, and how many coins came (+) or went (-). */
function row(t, person) {
  const out = t.from_user_id === person || t.type === 'admin_take', note = ascii(t.note), other = nameOf(out ? t.to_user_id : t.from_user_id);
  let what = WORDS[t.type] || note || ascii(t.type).replace(/_/gu, ' ');
  if (t.type === 'transfer') what = `${out ? 'To' : 'From'} ${other}${note ? `: ${note}` : ''}`;
  if (t.type === 'reward' && note) what = note[0].toUpperCase() + note.slice(1);
  return { at: Math.floor(when(t.created_at) / 1000), what: what.slice(0, 70), coins: out ? -(t.amount + (t.type === 'admin_take' ? 0 : t.fee || 0)) : t.amount };
}

function account(q) {
  const person = member(q), mine = shares(q);
  return { balance: mine.balance, invested: mine.total.worth, fee: round(store.getTransferFeeRate() * 100, 1), rows: store.getUserTransactions(person, 200).map((t) => row(t, person)) };
}

function top(q) {
  const person = personOf(q);
  return {
    balance: balanceOf(person),
    people: store.getTopHolders(10).map((h) => ({ name: nameOf(h.user_id), coins: h.balance, you: h.user_id === person })),
    houses: HOUSES.filter(([id]) => store.getAccountInfo(id)).map(([id, name]) => ({ name, coins: store.getBalance(id) })),
  };
}

function raffle(q) {
  const person = member(q), year = new Date().getFullYear(), count = (sql, ...a) => db().prepare(`SELECT COUNT(*) AS n FROM lottery_yearly_entries WHERE year = ?${sql}`).get(year, ...a).n;
  return {
    balance: balanceOf(person), year, cost: Math.floor(getSetting('economy.yearlyRaffleCost', 50)), tickets: count(' AND user_id = ?', person), all: count(''),
    prize: Math.floor(store.getCentralBankBalance() * getSetting('economy.yearlyRafflePercent', 0.25)), over: store.getSystemState('last_yearly_raffle') === String(new Date().getUTCFullYear()), // drawn already: a ticket would never win
  };
}

/** People with an account whose name has this text in it. Only names: what somebody has is not told here. */
function find(q) {
  const person = member(q), text = String(q.text ?? '').trim();
  if (text.length < 2 || text.length > 40) throw new Refusal('bad_text', 'Type at least two letters of the name.');
  const like = `%${text.replace(/[\\%_]/gu, (c) => `\\${c}`)}%`;
  const rows = db().prepare(`SELECT user_id, username FROM accounts WHERE username LIKE ? ESCAPE '\\' AND user_id NOT GLOB '__*__' AND user_id != ? ORDER BY lower(username) = lower(?) DESC, length(username), username LIMIT 8`).all(like, person, text);
  return { people: rows.filter((r) => PERSON.test(r.user_id)).map((r) => ({ id: r.user_id, name: ascii(r.username) || `Somebody ..${r.user_id.slice(-4)}` })) };
}

// ---------------- deals

function coins(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Refusal('bad_amount', 'That has to be a whole number of coins.');
  return value;
}

/** How many shares: a number, or everything they have. */
function howMany(q, h) {
  if (!h) throw new Refusal('no_shares', "You don't have shares of this one.", 409);
  if (q.all === true) return h.shares;
  if (typeof q.shares !== 'number' || !Number.isFinite(q.shares) || q.shares <= 0) throw new Refusal('bad_shares', 'How many shares? A number like 2 or 0.5.');
  return Math.abs(q.shares - h.shares) < 0.0001 ? h.shares : q.shares; // the screen shows four digits: "all of them" shouldn't leave crumbs
}

/** What a deal would cost or bring at this moment. Only looks. */
function quote(q) {
  const person = member(q), balance = balanceOf(person);
  if (q.side === 'send') {
    const amount = coins(q.amount), rate = store.getTransferFeeRate(), fee = Math.max(1, Math.ceil(amount * rate));
    if (q.check === true && amount + fee > balance) throw new Refusal('poor', `That takes ${amount + fee} coins with the fee. You have ${balance}.`, 409);
    return { balance, amount, fee, rate: round(rate * 100, 1), total: amount + fee };
  }
  const s = stockOf(q), price = Number(s.share_price);
  if (q.side === 'buy') {
    const amount = coins(q.amount), fee = Math.ceil((amount * FEE_PERCENT) / 100);
    if (amount - fee < 1) throw new Refusal('too_little', 'The smallest buy is 2 coins: 1 of them is the fee.');
    if (amount > balance) throw new Refusal('poor', `You have ${balance} coins.`, 409);
    return { balance, amount, fee, price: round(price), shares: round((amount - fee) / price, 4) };
  }
  if (q.side !== 'sell') throw new Refusal('bad_side', 'Buy or sell?');
  const h = stock.getUserHolding(person, s.id), n = howMany(q, h), mine = holding(h, price);
  if (n > h.shares) throw new Refusal('no_shares', `You have ${mine.shares} shares.`, 409);
  const each = mine.lockPrice ?? price;
  return { balance, shares: round(n, 4), price: round(price), each: round(each), brings: Math.floor(n * each), lockHours: mine.lockHours || 0 };
}

const deals = new Map();                                       // "person order" -> { at, answer }: what we did already
const keyOf = (person, q) => { if (typeof q.order !== 'string' || !ORDER.test(q.order)) throw new Refusal('bad_order', 'A deal needs an order number.'); return `${person} ${q.order}`; };

class Moved extends Error {}                                   // the price ran away: undo everything

/** The deal itself, all or nothing. seen: the price on their screen. worse(price): is what they got worse than that? */
function trade(q, work, worse) {
  if (typeof q.price !== 'number' || !(q.price > 0)) throw new Refusal('bad_price', 'Which price did you see?');
  let result;
  try {
    result = db().transaction(() => {                          // the store's own transaction becomes a part of this one
      const r = work();
      if (r.success && worse(r.pricePerShare)) throw new Moved();
      return r;
    })();
  } catch (error) {
    if (!(error instanceof Moved)) throw error;
    stock.syncStockUniverse();                                 // so the next quote shows the new price
    throw new Refusal('moved', 'The price has just moved, so nothing was traded. Look again.', 409);
  }
  if (!result.success) throw new Refusal('refused', ascii(result.error), 409);
  return result;
}

const DEALS = {
  buy(q, person) {
    const s = stockOf(q), amount = coins(q.amount);
    const r = trade(q, () => stock.buyShares(person, nameFor(person, q.name), s.id, amount), (p) => p > q.price * (1 + MOVED));
    return { amount, fee: r.fee, shares: round(r.shares, 4), price: round(r.pricePerShare), have: round(r.totalShares, 4), now: round(r.newPrice) };
  },
  sell(q, person) {
    const s = stockOf(q), n = howMany(q, stock.getUserHolding(person, s.id));
    const r = trade(q, () => stock.sellShares(person, nameFor(person, q.name), s.id, n), (p) => p < q.price * (1 - MOVED)); // price: what ONE share was to bring, the lock counted in
    return { brings: r.proceeds, shares: round(n, 4), price: round(r.pricePerShare), have: round(r.remainingShares, 4), now: round(r.newPrice) };
  },
  send(q, person) {
    const amount = coins(q.amount);
    if (typeof q.to !== 'string' || !PERSON.test(q.to)) throw new Refusal('bad_receiver', 'To whom?');
    if (q.to === person) throw new Refusal('yourself', "That's you!");
    if (q.fee !== Math.max(1, Math.ceil(amount * store.getTransferFeeRate()))) throw new Refusal('moved', 'The fee has just changed, so nothing was sent. Look again.', 409);
    const r = db().transaction(() => {
      if (!store.getAccountInfo(q.to)) store.ensureAccount(q.to, nameFor(q.to, q.toName)); // somebody from the BBS who never had coins
      const done = store.transferCoins(person, q.to, amount, ascii(q.note).slice(0, 60));
      if (!done.success) throw new Refusal('refused', ascii(done.error), 409); // takes the new account back, too
      return done;
    })();
    return { amount, fee: r.fee, to: nameOf(q.to) };
  },
  ticket(q, person) {
    const now = raffle(q);
    if (now.over) throw new Refusal('over', "This year's raffle is over. Tickets again in the new year.", 409);
    if (q.cost !== now.cost) throw new Refusal('moved', 'The price has just changed. Look again.', 409);
    const r = store.buyYearlyRaffleTicket(person, nameFor(person, q.name));
    if (!r.success) throw new Refusal('refused', ascii(r.error), 409);
    return { tickets: r.ticketCount };
  },
};

/** Does a deal once. The same order again gets the same answer. */
function deal(q) {
  const person = member(q), key = keyOf(person, q), now = Date.now();
  for (const [k, d] of deals) { if (now - d.at < KEEP_MS) break; deals.delete(k); } // the oldest stand first
  if (deals.has(key)) return deals.get(key).answer;
  const answer = { ...DEALS[q.do](q, person), balance: balanceOf(person) };
  deals.set(key, { at: now, answer });
  logger.info(`BBS money: ${q.do} by ${person}: ${JSON.stringify({ ...answer, balance: undefined })}`);
  return answer;
}

const ASK = { market, stock: look, shares, account, top, raffle, find, quote, buy: deal, sell: deal, send: deal, ticket: deal, order: (q) => ({ done: deals.get(keyOf(member(q), q))?.answer ?? null }) };

/** The way in from door.js. */
function answer(q) {
  if (typeof q.do !== 'string' || !Object.hasOwn(ASK, q.do)) throw new Refusal('bad_question', "I don't know that question.");
  return ASK[q.do](q);
}

module.exports = { answer, lineOf };
