'use strict';

/**
 * Sad Girl Streets, played on the streets of Lumi City (Doll, 2026-12-31, SLB-17): the RULES.
 *
 * Everyone owes Tewi 2,000 SGC from a bad deal. There is no deadline and no interest. She is paid back with coins from
 * anywhere (jobs, minigames, the dungeon, voice chat), and she keeps a quarter of every street profit until it is done.
 * Goods are bought from the dealers and sold to the Lumis on the street who want them (customers.js); everybody trades in the same markets. The police
 * (police.js) only chase a Lumi who CARRIES goods, so goods are stored: in the safe in her bedroom (her flat's), or in
 * the safe of a house she bought. Every house has its own, in whichever city it stands: more houses, more storage
 * (Doll, 2026-12-31: "that's the incentive to buying more houses"). The first goods wait in the flat's safe.
 *
 * COINS: everything is SadGirlCoins and nothing is ever minted. On the street she pays from her SATCHEL and is paid into it: only that is
 * at risk with the police, never the player's bank account. ATMs move coins between the two (Doll, 2026-12-31). What she pays goes to
 * Lumi-Town (sgc.spendSatchel), what she earns comes out of Lumi-Town Bank (sgc.pay, exact). Each pile of goods remembers what it COST: a sale gives that back
 * and the rest is profit. No daily limits (Doll, 2026-12-31): when the bank runs low the casino and then the Shadow Broker pay.
 * Momiji Casino is run by the mob and finances the street trade (Doll): when Lumi-Town Bank runs low, the casino pays for a sale.
 *   ledger: lumi_streets_bailout (casino -> bank), lumi_streets_goods | sale | debt | coat | bribe, lumi_jobs_delivery; a house: lumi_city_plot (lumicity.js)
 *
 * Numbers: src/lumi/data/streets.json. Where things stand: "spots" in src/lumi/data/city.json and cities.json (placed by city-map.js, the
 * same file the page uses). There are six cities; which one she is in is part of her state, and only a train changes it. Every function that writes runs inside db.tx(). Where she stands comes from the page, like all of
 * Lumi Town, so a cheater can save a walk; prices, amounts, limits and coins are always worked out here.
 */

const crypto = require('node:crypto');
const { getDb, nowMs, dayKey, parseJson } = require('../db');
const { getBalance, moveCoins, MOMIJI_CASINO_USER_ID, LUMI_TOWN_BANK_USER_ID } = require('../../sadgirlEconomyStore');
const sgc = require('../sgc');
const tuning = require('../tuning');
const { HOUSES } = require('../pet/lumihouse');
const { conflict, badRequest } = require('../errors');
const { PetError } = require('../pet/lumipet');
const lumicity = require('./lumicity');
const arrest = require('./arrest');                                                  // the fight with an officer
const trips = require('../mud/trips');                                               // is she out in the dungeons? (a small file without the game)
const cities = require('./cities');
const C = require('../../../public/lumi/lumi-pet/city-map.js');                     // the map: pure, shared with the page
const { createCustomers } = require('./customers');
const RULES = require('../data/streets.json');

const GAME = 'streets';                                                             // tuning/ledger id
const DEALER = Object.assign(Object.create(null), Object.fromEntries(cities.DEALERS.map((d) => [d.id, d]))); // dealer id -> {id, name, city}
const GOODS = RULES.goods.map(([id, name, low, high, push]) => ({ id, name, low, high, push })); // by name, not by position
const GOOD = Object.assign(Object.create(null), Object.fromEntries(GOODS.map((g) => [g.id, g]))); // id -> good, and nothing else (no "__proto__")
const SEEN_MS = 20_000;                                                             // her page has to have spoken up this recently
const UP = ['The Hakurei shrine maiden raided %d: %g costs a fortune!', 'Everybody at %d wants %g tonight!'];  // news: dearer
const DOWN = ['A boat full of %g reached %d. It is nearly free!', 'Marisa "borrowed" a crate of %g and dumped it at %d!']; // news: cheaper

let rand = Math.random;                                                             // tests bring their own dice

/** The two tables. A person's row is made the first time they step onto the streets. */
function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lumi_streets (
      user_id TEXT PRIMARY KEY,                        -- Discord id
      debt    INTEGER NOT NULL CHECK (debt >= 0),      -- what she still owes Tewi, SGC
      state   TEXT NOT NULL,                           -- JSON: city, coat, bag, stash (flat, or a plot's id), house, cop, job, parcel (when the next is ready), calm, trades
      day     TEXT NOT NULL DEFAULT '',                -- the LA day "profit" belongs to
      profit  INTEGER NOT NULL DEFAULT 0,              -- street profit that day (only counted, no limit)
      made_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS lumi_streets_day ON lumi_streets (day);
    CREATE TABLE IF NOT EXISTS lumi_streets_market (
      key  TEXT PRIMARY KEY,                           -- 'seed', or '<dealer>.<good>'
      push REAL NOT NULL,                              -- how far trades have moved the price (the seed: its number)
      at   INTEGER NOT NULL                            -- when, ms: a push fades
    );`);
}

// ---------------------------------------------------------------------------------------------- her row

/** Her streets, made on first sight: the debt, and a few goods in the safe at home. Writes: INSIDE db.tx(). */
function load(uid) {
  const db = getDb();
  let row = db.prepare('SELECT * FROM lumi_streets WHERE user_id = ?').get(uid);
  if (!row) {
    const safe = Object.fromEntries(Object.entries(RULES.start_stash).map(([g, n]) => [g, { n, cost: 0 }])); // it cost her nothing
    const state = { city: cities.HOME, coat: RULES.coat.start, bag: {}, satchel: 0, stash: { flat: safe }, cop: null, job: null, calm: 0, trades: 0 };
    db.prepare('INSERT INTO lumi_streets (user_id, debt, state, made_at) VALUES (?, ?, ?, ?)').run(uid, RULES.debt, JSON.stringify(state), nowMs());
    row = db.prepare('SELECT * FROM lumi_streets WHERE user_id = ?').get(uid);
  }
  const today = dayKey();
  const me = { uid, debt: row.debt, day: today, profit: row.day === today ? row.profit : 0, ...parseJson(row.state, {}) }; // a new day: a new count
  if (me.stash.house) {                                                             // before 2026-12-31 there was one safe for "the house": its things go to her first one
    const first = lumicity.plotOf(uid);
    if (first) { const pile = me.stash[first] || (me.stash[first] = {}); for (const [g, p] of Object.entries(me.stash.house)) put(pile, g, p.n, p.cost); delete me.stash.house; }
  }
  delete me.drops;                                                                  // (drophouses are houses now; nobody had bought one)
  me.satchel = me.satchel || 0;                                                     // (rows from before the satchel)
  if (me.cop && nowMs() > me.cop.until) { lose(me.bag, RULES.police.gone_costs); seize(me, RULES.police.loss_coins); release(me, 'gone', RULES.police.calm * 1000); save(me); } // she never answered
  return me;
}

/** The officer lets go: the fight is written into her Lumi, and she has a moment of peace. Returns words about what she won. */
function release(me, outcome, calm) {
  const words = arrest.finish(me.uid, me.cop.fight, outcome);
  me.cop = null; me.calm = nowMs() + calm;
  return words;
}

/** Pay something on the street, out of her satchel. Refuses kindly when she carries too little. Returns the coins paid. */
function pay(me, amount, kind, note) {
  if (!tuning.enabled(GAME)) throw conflict('The streets are closed for now.');
  if (me.satchel < amount) throw conflict(`That costs ${amount} SGC and my satchel holds ${me.satchel}. ${sgc.balance(me.uid) >= amount - me.satchel ? 'An ATM has the rest!' : "The bank hasn't got the rest either."}`);
  if (amount > 0) sgc.spendSatchel(me.uid, amount, GAME, kind, note);
  me.satchel -= amount;
  return amount;
}

/** The police take a share of the coins she carries. Returns how many. Her bank account is never touched. */
function seize(me, share) {
  const n = Math.min(me.satchel, Math.ceil(me.satchel * share));
  if (n > 0) sgc.spendSatchel(me.uid, n, GAME, 'fine', 'taken by the police');
  me.satchel -= n;
  return n;
}

/** Write her row back. */
function save(me) {
  const { uid, debt, day, profit, ...state } = me;                                  // the rest is the JSON
  getDb().prepare('UPDATE lumi_streets SET debt = ?, state = ?, day = ?, profit = ? WHERE user_id = ?').run(debt, JSON.stringify(state), day, profit, uid);
}

const count = (pile) => Object.values(pile || {}).reduce((sum, p) => sum + p.n, 0); // units in a bag or a store

/** Take n of a good out of a pile. Returns what those units cost her. */
function take(pile, good, n) {
  const p = pile[good];
  const cost = n === p.n ? p.cost : Math.round(p.cost * n / p.n);                   // the last unit takes the rest: nothing is lost by rounding
  p.n -= n; p.cost -= cost;
  if (!p.n) delete pile[good];                                                      // no empty piles
  return cost;
}

/** Put n of a good into a pile. */
function put(pile, good, n, cost) {
  const p = pile[good] || (pile[good] = { n: 0, cost: 0 });
  p.n += n; p.cost += cost;
}

/** A share of everything in a pile is gone. Returns how many units. */
function lose(pile, share) {
  let gone = 0;
  for (const good of Object.keys(pile)) { const n = Math.ceil(pile[good].n * share); take(pile, good, n); gone += n; }
  return gone;
}

// ---------------------------------------------------------------------------------------------- where she stands

const seen = new Map();                                                             // uid -> {at, inside, x, y, when}: from the page's "here I am", also with "Show me in town" off
/** Her page says where she is (routes/town.js). */
function here(uid, { city = cities.HOME, at, inside, x, y }) {
  if (seen.size > 2000) for (const [k, p] of seen) if (nowMs() - p.when > SEEN_MS) seen.delete(k); // guard: forget who left
  seen.set(uid, { city, at, inside: Boolean(inside), x, y, when: nowMs() });
}

/** She has gone in and upstairs: what she said from the street is older than her bedroom, even within the same millisecond. */
function upstairs(uid) { const p = seen.get(uid); if (p) { p.inside = true; p.when = Math.min(p.when, nowMs() - 50); } }

/** Where she is, or null when her page has gone quiet. */
function whereIs(uid) {
  const p = seen.get(uid);
  return p && nowMs() - p.when <= SEEN_MS ? p : null;
}

/** Everyone outside in a city now: [{uid, c, r}] (police.js). */
function outside(city) {
  const out = []; let m = null;
  for (const [uid, p] of seen) if (p.city === city && !p.inside && p.x !== null && p.y !== null && whereIs(uid)) { m = m || cities.map(city); out.push({ uid, ...C.tileOf(m, p.x, p.y) }); }
  return out;
}

/** Which of her own bedrooms she is in: 'flat', 'house' or null. The safe stands there. */
function bedroom(uid) {
  if (!HOUSES.where(uid)) return null;                                              // not in any home (this also forgets who left)
  const p = HOUSES.people.get(uid), out = seen.get(uid);
  if (out && nowMs() - out.when < 1000 * (HOUSES.clock() - p.seen)) return null;   // her page has said something from outside since
  return p.host === uid && p.room === 'bedroom' ? p.home : null;                    // her own, not a friend's
}

/** Which of her houses in this city she is in: the one whose door she came to last, or her first here. Null: she has none here. */
function houseIn(uid, city, last) {
  const here = lumicity.plotsOf(uid).filter((plot) => lumicity.cityOf(plot) === city);
  return here.includes(last) ? last : here[0] || null;
}

const safeName = (store) => (store === 'tavern' ? 'My locker in the tavern' : store === 'flat' ? 'The safe in my apartment' : `My safe at ${lumicity.address(store)}`);

/** What she stands at in her city: {kind: dealer | customer | atm | shark | jobs | train | work | store | land | door | null, ...}. A "store" is a safe of hers:
 *  in a bedroom, or at the door of a house she owns. "land" is a plot for sale. `last`: the house she was at last (her state). */
function spotOf(uid, city, last = null) {
  const room = bedroom(uid);
  if (room === 'flat' && city === cities.HOME) return { kind: 'store', store: 'flat', name: safeName('flat') }; // that bed is in Lumi City: from elsewhere, take the train first
  const house = room === 'house' ? houseIn(uid, city, last) : null;
  if (house) return { kind: 'store', store: house, name: safeName(house) };
  const p = whereIs(uid);
  if (!p || p.city !== city) return { kind: null };
  if (p.inside) return lumicity.plotsOf(uid).includes(p.at) && lumicity.cityOf(p.at) === city ? { kind: 'store', id: p.at, door: p.at, store: p.at, name: safeName(p.at) } : { kind: null }; // in the doorway of her own house (nobody outside sees her); else nothing to trade inside the shops, nor in a city she isn't in
  const t = p.x === null || p.y === null ? null : C.reach(cities.map(city), p);                // the doorstep she stands on
  if (!t) {                                                                         // no doorstep: somebody who wants to buy?
    const who = p.x === null || p.y === null ? null : CUSTOMERS.beside(city, p, nowMs());
    return who ? { kind: 'customer', id: who.id, name: who.name, who } : { kind: null };
  }
  if (t.kind === 'spot') return { kind: t.spot.kind, id: t.id, name: t.spot.name };
  if (t.kind === 'lot') {                                                           // a parcel goes to any door; her own has a safe behind it, and nobody's is for sale
    const { owner } = lumicity.deed(t.id);
    if (owner === String(uid)) return { kind: 'store', id: t.id, door: t.id, store: t.id, name: safeName(t.id) };
    return owner ? { kind: 'door', door: t.id } : { kind: 'land', id: t.id, door: t.id, name: lumicity.address(t.id) };
  }
  if (t.kind === 'place') return { kind: 'door', door: t.id }; // a parcel goes to a door
  return { kind: null };
}

// ---------------------------------------------------------------------------------------------- the market

/** The world's secret number: the weather of all prices comes from it. */
function seed() {
  const db = getDb();
  const row = db.prepare("SELECT push FROM lumi_streets_market WHERE key = 'seed'").get();
  if (row) return row.push;
  const made = crypto.randomInt(1, 2_000_000_000);
  db.prepare("INSERT OR IGNORE INTO lumi_streets_market (key, push, at) VALUES ('seed', ?, ?)").run(made, nowMs());
  return made;
}

/** Chance that is the same for everybody: 0 to 1 from the seed and some numbers. */
function luck(...parts) {
  const hash = crypto.createHash('sha256').update([seed(), ...parts].join('|')).digest(); // nobody can work out tomorrow's prices without the seed
  return hash.readUInt32BE(0) / 2 ** 32;
}

/** The news of the hour, or null: {dealer, good, times, words}. */
function news(now = nowMs()) {
  const slot = Math.floor(now / 1000 / RULES.market.news);
  if (luck('news', slot) > 0.5) return null;                                        // a quiet time
  const all = cities.DEALERS, dealer = all[Math.floor(luck('where', slot) * all.length)], good = GOODS[Math.floor(luck('what', slot) * GOODS.length)];
  const up = luck('way', slot) < 0.55, list = up ? UP : DOWN;
  return { dealer: dealer.id, good: good.id, times: up ? 1.8 + 1.4 * luck('times', slot) : 0.3 + 0.25 * luck('times', slot),
    words: list[Math.floor(luck('words', slot) * list.length)].replace('%d', `${dealer.name}, ${cities.name(dealer.city)}`).replace('%g', good.name) };
}

/** Is it traded there now? Not everything is everywhere, and that changes. */
function traded(dealer, good, now) {
  const n = news(now);
  return Boolean(n && n.dealer === dealer && n.good === good) || luck('traded', dealer, good, Math.floor(now / 1000 / RULES.market.change)) < 0.75;
}

/** How far trades have moved a price, faded to now. */
function push(dealer, good, now) {
  const row = getDb().prepare('SELECT push, at FROM lumi_streets_market WHERE key = ?').get(`${dealer}.${good}`);
  return row ? row.push * 0.5 ** (Math.max(0, now - row.at) / 1000 / RULES.market.half_life) : 0;
}

/** Some goods are cheap in one city and dear in another: that is what the trains are for. */
function local(dealer, good) {
  const c = cities.LAYOUTS[DEALER[dealer].city];
  return c.cheap.includes(good) ? RULES.city.cheap : c.dear.includes(good) ? RULES.city.dear : 1;
}

/** One unit at a dealer as the hour has it, before anybody's trades and the news. */
function wave(dealer, good, now) {
  const G = GOOD[good], t = now / 1000 / RULES.market.move, a = Math.floor(t), f = t - a;
  const u = luck('price', dealer, good, a) * (1 - f) + luck('price', dealer, good, a + 1) * f; // slides from one height to the next
  return G.low * (G.high / G.low) ** u * local(dealer, good);
}

/** One unit at a dealer now. */
function price(dealer, good, now) {
  const n = news(now);
  return wave(dealer, good, now) * (n && n.dealer === dealer && n.good === good ? n.times : 1) * Math.exp(push(dealer, good, now));
}

/** One unit on the streets of a city: its dealers' prices together, and the news. What people buy up doesn't count, or a full coat could make its own price. */
function worth(city, good, now) {
  const here = cities.DEALERS.filter((d) => d.city === city), n = news(now);
  return here.reduce((sum, d) => sum + wave(d.id, good, now), 0) / here.length * (n && n.good === good && DEALER[n.dealer].city === city ? n.times : 1);
}

const CUSTOMERS = createCustomers({ rules: RULES.customers, goods: GOOD, luck, worth }); // who buys
/** The customers in a city, for the pages and the BBS. */
const people = (city) => CUSTOMERS.shown(city, nowMs());

/** What n units cost in one go: each a little dearer than the one before. */
function cost(dealer, good, n, now) {
  const k = GOOD[good].push;
  return Math.ceil(price(dealer, good, now) * (1 + RULES.market.spread) * (Math.exp(k * n) - 1) / k);
}

/** What is bought moves the price for everybody. */
function nudge(dealer, good, by, now) {
  const next = Math.max(-3, Math.min(3, push(dealer, good, now) + by));
  getDb().prepare('INSERT INTO lumi_streets_market (key, push, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET push = excluded.push, at = excluded.at')
    .run(`${dealer}.${good}`, next, now);
}

/** The largest n from 0 to top for which ok(n) holds (ok holds up to some n and never after it). */
function largest(top, ok) {
  let low = 0, high = top;
  while (low < high) { const mid = Math.ceil((low + high) / 2); if (ok(mid)) low = mid; else high = mid - 1; }
  return low;
}

/** The mob's money: when a sale would leave Lumi-Town Bank low, Momiji Casino pays that much in first (never its last coins). INSIDE db.tx(). */
function bailout(amount) {
  const short = RULES.bailout.bank_low + amount - getBalance(LUMI_TOWN_BANK_USER_ID), spare = getBalance(MOMIJI_CASINO_USER_ID) - RULES.bailout.casino_keeps;
  const coins = Math.floor(Math.min(amount, short, spare));
  if (coins > 0) moveCoins(MOMIJI_CASINO_USER_ID, LUMI_TOWN_BANK_USER_ID, coins, `lumi_${GAME}_bailout`, 'Momiji Casino backs the streets');
}

/**
 * Honest work: pay an exact wage, inside db.tx(). Every kind of work in the cities (parcels here, shifts in the career)
 * shares the one daily limit of the game "jobs" (job.day in streets.json: 0 = none), and the casino steps in when the bank is low. `ref` pays only once.
 * Returns sgc.pay's answer: { paid, owed, capped, duplicate? }.
 */
function wage(uid, name, amount, kind, ref) {
  bailout(amount);                                                                  // moves coins only when the bank is low
  return sgc.pay(uid, name, amount, 'jobs', kind, ref, { exact: true });
}

/** Selling n of a good to somebody: what it gets, what those cost her, and the profit (never below 0). */
function sale(me, who, good, n, now) {
  const p = me.bag[good], gets = CUSTOMERS.offer(who, good, n, now), was = n === p.n ? p.cost : Math.round(p.cost * n / p.n);
  return { gets, was, profit: Math.max(0, gets - was) };
}

const choices = (most) => [1, 5, 10, 25].filter((n) => n < most).concat(most > 0 ? [most] : []); // what a menu offers: 1, 5, 10, 25 and all there is

/** The dealer's list for her: prices, and the numbers she could buy ([n, costs]). Only in bulk (Doll, 2026-12-31): RULES.bulk at least. */
function stall(me, dealer, now) {
  const have = me.satchel, room = me.coat - count(me.bag);
  return GOODS.map((g) => {
    const mine = me.bag[g.id] || { n: 0, cost: 0 };
    if (!traded(dealer, g.id, now)) return { id: g.id, name: g.name, have: mine.n, traded: false };
    const buy = largest(room, (n) => cost(dealer, g.id, n, now) <= have);
    return { id: g.id, name: g.name, have: mine.n, traded: true, paid: mine.n ? Math.round(mine.cost / mine.n) : 0, // paid: on average, each
      buys: cost(dealer, g.id, 1, now), lot: cost(dealer, g.id, RULES.bulk, now), most: buy >= RULES.bulk ? buy : 0,
      buy: (buy < RULES.bulk ? [] : [1, 2, 5, 10].map((k) => k * RULES.bulk).filter((n) => n < buy).concat(buy)).map((n) => [n, cost(dealer, g.id, n, now)]) };
  });
}

/** A customer as she sees her: what she wants, what one brings, and the numbers she could sell ([n, brings, profit]). The favourite comes first. */
function buyer(me, who, now) {
  const wants = Object.keys(who.pays).sort((a, b) => (b === who.fav) - (a === who.fav));
  return { id: who.id, name: who.name, kind: who.kind, done: who.done, goods: wants.map((id) => {
    const mine = me.bag[id] || { n: 0, cost: 0 };
    return { id, name: GOOD[id].name, favourite: id === who.fav, have: mine.n, paid: mine.n ? Math.round(mine.cost / mine.n) : 0, each: CUSTOMERS.offer(who, id, 1, now), most: CUSTOMERS.most(who, id, now),
      sell: choices(Math.min(mine.n, CUSTOMERS.most(who, id, now))).map((n) => { const s = sale(me, who, id, n, now); return [n, s.gets, s.gets - s.was]; }) };
  }) };
}

// ---------------------------------------------------------------------------------------------- what she can do

const coatPrice = (me) => Math.round(RULES.coat.price * RULES.coat.dearer ** ((me.coat - RULES.coat.start) / RULES.coat.step)); // each one dearer
const plural = (n, good) => `${n} ${GOOD[good].name}`;                              // "3 Fairy Fizz"

/** How much fits in a store, or 0 when it isn't hers. */
function roomIn(me, store) {
  if (store === 'flat' || store === 'tavern') return RULES.store[store];            // everybody has a flat, and a small locker in the tavern
  return lumicity.plotsOf(me.uid).includes(store) ? RULES.store.house : 0;          // every house of hers: as much again
}

/** What a bribe costs her now: a share of what her goods are worth on the street. */
function bribe(me) {
  const worth = Object.entries(me.bag).reduce((sum, [g, p]) => sum + p.n * (GOOD[g].low + GOOD[g].high) / 2, 0);
  return Math.max(RULES.police.bribe_least, Math.ceil(worth * RULES.police.bribe));
}

const ACTS = {
  /** Buy n of a good from the dealer she stands at. */
  buy(me, spot, { good, n }, name, now) {
    at(spot, 'dealer', "There's nobody selling here.");
    if (!traded(spot.id, good, now)) throw conflict(`Nobody has ${GOOD[good].name} here right now.`);
    if (n < RULES.bulk) throw conflict(`The hat Lumi only does bulk: ${RULES.bulk} or more.`);
    if (n > me.coat - count(me.bag)) throw conflict(`My coat only has room for ${me.coat - count(me.bag)} more.`);
    const paid = pay(me, cost(spot.id, good, n, now), 'goods', plural(n, good));
    put(me.bag, good, n, paid); nudge(spot.id, good, GOOD[good].push * n, now);
    return `Bought ${plural(n, good)} for ${paid} SGC. Mind the police!`;
  },

  /** Sell n of a good to the Lumi beside her. What they cost her comes back whole; Tewi keeps her share of the profit. */
  sell(me, spot, { good, n }, name, now) {
    if (spot.kind === 'dealer') throw conflict('The hat Lumi only sells. The twitchy ones and the sleepy ones on the street buy!');
    at(spot, 'customer', "There's nobody buying here.");
    const { who } = spot, most = CUSTOMERS.most(who, good, now);
    if (!me.bag[good] || n > me.bag[good].n) throw conflict(`I only have ${me.bag[good] ? me.bag[good].n : 0} of those.`);
    if (who.done) throw conflict(`${who.name} has had enough for now.`);
    if (!who.pays[good]) throw conflict(`${who.name} doesn't want ${GOOD[good].name}.`);
    if (n > most) throw conflict(most ? `${who.name} can only pay for ${most}.` : `${who.name} hasn't got the coins for that any more.`);
    const { gets, profit } = sale(me, who, good, n, now);
    const cut = Math.min(me.debt, Math.floor(profit * RULES.cut));                  // Tewi's
    take(me.bag, good, n); CUSTOMERS.paid(who, gets, now);
    me.debt -= cut; me.profit += profit; me.trades += 1;
    bailout(gets - cut);                                                            // the casino steps in when the bank is low
    const done = sgc.pay(me.uid, name, gets - cut, GAME, 'sale', `lumi-streets:${me.uid}:${me.trades}`, { exact: true, cap: false, satchel: true, note: plural(n, good) }); // no daily cap on the streets
    me.satchel += done.paid;
    return `Sold ${plural(n, good)} to ${who.name} for ${gets} SGC${cut ? `. Tewi took ${cut} of it` : ''}${cut && !me.debt ? ', and that was the last of my debt! ✨' : '.'}${done.owed ? ' The bank will pay it a little later.' : ''}`;
  },

  /** At an ATM: coins from the bank into her satchel. */
  withdraw(me, spot, { n }, name) {
    at(spot, 'atm', "There's no ATM here.");
    me.satchel += sgc.withdraw(me.uid, name, n);
    return `${n} SGC in my satchel. Now I have ${me.satchel} with me.`;
  },

  /** At an ATM: coins from her satchel into the bank, where no officer gets at them. */
  deposit(me, spot, { n }, name) {
    at(spot, 'atm', "There's no ATM here.");
    if (n > me.satchel) throw conflict(`There are only ${me.satchel} SGC in my satchel.`);
    me.satchel -= sgc.deposit(me.uid, name, n);
    return `${n} SGC safe in the bank! ${me.satchel ? `${me.satchel} still in my satchel.` : 'My satchel is empty: nothing to fear.'}`;
  },

  /** Pay Tewi back, from coins earned anywhere. */
  repay(me, spot, { n }, name) {
    at(spot, 'shark', "Tewi isn't here.");
    if (!me.debt) throw conflict('I owe Tewi nothing at all!');
    const paid = pay(me, Math.min(n, me.debt), 'debt');
    me.debt -= paid;
    return me.debt ? `Paid Tewi ${paid} SGC. ${me.debt} to go.` : 'My debt is gone! Tewi looks a little sad. ✨';
  },

  /** A bigger coat, also Tewi's business. */
  coat(me, spot, _, name) {
    at(spot, 'shark', "Tewi isn't here.");
    if (me.coat >= RULES.coat.most) throw conflict('There is no bigger coat. That would be a tent!');
    const paid = pay(me, coatPrice(me), 'coat');
    me.coat = Math.min(RULES.coat.most, me.coat + RULES.coat.step);
    return `A new coat with room for ${me.coat}, for ${paid} SGC!`;
  },

  /** Buy the plot she stands at, with its starter cottage: a home, and a safe of its own. Lumi Realty sells the same ones. */
  house(me, spot, _, name) {
    at(spot, 'land', "There's no plot for sale here.");
    try {
      const { said } = lumicity.act(me.uid, 'buy', { plot: spot.door, username: name }); // the plot, the coins and her save
      return `${said.text} Room for ${RULES.store.house}, for ${said.paid} SGC.`;
    } catch (error) {
      if (error instanceof PetError) throw conflict(error.message);                 // somebody was quicker
      throw error;                                                                  // 402 and the like
    }
  },

  /** Put goods into the store she stands at. */
  stash(me, spot, { good, n }) {
    const room = roomIn(me, spot.store), pile = me.stash[spot.store] || (me.stash[spot.store] = {});
    if (!room) throw conflict('I have nowhere to put things here.');
    if (!['flat', 'tavern'].includes(spot.store) && lumicity.deed(spot.store).listed) throw conflict('This house is on the market. Whoever buys it would get my things too!');
    if (!me.bag[good] || n > me.bag[good].n) throw conflict(`I only have ${me.bag[good] ? me.bag[good].n : 0} of those.`);
    if (n > room - count(pile)) throw conflict(`There's only room for ${room - count(pile)} more.`);
    put(pile, good, n, take(me.bag, good, n));
    return `Hid ${plural(n, good)}.${count(me.bag) ? '' : ' Nothing in my coat, nothing to fear!'}`;
  },

  /** Take goods out again. (A house can't be sold with goods in its safe.) */
  fetch(me, spot, { good, n }) {
    const pile = me.stash[spot.store];
    if (!roomIn(me, spot.store) || !pile || !pile[good] || n > pile[good].n) throw conflict("There aren't that many here.");
    if (n > me.coat - count(me.bag)) throw conflict(`My coat only has room for ${me.coat - count(me.bag)} more.`);
    put(me.bag, good, n, take(pile, good, n));
    return `Took ${plural(n, good)} along. Careful out there!`;
  },

  /** An honest job: carry a parcel to somebody's door. */
  job(me, spot, _, name, now) {
    at(spot, 'jobs', 'There is no job board here.');
    if (me.job && now < me.job.until) throw conflict(`I still have a parcel for ${me.job.address}.`);
    if (now < (me.parcel || 0)) { const s = Math.ceil((me.parcel - now) / 1000); throw conflict(`The next parcel isn't packed yet. ${s} more ${s === 1 ? 'second' : 'seconds'}!`); }
    const m = cities.map(me.city), doors = me.city === cities.HOME ? m.lots : [...m.places, ...m.lots], to = doors[Math.floor(rand() * doors.length)], board = m.spots.find((s) => s.id === spot.id);
    const tiles = C.path(m, board, to.door).length;                                 // the real way there (Lumi City: a plot; elsewhere: a building or a plot)
    me.job = { city: me.city, door: to.id, address: to.address || `${to.name}, ${cities.name(me.city)}`, pay: RULES.job.base + Math.floor(tiles / RULES.job.tiles), from: now + tiles * 100, until: now + RULES.job.minutes * 60_000, id: crypto.randomBytes(8).toString('hex') };
    me.parcel = now + Math.round(me.job.pay * 3_600_000 / RULES.job.hour);          // the better this one pays, the later the next: job.hour SGC an hour at most, in every city
    return `A parcel for ${me.job.address}: ${me.job.pay} SGC. The police don't mind parcels!`;
  },

  /** Hand the parcel over. */
  deliver(me, spot, _, name, now) {
    const job = me.job;
    if (!job || now > job.until) { me.job = null; throw conflict('I have no parcel to deliver.'); }
    if (spot.door !== job.door || me.city !== job.city) throw conflict(`This parcel is for ${job.address}.`);
    if (now < job.from) throw conflict('That was faster than anyone can walk! Give it a moment.'); // a page that jumped there
    const done = wage(me.uid, name, job.pay, 'delivery', `lumi-job:${job.id}`);
    me.job = null;
    return done.paid + done.owed ? `Delivered! ${done.paid + done.owed} SGC, honestly earned.` : "Delivered! But the city has no more pay for me today.";
  },

  /** Take the train to another city. No coins: she hops over the gate, so nobody is ever stuck. */
  train(me, spot, { to }, name) {
    at(spot, 'train', "There's no train here.");
    if (!cities.IDS.includes(to) || to === me.city) throw conflict('Which city?');
    const paid = me.satchel >= RULES.fare ? pay(me, RULES.fare, 'fare') : sgc.balance(me.uid) >= RULES.fare ? sgc.spend(me.uid, name, RULES.fare, GAME, 'fare', { exact: true }) : 0; // coins first, then her card
    me.city = to; me.calm = Math.max(me.calm, nowMs() + 5000);                      // time to look around on the platform
    seen.delete(me.uid);                                                            // her page says where she stands there
    return `${paid ? '' : 'No coins? I hop over the gate. Nobody saw that! '}Next stop: ${cities.name(to)}! 🚂`;
  },

  /** She answers the officer who caught her: bribe, drop or run. */
  face(me, spot, { how }, name) {                                                   // an officer holds her: a real fight (arrest.js), or a bribe, or down the drain
    if (!me.cop) throw conflict('Nobody is after me.');
    const { name: who, fight } = me.cop, calm = RULES.police.calm * 1000;
    if (how === 'bribe') { const paid = pay(me, bribe(me), 'bribe'); release(me, 'bribe', calm); return `${who} takes ${paid} SGC and looks at the clouds.`; }
    if (how === 'drop') { release(me, 'drop', calm); return `${lose(me.bag, 1)} things go down the drain. "Move along."`; }
    const { over, said } = arrest.turn(me.uid, fight, how || 'run', rand);          // her turn, and the officer's answer
    if (!over) { me.cop.until = nowMs() + RULES.police.answer * 1000; return said; } // on it goes, with new time to think
    const got = release(me, over, over === 'victory' ? 2 * calm : calm);            // a beaten officer needs a longer break
    if (over === 'victory') return `${said} ${who} needs a little lie-down. Everything is still in my coat! ${got}`;
    if (over === 'ran') return said;
    const coins = seize(me, RULES.police.loss_coins);                               // as in the dungeons: a lost fight empties the satchel
    return `${said} ${who} empties half my coat: ${lose(me.bag, RULES.police.loss_costs)} things are gone${coins ? `, and the ${coins} SGC in my satchel` : ''}. What's in the bank is safe. A potion or a rest mends the bruises.`;
  },
};

/** She has to stand at this kind of spot. */
function at(spot, kind, words) {
  if (spot.kind !== kind) throw conflict(words);
}

const NEEDS_GOOD = ['buy', 'sell', 'stash', 'fetch'];                               // these need a good and a number

/** One thing she does. Runs INSIDE db.tx(): her row, the market and the coins change together or not at all. */
function act(uid, action, { good = null, n = null, how = null, to = null, username = '' } = {}) {
  uid = String(uid);
  const now = nowMs(), me = load(uid);
  if (!Object.prototype.hasOwnProperty.call(ACTS, action)) throw badRequest("I don't know how to do that.");
  if (me.cop && action !== 'face') throw conflict(`${me.cop.name} is holding my coat! I have to answer first.`);
  if (action !== 'face' && trips.onTrip(uid)) throw conflict("I'm out in the dungeons with my satchel. First I have to walk home!"); // one Lumi can't be in two places, nor can her coins
  if (NEEDS_GOOD.includes(action) && !GOOD[good]) throw badRequest("I don't know those goods.");
  if ((NEEDS_GOOD.includes(action) || ['repay', 'withdraw', 'deposit'].includes(action)) && !(Number.isSafeInteger(n) && n >= 1)) throw badRequest('How many? At least one.');
  const said = ACTS[action](me, action === 'face' ? null : spotOf(uid, me.city, me.house), { good, n, how, to }, username, now);
  save(me);
  return { said, ...view(uid) };
}

/** Everything her page shows. Makes her row on first sight, so INSIDE db.tx(). */
function view(uid) {
  uid = String(uid);
  const now = nowMs(), me = load(uid), spot = spotOf(uid, me.city, me.house), houses = lumicity.plotsOf(uid), n = news(now), list = (pile) => Object.entries(pile || {}).map(([id, p]) => ({ id, name: GOOD[id].name, n: p.n, cost: p.cost }));
  if (spot.kind === 'store' && spot.door && me.house !== spot.door) { me.house = spot.door; save(me); } // at her own door: from here she goes into this one
  const out = {
    city: me.city, city_name: cities.name(me.city), coins: sgc.balance(uid), satchel: me.satchel, debt: me.debt, /* coins: in the bank */ coat: me.coat, carrying: count(me.bag), bag: list(me.bag), cut: RULES.cut, bulk: RULES.bulk,
    cop: me.cop && { name: me.cop.name, until: me.cop.until - now, bribe: bribe(me), fight: arrest.view(uid, me.cop.fight) }, news: n && n.words,
    job: me.job && now < me.job.until ? { city: me.job.city, door: me.job.door, address: me.job.address, pay: me.job.pay, left: me.job.until - now } : null, job_wait: Math.max(0, (me.parcel || 0) - now), // ms until the next parcel
    stores: ['flat', ...(count(me.stash.tavern) ? ['tavern'] : []), ...houses].map((s) => ({ id: s, name: safeName(s), room: RULES.store[s] || RULES.store.house, used: count(me.stash[s]) })), house_room: RULES.store.house, // where her things are
    spot: { kind: spot.kind, id: spot.id || null, name: spot.name || null, door: spot.door || null },
  };
  if (spot.kind === 'dealer') out.stall = stall(me, spot.id, now);
  if (spot.kind === 'customer') out.customer = buyer(me, spot.who, now);
  if (spot.kind === 'train') out.trains = cities.IDS.filter((id) => id !== me.city).map((id) => { const c = cities.LAYOUTS[id], names = (list) => list.map((g) => GOOD[g].name); return { id, name: c.name, fare: RULES.fare, cheap: names(c.cheap), dear: names(c.dear), houses: houses.filter((h) => lumicity.cityOf(h) === id).length }; });
  if (spot.kind === 'shark') out.coat_price = me.coat < RULES.coat.most ? coatPrice(me) : null;
  if (spot.kind === 'land') out.land = { price: lumicity.deed(spot.door).price, room: RULES.store.house, more: houses.length > 0 }; // a plot for sale
  if (spot.store && roomIn(me, spot.store)) out.store = { id: spot.store, name: spot.name, room: roomIn(me, spot.store), goods: list(me.stash[spot.store]) };
  return out;
}

/** How many things lie in one of her safes (lumicity.js asks before a house is sold). Read-only. */
function stored(uid, store) {
  const row = getDb().prepare('SELECT state FROM lumi_streets WHERE user_id = ?').get(String(uid)), stash = (row && parseJson(row.state, {}).stash) || {};
  return count(stash[store]) + (store === lumicity.plotOf(uid) ? count(stash.house) : 0); // (the old "house" safe belongs to her first one)
}

// ---------------------------------------------------------------------------------------------- for Lumi-Dungeons (mud/world.js)
/* One satchel and one coat in both games (Doll, 2026-12-31). What the dungeon gives lies in the TRIP until she is home; then the coins go into
   this satchel and the goods into this coat. Her own satchel comes along on a trip, and a lost fight empties it, as the police do.
   Everything here that writes runs INSIDE db.tx(). */

/** What she has with her, without changing anything: { satchel, coat (room in it), bag: {good: n}, locker: {good: n} }. */
function pocket(uid) {
  const row = getDb().prepare('SELECT state FROM lumi_streets WHERE user_id = ?').get(String(uid)), s = (row && parseJson(row.state, null)) || {};
  const list = (pile) => Object.fromEntries(Object.entries(pile || {}).map(([g, p]) => [g, p.n]));
  return { satchel: s.satchel || 0, coat: Math.max(0, (s.coat || RULES.coat.start) - count(s.bag)), bag: list(s.bag), locker: list((s.stash || {}).tavern) };
}

/** Before a trip: a chase that ran out is settled now (it writes into her Lumi). True when an officer still holds her. */
function held(uid) {
  return Boolean(getDb().prepare('SELECT 1 FROM lumi_streets WHERE user_id = ?').get(String(uid)) && load(String(uid)).cop);
}

/**
 * Street goods found in a dungeon: { good, name, n }, n = 0 for nothing. full: her coat has no room. carried = what this trip found so far.
 * The more a find is worth, the longer until the next one: finds.hour SGC an hour at most, as with parcels. A new floor doesn't change that.
 */
function find(uid, depth, carried, dice) {
  if (!tuning.enabled(GAME)) return { n: 0 };
  const now = nowMs(), me = load(String(uid)), room = me.coat - count(me.bag) - carried, all = Object.entries(RULES.finds.goods);
  if (now < (me.finds || 0)) return { n: 0 };
  if (room < 1) return { n: 0, full: true };
  const weight = ([id, [w]]) => Math.round(100 * w * (GOOD[id].low >= 12 ? 1 + RULES.finds.deeper * (depth - 1) : 1)); // the dear ones turn up more often further down
  let roll = dice.randrange(all.reduce((sum, one) => sum + weight(one), 0));
  const [id, [, least, most]] = all.find((one) => { roll -= weight(one); return roll < 0; });
  const n = Math.min(room, least + dice.randrange(most - least + 1));
  me.finds = now + Math.round(n * (GOOD[id].low + GOOD[id].high) / 2 * 3_600_000 / RULES.finds.hour);
  save(me);
  return { good: id, name: GOOD[id].name, n };
}

/** She is home: what the trip brought goes into her satchel and her coat. Found goods cost her nothing. */
function bring(uid, coins, goods) {
  const me = load(String(uid));
  me.satchel += coins; for (const [g, n] of Object.entries(goods)) if (GOOD[g] && n > 0) put(me.bag, g, n, 0);
  save(me);
}

/** Gives one of her goods away. Returns whether she had one. */
function give(uid, good) {
  const me = load(String(uid)); if (!me.bag[good]) return false;
  take(me.bag, good, 1); save(me); return true;
}

/** She fainted down there: the coins in her satchel are gone. Returns how many. */
function fainted(uid) {
  if (!pocket(uid).satchel) return 0;
  const me = load(String(uid)), n = me.satchel;
  sgc.spendSatchel(me.uid, n, 'dungeon', 'lost', 'left behind in the dungeon'); me.satchel = 0; save(me);
  return n;
}

/** At the tavern's ATM (withdraw, deposit) or her locker there (stash, fetch). Returns words. */
function inTavern(uid, action, { good = null, n = null } = {}, name = '') {
  const me = load(String(uid)), atm = ['withdraw', 'deposit'].includes(action);
  if (!atm && !['stash', 'fetch'].includes(action)) throw badRequest("I don't know how to do that.");
  if (me.cop) throw conflict(`${me.cop.name} is holding my coat! I have to answer first.`);
  if (!atm && !GOOD[good]) throw badRequest("I don't know those goods.");
  if (!(Number.isSafeInteger(n) && n >= 1)) throw badRequest('How many? At least one.');
  const said = ACTS[action](me, atm ? { kind: 'atm' } : { kind: 'store', store: 'tavern' }, { good, n }, name, nowMs());
  save(me); return said;
}

// ---------------------------------------------------------------------------------------------- for police.js

/** Would an officer stop her now? Only with goods in her coat, and not right after the last time. Read-only. */
function wanted(uid) {
  const row = getDb().prepare('SELECT state FROM lumi_streets WHERE user_id = ?').get(uid);
  const s = row && parseJson(row.state, null);
  return Boolean(s && !s.cop && nowMs() >= s.calm && count(s.bag) > 0 && !trips.onTrip(uid));
}

/** An officer has her by the coat. INSIDE db.tx(). True when there was something to find. */
function caught(uid, officer) {
  const me = load(uid);
  if (me.cop || !count(me.bag)) return false;
  me.cop = { name: officer, until: nowMs() + RULES.police.answer * 1000, fight: arrest.begin(uid, officer, me.city, count(me.bag)) };
  save(me);
  require('./career').caught(uid);                                                  // her record at work isn't clean for a while (required here: career.js requires this file)
  return true;
}

/** She vanished in the middle of a chase (page closed): some of it is gone. INSIDE db.tx(). */
function vanished(uid) {
  const me = load(uid);
  lose(me.bag, RULES.police.gone_costs); seize(me, RULES.police.gone_costs); me.calm = nowMs() + RULES.police.calm * 1000;
  save(me);
}

module.exports = {
  GAME, RULES, GOODS, ACTS: Object.keys(ACTS),                             // constants
  createTables, load, save, count,                                                  // her row
  here, upstairs, whereIs, outside, spotOf,                                              // where she stands
  news, traded, price, worth, cost, people,                                                  // the market
  pocket, held, find, bring, give, fainted, inTavern,                                // for the dungeons
  act, view, stored, wage, wanted, caught, vanished,                                              // the game
  setRand(fn) { rand = typeof fn === 'function' ? fn : Math.random; },              // tests: their own dice
  customers: CUSTOMERS,                                                             // tests: who stands where, with her purse
  forget() { seen.clear(); CUSTOMERS.forget(); },                                                       // tests: nobody is anywhere
};
