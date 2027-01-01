'use strict';

/**
 * Lumi-Dungeons MUD: the shared world. A tavern where everybody meets, and dungeon floors everybody walks together.
 * Players come from the SadGirlComm BBS (routes/mud.js is the door); the BBS only shows what this file says.
 *
 * WHOSE RULES: all numbers come from the website's game. lumibattle.js fights (its co-op fight), lumidungeon.js makes
 * floors, locks, loot and pays a trip, lumitales.js tells it. This file only adds what a SHARED floor needs:
 *   - Creatures, doors and floors are everybody's. A beaten creature comes back after RESPAWN_MS.
 *   - Chests, keys, little games and satchels are each Lumi's own (floor.mine), so nobody can snatch anything.
 *   - A fight belongs to its room. Whoever walks in joins, up to FIGHTERS; each has TURN_MS to choose, then she defends.
 *   - Only who did something in a won fight gets EXP, and a creature counts as at most a little above her own level,
 *     so a strong friend can help but can't carry a sleeping Lumi to level 50.
 *   - A floor nobody stands on is made anew (EMPTY_MS); one older than OLD_MS takes no newcomers.
 *
 * THE MAP: a player with a `view` ({ w, h } tiles) walks with "walk nnee" on tiles (tiles.js) and gets 'view' events; for
 * them a creature is something to run into (it comes nearer once a second). Without a view it's the MUD in words: rooms,
 * and a creature attacks at the door. Both kinds walk the same floors and fight side by side.
 *
 * A BROWSER (`view.scene`) gets 'floor' and 'scene' events instead of 'view' (scene.js): the same place as data, to be
 * drawn with real art. Everything else, the commands too, is the same, so both kinds walk, fight and talk together.
 *
 * ONE SATCHEL with Lumi City (Doll, 2026-12-31; city/streets.js): what a trip finds lies in p.trip.satchel { coins, potions, trophies, mods, goods }
 * until she walks home. Then its coins go into the satchel she also carries on the streets, and found street goods into her coat. The tavern has an
 * ATM (satchel <-> bank) and a locker (goods). Her own satchel comes along on a trip: if she faints, its coins are lost, too. The bank is safe.
 *
 * WHO: a player with a Discord id (uid) plays their Lumi-Town Lumi: every change is saved with its coins in one db.tx().
 * Without one they get a trial Lumi that lives in memory only. `silent` players (guests) can't talk.
 * One Lumi can't be in two places: trips.onTrip() closes the website's dungeon, parties and garden while she's out,
 * and setOut() below refuses while she is busy there.
 *
 *   const world = createWorld({ now, rng });
 *   const p = world.connect({ key, uid, name, guest, silent }, send);   send(event) with event.t = 'line' | 'view' | 'state' | 'bye'
 *   world.input(p, 'north');  world.disconnect(p, send);  world.tick();
 */

const { tx, nowMs } = require('../db');                                            // one transaction per change
const { LumiError } = require('../errors');                                        // "no" answers: their words are safe to show
const { logger } = require('../../logger');                                        // for real bugs
const sgc = require('../sgc');                                                     // the purse, for the status line
const save = require('../pet/save');                                               // saves
const pets = require('../pet/lumipet');                                            // load() with its catch-up
const B = require('../dungeon/lumibattle');                                        // fights
const D = require('../dungeon/lumidungeon');                                       // floors, loot, the bank
const T = require('../dungeon/lumitales');                                         // the story's words
const party = require('../party/lumiparty');                                       // is she in a party?
const trips = require('./trips');                                                  // saved trips
const text = require('./text');                                                    // plain ASCII, maps, puzzles
const tiles = require('./tiles');                                                 // the floor from above
const book = require('./book');                                                   // her skills and stats, as pages over the map
const menu = require('./menu');                                                   // windows worked with the arrows
const scene = require('./scene');                                                 // the same as data, for a browser
const desk = require('./desk');                                                    // skills, stats, moves, the shop
const streets = require('../city/streets');                                        // her satchel, her coat and what's in it
const { createExtras, KINDS } = require('./extras');                               // pots, pouches, traps, people, events

const FIGHTERS = 4;                                                                // Lumis in one fight
const TURN_MS = 30_000;                                                            // to choose; then she defends (a slow modem needs a moment)
const GONE_TURN_MS = 3_000;                                                        // ... when her player's line has dropped
const RESPAWN_MS = 5 * 60_000;                                                     // a beaten creature comes back
const EMPTY_MS = 20_000;                                                           // a floor without anybody this long is made anew
const OLD_MS = 45 * 60_000;                                                        // older floors take no newcomers
const GONE_MS = 2 * 60_000;                                                        // a dropped line keeps its place this long
const SURE_MS = 30_000;                                                            // "give up" has to be said twice within this
const TALK = [8, 10_000];                                                          // at most 8 lines of talk in 10 seconds
const STUFF = { treasure: 35, vault: 70, enemy: 12 };                              // percent: street goods in a chest, a vault, a creature's den
const LONGEST = 200;                                                               // characters in one line of talk
const WAYS = { n: 'n', e: 'e', s: 's', w: 'w', north: 'n', east: 'e', south: 's', west: 'w' }; // words for the ways
const BAG = () => ({ coins: 0, potions: 0, keys: 0, trophies: [], mods: [], goods: {} }); // an empty satchel (keys stay 0: they're the floor's)
const FAMILIES = { mystical: 'mystical', fantasy: 'fairy tale', cyberpunk: 'neon' }; // kinds of places, in words

/** "No", in words for the player. */
class MudError extends LumiError {
  constructor(message) { super(400, 'mud_refused', message); this.name = 'MudError'; } // the message is what they see
}
const no = (message) => { throw new MudError(message); };                          // short for refusing

/** A fight's log that keeps every line until we have told it (lumibattle trims its own log with slice). */
function tape(lines = []) {
  const log = [...lines];                                                          // the lines
  Object.defineProperty(log, 'slice', { value: () => log });                       // trimming keeps everything, and the same list
  return log;                                                                      // a normal array otherwise
}

function createWorld({ now = nowMs, rng = B.systemRandom() } = {}) {
  const players = new Map();                                                       // key -> player, also those whose line just dropped
  const floors = new Map();                                                        // "env:depth" -> the floor newcomers get
  const old = new Set();                                                           // floors that somebody still walks but nobody new gets
  const dirty = new Set();                                                         // players whose status line changed
  const stirred = new Set();                                                       // floors (null = the tavern) where something moved
  let floorNo = 0;                                                                 // floors made so far
  let swept = 0;                                                                   // when forgotten trips were last looked for

  // ------------------------------------------------------------------------------ telling people things

  /** One line for one player. kind: story info good bad fight chat title help raw (raw keeps its spaces: maps). */
  function tell(p, kind, line) {
    if (p && p.send && line) p.send({ t: 'line', k: kind, x: kind === 'raw' ? String(line).replace(/[^\x20-\x7e]/gu, '') : text.ascii(line, 600) }); // to their screen
  }
  const all = (list, kind, line) => { for (const p of list) tell(p, kind, line); }; // for several
  /** Everybody where p stands (the tavern, or one room), without p. */
  function near(p) {
    return [...players.values()].filter((o) => o !== p && o.floor === p.floor && o.at === p.at && (o.send || o.trip)); // same floor, same room
  }
  const label = (p) => `${p.name}'s Lumi`;                                         // how others see her
  const touch = (...list) => { for (const p of list) if (p) { dirty.add(p); stirred.add(p.floor); } }; // their status line needs a refresh, and perhaps the map

  /** The dungeon's own words for a moment (lumitales.js). */
  function story(p, event) {
    return T.line({ id: p.floor.no, env: p.trip.env, depth: p.floor.depth, at: p.at, event }, rng); // the library
  }

  // ------------------------------------------------------------------------------ saves

  /**
   * Work on p's Lumi: fn(pet). Hers is loaded, changed and stored in one transaction together with the trip (and any
   * coins fn moved); if fn refuses, nothing is stored. A trial Lumi is just handed over.
   */
  function withPet(p, fn, { seen = Boolean(p.send) } = {}) {
    if (!p.uid) return fn(p.pet);                                                  // a trial Lumi: memory only
    return tx(() => {
      const pet = pets.load(p.uid, now(), { seen });                               // caught up to now
      const out = fn(pet);                                                         // the change
      save.save(p.uid, pet);                                                       // stored
      if (p.trip) trips.put(p.uid, p.trip, now()); else trips.drop(p.uid);         // and where she is
      return out;                                                                  // fn's answer
    });
  }
  /** Look at p's Lumi without changing her. */
  const peek = (p) => (p.uid ? { ...save.fresh(now()), ...save.peek(p.uid) } : p.pet); // defaults under the save

  // ------------------------------------------------------------------------------ floors

  const crowd = (floor) => [...players.values()].filter((p) => p.floor === floor);  // who is on this floor

  /** The floor newcomers get for a place and depth; a new one if the last is empty, old, or was never made. */
  function floorFor(env, depth) {
    const key = `${env}:${depth}`;                                                 // which
    const have = floors.get(key);                                                  // the one we have
    if (have) {
      const people = crowd(have).length;                                           // is anybody there?
      if (people && now() - have.born < OLD_MS) return have;                       // walk with them
      if (!people && now() - have.empty < EMPTY_MS) return have;                   // just left: still the same
      if (people) old.add(have);                                                   // they keep it, newcomers get another
    }
    const made = D.generate(env, depth, rng, { decor: [], mods_owned: [] });       // the website's own generator
    floorNo += 1;                                                                  // its number
    const floor = { no: floorNo, key, env, depth, rooms: made.rooms, start: made.start, born: now(), empty: now(), mine: new Map() }; // shared rooms, private finds
    floor.map = tiles.build(floor.rooms, env, rng);                                // seen from above
    for (const [k, room] of Object.entries(floor.rooms)) { room.fight = null; room.again = 0; room.mob = floor.map.spot[k]; delete room.seen; } // what only we need
    extras.furnish(floor);                                                         // pots, pouches, people ...
    floors.set(key, floor);                                                        // newcomers come here
    return floor;                                                                  // ready
  }

  /** What is p's alone on this floor: rooms seen, things taken, keys, their own little games and puzzle moves. */
  function mine(p, floor = p.floor) {
    if (!floor.mine.has(p.key)) floor.mine.set(p.key, { seen: new Set(), taken: new Set(), keys: 0, games: {}, moves: '', presses: [], looks: 0, runes: [], lamp: 0 }); // nothing yet
    return floor.mine.get(p.key);                                                  // kept as long as the floor
  }
  const roomOf = (p) => p.floor.rooms[p.at];                                       // where she stands
  const ways = (room) => ['n', 'e', 's', 'w'].filter((w) => room.exits.includes(w)); // always in the same order

  /** Is something left for p in this room? (a creature, a find, a game) */
  function left(p, k, floor = p.floor) {
    const room = floor.rooms[k];                                                   // the room
    if (room.kind === 'enemy') return !room.done;                                  // creatures are everybody's
    return ['treasure', 'key', 'vault', 'game'].includes(room.kind) && !mine(p, floor).taken.has(k); // finds are her own
  }

  /** A creature in this room? Its own, or one that jumped out of a chest (then there is a fight, whatever the room is). */
  const foeIn = (room) => Boolean(room.fight) || (room.kind === 'enemy' && !room.done);

  /** p stands on this tile. */
  function stand(p, [x, y]) { p.x = x; p.y = y; stirred.add(p.floor); }
  const onSpot = (p) => { const [x, y] = p.floor.map.spot[p.at]; return p.x === x && p.y === y; }; // on the thing of this room?

  /** p leaves where they are (told to those who stay). */
  function depart(p, words) {
    const floor = p.floor;                                                         // the old place
    all(near(p), 'info', words); touch(...near(p)); stirred.add(floor);            // they see it
    Object.assign(p, { floor: null, at: null, prev: null, facing: null, cam: null, menu: null, book: null, win: [] }); // nowhere (= the tavern)
    if (floor && !crowd(floor).length) { floor.empty = now(); old.delete(floor); } // the last one out
  }

  /** p arrives in a room, and what is there happens. tile = where exactly, if they walked in on the map. */
  function enter(p, floor, k, words, tile = null) {
    const room = floor.rooms[k];                                                   // the room
    if (room.fight && !p.view && B._standing(room.fight.lumis).length >= FIGHTERS) no(`It's too crowded in there: ${FIGHTERS} Lumis are fighting already. Wait a moment.`); // full
    const from = p.floor === floor ? p.at : null;                                  // the way back
    if (p.floor) depart(p, `${label(p)} ${words}`);                                // out of the old room
    Object.assign(p, { floor, at: k, prev: from });                                // in the new one
    const own = mine(p);                                                           // her memory of this floor
    const first = !own.seen.has(k);                                                // never been here?
    own.seen.add(k); own.moves = ''; own.presses = []; own.runes = [];             // now she has; a half-done puzzle is over
    stand(p, tile || tiles.middle(k));                                             // on the map
    all(near(p), 'info', `${label(p)} comes in.`); touch(p, ...near(p));           // the others see her
    if (p.view) {                                                                  // on the map she sees the rest herself
      if (!first) return;                                                          // told already
      const what = foeIn(room) ? null : left(p, k) ? (room.kind === 'game' ? `game_${room.game.kind}` : `see_${room.kind}`) : room.kind === 'stairs' ? 'stairs' : 'empty';
      if (what) tell(p, 'story', story(p, { scenario: what })); else tell(p, 'bad', `Something moves in here: ${foeName(room)}!`);
      if (room.fight) tell(p, 'help', 'A fight! Walk against the creature to help.');
      return;
    }
    if (foeIn(room)) { if (room.fight) join(p, room); else begin(p, room); return; } // a fight
    const waits = left(p, k);                                                      // something for her?
    const scenario = waits && room.kind === 'game' ? `game_${room.game.kind}` : waits ? `see_${room.kind}` : room.kind === 'stairs' ? 'stairs' : room.kind === 'start' ? 'start' : first ? 'empty' : 'again'; // what to tell
    tell(p, 'story', story(p, { scenario }));                                      // in the dungeon's words
    surroundings(p);                                                               // ways and people
    const more = extras.words(p); if (more) tell(p, 'info', `There is more: ${more}. "search" has a closer look.`); // and the rest of the room
  }

  /** The ways out and who is here. */
  function surroundings(p) {
    const here = near(p);                                                          // the others
    if (!p.floor || p.view) {                                                      // the tavern, or the map shows the ways
      if (here.length) tell(p, 'info', `Here: ${text.list(here.map((o) => o.name))}.`); // who
      return;
    }
    tell(p, 'info', `Ways: ${ways(roomOf(p)).map((w) => text.WAY_WORDS[w]).join(', ')}.${here.length ? ` Here: ${text.list(here.map(label))}.` : ''}`); // both
  }

  // ------------------------------------------------------------------------------ fights

  const foeName = (room) => B.teamFoe(room.enemy.id, 1, 1, 'fire').name;           // what lives here

  /** Her fighter, as hurt as she is; a treat she ate for this fight is used up. */
  function fighter(p) {
    return withPet(p, (pet) => {
      const lumi = { ...B.teamFighter(pet, p.key, { hp: p.trip.hp, mp: p.trip.mp }), name: label(p), did: false }; // lumibattle's numbers
      pet.boost = null; pet.rest = 'awake'; pet.restUntil = now() + pets.AWAKE_MS; // awake for it
      return lumi;
    });
  }

  /** The room's creature jumps out. */
  function begin(p, room, name = null) {
    p.book = null;                                                                 // no time to read
    const lumi = fighter(p);                                                       // her
    const level = Math.max(1, Math.min(B.MAX_LEVEL, lumi.level + rng.randrange(3) - 1 + (p.floor.depth - 1))); // like a solo trip: her level, one more or less, harder below
    const foe = B.teamFoe(room.enemy.id, level, lumi.level, lumi.element);         // the creature
    if (name) foe.name = name;                                                     // (a mimic)
    room.fight = B.teamStart([lumi], [foe]);                                       // the co-op fight, alone for now
    room.fight.level = level;                                                      // for creatures that join
    room.fight.log = tape(room.fight.log);                                         // we tell every line
    p.aim = 0;                                                                     // the first creature
    tell(p, 'story', story(p, { scenario: 'enemy', enemy: foe.name }));            // the dungeon's words
    clock(room); toldFight(p.floor, p.at);                                         // off it goes
  }

  /** Somebody walks into a fight: she fights along, and perhaps the creature's friends do, too. */
  function join(p, room) {
    p.book = null;                                                                 // no time to read
    const fight = room.fight;                                                      // the fight
    const lumi = fighter(p);                                                       // her
    fight.lumis.push(lumi); p.aim = 0;                                             // she acts after the others
    fight.log.push(`${lumi.name} jumps in to help!`);                              // everybody sees it
    if (fight.foes.length < B.TEAM_FOES && rng.randrange(2)) {                     // every other time
      const kind = D._enemy(D._ENVS[p.floor.env], p.floor.depth, rng).id;          // somebody who lives here
      const foe = B.teamFoe(kind, fight.level, fight.level, fight.lumis[0].element); // as strong as the first
      const twins = fight.foes.filter((f) => f.name === foe.name || f.name.startsWith(`${foe.name} `)).length; // the same kind twice?
      if (twins) foe.name += ` ${'ABC'[twins]}`;                                   // told apart
      fight.foes.push(foe); fight.log.push(`${foe.name} comes running to its friend's side!`); // fair is fair
    }
    toldFight(p.floor, p.at);                                                      // tell it
  }

  /** Whose turn it is, and until when. */
  function clock(room) {
    const fight = room.fight;                                                      // the fight
    const lumi = fight.at === null ? null : fight.lumis[fight.at];                 // who
    const p = lumi && players.get(lumi.user);                                      // her player
    fight.until = now() + (p && p.send ? TURN_MS : GONE_TURN_MS);                  // a dropped line isn't waited for
  }

  /** Tells the new lines to everybody in the fight, and settles it when it's over. */
  function toldFight(floor, k) {
    const { fight } = floor.rooms[k];                                              // the fight
    const people = crowd(floor).filter((p) => p.at === k);                         // who sees it
    for (const line of fight.log.splice(0)) all(people, 'fight', line);            // every line once
    if (fight.outcome) { settle(floor, k); return; }                               // over
    const lumi = fight.lumis[fight.at];                                            // whose turn
    if (fight.told !== `${fight.turn}:${fight.at}`) {                              // a new turn
      fight.told = `${fight.turn}:${fight.at}`;                                    // said once
      const p = players.get(lumi.user);                                            // her player
      tell(p, 'title', 'Your turn!');                                              // to her
      if (people.length > 1) all(people.filter((o) => o !== p), 'info', `${lumi.name} is thinking...`); // to the others
    }
    touch(...people);                                                              // bars changed
  }

  const seatOf = (p) => { const f = p.floor && roomOf(p).fight; return f ? f.lumis.findIndex((l) => l.user === p.key && !l.gone) : -1; }; // her seat, or -1

  /** p's choice in a fight: move0..move3, defend, run, potion, ether, x-attack ... */
  function fightTurn(p, what, target = null) {
    const room = roomOf(p);                                                        // the room
    const fight = room.fight;                                                      // the fight
    const seat = seatOf(p);                                                        // hers
    const lumi = fight.lumis[seat];                                                // her fighter
    if (lumi.hp <= 0) no('Your Lumi is out cold. Her friends fight on.');          // fainted
    const move = what.startsWith('move');                                          // an attack?
    let aim = null;                                                                // the creature
    if (move) aim = target !== null ? target : (fight.foes[p.aim] && fight.foes[p.aim].hp > 0 ? p.aim : null); // named, chosen, or the first
    const why = B.teamRefusal(fight, seat, what, { target: aim });                 // may she?
    if (why) no(why);                                                              // the rules' own words
    if (what === 'run') { flee(p, room, seat); return; }                           // each for herself, see there
    if (!move && what !== 'defend') {                                              // an item
      const refusal = B.itemRefusal(lumi, what);                                   // would it help?
      if (refusal) no(refusal);
      if (what === 'potion' && p.trip.satchel.potions > 0) withPet(p, () => { p.trip.satchel.potions -= 1; }); // a found one first
      else withPet(p, (pet) => B.takeItem(pet, what));                             // then her own pocket's
    }
    lumi.did = true;                                                               // she took part
    B.teamAct(fight, seat, what, rng, { target: move ? aim : seat });              // lumibattle does the rest
    clock(room); toldFight(p.floor, p.at);                                         // next
  }

  /** Running: alone it ends the fight; with others she slips out and they fight on (nobody can call the others off). */
  function flee(p, room, seat) {
    const fight = room.fight;                                                      // the fight
    const lumi = fight.lumis[seat];                                                // her
    lumi.did = true;                                                               // she chose
    if (B._standing(fight.lumis).length === 1) {                                   // the last one standing
      B.teamAct(fight, seat, 'run', rng);                                          // the website's rule: three times in four
      clock(room); toldFight(p.floor, p.at); return;
    }
    if (rng.random() >= 0.75) {                                                    // the same chance
      B.teamSkip(fight, rng, `${lumi.name} looks for a way out, but there is none!`); // her turn is gone
      clock(room); toldFight(p.floor, p.at); return;
    }
    const { floor, at: k, prev } = p;                                              // where the fight goes on
    p.trip.hp = Math.max(1, lumi.hp); p.trip.mp = lumi.mp;                         // as she leaves it
    withPet(p, (pet) => { for (const a of fight.used[p.key] || []) B.remember(pet, a); }); // for her Auto stats
    const enemy = fight.foes[0].name;                                              // from whom
    B.teamDrop(fight, seat, rng);                                                  // out of the fight
    const said = fight.log.indexOf(`${lumi.name} heads home.`);                    // a party's words ...
    if (said >= 0) fight.log[said] = `${lumi.name} slips away!`;                   // ... aren't right here
    tell(p, 'story', story(p, { scenario: 'fled', enemy }));                       // her story
    enter(p, floor, prev && prev !== k ? prev : floor.start, 'runs away.');        // back where she came from
    clock(room); toldFight(floor, k);                                              // the others go on
  }

  /** A fight is over: EXP, coins and finds for each, beds for the fainted. */
  function settle(floor, k) {
    const room = floor.rooms[k];                                                   // the room
    const { fight } = room;                                                        // the fight
    const won = fight.outcome === 'victory';                                       // did they win?
    const enemy = fight.foes[0].name;                                              // whom
    const env = D._ENVS[floor.env];                                                // the place
    room.fight = null;                                                             // no fight any more
    if (won) { room.done = true; room.again = now() + RESPAWN_MS; }                // beaten, for a while
    fight.lumis.forEach((lumi, seat) => {
      const p = players.get(lumi.user);                                            // her player
      if (lumi.gone || !p || !p.trip) return;                                      // left earlier
      const fainted = lumi.hp <= 0;                                                // down?
      const lines = [];                                                            // what to tell, after it's saved
      let lost = 0;                                                                // coins of her own that she loses
      if (fainted) lines.push(['story', story(p, { scenario: 'defeat', enemy })]); // needs her place, so before it's gone
      withPet(p, (pet) => {
        for (const action of fight.used[p.key] || []) B.remember(pet, action);     // for her Auto stats
        p.trip.hp = Math.max(0, lumi.hp); p.trip.mp = lumi.mp;                     // bruises stay
        if (won && lumi.did) {                                                     // she took part
          const most = pet.level + 1 + floor.depth;                                // a creature counts as at most this level
          const got = B.teamFinish(pet, { ...fight, foes: fight.foes.map((f) => ({ ...f, level: Math.min(f.level, most) })) }, seat); // EXP, coins, levels
          lines.push(['good', `Victory! +${got.exp} EXP.${fainted ? '' : ` ${T._item({ coins: got.coins }, null, null)} for the satchel.`}`]); // what she got
          if (got.levels) lines.push(['good', `Your Lumi is now level ${pet.level}! "skills" and "stats" show what's new.`]); // up
          if (!fainted) {
            p.trip.satchel.coins += got.coins;                                     // native coins
            if (fight.mimic) { const more = D._coins(floor.depth, rng, 2.2); p.trip.satchel.coins += more; lines.push(['good', `The mimic spits out what it ate: ${T._item({ coins: more }, null, null)} more!`]); } // other people's
            const f = rng.randrange(100) < STUFF.enemy ? stuff(p) : null; if (f && f.n) lines.push(['good', `And in its den: ${f.words}.`]); // street goods
            const piece = D._setPiece(env, 'enemy', floor.depth, rng, new Set([...pet.decor, ...p.trip.satchel.trophies])); // maybe a piece of the place's set
            if (piece) { p.trip.satchel.trophies.push(piece); lines.push(['good', `It leaves something behind: the ${D.FOUND_NAMES[piece]}!`]); } // hers
          }
        }
        if (fainted) {
          pet.losses = (pet.losses || 0) + 1; B.hurt(pet, 0);                      // a loss, and no health left
          if (!p.uid) pet.wound = 0;                                               // a trial Lumi is patched up at once
          if (p.uid) lost = streets.fainted(p.uid);                                // what she brought along
          p.trip = null;                                                           // the trip is over, the satchel gone (withPet drops the saved trip)
        }
      });
      for (const [kind, line] of lines) tell(p, kind, line);                       // now it counts
      if (fainted) { depart(p, `${label(p)} is carried home.`); arriveTavern(p, `${p.name}'s Lumi is carried in, fast asleep.`); tell(p, 'bad', `What she found is lost${lost ? `, and the ${lost} SGC from her satchel. What is in the bank is safe` : ''}. She mends by herself in about ten minutes, or faster with ${p.view?.scene ? 'a potion from the menu' : '"drink"'}.`); } // to bed
      touch(p);
    });
    if (fight.outcome === 'ran') {                                                 // the last one ran
      for (const p of crowd(floor).filter((o) => o.at === k)) {                    // her (nobody else stands here)
        tell(p, 'story', story(p, { scenario: 'fled', enemy }));                   // her story
        enter(p, floor, p.prev && p.prev !== k ? p.prev : floor.start, 'runs away.'); // back
      }
    } else if (won) {
      const people = crowd(floor).filter((p) => p.at === k);                       // who's left
      for (const p of people) { tell(p, 'story', story(p, { scenario: 'victory', enemy })); surroundings(p); } // and on
      touch(...people);
    }
  }

  // ------------------------------------------------------------------------------ trips

  function arriveTavern(p, words) {
    stand(p, [tiles.TAVERN_START[0] + rng.randrange(5) - 2, tiles.TAVERN_START[1]]); // by the door
    all(near(p), 'info', words); touch(p, ...near(p));                             // the guests look up
  }

  /** Off to a place from the tavern. */
  function setOut(p, id) {
    const env = D._ENVS[id];                                                       // the place
    if (p.uid) {                                                                   // is she free? (the same questions a party asks)
      const run = D.current(p.uid);                                                // a trip on the website
      if (run && !run.over) no('Your Lumi is out exploring in Dungeon Classic on the website. Bring her home there first.');
      if (B.current(p.uid)) no('Your Lumi is in the middle of a fight in Dungeon Classic on the website. Finish it first.');
      if (party.codeOf(p.uid)) no('Your Lumi is in a party in Dungeon Classic on the website. Leave it first.');
      if (tx(() => streets.held(p.uid))) no('An officer in Lumi City has your Lumi by the coat. Answer first, there.');
    }
    withPet(p, (pet) => {
      if (pet.task) no(pet.task.kind === 'nap' ? 'Your Lumi is napping. She wakes up soon.' : 'Your Lumi is busy playing at home.'); // busy
      if ((pet.faint_until || 0) > now()) no('Your Lumi is still napping off her last fight.'); // fainted
      if (pet.level < env.opens) no(`${env.name} opens at level ${env.opens}. Your Lumi is level ${pet.level}.`); // too soon
      p.trip = { id: `mud-${now()}`, env: id, depth: 1, hp: B.health(pet), mp: B.stats(pet).mp, satchel: BAG(), away: 0 }; // as hurt as she is
      pet.rest = 'awake'; pet.restUntil = now() + pets.AWAKE_MS;                   // off she goes
    });
    all(near(p), 'info', `${label(p)} sets out for ${env.name}.`);                 // the tavern sees it
    arrive(p, 'enter');
    if (p.trip.hp * 4 <= B.stats(peek(p)).hp) tell(p, 'bad', `She is still very tired: ${p.trip.hp} health. "potion" helps, or "home" and a rest.`); // a warning, not a ban: the website lets her go, too
    const own = carried(p); if (own) tell(p, 'bad', `Her satchel holds ${own} SGC of her own. If she faints, they are lost; the ATM in the tavern keeps them safe.`); // also a warning
  }

  /** p stands at the entrance of their trip's floor. */
  function arrive(p, scenario) {
    const floor = floorFor(p.trip.env, p.trip.depth);                              // the shared floor
    const words = scenario === 'descend' ? 'goes down the stairs.' : 'leaves.';    // for those behind her
    if (p.floor) depart(p, `${label(p)} ${words}`);
    Object.assign(p, { floor, at: floor.start, prev: null, facing: null, cam: null, menu: null, book: null, win: [] }); // at the entrance
    mine(p).seen.add(p.at); stand(p, floor.map.spot[floor.start]);                 // seen; on the way home
    all(near(p), 'info', `${label(p)} arrives.`); touch(p, ...near(p));            // hello
    tell(p, 'title', `${D._ENVS[floor.env].name}, floor ${floor.depth}`);          // where
    tell(p, 'story', story(p, { scenario }));                                      // the dungeon's words
    surroundings(p);
  }

  /** Home with the satchel: lumidungeon's own bank pays it, once, by the trip's id, into the satchel she carries in Lumi City, too. */
  function bringHome(p) {
    if (roomOf(p).kind !== 'start') no('The way home is where your Lumi came in. "map" shows it as <.'); // not here
    const { trip } = p;                                                            // the trip
    const words = story(p, { scenario: 'home' });                                  // before it's over
    let ended = null;                                                              // what she brought
    if (p.uid) {
      p.trip = null;                                                               // over (put back if the bank refuses)
      try {
        ended = withPet(p, (pet) => { const run = { ...trip, satchel: trip.satchel }; D._bank(p.uid, pet, run, now(), p.name, { satchel: true }); streets.bring(p.uid, run.ended.coins, trip.satchel.goods || {}); return { ...run.ended, note: run.event.note || '' }; }); // pay, potions, trophies, mods
      } catch (error) { p.trip = trip; throw error; }                              // still out there
    } else {
      B.hurt(p.pet, trip.hp); p.pet.potions = Math.min(B.POTION_CAP, p.pet.potions + trip.satchel.potions); p.trip = null; // a trial Lumi keeps her potions
    }
    depart(p, `${label(p)} walks home.`);                                          // off the floor
    tell(p, 'story', words);
    const wares = Object.entries(trip.satchel.goods || {}).map(([g, n]) => `${n} ${goodName(g)}`); // for the street
    const finds = trip.satchel.trophies.map((t) => `the ${D.FOUND_NAMES[t]}`).concat(trip.satchel.mods.map((m) => `a ${B._MODS[m].name} mod`)); // treasures
    if (ended) {
      tell(p, 'good', `She brought ${text.list([`${ended.coins} SGC`, ...(ended.potions ? [`${ended.potions} potion${ended.potions > 1 ? 's' : ''}`] : []), ...wares, ...finds])}. ${ended.note}`); // what's hers now
      if (ended.coins) tell(p, 'help', `The coins are in her satchel: ${carried(p)} SGC. The ATM here puts them in the bank.`);
      if (wares.length) tell(p, 'help', 'The goods are in her coat. The locker keeps some of them; Lumis on the streets of Lumi City buy them, and the police would like them, too.');
      if (finds.length) tell(p, 'info', 'Trophies wait in her house in Lumi-Town; mods with "mods".');
    } else tell(p, 'good', `She brought ${T._item({ ...trip.satchel, potions: 0, keys: 0 }, null, null)}, but a trial Lumi has no purse. With Discord linked (You > Discord) it all counts.`); // what it would have been
    arriveTavern(p, `${p.name}'s Lumi is back${finds.length ? `, with ${text.list(finds)}` : ''}!`); // cheers
    if (!p.view) look(p);
  }

  /** Straight home, without the satchel. Has to be said twice. */
  function giveUp(p) {
    if (!(p.sure > now())) { p.sure = now() + SURE_MS; tell(p, 'bad', 'Give up and leave everything she found behind? Say "give up" again.'); return; } // sure?
    p.sure = 0;
    const words = story(p, { scenario: 'abandon' });                               // before it's over
    withPet(p, (pet) => { B.hurt(pet, p.trip.hp); p.trip = null; });               // her bruises come home
    depart(p, `${label(p)} gives up and goes home.`); tell(p, 'story', words);
    arriveTavern(p, `${p.name}'s Lumi is back, with empty paws.`); if (!p.view) look(p);
  }

  // ------------------------------------------------------------------------------ what she can do in a room

  function walk(p, way) {
    const room = roomOf(p);                                                        // from here
    if (!room.exits.includes(way)) no("There's no way through there.");            // a wall
    const to = D._step(p.at, way);                                                 // next door
    const target = p.floor.rooms[to];                                              // that room
    if (target.lock && !target.open) {                                             // a locked vault
      p.facing = to; tell(p, 'story', story(p, { scenario: target.lock.kind === 'key' ? 'locked_key' : 'locked_puzzle' })); // she stops at it
      puzzle(p); return;
    }
    enter(p, p.floor, to, `goes ${text.WAY_WORDS[way]}.`);                         // walk in
  }

  /**
   * On the map: "nnee" = four steps. Stops where something happens. Against a wall nothing happens, against a creature
   * the fight starts, against a locked door she looks at the lock. In front of a crate or lamp puzzle the steps work that.
   */
  function steps(p, ways) {
    if (menu.top(api, p)) { menu.steps(api, p, ways.slice(0, 60)); return; }       // the arrows belong to the open window
    if (p.book) { book.steps(api, p, ways.slice(0, 60)); return; }                 // the arrows belong to the open book
    const path = [...ways.slice(0, 60)];
    for (const [i, way] of path.entries()) {
      if (!p.view || (p.floor && inFight(p))) return;                              // keys that came too late
      if (p.facing) {
        const own = mine(p); const { lock } = p.floor.rooms[p.facing];             // the lock
        if (lock.kind === 'sokoban') { const u = { n: 'u', s: 'd', w: 'l', e: 'r' }[way]; if (text.crates(level(lock).rows, own.moves + u)) push(p, u); continue; } // a crate, or a step beside it
        if (lock.kind === 'lights') { const x = (own.lamp % lock.size) + tiles.STEP[way][0]; const y = Math.floor(own.lamp / lock.size) + tiles.STEP[way][1]; if (x >= 0 && x < lock.size && y >= 0 && y < lock.size) own.lamp = y * lock.size + x; touch(p); continue; } // the next lamp
        p.facing = null; own.runes = []; touch(p);                                 // the others: she turns away
      }
      const x = p.x + tiles.STEP[way][0]; const y = p.y + tiles.STEP[way][1];      // the next tile
      if (!p.floor) {                                                              // the tavern
        const does = tiles.tavernDoes(x, y);
        if (does === 'fire') { tell(p, 'story', 'The fire is warm. Somebody has left a mug of honey milk.'); return; }
        if (does) { COMMANDS[does](p, '', ''); return; }                           // the shop, the skills, the door
        if (tiles.TAVERN[y][x] === '.') stand(p, [x, y]);
        continue;
      }
      if (!tiles.walkable(p.floor.map, x, y)) continue;                            // a wall
      const k = tiles.cellOf(x, y);                                                // whose tile is it?
      const room = p.floor.rooms[k];
      if (k !== p.at) {
        if (room.lock && !room.open) { p.facing = k; tell(p, 'story', story(p, { scenario: room.lock.kind === 'key' ? 'locked_key' : 'locked_puzzle' })); puzzle(p); touch(p); return; } // locked
        enter(p, p.floor, k, `goes ${text.WAY_WORDS[way]}.`, [x, y]);              // the next room
        continue;
      }
      if (foeIn(room) && room.mob[0] === x && room.mob[1] === y) { meet(p, room); return; } // a creature
      const thing = extras.at(p, x, y);                                            // a pot, a pouch, somebody
      if (thing && extras.solid(thing)) { extras.touch(p, thing); return; }        // she stops in front of it
      stand(p, [x, y]);
      if (thing && extras.touch(p, thing)) return;                                 // on it
      if (onSpot(p) && reach(p, room, i === path.length - 1)) return;                               // on something
    }
  }
  /** She runs into the creature (or it into her). */
  function meet(p, room) {
    if (!room.fight) { begin(p, room); return; }                                   // the first
    if (B._standing(room.fight.lumis).length >= FIGHTERS) no(`${FIGHTERS} Lumis are fighting already. Wait a moment.`); // full
    join(p, room);
  }
  /** She steps on the room's thing. last = she stops here. true = something happened, no further steps. */
  function reach(p, room, last) {
    if (['treasure', 'key', 'vault'].includes(room.kind) && left(p, p.at)) { take(p); return true; } // picked up at once
    if (room.kind === 'game' && left(p, p.at)) { const g = game(p); if (menu.has(p)) menu.open(api, p, 'game'); else if (g.kind === 'match') cards(p, g); else tell(p, 'help', 'Three cups, one prize. Which one?'); touch(p); return true; } // choices appear
    if (last && (room.kind === 'stairs' || room.kind === 'start')) { tell(p, 'help', room.kind === 'stairs' ? `Stairs lead down. ${p.view?.scene ? 'Space' : 'Enter'}: go deeper.` : `The way home. ${p.view?.scene ? 'Space' : 'Enter'}: walk out with the satchel.`); touch(p); return true; }
    return false;
  }
  /** Enter alone: whatever makes sense here. */
  function use(p) {
    if (menu.top(api, p)) { menu.use(api, p); return; }                            // Enter in a window
    if (p.book) { book.use(api, p, (cmd, rest) => bookRuns(p, cmd, rest)); return; } // Enter in the book
    if (!p.view) { look(p); return; }                                              // the MUD in words: look around
    if (p.facing && p.floor.rooms[p.facing].lock.kind === 'lights') { press(p, [mine(p).lamp + 1]); return; } // the lamp
    if (p.facing && p.floor.rooms[p.facing].lock.kind === 'key') { COMMANDS.unlock(p, '', ''); return; } // the key
    if (p.floor && !p.facing && !inFight(p) && onSpot(p) && roomOf(p).kind === 'stairs') { descend(p); return; }
    if (p.floor && !p.facing && !inFight(p) && onSpot(p) && roomOf(p).kind === 'start') { bringHome(p); return; }
    if (!menu.has(p)) { look(p); return; }                                         // nothing to use: look around
    { const plays = p.floor && !p.facing && onSpot(p) && roomOf(p).kind === 'game' && left(p, p.at); menu.open(api, p, plays ? 'game' : 'main'); }        // nothing to use: the menu
  }

  /** What p sees from above: { t: 'view', land, rows, me }. */
  function view(p) {
    if (!menu.top(api, p)) return below(p, p.view);                                // no window
    const size = p.book ? { w: p.view.w, h: p.view.book } : p.view;                // the space for it
    return menu.draw(api, p, below(p, menu.beside(api, p, size) || p.view), size); // over the picture, or beside it
  }
  function below(p, size) {
    const narrow = size !== p.view;                                                // for the time of a fight: the map keeps its old place
    if (p.book) return book.view(api, p);                                          // the book covers the map
    if (!p.floor) {                                                                // the tavern
      const folk = new Set([...players.values()].filter((o) => !o.floor && o.send).map((o) => `${o.x},${o.y}`)); // everybody
      const v = tiles.frame((x, y) => (folk.has(`${x},${y}`) ? '@' : tiles.TAVERN[y] && tiles.TAVERN[y][x]), tiles.TAVERN[0].length, tiles.TAVERN.length, size, [p.x, p.y], p.cam);
      p.cam = v.cam; return { t: 'view', land: 'tavern', rows: v.rows, me: v.me };
    }
    const { map, rooms } = p.floor; const own = mine(p);
    if (p.facing && rooms[p.facing].lock.kind !== 'key') {                         // a puzzle instead of the map
      const { lock } = rooms[p.facing]; let rows; let me = [-1, -1];
      if (lock.kind === 'sokoban') { rows = text.crates(level(lock).rows, own.moves).rows; const y = rows.findIndex((l) => l.includes('@')); me = [rows[y].indexOf('@'), y]; }
      else if (lock.kind === 'lights') { const b = lamps(lock, own); rows = Array.from({ length: lock.size }, (_, j) => Array.from({ length: lock.size }, (__, i) => { const n = j * lock.size + i; const c = b[n] ? '*' : '-'; return n === own.lamp ? `[${c}]` : ` ${c} `; }).join(' ')); }
      else rows = [...lock.tries.slice(-(size.h - 1)).map((t) => t.guess.map((g, i) => `${g}${{ right: '!', near: '?', miss: ' ' }[t.marks[i]]}`.padEnd(7)).join('')), Array.from({ length: D.RUNE_SLOTS }, (_, i) => (own.runes[i] || '____').padEnd(7)).join('')]; // guesses so far, and hers
      const wide = Math.max(...rows.map((l) => l.length));
      const v = tiles.frame((x, y) => rows[y] && rows[y][x], wide, rows.length, size, me, null);
      return { t: 'view', land: 'board', rows: v.rows, me: me[0] < 0 ? me : v.me };
    }
    const things = {};                                                             // "x,y" -> sign, on top of the floor
    for (const k of own.seen) {
      const room = rooms[k]; const [x, y] = map.spot[k];
      const sign = room.kind === 'stairs' ? '>' : room.kind === 'start' ? '<' : room.kind === 'enemy' || !left(p, k) ? '' : room.kind === 'key' ? '%' : room.kind === 'game' ? '?' : '$'; // its thing
      for (const o of extras.things(p, k)) things[`${o.x},${o.y}`] = KINDS[o.kind].sign; // the little things
      if (sign) things[`${x},${y}`] = sign;
      for (const way of room.exits) { const next = rooms[D._step(k, way)]; if (next.lock && !next.open) { const [dx, dy] = tiles.doorstep(k, way); things[`${dx + tiles.STEP[way][0]},${dy + tiles.STEP[way][1]}`] = '+'; } } // a locked door: the first tile behind it
    }
    const here = roomOf(p);
    if (foeIn(here)) things[here.mob.join(',')] = (here.fight ? here.fight.foes[0].name : foeName(here)).charAt(0).toUpperCase(); // the creature in this room
    for (const o of crowd(p.floor)) if (own.seen.has(o.at)) things[`${o.x},${o.y}`] = '@'; // Lumis
    const v = tiles.frame((x, y) => (things[`${x},${y}`] || (y < 0 || x < 0 || !own.seen.has(tiles.cellOf(x, y)) ? ' ' : map.grid[y] && map.grid[y][x])), map.w, map.h, size, [p.x, p.y], narrow ? null : p.cam);
    if (!narrow) p.cam = v.cam; return { t: 'view', land: p.floor.env, rows: v.rows, me: v.me };
  }

  /** Shows the lock p stands in front of. */
  function puzzle(p) {
    const own = mine(p);                                                           // her moves so far
    const { lock } = p.floor.rooms[p.facing];                                      // the lock
    if (lock.kind === 'key' && !menu.has(p)) tell(p, 'info', own.keys ? 'You have a key: "unlock".' : 'You need a key. It lies somewhere on this floor.'); // simple
    if (menu.has(p) && lock.kind === 'key') return;                                // the window says it
    if (p.view && lock.kind !== 'key') { tell(p, 'help', { sokoban: p.view.scene ? 'Push every crate onto a dot with the arrows.' : 'Push every o onto an x with the arrows.', lights: 'Put out every lamp: the arrows choose one, Enter presses it and its neighbours.', runes: `Guess the ${D.RUNE_SLOTS} runes. ${p.view.scene ? 'Green is right, gold belongs in another place.' : '! = right, ? = in another place.'} Friends can guess along.` }[lock.kind]); return; } // the map shows it
    if (lock.kind === 'sokoban') {
      for (const row of text.crates(level(lock).rows, own.moves).rows) tell(p, 'raw', `  ${row}`); // the crates
      tell(p, 'help', 'You are @. Push every o onto an x: "push uurdl" (up, down, left, right). "restart" begins again.');
    }
    if (lock.kind === 'lights') {
      for (const row of text.lamps(lamps(lock, own), lock.size)) tell(p, 'raw', `  ${row}`); // the lamps
      tell(p, 'help', 'Put out every lamp (* = lit): "press 5". It turns that lamp and its neighbours. "restart" begins again.');
    }
    if (lock.kind === 'runes') {
      for (const t of lock.tries) tell(p, 'raw', `  ${t.guess.map((r, i) => `${r}${{ right: '!', near: '?', miss: ' ' }[t.marks[i]]}`.padEnd(7)).join('')}`); // guesses so far, everybody's
      tell(p, 'help', `Guess the ${D.RUNE_SLOTS} runes: "runes sun moon star leaf". Runes: ${D.RUNES.join(', ')}. ! = right, ? = in another place. ${D.RUNE_TRIES - lock.tries.length} tries left. Friends can guess along.`);
    }
  }
  const level = (lock) => D.SOKOBAN.find((l) => l.id === lock.level);              // a crate puzzle
  function lamps(lock, own) { const board = [...lock.board]; for (const cell of own.presses) D.lightsPress(board, lock.size, cell); return board; } // after her presses

  /** The lock p stands at, if it's of this kind. */
  function lockAt(p, kind) {
    const door = p.facing && p.floor.rooms[p.facing];                              // the door
    if (!door || door.open) no("You aren't standing at a locked door.");           // none
    if (door.lock.kind !== kind) no("That isn't how this door opens.");            // another kind
    return door.lock;                                                              // the lock
  }

  /** The vault is open, for everybody. */
  function open(p) {
    const to = p.facing;                                                           // the door
    const door = p.floor.rooms[to];                                                // its room
    door.open = true;                                                              // open
    for (const o of crowd(p.floor)) if (o !== p && o.facing === to) { o.facing = null; tell(o, 'good', `${label(p)} has opened the vault!`); touch(o); } // others at the door
    enter(p, p.floor, to, 'opens the vault!');                                     // in she goes
  }

  function push(p, moves) {
    const lock = lockAt(p, 'sokoban');                                             // crates
    if (!/^[udlr]+$/u.test(moves)) no('Moves are u, d, l and r, like "push uurdl".'); // junk
    const own = mine(p);                                                           // her moves so far
    if (own.moves.length + moves.length > D.MAX_MOVES) no('That was a long walk. "restart" begins again.'); // like the website's limit
    const after = text.crates(level(lock).rows, own.moves + moves);                // try them
    if (!after) no('Something is in the way. Nothing moved.');                     // impossible
    own.moves += moves; touch(p);                                                  // done
    if (after.solved && D.sokobanSolved(level(lock).rows, own.moves)) { tell(p, 'good', 'Click! Every crate is in place.'); open(p); return; } // the website's own check
    if (!p.view) puzzle(p);
  }
  function press(p, cells) {
    const lock = lockAt(p, 'lights');                                              // lamps
    if (!cells.length || cells.some((c) => !(c >= 1 && c <= lock.size * lock.size))) no(`Lamps have numbers, 1 to ${lock.size * lock.size}.`); // which?
    const own = mine(p);                                                           // her presses
    if (own.presses.length + cells.length > 200) own.presses = [];                 // the website's limit: start over
    own.presses.push(...cells.map((c) => c - 1));                                  // pressed
    if (D.lightsSolved(lock.board, lock.size, own.presses)) { tell(p, 'good', 'The last lamp goes out, and the door swings open.'); open(p); return; } // dark
    if (!p.view) puzzle(p);
  }
  function guess(p, words) {
    const lock = lockAt(p, 'runes');                                               // runes
    const runes = words.map((w) => D.RUNES.find((r) => w && r.startsWith(w)) || D.RUNES[Number(w) - 1]); // by name, its beginning, or 1 to 5
    if (runes.length !== D.RUNE_SLOTS || runes.some((r) => !r)) no(`Choose ${D.RUNE_SLOTS} runes, like "runes sun moon star leaf".`); // a full guess
    mine(p).runes = [];                                                            // the next guess starts empty
    const marks = D.runeMarks(runes, lock.code);                                   // how good
    const people = crowd(p.floor).filter((o) => o !== p && o.facing === p.facing); // who guesses along
    if (marks.every((m) => m === 'right')) { tell(p, 'good', 'All four runes light up!'); open(p); return; } // open
    lock.tries.push({ guess: runes, marks });                                      // everybody sees it
    if (lock.tries.length >= D.RUNE_TRIES) { lock.code = Array.from({ length: D.RUNE_SLOTS }, () => D.RUNES[rng.randrange(D.RUNES.length)]); lock.tries = []; for (const o of [p, ...people]) tell(o, 'bad', T.FACTS.runes_reset); } // a new code
    for (const o of [p, ...people]) { if (!o.view) puzzle(o); touch(o); }          // the new board
  }

  /** Pick up what lies here. Everybody finds their own. */
  function take(p) {
    const room = roomOf(p);                                                        // here
    if (!['treasure', 'key', 'vault'].includes(room.kind) || !left(p, p.at)) no("There's nothing here for you to pick up."); // nothing
    const own = mine(p);                                                           // her finds
    if (room.kind === 'key') { own.taken.add(p.at); own.keys += 1; tell(p, 'good', story(p, { scenario: 'key', loot: { keys: 1 } })); touch(p); return; } // the vault's key
    const env = D._ENVS[p.floor.env];                                              // the place
    const bag = p.trip.satchel;                                                    // her satchel
    let more = null;                                                               // street goods beside it
    const loot = withPet(p, (pet) => {
      const owned = new Set([...pet.decor, ...bag.trophies]);                      // what she has already
      const share = room.kind === 'vault' ? D._vaultLoot(env, p.floor.depth, rng, { decor: [...owned], mods_owned: pet.mods_owned }, { trophies: [], mods: bag.mods }) // a vault of her own, like in a party
        : { coins: room.loot.coins || 0, potions: room.loot.potions || 0 };        // the chest
      if (room.kind === 'treasure') { const piece = D._setPiece(env, 'treasure', p.floor.depth, rng, owned); if (piece) share.trophy = piece; } // maybe a piece of the set
      D._take({ satchel: bag }, share);                                            // into the satchel
      if (rng.randrange(100) < STUFF[room.kind]) more = stuff(p);                  // somebody hid something here
      return share;
    });
    own.taken.add(p.at);                                                           // once per floor
    tell(p, 'good', story(p, { scenario: room.kind, loot })); if (more && more.n) tell(p, 'good', `Under it somebody hid ${more.words}!`); all(near(p), 'info', `${label(p)} opens the chest and beams.`); touch(p); // told
  }

  // ------------------------------------------------------------------------------ her satchel, her coat, the tavern's ATM and locker

  const goodName = (id) => (streets.GOODS.find((g) => g.id === id) || { name: id }).name; // "Gap Juice"
  const carried = (p) => (p.uid ? streets.pocket(p.uid).satchel : 0);              // SGC of her own in her satchel
  /** Street goods for the trip, or null for a trial Lumi: { n, words, full }. INSIDE withPet (so that the trip is saved). */
  function stuff(p) {
    if (!p.uid) return null;                                                       // no coat, no street
    const goods = p.trip.satchel.goods || (p.trip.satchel.goods = {});             // (trips from before they had any)
    const f = streets.find(p.uid, p.floor.depth, Object.values(goods).reduce((a, b) => a + b, 0), rng);
    if (f.n) goods[f.good] = (goods[f.good] || 0) + f.n;
    return { ...f, words: f.n ? `${f.n} ${f.name}` : '' };
  }
  /** How many of a good she has with her, on the trip and in her coat; and one less. */
  const goods = (p, id) => (p.uid ? ((p.trip.satchel.goods || {})[id] || 0) + (streets.pocket(p.uid).bag[id] || 0) : 0);
  function give(p, id) { const found = p.trip.satchel.goods || {}; if (found[id]) { found[id] -= 1; if (!found[id]) delete found[id]; } else streets.give(p.uid, id); }
  /** Only in the tavern, and only with an account. */
  function atHome(p) { if (p.trip) no('That is in the tavern.'); if (!p.uid) no('A trial Lumi has no purse. With Discord linked (You > Discord) she has one, and it all counts.'); }
  function inTavern(p, action, more) { atHome(p); tell(p, 'good', tx(() => streets.inTavern(p.uid, action, more, p.name))); touch(p); }
  /** "all", "50" or "1,000" */
  const amount = (word, most) => (/^(all|everything)$/u.test(word) ? most : Number(String(word).replace(/[, ]/gu, '')));
  /** "3 tea", "tea 3", "all tea", "tea": [id, n] out of a pile. */
  function wares(rest, pile, where) {
    const n = (/\d+/u.exec(rest) || [])[0]; const word = rest.replace(/\d+|\ball\b/gu, '').trim();
    const id = word && Object.keys(pile).find((g) => g === word || goodName(g).toLowerCase().includes(word));
    if (!id) no(Object.keys(pile).length ? `${where}: ${text.list(Object.entries(pile).map(([g, k]) => `${k} ${goodName(g)}`))}.` : `${where}: nothing.`);
    return [id, n ? Number(n) : pile[id]];
  }
  /** A mimic: the chest was no chest. */
  function ambush(p, x, name) {
    const room = roomOf(p); room.enemy = D._enemy(D._ENVS[p.floor.env], p.floor.depth, rng); room.mob = [x.x, x.y]; // what is in it
    tell(p, 'bad', 'The chest has teeth!'); begin(p, room, name); if (room.fight) room.fight.mimic = true; touch(p);
  }
  /** Somebody with a choice: a window, or the numbers at the bottom. */
  function show(p, x) {
    if (menu.has(p)) { if (!p.win.some((w) => w.id === 'meet' && w.arg === x.id)) menu.open(api, p, 'meet', x.id); return; }
    for (const [i, item] of extras.offer(p, x).items.entries()) tell(p, 'info', `${i + 1}. ${item.label}${item.value ? ` (${item.value})` : ''}`); // in words
    p.menu = 'deal';
  }

  /** The little game in this room: everybody plays their own. */
  function game(p) {
    const room = roomOf(p);                                                        // here
    if (room.kind !== 'game' || !left(p, p.at)) no("There's no game here for you."); // none, or played
    const { games } = mine(p);                                                     // her own
    if (!games[p.at]) games[p.at] = room.game.kind === 'cups' ? { kind: 'cups', prize: rng.randrange(D.CUPS) } // her own cups: nobody can tell her which
      : { kind: 'match', deck: D._shuffle(room.game.deck, rng), found: [], open: null, flips: 0 }; // her own cards
    return games[p.at];
  }
  function gameWon(p, won, scale) {
    const coins = D._coins(p.floor.depth, rng, scale);                             // the website's prize
    mine(p).taken.add(p.at);                                                       // played
    withPet(p, () => { p.trip.satchel.coins += coins; });                          // into the satchel
    tell(p, won ? 'good' : 'story', story(p, { scenario: won ? 'game_win' : 'game_lose', coins })); touch(p); // told
  }
  function cup(p, n) {
    const g = game(p);                                                             // her cups
    if (g.kind !== 'cups') no('There are no cups here. "turn 3" turns a card.');
    if (!(n >= 1 && n <= D.CUPS)) no(`Choose a cup, 1 to ${D.CUPS}.`);             // which?
    if (n - 1 !== g.prize) tell(p, 'info', `Empty. It was under cup ${g.prize + 1}.`); // honest
    gameWon(p, n - 1 === g.prize, n - 1 === g.prize ? 2.5 : 0.3);                  // the website's prizes
  }
  function cards(p, g, shown = []) {
    const up = new Set([...g.found, ...shown, ...(g.open === null ? [] : [g.open])]); // face up
    for (let r = 0; r < g.deck.length; r += 4) tell(p, 'raw', `  ${g.deck.slice(r, r + 4).map((c, i) => `${r + i + 1}:${up.has(r + i) ? c : '???'}`.padEnd(8)).join('')}`); // two rows of four
    tell(p, 'help', `Find the pairs: "turn 3". ${D.FLIPS - g.flips} turns left.`);
  }
  function turn(p, n) {
    const g = game(p);                                                             // her cards
    if (g.kind !== 'match') no('There are no cards here. "cup 2" lifts a cup.');
    const i = n - 1;                                                               // which
    if (!(i >= 0 && i < g.deck.length) || g.found.includes(i) || i === g.open) no("Choose a card that's face down."); // not that one
    g.flips += 1;                                                                  // one turn
    let shown = [];                                                                // a pair that turns back
    if (g.open === null) g.open = i;                                               // the first
    else {
      shown = [g.open, i];                                                         // the second
      const pair = g.deck[g.open] === g.deck[i];                                   // a pair?
      if (pair) g.found.push(g.open, i);                                           // stays
      g.open = null; tell(p, pair ? 'good' : 'info', pair ? T.FACTS.match_pair : T.FACTS.match_miss); // told
    }
    g.shown = shown; if (!menu.has(p)) cards(p, g, shown);                         // the window shows the cards itself
    if (g.found.length === g.deck.length || g.flips >= D.FLIPS) { const pairs = g.found.length / 2; gameWon(p, pairs === D.PAIRS, 0.3 + 0.7 * pairs); } // over
  }

  /** A potion between fights. */
  function potion(p) {
    withPet(p, (pet) => {
      const full = B.stats(pet).hp;                                                // her whole bar
      if (p.trip.hp >= full) no('Lumi is already at full health.');                // no need
      if (p.trip.satchel.potions > 0) p.trip.satchel.potions -= 1; else if (pet.potions > 0) pet.potions -= 1; else no('Lumi has no potions with her.'); // a found one first
      p.trip.hp = Math.min(full, p.trip.hp + Math.max(1, Math.trunc(full * B.POTION_MEND))); // half back
    });
    tell(p, 'good', story(p, { scenario: 'potion' })); touch(p);
  }

  function descend(p) {
    if (roomOf(p).kind !== 'stairs') no('There are no stairs here. "map" shows them as > once you have seen them.'); // not here
    withPet(p, () => { p.trip.depth = p.floor.depth + 1; });                       // one deeper
    arrive(p, 'descend');
  }

  // ------------------------------------------------------------------------------ looking around

  const places = (pet) => D.CATALOG.environments.map((env) => ({ ...env, open: pet.level >= env.opens, people: [...players.values()].filter((p) => p.trip && p.trip.env === env.id).length })); // every place

  function look(p) {
    if (p.floor) {
      if (seatOf(p) >= 0) { bars(p); return; }                                     // in a fight: how it stands
      const own = mine(p); own.looks += 1;                                         // a new detail every time
      tell(p, 'title', `${D._ENVS[p.floor.env].name}, floor ${p.floor.depth}`);
      tell(p, 'story', story(p, { scenario: 'look', n: own.looks })); surroundings(p); // the room
      if (p.facing) puzzle(p);                                                     // and the door
      const room = roomOf(p);
      if (room.kind === 'game' && left(p, p.at)) { const g = game(p); if (menu.has(p)) tell(p, 'help', 'A little game: walk onto the ?.'); else if (g.kind === 'match') cards(p, g); else tell(p, 'help', 'Three cups, one prize: "cup 2".'); } // the game
      const more = extras.words(p); if (more) tell(p, 'info', `There is more: ${more}.`); // and the little things
      return;
    }
    tell(p, 'title', 'The Tavern in Lumi Town');                                   // home of all adventures
    tell(p, 'story', 'Warm lamps, wooden mugs of honey milk, and a wall full of maps. Lumis of every colour trade tall tales by the fire.');
    surroundings(p); tell(p, 'help', '"go" shows where adventures wait. "help" explains the rest.');
  }

  function bars(p) {
    const { fight } = roomOf(p);                                                   // the fight
    for (const l of [...fight.lumis.filter((x) => !x.gone), ...fight.foes]) tell(p, 'raw', `  ${text.bar(l.hp, l.hpMax)} ${String(Math.max(0, l.hp)).padStart(4)}/${l.hpMax}  ${text.ascii(l.name)} (level ${l.level})`); // everybody
  }

  function showMap(p) {
    if (!p.floor) no('Out in the dungeon there will be a map. "go" shows where to.');
    const people = {};                                                             // where friends are
    for (const o of crowd(p.floor)) if (o !== p) people[o.at] = 1;
    for (const line of text.map(p.floor.rooms, mine(p).seen, p.at, (k) => left(p, k), people)) tell(p, 'raw', `  ${line}`); // the drawing
    tell(p, 'help', '@ you  & a friend  ! creature  $ find  ? game  # vault  > stairs  < way home  ~ unknown');
  }

  function showPlaces(p) {
    const pet = peek(p);                                                           // her level
    tell(p, 'title', 'Where to?');
    for (const [i, e] of places(pet).entries()) tell(p, e.open ? 'info' : 'help', `${i + 1}. ${e.name} (${e.open ? FAMILIES[e.family] : `from level ${e.opens}`})${e.people ? ` - ${e.people} there now` : ''}`); // one line each
    tell(p, 'help', '"go 1" or "go shrine" sets out. Everybody in a place walks the same floors.');
  }

  function who(p) {
    tell(p, 'title', 'Who is here');
    for (const o of players.values()) if (o.send) tell(p, 'info', `${o.name}: level ${peek(o).level}, ${o.trip ? `${D._ENVS[o.trip.env].name}, floor ${o.trip.depth}` : 'in the tavern'}${o.uid ? '' : ' (trial Lumi)'}`); // everybody
  }

  // ------------------------------------------------------------------------------ talk

  function talk(p, words, list, make) {
    if (p.silent) no('Guests can listen, but not talk. Become a subscriber: hang up and sign in as "new".'); // Doll's rule
    const line = text.ascii(words, LONGEST);                                       // plain and short
    if (!line) no('Say what?');
    p.said = p.said.filter((t) => now() - t < TALK[1]);                            // the last ten seconds
    if (p.said.length >= TALK[0]) no('Slow down a little, please.');               // a flood
    p.said.push(now());
    for (const o of list) if (o === p || !o.ignore.has(p.key)) tell(o, 'chat', make(line, o)); // not to who ignores them
  }
  const online = () => [...players.values()].filter((o) => o.send);                // everybody with a line
  function named(word) { const w = String(word || '').toLowerCase(); return w && (online().find((o) => o.name.toLowerCase() === w) || online().find((o) => o.name.toLowerCase().startsWith(w))); } // by name or its beginning

  // ------------------------------------------------------------------------------ commands

  const SIGNS = '@ Lumis  A-Z creatures  $ finds  % a key  ? a game  + locked  > down  < home  c coins  & a pouch  u a pot  f a spring  ^ a trap  ! somebody'; // the map's signs
  const HELP = [
    ['arrows', 'walk; walk against things to use them, and against creatures to fight'], ['signs', SIGNS], ['book', 'her skills, stats, moves and mods (or press Tab)'],
    ['north east south west', 'walk (n e s w)'], ['look, map', 'where you are'], ['take', 'pick up what lies here'], ['search', 'the little things in a room: pots, pouches, people'], ['down', 'the stairs, deeper and harder'],
    ['home', 'walk out with the satchel, at the way in'], ['give up', 'straight home, without it'], ['potion', 'half her health back'],
    ['1 to 9', 'the choices at the bottom'], ['attack, magic', 'in a fight: pounce, or her spells; "hit 2 b" is move 2 at creature B, "cast ember" goes by name; also: defend, run'], ['ether, xattack, xdefend, xspeed', 'fight items'],
    ['go', 'places to explore, from the tavern'], ['shop, buy, drink', 'the tavern\'s Outfitters'], ['me, skills, moves, mods, stats', 'your Lumi'],
    ['atm, deposit 50, withdraw 50', 'her satchel and the bank, in the tavern. If she faints in a dungeon, the satchel is lost'], ['locker, store 3 tea, fetch 3 tea', 'street goods can stay in the tavern'],
    ['say, shout, tell Name', 'talk: here, everywhere, to one'], ['emote waves', 'do something'], ['who, ignore Name', 'the others'], ['quit', 'back to the BBS; she waits two hours'],
  ];

  const inFight = (p) => seatOf(p) >= 0;                                           // fighting right now
  const out = (p) => { if (!p.trip) no('Your Lumi is in the tavern. "go" shows where adventures wait.'); }; // needs a trip
  const calm = (p) => { if (inFight(p)) no('Not in the middle of a fight!'); };    // needs peace
  const walkTo = (way) => (p) => { out(p); calm(p); walk(p, way); };               // the four ways
  const item = (id) => (p) => { if (!inFight(p)) no('That one is for fights.'); fightTurn(p, id); }; // the X items
  const numbers = (rest) => rest.split(/[\s,]+/u).filter(Boolean).map(Number);     // "1 2 3"

  /** For players with a map, "me", "skills", "stats", "moves" and "mods" open the book; in a fight, and for everybody else, they are lists in words. */
  function pages(words) {
    const opens = (name, page) => (p, rest, raw) => {
      const tree = page === 'skills' && rest ? desk.pick(book.TREES, rest) : null; // "skills monk"
      if (!p.view || !p.view.book || inFight(p) || (rest && !tree)) words[name](p, rest, raw); else book.open(api, p, page, tree);
    };
    const windows = (name) => (p, rest, raw) => { if (!menu.has(p) || (rest && !(name === 'shop' && rest.startsWith('mod')))) { words[name](p, rest, raw); return; } if (p.trip) words[name](p, rest, raw); else { menu.open(api, p, 'shop'); if (rest) menu.open(api, p, 'mods', null, true); } }; // the counter
    return { ...words, shop: windows('shop'), me: opens('me', 'stats'), skills: opens('skills', 'skills'), stats: opens('stats', 'stats'), moves: opens('moves', 'moves'), mods: opens('mods', 'mods') };
  }
  /** What the book does for her goes through the same commands as typing; a menu they would open stays shut. */
  function bookRuns(p, cmd, rest) { COMMANDS[cmd](p, rest, rest); p.menu = null; }
  /** What a window does: a line, as if it was typed. */
  function run(p, line) { const [name, rest, raw] = parse(line); COMMANDS[name](p, rest, raw); p.menu = null; }
  /** Puts words into the line they type on; they finish it themselves. */
  function type(p, words) { p.win = []; p.send({ t: 'type', x: words }); }
  const READING = new Set(['walk', 'use', 'close', 'esc', 'item', 'book', 'say', 'tell', 'shout', 'emote']); // these leave the book and the windows open
  const COMMANDS = {
    walk: (p, rest) => steps(p, rest.replace(/[^nesw]/gu, '')), use, close: (p) => { if (menu.top(api, p)) menu.back(api, p); else book.close(api, p); }, // the arrows, Enter, and "Back" of a menu
    esc: (p) => { if (menu.top(api, p)) menu.back(api, p); else if (p.book) book.close(api, p); else if (menu.has(p)) menu.open(api, p, 'main'); }, // back, or the menu
    item: (p, rest) => { if (menu.has(p)) menu.pick(api, p, Number(rest)); else no('That isn\'t a choice here.'); }, // a number or a click in a window
    book: (p, rest) => { if (!inFight(p)) p.win = []; if (!p.book) { if (p.view && p.view.book) { calm(p); book.open(api, p, 'stats'); } else COMMANDS.me(p, '', ''); return; } book.word(api, p, rest, (cmd, more) => bookRuns(p, cmd, more)); }, // the numbers of the book
    rune: (p, rest) => { out(p); lockAt(p, 'runes'); const own = mine(p); const rune = D.RUNES.find((x) => x === rest); if (!rune) no(`Runes: ${D.RUNES.join(', ')}.`); own.runes.push(rune); if (own.runes.length >= D.RUNE_SLOTS) guess(p, own.runes); }, // one after the other
    look: (p) => look(p), map: showMap, who: (p) => { if (menu.has(p) && !inFight(p)) menu.open(api, p, 'who'); else who(p); }, help: (p) => { if (menu.has(p) && !inFight(p)) { menu.open(api, p, 'help'); return; } tell(p, 'title', 'What you can type'); for (const [a, b] of HELP) tell(p, 'info', `${a}: ${b}`); },
    north: walkTo('n'), east: walkTo('e'), south: walkTo('s'), west: walkTo('w'),
    go: (p, rest) => {
      if (WAYS[rest]) { out(p); calm(p); walk(p, WAYS[rest]); return; }            // "go north"
      if (p.trip) no('Your Lumi is out exploring already. "home" at the way in, then choose again.');
      if (/^page \d$/u.test(rest)) { p.menu = `go ${rest.slice(5)}`; return; }      // more of them
      if (!rest && menu.has(p)) { menu.open(api, p, 'places'); return; }           // a window
      if (!rest) { showPlaces(p); p.menu = 'go 0'; return; }                       // and the numbers choose one
      const env = D.CATALOG.environments[Number(rest) - 1] || D.CATALOG.environments.find((e) => e.name.toLowerCase().includes(rest)); // number or name
      if (!env) no('No such place. "go" shows them all.');
      setOut(p, env.id);
    },
    take: (p) => { out(p); calm(p); take(p); },
    down: (p) => { out(p); calm(p); descend(p); },
    search: (p) => { out(p); calm(p); extras.search(p); },
    deal: (p, rest) => { out(p); calm(p); extras.deal(p, Number(rest)); },          // a choice at somebody in a room
    atm: (p) => { atHome(p); if (menu.has(p)) { menu.open(api, p, 'atm'); return; } tell(p, 'info', `The bank holds ${sgc.balance(p.uid)} SGC, her satchel ${carried(p)}. "deposit all", "deposit 50", "withdraw 50".`); },
    deposit: (p, rest) => inTavern(p, 'deposit', { n: amount(rest, carried(p)) }), withdraw: (p, rest) => inTavern(p, 'withdraw', { n: amount(rest, p.uid ? sgc.balance(p.uid) : 0) }),
    locker: (p) => { atHome(p); if (menu.has(p)) { menu.open(api, p, 'locker'); return; } const has = streets.pocket(p.uid); const say = (pile) => text.list(Object.entries(pile).map(([g, n]) => `${n} ${goodName(g)}`)) || 'nothing'; tell(p, 'info', `In her locker: ${say(has.locker)}. In her coat: ${say(has.bag)}. "store 3 tea", "fetch tea".`); },
    store: (p, rest) => { atHome(p); const [good, n] = wares(rest, streets.pocket(p.uid).bag, 'In her coat'); inTavern(p, 'stash', { good, n }); }, fetch: (p, rest) => { atHome(p); const [good, n] = wares(rest, streets.pocket(p.uid).locker, 'In her locker'); inTavern(p, 'fetch', { good, n }); },
    home: (p) => { out(p); calm(p); bringHome(p); },
    'give up': (p) => { out(p); calm(p); giveUp(p); },
    back: (p) => { out(p); if (!p.facing) no("You aren't standing at a door."); p.facing = null; mine(p).runes = []; tell(p, 'info', 'You step back from the door.'); surroundings(p); },
    unlock: (p) => { out(p); lockAt(p, 'key'); const own = mine(p); if (own.keys < 1) no("You need a key for this door. There's one somewhere on this floor."); own.keys -= 1; open(p); },
    push: (p, rest) => { out(p); push(p, rest.replace(/\s+/gu, '')); },
    press: (p, rest) => { out(p); press(p, numbers(rest)); },
    runes: (p, rest) => { out(p); guess(p, rest.split(/[\s,]+/u).filter(Boolean)); },
    restart: (p) => { out(p); if (!p.facing) no('There is nothing to start over.'); Object.assign(mine(p), { moves: '', presses: [], runes: [] }); puzzle(p); },
    cup: (p, rest) => { out(p); cup(p, Number(rest)); }, turn: (p, rest) => { out(p); turn(p, Number(rest)); },
    attacks: strikes('attacks'), magic: strikes('magic'),                            // the two lists of a fight
    hit: (p, rest) => {
      if (!inFight(p)) no('Nobody to hit here. Good.');
      const { moves } = roomOf(p).fight.lumis[seatOf(p)]; let m = /^(\d{1,2})?\s*([a-c])?$/u.exec(rest); // which move, at whom
      if (!m) { const [, name, whom] = /^(.+?)(?:\s+([a-c]))?$/u.exec(rest); const i = moves.findIndex((x) => x.name.toLowerCase().startsWith(name)); if (i < 0) no('"hit" pounces, "hit 2" uses move 2, "hit 2 b" at creature B, "cast ember" goes by name.'); m = [rest, i + 1, whom]; } // by name
      const n = Number(m[1] || 1) - 1; fightTurn(p, `move${n}`, m[2] ? 'abc'.indexOf(m[2]) : null);
      if (!menu.has(p) && inFight(p)) keep = moves[n].magic ? 'magic' : 'attacks'; // the same list again for the next turn
    },
    aim: (p) => { if (!inFight(p)) no('Nobody to aim at.'); const { foes } = roomOf(p).fight; do p.aim = (p.aim + 1) % foes.length; while (foes[p.aim].hp <= 0); tell(p, 'info', `You aim at ${foes[p.aim].name}.`); touch(p); }, // the next one standing
    defend: (p) => { if (!inFight(p)) no('Nobody is attacking you.'); fightTurn(p, 'defend'); }, run: (p) => { if (!inFight(p)) no('Nobody is chasing you.'); fightTurn(p, 'run'); },
    potion: (p) => { if (!p.trip) { desk.drink(api, p); return; } if (inFight(p)) fightTurn(p, 'potion'); else potion(p); },
    ether: item('ether'), xattack: item('x-attack'), xdefend: item('x-defend'), xspeed: item('x-speed'),
    say: (p, rest, raw) => talk(p, raw, [p, ...near(p)], (l, o) => (o === p ? `You say: ${l}` : `${p.name} says: ${l}`)),
    shout: (p, rest, raw) => talk(p, raw, online(), (l) => `${p.name} shouts: ${l}`),
    emote: (p, rest, raw) => talk(p, raw, [p, ...near(p)], (l) => `* ${p.name} ${l}`),
    tell: (p, rest, raw) => {
      const o = online().filter((x) => raw.toLowerCase().startsWith(`${x.name.toLowerCase()} `)).sort((a, b) => b.name.length - a.name.length)[0] || named(raw.split(' ')[0]); // names may have spaces
      if (!o || o === p) no('Tell whom? "who" shows everybody.');
      const words = raw.toLowerCase().startsWith(`${o.name.toLowerCase()} `) ? raw.slice(o.name.length + 1) : raw.split(' ').slice(1).join(' '); // the rest
      talk(p, words, [p, o], (l, x) => (x === p ? `You tell ${o.name}: ${l}` : `${p.name} tells you: ${l}`));
    },
    ignore: (p, rest) => { const o = named(rest); if (!o || o === p) no('Ignore whom? "who" shows everybody.'); const on = !p.ignore.has(o.key); if (on) p.ignore.add(o.key); else p.ignore.delete(o.key); tell(p, 'info', on ? `You don't hear ${o.name} any more. "ignore ${o.name}" again undoes it.` : `You hear ${o.name} again.`); },
    city: (p) => {                                                                 // the tavern's street door: Lumi City, on the page or on the BBS
      if (p.trip) no('First out of the dungeon: "home".'); if (!p.uid) no('Lumi City is for club members with a linked Discord account (You > Discord).');
      p.quit = true; tell(p, 'info', 'Out of the door, into the lights of Lumi City!'); if (p.send) p.send({ t: 'bye', to: 'city' });
    },
    quit: (p) => { p.quit = true; tell(p, 'info', p.trip ? 'Your Lumi waits for you where she is, for two hours. After that she goes home without her satchel.' : 'See you soon!'); if (p.send) p.send({ t: 'bye' }); },
    ...pages(desk.commands(() => api, { calm, no })),                                     // me, skills, learn, moves, equip, mods, fit, stats, raise, auto, shop, buy, drink ...
  };
  const SHORT = { n: 'north', e: 'east', s: 'south', w: 'west', l: 'look', m: 'map', '?': 'help', get: 'take', open: 'take', d: 'down', descend: 'down', leave: 'home', flee: 'run', attack: 'hit', cast: 'hit', heal: 'potion', "'": 'say', '"': 'say', yell: 'shout', whisper: 'tell', act: 'emote', status: 'me', exit: 'quit', bye: 'quit', giveup: 'give up', score: 'me', inventory: 'me', i: 'me', stairs: 'down', mana: 'ether' }; // other words for the same

  /** Shows one of her two lists of moves (players with a map have a window for it). */
  function strikes(which) { return (p) => { if (!inFight(p)) no('Nobody is attacking you.'); if (!menu.has(p)) { if (which === 'magic' && !roomOf(p).fight.lumis[seatOf(p)].moves.some((m) => m.magic)) no('She has no magic with her. "moves" shows what she could take along.'); keep = which; } else menu.open(api, p, 'strikes', which === 'magic' ? 'magic' : 'attack', true); }; }
  let keep = null;                                                                 // the list to leave open after this command

  /** Splits what was typed: [command, rest in small letters, rest as typed]. */
  function parse(line) {
    let t = String(line).replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, 300); // one line
    if (/^['"]/u.test(t)) t = `say ${t.slice(1)}`;                                 // 'hello
    if (/^give\s+up\b/iu.test(t)) return ['give up', '', ''];                      // two words
    const [, word, rest] = /^(\S+)\s*(.*)$/u.exec(t) || ['', '', ''];              // the first word
    const w = word.toLowerCase();
    const name = SHORT[w] || w;
    return [Object.hasOwn(COMMANDS, name) ? name : Object.keys(COMMANDS).find((c) => w.length >= 3 && c.startsWith(w)) || null, rest.toLowerCase().trim(), rest.trim()]; // whole, short, or its beginning
  }

  /**
   * What a player typed. Never throws: a "no" is told, a bug is logged.
   * pick = the words that stood at the number they pressed: if the choices changed meanwhile, nothing happens by mistake.
   */
  function input(p, line, pick = null) {
    if (players.get(p.key) !== p || !p.send) return;                               // not here any more
    const typed = String(line || '').trim();
    const choice = /^\d{1,2}$/u.test(typed) ? p.choices[Number(typed) - 1] : null;      // a number: a choice at the bottom
    const [name, rest, raw] = parse(choice ? choice[0] : typed);
    try {
      if (pick !== null && (!choice || choice[1] !== pick)) no('Too late, something changed. Look at the choices again.'); // a late key
      if (name !== 'close' && typed) p.menu = null;                                // a new thought ends a menu; commands open theirs again
      if (name === 'close') p.menu = null;
      if (typed && name && !READING.has(name)) p.win = [];                         // she does something else: the windows go
      if (typed && name && p.book && !READING.has(name)) book.close(api, p);         // she does something else
      if (!typed) use(p);                                                          // Enter alone
      else if (!name) no(p.silent || /^\d+$/u.test(typed) ? 'That isn\'t a choice here. "help" shows what you can type.' : `"${text.ascii(typed.split(/\s/u)[0], 20)}"? "help" shows what you can type. To talk: say hello`); // unknown
      else { keep = null; COMMANDS[name](p, rest, raw); if (keep) p.menu = keep; }
    } catch (error) {
      if (error instanceof LumiError) tell(p, 'bad', error.message);               // refused, in words
      else { logger.error(`Lumi MUD: "${name}" failed: ${error.stack || error.message}`); tell(p, 'bad', 'Something went wrong. Please try again.'); } // a bug
    }
    touch(p); flush();                                                             // status lines
  }

  // ------------------------------------------------------------------------------ the status line and the choices

  /** Up to nine numbered choices for where p is now: [[what it types, what it says], ...] */
  function choices(p) {
    if (menu.has(p)) return (menu.labels(api, p) || []).map((words, i) => [`item ${i + 1}`, words]); // the open window
    const list = [];                                                               // the choices
    const add = (cmd, words) => { if (list.length < 9) list.push([cmd, text.ascii(words, 28)]); };
    const [listed, extra] = p.menu ? p.menu.split(' ') : [];                         // an open menu?
    if (listed === 'go' && !p.trip) {
      const open = D.CATALOG.environments.map((e, i) => [i + 1, e]).filter(([, e]) => peek(p).level >= e.opens); const page = Number(extra); // where she may go
      for (const [n, e] of open.slice(page * 7, page * 7 + 7)) add(`go ${n}`, e.name);
      if (open.length > 7) add(`go page ${(page + 1) * 7 < open.length ? page + 1 : 0}`, 'More'); add('close', 'Back'); return list;
    }
    if (['attacks', 'magic'].includes(listed) && inFight(p)) { roomOf(p).fight.lumis[seatOf(p)].moves.forEach((m, i) => { if (Boolean(m.magic) === (listed === 'magic') && list.length < 8) add(`hit ${i + 1}`, m.mp ? `${m.name} (${m.mp} MP)` : m.name); }); add('close', 'Back'); return list; } // her attacks, or her magic
    if (listed === 'deal') { const x = extras.partner(p); if (x && !inFight(p)) { extras.offer(p, x).items.forEach((item, i) => add(`deal ${i + 1}`, item.label)); add('close', 'Back'); return list; } } // somebody in the room
    else if (listed && !['attacks', 'magic'].includes(listed)) { for (const [cmd, words] of desk.menu(api, p, listed, extra)) add(cmd, words); add('close', 'Back'); return list; } // the shop, the skills
    if (!p.floor) { add('go', 'Explore'); add('city', 'Lumi City'); add('me', 'My Lumi'); add('skills', 'Skills'); add('shop', 'Shop'); if (p.uid) add('atm', 'ATM'); add('who', 'Who is here'); add('help', 'Help'); add('quit', 'Leave'); return list; } // the tavern
    const room = roomOf(p);
    if (inFight(p)) {
      const lumi = room.fight.lumis[seatOf(p)];                                    // her moves
      add('attacks', 'Attack'); if (lumi.moves.some((m) => m.magic)) add('magic', 'Magic'); // each opens its list
      add('defend', 'Defend'); add('run', 'Run'); add('potion', 'Potion');
      if (room.fight.foes.filter((f) => f.hp > 0).length > 1) add('aim', 'Aim');   // more than one creature
      add('look', 'Look'); return list;
    }
    if (p.facing) {
      const { kind } = p.floor.rooms[p.facing].lock;                               // the door
      if (p.view && kind === 'runes') for (const rune of D.RUNES) add(`rune ${rune}`, rune); // one after the other
      if (kind === 'key') add('unlock', 'Unlock'); else add('restart', 'Start over');
      add('back', 'Step back'); add('look', 'Look'); return list;
    }
    if (p.view) {                                                                  // on the map the arrows do the walking
      if (onSpot(p) && room.kind === 'game' && left(p, p.at)) { const g = game(p); if (g.kind === 'cups') for (let i = 1; i <= D.CUPS; i += 1) add(`cup ${i}`, `Cup ${i}`); else { g.deck.forEach((c, i) => add(`turn ${i + 1}`, `Card ${i + 1}`)); return list; } }
      if (onSpot(p) && room.kind === 'stairs') add('down', 'Go down'); if (onSpot(p) && room.kind === 'start') add('home', 'Go home');
      add('look', 'Look'); add('potion', 'Potion'); add('me', 'My Lumi'); add('map', 'Overview'); add('help', 'Help'); return list;
    }
    if (left(p, p.at)) { if (room.kind === 'game') { if (room.game.kind === 'cups') for (let i = 1; i <= D.CUPS; i += 1) add(`cup ${i}`, `Cup ${i}`); } else add('take', 'Take'); } // what's here
    if (extras.things(p).some((x) => x.kind !== 'trap')) add('search', 'Search');  // and the little things
    for (const way of ways(room)) add(text.WAY_WORDS[way], text.WAY_WORDS[way][0].toUpperCase() + text.WAY_WORDS[way].slice(1)); // the ways
    if (room.kind === 'stairs') add('down', 'Down'); if (room.kind === 'start') add('home', 'Home');
    add('map', 'Map'); add('look', 'Look');
    return list;
  }

  /** Her satchel in words: "40 SGC; found 12 SGC, 3 Gap Juice". Her own coins, then what this trip brought. */
  function bagWords(p) {
    const own = carried(p); const s = p.trip && p.trip.satchel;
    const found = s ? [...(s.coins ? [T._item({ coins: s.coins }, null, null)] : []), ...Object.entries(s.goods || {}).map(([g, n]) => `${n} ${goodName(g)}`)] : [];
    return [own ? `${own} SGC` : '', found.length ? `found ${found.join(', ')}` : ''].filter(Boolean).join('; ');
  }
  /** Everything the BBS shows around the story. */
  function state(p) {
    const pet = peek(p);                                                           // her
    const full = B.stats(pet);                                                     // her numbers
    const seat = seatOf(p);
    const fight = seat >= 0 ? roomOf(p).fight : null;
    const lumi = fight && fight.lumis[seat];
    p.choices = choices(p);                                                        // what a number means now
    return {
      t: 'state', place: p.floor ? `${D._ENVS[p.floor.env].name} ${p.floor.depth}` : 'Tavern', level: pet.level, trial: !p.uid, // where and who
      hp: lumi ? Math.max(0, lumi.hp) : p.trip ? p.trip.hp : B.health(pet), hpMax: lumi ? lumi.hpMax : full.hp, mp: lumi ? lumi.mp : p.trip ? p.trip.mp : full.mp, mpMax: lumi ? lumi.mpMax : full.mp, // bars
      sgc: p.uid ? sgc.balance(p.uid) : 0, bag: bagWords(p), finds: p.trip ? p.trip.satchel.trophies.length + p.trip.satchel.mods.length : 0, // money
      potions: pet.potions + (p.trip ? p.trip.satchel.potions : 0), here: near(p).length, // pocket, company
      turn: fight && fight.at === seat ? Math.max(0, Math.ceil((fight.until - now()) / 1000)) : 0, // seconds to choose, 0 = not her turn
      foes: fight ? fight.foes.map((f) => ({ name: text.ascii(f.name, 24), hp: Math.max(0, f.hp), max: f.hpMax })) : [], // the creatures
      choices: p.choices.map((c) => c[1]),                                         // the words; the number is enough to choose
      ...(menu.has(p) ? { keys: menu.keys(api, p) } : {}),                         // windows: the choices stand in the picture, and this under it
    };
  }
  function flush() {                                                               // send what changed
    for (const p of players.values()) {
      if (!p.send || !p.view || !(dirty.has(p) || stirred.has(p.floor))) continue; // nothing moved where they are
      if (p.view.scene) {                                                          // a browser: data instead of characters
        try {
          const ground = scene.floorOf(api, p); const now_ = JSON.stringify(ground); if (now_ !== p.ground) { p.ground = now_; p.send(ground); } // seldom changes, so it goes on its own
          const s = scene.sceneOf(api, p); const seen = JSON.stringify(s); if (seen !== p.drawn) { p.drawn = seen; p.send(s); }
        } catch (error) { logger.error(`Lumi MUD: a scene broke: ${error.stack || error.message}`); } // she keeps the last picture; the others, and the bot, go on
        continue;
      }
      const v = view(p); const sign = JSON.stringify(v);
      if (sign !== p.drawn) { p.drawn = sign; p.send(v); }                         // only a new picture
    }
    stirred.clear();
    for (const p of [...dirty]) if (p.send && players.get(p.key) === p) p.send(state(p));
    dirty.clear();
  }

  // ------------------------------------------------------------------------------ coming and going

  /**
   * Somebody opens the game. who = { key (unique), uid (Discord id or null), name, guest, silent }.
   * Already here (a second window, or back after a dropped line)? Then the old line ends and she stays where she is.
   */
  function connect({ key, uid = null, name, guest = false, silent = false, view: size = null }, send) {
    let p = players.get(key);
    if (p) {
      if (p.send) { tell(p, 'bad', 'You opened the dungeon somewhere else. This window closes.'); p.send({ t: 'bye' }); } // one at a time
      Object.assign(p, { send, silent, guest, view: size, cam: null, drawn: '', ground: '', book: null, win: [], quit: false, goneAt: 0 });           // the same Lumi, a new line
    } else {
      p = { key, uid, name: text.ascii(name, 25) || 'Somebody', guest, silent, send, pet: null, trip: null, floor: null, at: null, prev: null, facing: null, aim: 0, ignore: new Set(), said: [], choices: [], sure: 0, goneAt: 0, quit: false, view: size, cam: null, drawn: '', ground: '', x: 0, y: 0, menu: null, book: null, win: [] }; // new here
      if (uid) p.trip = trips.get(uid, now()); else p.pet = { ...save.fresh(now()), potions: 2 }; // out already? / a trial Lumi with two potions
      players.set(key, p);
    }
    tell(p, 'title', `Welcome to Lumi-Dungeons, ${p.name}!`);
    if (p.uid) withPet(p, (pet) => { if (p.trip) p.trip.away = 0; tell(p, 'info', `${pet.name || 'Lumi'} is happy to see you.`); }); // caught up, and the trip isn't "away" any more
    else tell(p, 'info', p.guest ? 'You play a trial Lumi. She is gone when you leave.' : 'You play a trial Lumi. Link Discord (You > Discord) and your own Lumi from Lumi-Town plays, with everything she finds.'); // honest
    if (p.floor) { tell(p, 'info', 'Your Lumi is where you left her.'); all(near(p), 'info', `${label(p)} looks up again.`); if (!p.view) look(p); } // still there
    else if (p.trip) { tell(p, 'info', 'Your Lumi is still out exploring, her satchel in her paw.'); arrive(p, 'again'); } // a trip from before
    else { arriveTavern(p, `${p.name} comes in.`); if (p.view) tell(p, 'help', p.view.scene ? 'The arrows walk. Two doors at the bottom: ADVENTURE leads to the dungeons, BACK TO CITY out to Lumi City.' : 'You are the pink @. The arrows walk. Through the DOOR adventures wait, and CITY leads out to Lumi City.'); else look(p); } // the tavern
    touch(p); flush();
    return p;
  }

  /** A line ends. `send` must be the one from connect(), so that an old window can't throw out a new one. */
  function disconnect(p, send = p.send) {
    if (p.send !== send || players.get(p.key) !== p) return;                       // replaced meanwhile
    p.send = null; p.goneAt = now();                                               // nobody listens
    if (p.trip) {
      p.trip.away = now(); if (p.uid) tx(() => trips.put(p.uid, p.trip, now()));   // the two hours start
      all(near(p), 'info', `${label(p)} stares into space.`);                      // still there
      const room = roomOf(p); if (room.fight && room.fight.at === seatOf(p)) clock(room); // her turn passes quickly now
      if (!inFight(p) && p.quit) vanish(p);                                        // left on purpose: no need to keep the place
    } else vanish(p);
    flush();
  }
  function vanish(p) { depart(p, p.trip ? `${label(p)} curls up somewhere safe.` : `${p.name} leaves.`); players.delete(p.key); } // gone from the world

  /** Once a second: turns that ran out, creatures that come back, dropped lines, forgotten trips. */
  function tick() {
    const t = now();
    for (const floor of [...floors.values(), ...old]) {
      if (!crowd(floor).length) { if (t - floor.empty > EMPTY_MS) { if (floors.get(floor.key) === floor) floors.delete(floor.key); old.delete(floor); } continue; } // nobody there: forget it
      for (const [k, room] of Object.entries(floor.rooms)) {
        const { fight } = room;
        try {
          if (fight && t >= fight.until && fight.at !== null) {                    // too slow
            const lumi = fight.lumis[fight.at]; const p = players.get(lumi.user);
            tell(p, 'bad', 'Time is up: she defends.'); B.teamAct(fight, fight.at, 'defend', rng); clock(room); toldFight(floor, k); // Doll's rule
          } else if (!fight && room.kind === 'enemy' && room.done && t >= room.again && !crowd(floor).some((p) => p.at === k)) { // rested, and nobody in the room
            room.done = false; room.enemy = D._enemy(D._ENVS[floor.env], floor.depth, rng); room.mob = floor.map.spot[k]; // somebody new moves in
          } else if (!fight && room.kind === 'enemy' && !room.done) prowl(floor, k, room); // it has seen somebody
        } catch (error) { logger.error(`Lumi MUD: a fight broke: ${error.stack || error.message}`); room.fight = null; room.done = true; room.again = t + RESPAWN_MS; touch(...crowd(floor)); } // never hang a floor
      }
      try { if (extras.tick(floor)) stirred.add(floor); } catch (error) { logger.error(`Lumi MUD: an event broke: ${error.stack || error.message}`); floor.next = t + RESPAWN_MS; } // moths, visitors, falling pots
    }
    for (const p of [...players.values()]) if (!p.send && t - p.goneAt > GONE_MS && !inFight(p)) vanish(p); // the line didn't come back
    if (t - swept > 60_000) { swept = t; sweep(t); }                               // once a minute
    flush();
  }

  /** A creature goes for the nearest Lumi in its room, and attacks when it's beside her. */
  function prowl(floor, k, room) {
    const [x, y] = room.mob; const far = (p) => Math.abs(p.x - x) + Math.abs(p.y - y); // steps between them
    const prey = crowd(floor).filter((p) => p.at === k && p.view && p.send && !p.facing && !p.book && !p.win.length).sort((a, b) => far(a) - far(b))[0];
    if (!prey) return;                                                             // nobody there: it dozes
    if (far(prey) > 1 && rng.randrange(4)) { room.mob = tiles.chase(floor.map, k, room.mob, [prey.x, prey.y]); stirred.add(floor); } // three steps in four seconds
    if (Math.abs(prey.x - room.mob[0]) + Math.abs(prey.y - room.mob[1]) <= 1) begin(prey, room); // caught
  }

  /** Trips nobody came back to: she goes home by herself, as hurt as she was, without the satchel. */
  function sweep(t) {
    for (const { uid, trip } of trips.forgotten(t)) {
      tx(() => { if (trip) { const pet = pets.load(uid, t, { seen: false }); B.hurt(pet, trip.hp); save.save(uid, pet); } trips.drop(uid); }); // home
    }
  }

  const api = { stuff, goods, give, goodName, ambush, show, all, near, label, crowd, rng, list: text.list, pocket: (p) => streets.pocket(p.uid), lockerRoom: streets.RULES.store.tavern, things: (p, k) => extras.things(p, k), offer: (p, x) => extras.offer(p, x), partner: (p) => extras.partner(p), foeIn, // extras.js, and the windows that belong to it
    mine, level, lamps, run, type, runInBook: bookRuns, roomOf, seatOf, onSpot, left, game, places, online, FAMILIES, purse: (p) => sgc.balance(p.uid), ask: (p, arg) => menu.ask(api, p, arg), window: (p, id, arg) => menu.open(api, p, id, arg, true), // menu.js and book.js
    stand, view, connect, disconnect, input, tick, state, players, floors, withPet, peek, tell, touch, no, now, MudError }; // desk.js uses withPet ... now; tests the rest
  const extras = createExtras(api); api.extras = extras;                            // what else is in the rooms
  return api;
}

module.exports = { createWorld, MudError, FIGHTERS, TURN_MS, GONE_TURN_MS, RESPAWN_MS, EMPTY_MS, OLD_MS, GONE_MS };
