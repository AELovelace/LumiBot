'use strict';

/**
 * Lumi-Dungeons for a browser: what a player sees, as data instead of characters. The page (public/lumi/dungeon-world)
 * draws it with Lumi-Town's own art. The world, its rules and its commands are the same as on the BBS; this file only
 * says where everything is, and never changes anything.
 *
 *   floorOf(world, p) -> { t: 'floor', no, land, w, h, rows, rooms, at, palette }   the ground she has seen; only sent when that changes
 *   sceneOf(world, p) -> { t: 'scene', no, me, folk, things, foe, fight, win, book, board }   everything that moves
 *
 * What she hasn't seen is never sent: rooms she hasn't entered are blank, and nobody's Discord id leaves the server.
 */

const D = require('../dungeon/lumidungeon');                                       // places, runes, the grid
const B = require('../dungeon/lumibattle');                                        // creatures
const save = require('../pet/save');                                               // what Lumis look like
const text = require('./text');                                                    // plain ASCII, crates
const tiles = require('./tiles');                                                  // the ground
const menu = require('./menu');                                                    // the windows
const book = require('./book');                                                    // skills and stats

const LOOK_MS = 30_000;                                                            // a new hat shows after this long
const numbers = new WeakMap(); let last = 0;                                       // player -> a number for the page (their key would give their Discord id away)
const looks = new WeakMap();                                                       // player -> { at, look }

/** This player's number: the same as long as they are here. */
function numberOf(p) { if (!numbers.has(p)) { last += 1; numbers.set(p, last); } return numbers.get(p); }

/** What their Lumi wears: { glow, outfit }. A trial Lumi is a plain one. */
function lookOf(world, p) {
  const kept = looks.get(p); if (kept && world.now() - kept.at < LOOK_MS) return kept.look; // asked a moment ago
  const { glow, outfit } = p.uid ? save.look(p.uid) : { glow: (p.pet && p.pet.glow) || 'rose', outfit: {} }; // hers
  looks.set(p, { at: world.now(), look: { glow, outfit } });
  return looks.get(p).look;
}

/** What is left in a room for p, as the art knows it: treasure, vault, key, cups, match, stairs, start or ''. */
function thingIn(world, p, k) {
  const room = p.floor.rooms[k];
  if (room.kind === 'stairs' || room.kind === 'start') return room.kind;
  if (room.kind === 'enemy' || !world.left(p, k)) return '';
  return room.kind === 'game' ? room.game.kind : room.kind;
}

/** The ground: every tile of the rooms she has seen. */
function floorOf(world, p) {
  if (!p.floor) return { t: 'floor', no: 0, land: 'tavern', w: tiles.TAVERN[0].length, h: tiles.TAVERN.length, rows: tiles.TAVERN, rooms: {}, at: null, palette: null };
  const { map, rooms, env, no, depth } = p.floor; const { seen } = world.mine(p); const known = {};
  for (const k of seen) {
    known[k] = { kind: rooms[k].kind, exits: rooms[k].exits, done: ['start', 'stairs', 'empty'].includes(rooms[k].kind) ? false : !world.left(p, k) }; // for the little map
    for (const way of rooms[k].exits) { const next = D._step(k, way); if (!seen.has(next) && !known[next]) known[next] = { kind: 'unknown', exits: [] }; } // a door she hasn't tried
  }
  const rows = map.grid.map((row, y) => row.map((c, x) => (seen.has(tiles.cellOf(x, y)) ? c : ' ')).join('').trimEnd()); // the rest stays dark
  return { t: 'floor', no, land: env, depth, w: map.w, h: map.h, rows, rooms: known, at: p.at, palette: D._ENVS[env].palette };
}

/** The puzzle she stands at, or null. */
function boardOf(world, p) {
  if (!p.facing) return null;
  const { lock } = p.floor.rooms[p.facing]; const own = world.mine(p);
  if (lock.kind === 'sokoban') return { kind: 'sokoban', rows: (text.crates(world.level(lock).rows, own.moves) || text.crates(world.level(lock).rows, '')).rows };
  if (lock.kind === 'lights') return { kind: 'lights', size: lock.size, lamps: world.lamps(lock, own), cursor: own.lamp };
  if (lock.kind === 'runes') return { kind: 'runes', slots: D.RUNE_SLOTS, tries: lock.tries.map((t) => ({ guess: t.guess, marks: t.marks })), guess: own.runes };
  return { kind: 'key', has: own.keys > 0 };
}

/** The open window: the same things as on the BBS, in the same order. A number (n) chooses, as there. */
function windowOf(world, p) {
  const t = menu.top(world, p); if (!t) return null;
  const [win, shows] = t; let n = 0;
  const items = shows.items.map((item, i) => { if (!item) return null; n += 1; return { n, label: text.ascii(item.label, 40), value: item.value || '', off: Boolean(item.off), lit: Boolean(item.lit), on: i === win.row, many: Number(item.most) > 1 }; });
  return { id: win.id, title: text.ascii(shows.title, 60), cols: shows.cols || 1, about: text.ascii(shows.items[win.row].about || '', 300), items };
}

/** The fight she is in: both sides, with what the art needs. */
function fightOf(world, p) {
  const seat = p.floor ? world.seatOf(p) : -1; if (seat < 0) return null;
  const { fight } = world.roomOf(p);
  return {
    aim: p.aim, foes: fight.foes.map((f, i) => ({ name: text.ascii(f.name, 24), body: fight.mimic && !i ? 'mimic' : f.body, colour: f.colour, hp: Math.max(0, f.hp), max: f.hpMax })),
    lumis: fight.lumis.map((l, i) => { const o = world.players.get(l.user); return { name: text.ascii(l.name, 32), look: o ? lookOf(world, o) : { glow: 'rose', outfit: {} }, hp: Math.max(0, l.hp), max: l.hpMax, me: i === seat, turn: fight.at === i }; }),
  };
}

/** Everything that moves, around her. */
function sceneOf(world, p) {
  const things = []; const own = p.floor ? world.mine(p) : null; let foe = null;
  if (p.floor) {
    const { rooms, map } = p.floor;
    for (const k of own.seen) {
      const kind = thingIn(world, p, k); if (kind) things.push({ kind, x: map.spot[k][0], y: map.spot[k][1] });
      for (const way of rooms[k].exits) { const next = rooms[D._step(k, way)]; if (next.lock && !next.open) { const [x, y] = tiles.doorstep(k, way); things.push({ kind: 'door', way, x: x + tiles.STEP[way][0], y: y + tiles.STEP[way][1] }); } } // locked: the first tile behind it
      for (const o of world.things(p, k)) things.push({ kind: o.kind, x: o.x, y: o.y, id: o.id, ...(o.mood ? { mood: o.mood } : {}) }); // pots, pouches, people (extras.js)
    }
    const here = world.roomOf(p);
    if (world.foeIn(here)) { const it = here.fight ? here.fight.foes[0] : B.teamFoe(here.enemy.id, 1, 1, 'fire'); foe = { name: text.ascii(it.name, 24), body: here.fight && here.fight.mimic ? 'mimic' : it.body, colour: it.colour, x: here.mob[0], y: here.mob[1], fighting: Boolean(here.fight) }; } // only in her own room, as on the BBS
  }
  const folk = [...world.players.values()].filter((o) => (p.floor ? o.floor === p.floor && own.seen.has(o.at) : !o.floor && o.send))
    .map((o) => ({ id: numberOf(o), name: o.name, x: o.x, y: o.y, look: lookOf(world, o), away: !o.send, busy: Boolean(o.book || o.win.length || o.facing) }));
  const v = p.book ? book.view(world, p) : null;                                   // the Lumi book is still drawn in characters
  return { t: 'scene', no: p.floor ? p.floor.no : 0, me: numberOf(p), folk, things, foe, fight: fightOf(world, p), win: windowOf(world, p), book: v && { rows: v.rows, ink: v.ink }, board: p.floor ? boardOf(world, p) : null };
}

module.exports = { floorOf, sceneOf, numberOf };
