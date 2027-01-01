// Sad Girl Streets in Lumi City (src/lumi/city/streets.js, police.js, routes/streets.js): the debt, the safe, the dealers,
// Tewi's cut, the daily limits, the casino's money, jobs, houses and their safes, the police and the routes. Made-up people, coins in memory.
import { test, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, setBalance, resetLumi } from "./lumi_env.mjs";
import { serve, client } from "./pet_http.mjs";

const require = createRequire(import.meta.url);
const env = boot(), { eco, lumi, db } = env;
const S = require("../../src/lumi/city/streets.js"), cities = require("../../src/lumi/city/cities.js"), lumicity = require("../../src/lumi/city/lumicity.js"), { Police } = require("../../src/lumi/city/police.js");
const { HOUSES } = require("../../src/lumi/pet/lumihouse.js"), users = require("../../src/lumi/users.js"), tuning = require("../../src/lumi/tuning.js"), C = require("../../public/lumi/lumi-pet/city-map.js");
const srv = await serve(lumi);
const SATCHELS = "__LUMI_SATCHELS__"; let clock = Date.now();
after(() => { db.setClock(null); lumi.stopLumiGames(); srv.close(); });
beforeEach(() => { clock = Date.now(); db.setClock(() => clock); S.forget(); S.setRand(null); resetLumi(eco); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 200_000); eco.getEconomyDb().exec("DELETE FROM lumi_streets; DELETE FROM lumi_streets_market;"); setBalance(eco, SATCHELS, 0); });
afterEach(() => assert.equal(eco.getBalance(SATCHELS), eco.getEconomyDb().prepare("SELECT COALESCE(SUM(json_extract(state, '$.satchel')), 0) AS n FROM lumi_streets").get().n)); // every coin carried is somebody's, always

let next = 0;
const person = (coins = 1000) => { const id = String(444444444444444000n + BigInt(next++)); setBalance(eco, id, coins); users.remember(id, `S${next}`); return id; };
const total = () => eco.getEconomyDb().prepare("SELECT SUM(balance) AS n FROM accounts").get().n; // every coin there is
const doorsOf = (m) => m.spots.concat([...m.lots, ...m.places].map((l) => ({ id: l.id, ...l.door })));
const stand = (uid, id, city = "lumi") => { const p = doorsOf(cities.map(city)).find((s) => s.id === id); HOUSES.leave(uid); S.here(uid, { city, at: "city", inside: false, x: p.x, y: p.y }); return uid; };
const home = (uid, room = "bedroom", host = uid, kind = "flat") => { S.forget(); HOUSES.visit(uid, host, room, 500, 400, 1, kind); };
const act = (uid, action, opts = {}) => db.tx(() => S.act(uid, action, { username: "S", ...opts }));
const view = (uid) => db.tx(() => S.view(uid));
const cash = (uid, n) => { db.tx(() => { const me = S.load(uid); me.satchel += env.sgc.withdraw(uid, "S", n); S.save(me); }); return uid; }; // coins in her satchel, as if from an ATM
const bagOf = (uid) => Object.fromEntries(view(uid).bag.map((b) => [b.id, b.n]));
const give = (uid, good, n, cost) => db.tx(() => { const me = S.load(uid); me.bag[good] = { n, cost }; S.save(me); });
const some = (uid, dealer) => { stand(uid, dealer); return view(uid).stall.find((g) => g.traded && g.most >= S.RULES.bulk); };
const buyer = (uid, ok = () => true, city = "lumi") => { // beside a customer who will do: waits (the clock) until one is there
  HOUSES.leave(uid); for (let i = 0; i < 400; i++) { const w = S.customers.list(city, clock).find((x) => !x.done && ok(x)); if (w) { S.here(uid, { city, at: "city", inside: false, x: w.x, y: w.y }); return w; } clock += 60_000; } throw new Error("nobody"); };
const wants = (good, n = 1) => (w) => S.customers.most(w, good, clock) >= n;
const refused = (fn, re) => assert.throws(fn, (e) => (re.test(e.message) ? true : assert.fail(e.message)));

test("everybody starts 2,000 in debt, with empty pockets and the first goods in the bedroom safe; no coins are touched", () => {
  const p = person(7), before = total(), v = view(p);
  assert.equal(v.debt, 2000); assert.equal(v.carrying, 0); assert.equal(v.coins, 7); assert.equal(total(), before);
  home(p); const safe = view(p).store; assert.equal(safe.id, "flat"); assert.deepEqual(Object.fromEntries(safe.goods.map((g) => [g.id, g.n])), S.RULES.start_stash);
  act(p, "fetch", { good: "tea", n: 3 }); assert.deepEqual(bagOf(p), { tea: 3 });
  act(p, "stash", { good: "tea", n: 3 }); assert.equal(view(p).carrying, 0);
});

test("the safe is only in her own bedroom: not in the den, not at a friend's, not once she has gone out", () => {
  const p = person(), friend = person(); view(p);
  home(p, "den"); refused(() => act(p, "fetch", { good: "tea", n: 1 }), /aren't that many/);
  home(p, "bedroom", friend); refused(() => act(p, "fetch", { good: "tea", n: 1 }), /aren't that many/);
  home(p, "bedroom", p, "house"); assert.equal(view(p).store, undefined);  // no plot: no house, no safe in it
  home(p); clock += 1000; S.here(p, { at: "city", inside: false, x: 0, y: 0 }); assert.equal(view(p).store, undefined);
});

test("buying pays Lumi-Town, selling comes out of its bank; not one coin is made or lost", () => {
  const p = cash(person(5000), 4000), before = total(), g = some(p, "deal-down");
  const r = act(p, "buy", { good: g.id, n: 10 }), paid = 4000 - r.satchel; assert.equal(r.coins, 1000);
  assert.equal(paid, S.cost("deal-down", g.id, 10, clock) > 0 ? r.bag[0].cost : -1); assert.ok(paid >= g.buys); assert.equal(total(), before);
  refused(() => act(p, "sell", { good: g.id, n: 1 }), /hat Lumi only sells/); buyer(p, wants(g.id));
  const s = act(p, "sell", { good: g.id, n: 1 }); assert.ok(s.satchel > r.satchel); assert.equal(s.coins, 1000); assert.equal(total(), before); assert.equal(s.carrying, 9);
  give(p, g.id, 1, 100_000); buyer(p, wants(g.id)); assert.equal(act(p, "sell", { good: g.id, n: 1 }).debt, s.debt); // Tewi takes nothing of a loss
});

test("the hat Lumi only does bulk: ten at least, on her list and in the rules", () => {
  const p = cash(person(100_000), 100_000), g = some(p, "deal-down"); assert.equal(view(p).bulk, 10); assert.ok(g.buy.every(([n]) => n >= 10)); assert.equal(g.lot, S.cost("deal-down", g.id, 10, clock)); assert.equal("sell" in g, false);
  refused(() => act(p, "buy", { good: g.id, n: 9 }), /only does bulk: 10 or more/); assert.equal(act(p, "buy", { good: g.id, n: 10 }).carrying, 10);
  const poor = cash(person(50_000), 1); stand(poor, "deal-down"); assert.ok(view(poor).stall.filter((x) => x.traded).every((x) => x.buy.length === 0 && x.most === 0));
});

test("customers: the same for everybody, on clear pavement, each with a mood, and gone after a few minutes", () => {
  for (const id of cities.IDS) for (let i = 0; i < 25; i++) {
    const now = clock + i * 97_000, all = S.customers.list(id, now), map = cities.map(id); assert.equal(all.length, id === "lumi" ? 8 : 5); assert.deepEqual(S.customers.list(id, now), all); assert.equal(new Set(all.map((w) => w.name)).size, all.length);
    for (const w of all) {
      const { c, r } = C.tileOf(map, w.x, w.y); assert.ok(C.walkable(map, c, r)); assert.deepEqual(Object.keys(w.pays), S.RULES.customers[w.kind]);
      for (const [x, y] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (C.walkable(map, c + x, r + y)) { const at = C.middle(map, c + x, r + y); assert.equal(C.reach(map, at), null); assert.equal(C.beside(map, at, all).id, w.id); }
    }
  }
  const ids = new Set(S.customers.list("lumi", clock).map((w) => w.id)); assert.ok(S.customers.list("lumi", clock + 300_000).every((w) => !ids.has(w.id)));
  assert.ok(S.people("lumi").every((w) => !("wallet" in w) && !("pays" in w) && w.says && w.wants_name)); // her purse stays her secret
});

test("a customer buys what her mood wants, as far as her purse goes, then has had enough, for everybody", () => {
  const p = person(0), q = person(0), w = buyer(p, (x) => x.kind === "nod" && wants("tea", 5)(x)); give(p, "tea", 100, 0); give(p, "dust", 5, 0);
  const row = view(p).customer.goods.find((g) => g.id === "tea"), most = S.customers.most(w, "tea", clock); assert.equal(row.most, most); assert.equal(row.sell.at(-1)[0], most);
  refused(() => act(p, "sell", { good: "dust", n: 1 }), /doesn't want/); refused(() => act(p, "sell", { good: "tea", n: most + 1 }), /only pay for/);
  assert.equal(act(p, "sell", { good: "tea", n: most }).satchel, row.sell.at(-1)[1] - Math.floor(row.sell.at(-1)[1] / 4)); const s = S.customers.list("lumi", clock).find((x) => x.id === w.id); assert.equal(s.spent, row.sell.at(-1)[1]);
  db.tx(() => S.customers.paid(w, w.wallet, clock)); give(q, "tea", 5, 0); S.here(q, { city: "lumi", at: "city", inside: false, x: w.x, y: w.y }); assert.equal(view(q).customer.done, true); refused(() => act(q, "sell", { good: "tea", n: 1 }), /had enough/);
});

test("buying up a market never raises what customers pay", () => {
  const p = cash(person(1_000_000), 1_000_000), g = some(p, "deal-down"), was = S.worth("lumi", g.id, clock); act(p, "buy", { good: g.id, n: 30 }); assert.equal(S.worth("lumi", g.id, clock), was);
});

test("a market is everybody's: what one buys gets dearer for the next, and settles again", () => {
  const a = cash(person(100_001), 100_000), g = some(a, "deal-right"), was = S.price("deal-right", g.id, clock);
  act(a, "buy", { good: g.id, n: 20 }); const now = S.price("deal-right", g.id, clock); assert.ok(now > was * 1.03);
  assert.equal(S.price("deal-left", g.id, clock), S.price("deal-left", g.id, clock)); assert.ok(eco.getBalance(a) > 0);
});

test("Tewi keeps a quarter of the profit, only until she is paid", () => {
  const p = person(0), g = "tea"; view(p); let w = buyer(p, wants(g, 5)); give(p, g, 20, 0);
  const n = 5, all = S.customers.offer(w, g, n, clock), cut = Math.floor(all / 4);
  const r = act(p, "sell", { good: g, n }); assert.equal(r.satchel, all - cut); assert.equal(r.coins, 0); assert.equal(r.debt, 2000 - cut);
  db.tx(() => { const me = S.load(p); me.debt = 0; S.save(me); }); give(p, g, 20, 0); w = buyer(p, wants(g, 5));
  const more = S.customers.offer(w, g, 5, clock), had = view(p).satchel; assert.equal(act(p, "sell", { good: g, n: 5 }).satchel, had + more);
});

test("she can pay Tewi from any coins, never more than she owes, and then owes nothing", () => {
  const p = cash(person(2500), 2400), before = total(); stand(p, "tewi");
  assert.equal(act(p, "repay", { n: 300 }).debt, 1700); const r = act(p, "repay", { n: 9999 });
  assert.equal(r.debt, 0); assert.equal(r.satchel, 400); assert.equal(r.coins, 100); assert.equal(total(), before); refused(() => act(p, "repay", { n: 1 }), /owe Tewi nothing/);
  const poor = person(5); stand(poor, "tewi"); refused(() => act(poor, "repay", { n: 10 }), /satchel holds 0.*bank hasn't got/); assert.equal(view(poor).debt, 2000);
});

test("no debt grows and there is no deadline", () => { const p = person(); view(p); clock += 400 * 86400e3; assert.equal(view(p).debt, 2000); });

test("no limit on a day's profit: the whole coat sells, again and again, and what the goods cost always comes back", () => {
  const p = person(0); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 5_000_000); for (let i = 0; i < 80; i++) { // customer after customer
    give(p, "dust", 30, 0); buyer(p, wants("dust"));
    const row = view(p).customer.goods.find((g) => g.id === "dust"), had = view(p).satchel, debt = view(p).debt, n = row.sell.at(-1)[0]; assert.equal(n, row.most); assert.equal(act(p, "sell", { good: "dust", n }).satchel, had + row.sell.at(-1)[1] - Math.min(debt, Math.floor(row.sell.at(-1)[2] / 4)));
  }
  assert.ok(view(p).satchel > 15_000); assert.equal("left" in view(p), false); give(p, "dust", 2, 100_000); buyer(p, wants("dust")); assert.ok(act(p, "sell", { good: "dust", n: 1 }).satchel > 0); // at a loss, too
});

test("the mob pays when the bank runs low, and keeps its own floor", () => {
  const casino = eco.MOMIJI_CASINO_USER_ID, bank = eco.LUMI_TOWN_BANK_USER_ID;
  const sell = () => { const p = person(0); give(p, "tea", 30, 0); buyer(p, wants("tea", 5)); return act(p, "sell", { good: "tea", n: 5 }).satchel; };
  setBalance(eco, casino, 900_000); let before = total(); sell(); assert.equal(eco.getBalance(casino), 900_000); assert.equal(total(), before); // the bank is rich: not needed
  setBalance(eco, bank, 10); before = total(); const got = sell(); assert.ok(got > 0); assert.equal(eco.getBalance(casino), 900_000 - got); assert.equal(eco.getBalance(bank), 10); assert.equal(total(), before);
  setBalance(eco, casino, 250_000); setBalance(eco, bank, 10_000); sell(); assert.equal(eco.getBalance(casino), 250_000);
});

test("coats get dearer; a house bought at its plot has a safe of its own, hers alone, and more houses are more storage", () => {
  const p = cash(person(100_000), 500), q = person(100_000); stand(p, "tewi"); const c1 = view(p).coat_price; assert.equal(act(p, "coat").coat, 50); assert.ok(view(p).coat_price > c1);
  const before = total(); stand(p, "l-1-7"); const land = view(p).land; assert.equal(land.room, 250); assert.equal(land.more, false); const coins = view(p).coins, v = act(p, "house");
  assert.match(v.said, /A home of my own/); assert.equal(v.coins, coins - land.price); assert.equal(total(), before); assert.equal(v.store.id, "l-1-7"); assert.equal(v.spot.door, "l-1-7"); refused(() => act(p, "house"), /no plot for sale/);
  give(p, "brew", 10, 90); act(p, "stash", { good: "brew", n: 10 }); assert.equal(view(p).carrying, 0);
  stand(q, "l-1-7"); assert.equal(view(q).store, undefined); assert.equal(view(q).spot.kind, "door"); refused(() => act(q, "fetch", { good: "brew", n: 1 }), /aren't that many/); refused(() => act(q, "house"), /no plot for sale/);
  S.here(p, { city: "lumi", at: "l-1-7", inside: true, x: 0, y: 0 }); assert.equal(view(p).store.id, "l-1-7"); assert.ok(!S.outside("lumi").some((o) => o.uid === p)); // in her doorway: the safe is open, and no officer sees her
  S.here(q, { city: "lumi", at: "l-1-7", inside: true, x: 0, y: 0 }); assert.equal(view(q).store, undefined);
  stand(p, "l-1-8"); assert.equal(view(p).land.more, true); assert.match(act(p, "house").said, /Another house/); assert.deepEqual(view(p).store.goods, []); // a second safe, empty
  assert.deepEqual(view(p).stores.map((x) => [x.id, x.room, x.used]), [["flat", 60, 12], ["l-1-7", 250, 10], ["l-1-8", 250, 0]]);
  stand(p, "l-1-7"); assert.deepEqual(act(p, "fetch", { good: "brew", n: 10 }).bag, [{ id: "brew", name: "Oni Brew", n: 10, cost: 90 }]);
});

test("inside a house its own safe stands in the bedroom; goods keep a house from being sold or listed, and a listed house takes none", () => {
  const p = person(100_000), realty = (action, more) => db.tx(() => lumicity.act(p, action, more)); // Lumi Realty's counter
  for (const plot of ["r-1-7", "r-1-8"]) { stand(p, plot); act(p, "house"); }
  stand(p, "r-1-8"); view(p); clock += 1000; S.upstairs(p); HOUSES.visit(p, p, "bedroom", 0, 0, 1, "house"); assert.equal(view(p).store.id, "r-1-8"); give(p, "tea", 5, 5); act(p, "stash", { good: "tea", n: 5 });
  HOUSES.leave(p); stand(p, "r-1-7"); assert.deepEqual(view(p).store.goods, []);
  assert.throws(() => realty("sell", { plot: "r-1-8" }), /still 5 things/); assert.throws(() => realty("list", { plot: "r-1-8", price: lumicity.suggestedSgc("right", 1, 8) }), /still 5 things/);
  realty("list", { plot: "r-1-7", price: lumicity.suggestedSgc("right", 1, 7) }); give(p, "tea", 2, 2); refused(() => act(p, "stash", { good: "tea", n: 2 }), /on the market/);
  stand(p, "r-1-8"); act(p, "fetch", { good: "tea", n: 5 }); assert.equal(realty("sell", { plot: "r-1-8" }).said.sold, "r-1-8"); assert.equal(view(p).store, undefined); assert.equal(view(p).stores.length, 2);
});

test("things from the time of one safe for \"the house\" move to her first house", () => {
  const p = person(100_000); stand(p, "l-2-7"); act(p, "house"); db.tx(() => { const me = S.load(p); me.stash.house = { tea: { n: 3, cost: 6 } }; me.drops = []; S.save(me); });
  assert.throws(() => db.tx(() => lumicity.act(p, "sell", {})), /still 3 things/); assert.deepEqual(view(p).store.goods, [{ id: "tea", name: "Sad Girl Tea", n: 3, cost: 6 }]);
});

test("a coat and a store have an end", () => {
  const p = person(100_000); give(p, "tea", 30, 0); stand(p, "deal-down"); assert.ok(view(p).stall.every((g) => !g.traded || g.most === 0));
  const g = view(p).stall.find((x) => x.traded).id; refused(() => act(p, "buy", { good: g, n: 10 }), /room for 0/);
  db.tx(() => { const me = S.load(p); me.stash.flat = { ash: { n: 55, cost: 0 } }; S.save(me); }); home(p); refused(() => act(p, "stash", { good: "tea", n: 6 }), /room for 5/); act(p, "stash", { good: "tea", n: 5 });
});

test("a job: a parcel to a door, paid once, at walking speed, as many a day as she likes; the police don't mind", () => {
  const p = person(0); stand(p, "jobs"); const job = act(p, "job").job; assert.ok(job.pay >= S.RULES.job.base); assert.equal(S.wanted(p), false); refused(() => act(p, "job"), /still have a parcel/);
  stand(p, job.door); refused(() => act(p, "deliver"), /faster than anyone/); clock += 60_000; stand(p, "jobs"); refused(() => act(p, "deliver"), /This parcel is for/);
  stand(p, job.door); assert.equal(act(p, "deliver").coins, job.pay); refused(() => act(p, "deliver"), /no parcel/);
  let sum = eco.getBalance(p); refused(() => { stand(p, "jobs"); act(p, "job"); }, /isn't packed yet/); for (let i = 0; i < 80; i++) { clock += view(p).job_wait; stand(p, "jobs"); const j = act(p, "job").job; sum += j.pay; clock += 60_000; stand(p, j.door); act(p, "deliver"); }
  assert.equal(S.RULES.job.day, 0); assert.equal(eco.getBalance(p), sum); assert.ok(sum > 1000);
});

test("running parcels nonstop makes 800 to 1,000 SGC an hour in every city", () => {
  for (const city of cities.IDS) {
    const p = person(0), board = cities.map(city).spots.find((s) => s.kind === "jobs"); db.tx(() => { const me = S.load(p); me.city = city; S.save(me); }); const start = clock; let made = 0;
    for (let i = 0; i < 60; i++) {
      clock += view(p).job_wait; stand(p, board.id, city); const j = act(p, "job").job; made += j.pay;
      const wait = view(p).job_wait, door = [...cities.map(city).lots, ...cities.map(city).places].find((x) => x.id === j.door).door, walk = 2 * C.path(cities.map(city), board, door).length * 122; // there and back, at her pace
      assert.ok(walk < wait, `${city}: the walk is shorter than the wait`); clock += Math.ceil(walk / 2) + 50; stand(p, j.door, city); act(p, "deliver"); assert.equal(eco.getBalance(p), made);
    }
    clock += view(p).job_wait; const hour = made * 3_600_000 / (clock - start); assert.ok(hour >= 800 && hour <= 1000, `${city}: ${Math.round(hour)} an hour`);
  }
});

test("the police leave an empty coat alone, chase a full one, lose her indoors, and catch who stands still", () => {
  const p = cash(person(1000), 400), m = cities.map("lumi"), cop = new Police("lumi", { rand: () => 0.5 }), at = m.spots.find((s) => s.id === "deal-down"), t = C.tileOf(m, at.x, at.y);
  const near = () => { cop.officers.length = 1; Object.assign(cop.officers[0], { c: t.c - 5, r: t.r, way: [], chasing: null }); };
  view(p); near(); stand(p, "deal-down"); for (let i = 0; i < 6; i++) assert.deepEqual(cop.tick(), []);
  give(p, "tea", 20, 40); near(); assert.deepEqual(cop.tick(), [["chase", p]]); S.here(p, { at: "arcade", inside: true, x: 1, y: 1 }); assert.deepEqual(cop.tick(), [["lost", p]]);
  near(); stand(p, "deal-down"); let seen = []; for (let i = 0; i < 12 && !seen.includes("caught"); i++) seen = seen.concat(cop.tick().map((h) => h[0])); assert.deepEqual(seen, ["chase", "caught"]);
  assert.ok(view(p).cop.bribe >= 5); refused(() => act(p, "sell", { good: "tea", n: 1 }), /answer first/);
  const Su = require("../../public/lumi/lumi-pet/street-ui.js"), opened = [], sctx = { act() {}, open: l => opened.push(l), back: () => ({ key: "back" }), sure: () => () => {} }, held = view(p); // the page's menus
  assert.deepEqual(Su.rows(held, { kind: "street-cop" }, sctx).slice(0, 3).map(r => r.key), ["menu-attack", "menu-magic", "cop-defend"]); Su.rows(held, { kind: "street-cop" }, sctx)[1].local(); assert.deepEqual(Su.rows(held, opened[0], sctx).map(r => r.key), ["move1", "back"]);
  const v = act(p, "face", { how: "bribe" }); assert.equal(v.cop, null); assert.ok(v.satchel < 400); assert.equal(v.coins, 600); assert.equal(v.carrying, 20);
  assert.equal(S.wanted(p), false); clock += 31_000; assert.equal(S.wanted(p), true);              // a moment of peace
});

test("officers stroll like the townsfolk, and only hurry once they smell goods", () => {
  const p = cash(person(1000), 400), cop = new Police("lumi", { rand: Math.random }), o = cop.officers[0], m = cities.map("lumi"), at = m.spots.find((s) => s.id === "deal-down"), t = C.tileOf(m, at.x, at.y); cop.officers.length = 1; stand(p, "deal-down");
  const steps = (n) => { let moved = 0; for (let i = 0; i < n; i++) { const was = `${o.c},${o.r}`; cop.tick(); if (`${o.c},${o.r}` !== was) moved++; } return moved; };
  cop.tick(); Object.assign(o, { c: t.c - 5, r: t.r, way: [] }); const slow = steps(70); assert.ok(slow >= 5 && slow <= 11, `${slow} steps`);       // a tile every 7 turns: 1.2 s
  give(p, "tea", 20, 40); Object.assign(o, { c: t.c - 5, r: t.r, way: [] }); cop.tick(); assert.equal(o.chasing, p); assert.equal(steps(3), 3);      // after her: a tile every turn
});

test("the ATM: coins between bank and satchel, only there, never more than there are, and none are made", () => {
  const p = person(1000), before = total(); stand(p, "deal-down"); refused(() => act(p, "withdraw", { n: 10 }), /no ATM/); refused(() => act(p, "deposit", { n: 10 }), /no ATM/); stand(p, "atm-down"); assert.equal(view(p).spot.kind, "atm");
  let v = act(p, "withdraw", { n: 700 }); assert.deepEqual([v.coins, v.satchel], [300, 700]); assert.throws(() => act(p, "withdraw", { n: 301 }), (e) => e.status === 402); refused(() => act(p, "deposit", { n: 701 }), /only 700/);
  for (const n of [0, -5, 1.5, null]) { refused(() => act(p, "withdraw", { n }), /At least one/); refused(() => act(p, "deposit", { n }), /At least one/); }
  v = act(p, "deposit", { n: 200 }); assert.deepEqual([v.coins, v.satchel], [500, 500]); v = act(p, "deposit", { n: 500 }); assert.match(v.said, /empty/); assert.equal(v.satchel, 0); assert.equal(total(), before);
  for (const id of cities.IDS) assert.ok(cities.map(id).spots.some((s) => s.kind === "atm"), id); // one at least in every city
  const Ui = require("../../public/lumi/lumi-pet/street-ui.js"), sent = [], rows = Ui.rows(view(p), { kind: "street" }, { act: (x) => sent.push(x), back: () => ({}), sure: (k, a, s) => () => sent.push(s) }); rows.filter((r) => r.local).forEach((r) => r.local()); assert.deepEqual(sent.map((x) => [x.action, x.n]), [100, 500, 1000].map((n) => ["withdraw", n]));
});

test("only the satchel is at risk: a lost fight or no answer empties it, vanishing costs a third, running and winning nothing; the bank is never touched", () => {
  const p = cash(person(10_000), 900), before = total(), grab = () => { give(p, "tea", 20, 40); db.tx(() => S.caught(p, "Officer Komachi")); }, lose = () => { const saves = require("../../src/lumi/pet/save.js"); db.tx(() => { const it = saves.load(p, { now: clock, seen: false }); it.wound = 0.97; saves.save(p, it); }); grab(); let k = 0; S.setRand(() => (k++ % 2 ? 0.05 : 0.95)); let v = view(p); for (let i = 0; i < 200 && v.cop; i++) v = act(p, "face", { how: "run" }); return v; };
  S.setRand(() => 0.1); grab(); let v = act(p, "face", { how: "run" }); assert.equal(v.satchel, 900); grab(); v = act(p, "face", { how: "drop" }); assert.equal(v.satchel, 900);
  grab(); db.tx(() => { const me = S.load(p); me.cop = null; S.save(me); }); db.tx(() => S.vanished(p)); assert.equal(view(p).satchel, 594);
  v = lose(); assert.match(v.said, /594 SGC in my satchel. What's in the bank is safe/); assert.equal(v.satchel, 0); assert.equal(v.coins, 9100);
  cash(p, 100); grab(); clock += 46_000; assert.equal(view(p).satchel, 0); assert.equal(view(p).coins, 9000); assert.equal(total(), before);
});

test("the taxman and the leaderboard never see the satchels", () => {
  cash(person(5000), 5000); const r = eco.collectMonthlyTaxes(); assert.ok(!r.details.some((d) => d.userId === SATCHELS)); assert.ok(!eco.getTopHolders(50).some((d) => d.user_id === SATCHELS));
});

test("bribe, run, drop, say nothing, or close the page: each has its price", () => {
  const p = person(500), grab = () => { give(p, "tea", 20, 40); db.tx(() => S.caught(p, "Officer Komachi")); };
  grab(); refused(() => act(p, "face", { how: "bribe" }), /satchel holds 0. An ATM/); assert.ok(view(p).cop); assert.equal(view(p).coins, 500); // no coins with her: still held, and the bank stays out of it
  S.setRand(() => 0.1); act(p, "face", { how: "run" }); assert.equal(view(p).carrying, 20);
  S.setRand(() => 0.95); grab(); act(p, "face", { how: "run" }); assert.ok(view(p).cop); assert.equal(view(p).carrying, 20); // no way through: a turn lost, not the goods
  act(p, "face", { how: "drop" }); assert.equal(view(p).carrying, 0);
  grab(); clock += 46_000; assert.equal(view(p).cop, null); assert.equal(view(p).carrying, 13);     // 7 of 20 gone
  give(p, "tea", 20, 40); db.tx(() => S.vanished(p)); assert.equal(view(p).carrying, 13);
});

test("an officer is fought with Lumi's own skills: level, moves, MP, items and speed; a win keeps the goods, a loss costs half", () => {
  const saves = require("../../src/lumi/pet/save.js"), B = require("../../src/lumi/dungeon/lumibattle.js"), Ui = require("../../public/lumi/lumi-pet/street-ui.js");
  const p = person(100), before = total(), pet = (fn) => db.tx(() => { const it = saves.load(p, { now: clock, seen: false }); const out = fn(it); saves.save(p, it); return out; });
  const grab = (n = 20) => { give(p, "tea", n, 40); db.tx(() => S.caught(p, "Officer Komachi")); return view(p).cop.fight; };
  const tree = B.CATALOG.trees[0].nodes.filter((x) => x.kind === "move").map((x) => x.id); pet((it) => { it.level = 12; it.glow = "zephyr"; it.potions = 1; it.kit = { ether: 1 }; it.skills = tree; it.moves = ["pounce", "glow-spark", tree[0]]; it.stat_points = { ...it.stat_points, attack: 11, magic: 30, hp: 20, speed: 16 }; });
  let f = grab(); assert.equal(f.player.level, 12); assert.equal(f.enemy.level, 12); assert.deepEqual(f.player.moves.map((m) => m.id), ["pounce", "glow-spark", tree[0]]); assert.equal(f.player.element, "wind"); assert.deepEqual(f.enemy.weak, ["wind"]);
  assert.ok(f.run > 55); assert.deepEqual(f.items.map((i) => [i.id, i.n]), [["potion", 1], ["ether", 1]]); assert.equal(db.tx(() => S.caught(p, "x")), false); // one officer at a time
  const sent = [], menuOf = (menu) => Ui.rows(view(p), { kind: "street-cop", menu }, { act: (x) => sent.push(x), open() {}, back: () => ({}), sure: (k, a, s) => () => sent.push(s) }); assert.match(menuOf("magic")[0].hint, /Super effective/); menuOf("attack")[1].local(); menuOf().at(-1).local(); assert.deepEqual(sent, [{ action: "face", how: "move2" }, { action: "face", how: "drop" }]);
  refused(() => act(p, "face", { how: "move3" }), /doesn't have that move/); refused(() => act(p, "face", { how: "potion" }), /full health/); refused(() => act(p, "face", { how: "x-attack" }), /None|doesn't know/);
  S.setRand(() => 0.5); let v = act(p, "face", { how: "move1" }); assert.match(v.said, /super effective/); assert.ok(v.cop.fight.player.hp < v.cop.fight.player.hpMax); assert.ok(v.cop.until > 44_000);
  const hurt = v.cop.fight.player.hp; v = act(p, "face", { how: "potion" }); assert.match(v.said, /potion restores/); assert.equal(pet((it) => it.potions), 0); assert.ok(hurt > 0); refused(() => act(p, "face", { how: "potion" }), /None of those|full health/);
  for (let i = 0; i < 40 && v.cop; i++) v = act(p, "face", { how: "move1" }); assert.match(v.said, /lie-down.*EXP/); assert.equal(v.carrying, 20); assert.equal(pet((it) => it.wins), 1); assert.ok(pet((it) => it.wound) > 0); assert.equal(S.wanted(p), false); clock += 61_000; assert.equal(S.wanted(p), true);
  pet((it) => { it.level = 1; it.wound = 0.95; it.stat_points = Object.fromEntries(B.STAT_KEYS.map((k) => [k, 0])); it.skills = []; it.moves = ["pounce"]; }); f = grab(50); assert.ok(f.enemy.hpMax > f.player.hp); v = act(p, "face", { how: "move0" }); for (let i = 0; i < 40 && v.cop; i++) v = act(p, "face", { how: "move0" });
  assert.match(v.said, /empties half my coat: 25 things/); assert.equal(v.carrying, 25); assert.equal(pet((it) => it.losses), 1); assert.equal(total(), before); // and never a coin made
});

test("six cities, each whole: every door, dealer, board and plot can be walked to from the station", () => {
  assert.deepEqual(cities.IDS, ["lumi", "bamboo", "scarlet", "docks", "forest", "hell"]);
  for (const id of cities.IDS) { const m = cities.map(id), kinds = m.spots.map((s) => s.kind); assert.equal(cities.check(cities.LAYOUTS[id], m), cities.LAYOUTS[id]); for (const k of ["train", "jobs"]) assert.equal(kinds.filter((x) => x === k).length, 1, id); assert.ok(kinds.filter((x) => x === "dealer").length >= 2 && !kinds.includes("drop") && m.lots.length >= 8, id);
    for (const g of [...cities.LAYOUTS[id].cheap, ...cities.LAYOUTS[id].dear]) assert.ok(S.GOODS.some((x) => x.id === g), g); }
  const names = cities.IDS.flatMap((id) => cities.LAYOUTS[id].officers); assert.equal(new Set(names).size, 12);
  const broken = structuredClone(cities.LAYOUTS.docks); broken.downtown.rows[13] = "w".repeat(35); assert.throws(() => cities.check(broken, C.build(broken, {})), /Kappa Docks/);
});

test("the train: a fare, another city, and nothing works in a city she isn't in; without coins she hops over the gate", () => {
  const p = person(100), before = total(); stand(p, "train"); assert.equal(view(p).trains.length, 5); refused(() => act(p, "train", { to: "lumi" }), /Which city/); refused(() => act(p, "train", { to: "moon" }), /Which city/);
  const v = act(p, "train", { to: "docks" }); assert.equal(v.city, "docks"); assert.equal(v.coins, 90); assert.equal(total(), before); assert.equal(v.spot.kind, null);
  stand(p, "deal-down"); assert.equal(view(p).spot.kind, null);                                    // her page says Lumi City: she isn't there
  stand(p, "doc-deal-1", "docks"); assert.equal(view(p).spot.kind, "dealer"); home(p); assert.equal(view(p).store, undefined); // nor is her bed
  cash(p, 50); stand(p, "doc-train", "docks"); const coin = act(p, "train", { to: "lumi" }); assert.deepEqual([coin.satchel, coin.coins], [40, 40]); stand(p, "atm-down"); act(p, "deposit", { n: 40 }); db.tx(() => { const me = S.load(p); me.city = "docks"; S.save(me); });
  setBalance(eco, p, 3); stand(p, "doc-train", "docks"); const w = act(p, "train", { to: "lumi" }); assert.equal(w.city, "lumi"); assert.equal(w.coins, 3); home(p); assert.equal(view(p).store.id, "flat");
});

test("goods are cheap here and dear there, houses in every city, and a parcel stays in its city", () => {
  const avg = (d, g) => { let sum = 0; for (let i = 0; i < 300; i++) sum += S.price(d, g, clock + i * 400_000); return sum / 300; }; assert.ok(avg("for-deal-1", "shroom") * 1.7 < avg("doc-deal-1", "shroom"));
  const p = person(90_000);
  for (const [city, plot, lane] of [["bamboo", "b-1-2", "Dango Lane"], ["hell", "h-1-5", "Ember Lane"]]) {
    db.tx(() => { const me = S.load(p); me.city = city; S.save(me); }); stand(p, plot, city); assert.match(act(p, "house").said, new RegExp(lane)); give(p, "tea", 5, 5); act(p, "stash", { good: "tea", n: 5 }); assert.equal(view(p).store.goods[0].n, 5);
  }
  stand(p, "hel-train", "hell"); assert.equal(view(p).trains.find((t) => t.id === "bamboo").houses, 1); assert.equal(view(p).stores.length, 3);
  stand(p, "hel-jobs", "hell"); const job = act(p, "job").job; assert.match(job.address, /Old Hell Alley/); clock += 60_000; stand(p, job.door, "hell"); assert.match(act(p, "deliver").said, /Delivered/);
});

test("a daily limit set by an admin counts for all work together, a ref pays once, and no coin is made", () => {
  const p = person(0), before = total(), day = 1000, pay = (n, kind, ref) => db.tx(() => S.wage(p, "Doll", n, kind, ref));
  tuning.setGame("jobs", "dailyCap", day, "test"); assert.equal(pay(day - 10, "shift", `lumi-test:${p}:1`).paid, day - 10); assert.equal(pay(50, "shift", `lumi-test:${p}:1`).duplicate, true);
  const last = pay(50, "delivery", `lumi-test:${p}:2`); assert.equal(last.paid, 10); assert.equal(last.capped, true); assert.equal(pay(5, "shift", `lumi-test:${p}:3`).paid, 0); assert.equal(total(), before); tuning.setGame("jobs", "dailyCap", null, "test");
});

test("what isn't there can't be done: wrong spots, wrong numbers, wrong goods, a silent page", () => {
  const p = person(); stand(p, "tewi"); refused(() => act(p, "buy", { good: "tea", n: 1 }), /nobody selling/); stand(p, "deal-down");
  for (const n of [0, -1, 1.5, NaN, null, "3"]) refused(() => act(p, "buy", { good: "tea", n }), /At least one/); refused(() => act(p, "buy", { good: "__proto__", n: 1 }), /don't know those/); refused(() => act(p, "toString"), /don't know how/);
  clock += 21_000; refused(() => act(p, "buy", { good: "tea", n: 1 }), /nobody selling/);
});

test("over HTTP: standing somewhere, looking and trading; a stranger is sent away", async () => {
  db.setClock(null); const p = cash(person(5000), 4000), c = client(srv.port, p, "Streety"), spot = cities.map("lumi").spots.find((s) => s.id === "deal-down");
  const town = await c.post("lumi-pet/town", { at: "city", inside: false, district: "down", x: spot.x, y: spot.y, face: 1 }); assert.equal(town.status, 200); assert.ok(Array.isArray(town.json.police)); assert.equal(town.json.people.length, 8);
  const v = await c.get("lumi-pet/streets"); assert.equal(v.status, 200); assert.equal(v.json.spot.kind, "dealer"); const g = v.json.stall.find((x) => x.traded && x.most);
  const r = await c.post("lumi-pet/streets", { action: "buy", good: g.id, n: 10 }); assert.equal(r.status, 200); assert.equal(r.json.carrying, 10); assert.match(r.json.said, /Bought 10/);
  assert.equal((await c.post("lumi-pet/streets", { action: "buy", good: "gold", n: 1 })).status, 422); assert.equal((await c.post("lumi-pet/streets", { action: "sell", good: g.id, n: 5 })).status, 409);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/lumipet/api/lumi-pet/streets`)).status, 401);
});

test("every city is drawn whole in its own colours, day and night, and the station lists the other five", () => {
  const Art = require("../../public/lumi/lumi-pet/city-art.js"), Ui = require("../../public/lumi/lumi-pet/street-ui.js"), skies = new Set();
  for (const id of cities.IDS) for (const night of [false, true]) {
    const m = cities.map(id), svg = Art.scene(m, m.chunks.map((c) => Art.chunk(m, c, {}, night)), { x: 0, w: 1600 }, night);
    assert.doesNotMatch(svg, /undefined|NaN|\[object/, id); for (const s of m.spots) assert.ok(svg.includes(`data-thing="spot:${s.id}"`)); for (const p of m.places) assert.ok(svg.includes(`data-thing="place:${p.id}"`));
    skies.add(/fill="(#[0-9a-f]{6})"/.exec(svg)[1]);
  }
  assert.equal(skies.size, 6);
  const p = person(100), sent = []; stand(p, "train"); const rows = Ui.rows(view(p), { kind: "street" }, { act: (x) => sent.push(x), back: () => ({ key: "back" }) });
  assert.deepEqual(rows.map((r) => r.key), ["train-bamboo", "train-scarlet", "train-docks", "train-forest", "train-hell", "back"]); rows[2].local(); assert.deepEqual(sent, [{ action: "train", to: "docks" }]);
});

test("every officer's step reaches the pages with its city's name: without it the page drops them, and officers leap", () => {
  const { relay } = require("../../src/lumi/routes/town.js"), { cityOf } = require("../../src/lumi/town/lumitown.js"), page = require("node:fs").readFileSync(new URL("../../public/lumi/lumi-pet/game.js", import.meta.url), "utf8");
  const place = ["downtown", "city:downtown", "city"].find((p) => cityOf(p) === "lumi"); assert.ok(place, "a place in Lumi City"); const data = { kind: "police", city: "lumi", officers: [{ id: 0 }] };
  assert.deepEqual(relay("police", data, "1", place), ["police", { city: "lumi", officers: [{ id: 0 }] }]); assert.equal(relay("police", { ...data, city: "docks" }, "1", place), null); assert.match(page, /p\.city === cityId/);
});
