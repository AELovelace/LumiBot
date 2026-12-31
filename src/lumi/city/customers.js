'use strict';

/**
 * Who buys on the streets (Doll, 2026-12-31: "instead of selling to the creepy hat man, we should have lumis that either tweak or
 * nod out"). A dealer only SELLS. The customers are Lumis standing about in each city, in two moods:
 *   tweak  can't stand still, talks too fast, wants the lively goods    nod  falls asleep standing, wants the mellow ones
 * Each has a favourite she pays best for, takes the other goods of her mood for less, and has only so many coins. After a few
 * minutes she wanders off and somebody else turns up elsewhere. Everybody shares the same customers: who comes first, sells.
 *
 * Who stands where follows from the world's secret number and the clock (luck), so nothing is stored but what each has spent:
 * lumi_streets_market, key "cust.<customer>". Numbers: "customers" in data/streets.json. streets.js makes this once, with its own helpers.
 */

const { getDb } = require('../db');
const cities = require('./cities');
const C = require('../../../public/lumi/lumi-pet/city-map.js');

const NAMES = {                                                                    // two for each place in the city, so no two about at once share a name
  tweak: ['Twitch', 'Jitters', 'Zippy', 'Buzz', 'Fidget', 'Sparky', 'Wobbles', 'Skitter', 'Pogo', 'Static', 'Gizmo', 'Rattle', 'Whizz', 'Flicker', 'Hiccup', 'Bolt'],
  nod: ['Dozy', 'Droopy', 'Mellow', 'Snooze', 'Hazel', 'Noddy', 'Slumps', 'Pillow', 'Mumbles', 'Drifty', 'Yawnie', 'Slowpoke', 'Cloudy', 'Nap', 'Murmur', 'Dusk'],
};
const SAYS = { // before a deal, and once she has had enough
  tweak: [['hi hi hi do you have it', 'is it here? is it HERE?', 'my paws won\'t stop!!', 'I counted every lamp. twice.', 'quick quick quick'], ['YES yes yes okay bye!!', 'I can hear COLOURS', 'wheeeeeee!']],
  nod: [['...hey... got any...', 'mmh? oh... hi...', 'just resting... my eyes...', '...is it Tuesday...', '...five more minutes...'], ['...so... soft...', 'zzz...', '...night night...']],
};
const GLOWS = { tweak: ['zephyr', 'starlight', 'rose'], nod: ['lagoon', 'wisp', 'rose'] };
const NECKS = [{}, { neck: 'acc-scarf' }, { head: 'acc-bow' }, { neck: 'acc-bowtie' }, { back: 'acc-backpack' }];

/** luck(...parts) -> 0..1 the same for everybody; worth(city, good, now) -> one unit's price in that city. */
function createCustomers({ rules, goods, luck, worth }) {
  const kept = new Map(), places = new Map();                                       // customers and good tiles worked out before
  const pick = (list, u) => list[Math.min(list.length - 1, Math.floor(u * list.length))];
  const between = ([a, b], u) => a + (b - a) * u;

  /** Tiles where one may stand: a pavement or lane, with no door or dealer on it or right beside it (she'd stand in two places at once). */
  function tiles(city) {
    const map = cities.map(city), have = places.get(city);
    if (have && have.map === map) return have.list;
    const things = C.things(map), list = [];
    const free = (c, r) => !C.walkable(map, c, r) || !C.reach(map, C.middle(map, c, r), things); // no doorstep in reach from that tile
    for (let c = map.x0 + 1; c < map.x1 - 1; c += 1) for (let r = 1; r < map.rows - 1; r += 1) {
      if (!C.walkable(map, c, r) || map.layout.avenue.includes(r)) continue;        // not in the middle of the road
      if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, y]) => free(c + x, r + y))) list.push({ c, r });
    }
    places.set(city, { map, list });
    return list;
  }

  /** The customer in place k of a city now. */
  function one(city, k, many, now) {
    const stay = between(rules.stay, luck('stay', city, k)), turn = now / 1000 / stay + luck('turn', city, k), visit = Math.floor(turn), id = `${city}-${k}-${visit}`;
    const all = tiles(city), old = kept.get(id);
    if (old && old.all === all) return old.who;
    const u = (what) => luck('who', id, what);
    const from = all[Math.floor(all.length * k / many)].c, to = (all[Math.floor(all.length * (k + 1) / many)] || { c: Infinity }).c; // her own stretch of the city: two never stand side by side
    const mine = all.filter((t) => t.c >= from && t.c < to - 2), at = pick(mine.length ? mine : all, u('at'));
    const kind = u('kind') < 0.5 ? 'tweak' : 'nod', wants = rules[kind], fav = pick(wants, u('fav'));
    const who = { id, city, kind, name: pick(NAMES[kind].slice(k * 2, k * 2 + 2), u('name')), ...C.middle(cities.map(city), at.c, at.r), fav, wallet: Math.round(between(rules.wallet, u('wallet'))),
      pays: Object.fromEntries(wants.map((g) => [g, between(g === fav ? rules.favourite : rules.other, u(`pays ${g}`))])), voice: u('voice'),
      look: { glow: pick(GLOWS[kind], u('glow')), colour: null, outfit: pick(NECKS, u('outfit')) } };
    if (kept.size > 400) kept.clear();                                              // yesterday's are of no use
    kept.set(id, { all, who });
    return who;
  }

  /** Everybody standing about in a city: her data, what she has spent, and whether she has had enough. */
  function list(city, now) {
    const many = city === cities.HOME ? rules.home : rules.small;
    const spent = new Map(getDb().prepare("SELECT key, push FROM lumi_streets_market WHERE key >= ? AND key < ?").all(`cust.${city}-`, `cust.${city}.`).map((r) => [r.key.slice(5), r.push]));
    return Array.from({ length: many }, (_, k) => { const who = one(city, k, many, now), s = spent.get(who.id) || 0; return { ...who, spent: s, done: s >= who.wallet * 0.85 }; });
  }

  /** For the pages and the BBS: nothing about her purse. */
  const shown = (city, now) => list(city, now).map((w) => ({ id: w.id, name: w.name, kind: w.kind, x: w.x, y: w.y, look: w.look, wants: w.fav, wants_name: goods[w.fav].name, done: w.done, says: pick(SAYS[w.kind][w.done ? 1 : 0], w.voice) }));

  /** Who is beside this point, or null. */
  const beside = (city, at, now) => C.beside(cities.map(city), at, list(city, now));

  /** What she gives for n of a good: her price stays the same for each. */
  const offer = (who, good, n, now) => Math.max(1, Math.floor(worth(who.city, good, now) * who.pays[good] * n));

  /** How many of a good she can take: as far as her coins go, but the first one always. */
  function most(who, good, now) {
    if (who.done || !who.pays[good]) return 0;
    const n = Math.floor((who.wallet - who.spent) / (worth(who.city, good, now) * who.pays[good]));
    return Math.min(rules.most, Math.max(n, who.spent ? 0 : 1));
  }

  /** She has paid. INSIDE db.tx(). */
  function paid(who, coins, now) {
    getDb().prepare("DELETE FROM lumi_streets_market WHERE key >= 'cust.' AND key < 'cust/' AND at < ?").run(now - 3_600_000); // those who left long ago
    getDb().prepare('INSERT INTO lumi_streets_market (key, push, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET push = push + excluded.push, at = excluded.at').run(`cust.${who.id}`, coins, now);
  }

  return { list, shown, beside, offer, most, paid, forget() { kept.clear(); places.clear(); } };
}

module.exports = { createCustomers };
