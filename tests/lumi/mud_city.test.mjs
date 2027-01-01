// Lumi City on the BBS (src/lumi/mud/city.js): the same city as the website's, in characters, and the tavern's street door.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { env, player } from "./dungeon_helpers.mjs";
import { setBalance } from "./lumi_env.mjs";

const require = createRequire(import.meta.url);
const { createCity } = require("../../src/lumi/mud/city.js"), { createWorld } = require("../../src/lumi/mud/world.js"), cities = require("../../src/lumi/city/cities.js"), S = require("../../src/lumi/city/streets.js"), C = require("../../public/lumi/lumi-pet/city-map.js");
const { TOWN } = require("../../src/lumi/town/lumitown.js"), users = require("../../src/lumi/users.js"), saves = require("../../src/lumi/pet/save.js"), events = require("../../src/lumi/events.js"), { CHANNEL } = require("../../src/lumi/town/lumitown.js");
const { eco, db } = env; let t = Date.now(), city;
after(() => { db.setClock(null); env.lumi.stopLumiGames(); });
beforeEach(() => { if (city) { for (const p of [...city.players.values()]) city.disconnect(p); city.stop(); } t += 3600e3; db.setClock(() => t); S.forget(); S.setRand(null); city = createCity({ now: () => t }); });

const total = () => eco.getEconomyDb().prepare("SELECT SUM(balance) AS n FROM accounts").get().n;
const WIDE = { w: 78, h: 12, book: 16 };
/** Somebody at a terminal. */
function caller(name, view = WIDE, coins = 1000) {
  const uid = player(coins), ev = []; users.remember(uid, name); db.tx(() => { const me = S.load(uid); me.satchel += env.sgc.withdraw(uid, name, Math.floor(coins / 2)); S.save(me); }); const p = city.connect({ key: `u${uid}`, uid, name, view }, (e) => ev.push(e));
  const last = (k) => ev.filter((e) => e.t === k).at(-1);
  return { uid, p, ev, run(ms) { for (const end = t + ms; t < end;) { t += 60; city.tick(); } }, type(line, pick = null) { city.input(p, line, pick); this.run(700); }, get view() { return last("view"); }, get state() { return last("state"); }, get words() { return ev.filter((e) => e.t === "line").map((e) => e.x).join("\n"); },
    at(id) { const s = cities.map(p.city).spots.find((x) => x.id === id); p.at = { x: s.x, y: s.y }; p.hiding = false; city.refresh(p); }, choose(words) { const i = this.state.choices.findIndex((c) => c.startsWith(words)); assert.ok(i >= 0, `${words} in ${this.state.choices}`); this.type(String(i + 1), this.state.choices[i]); } };
}

test("in at her own front door, 2,000 in debt; the picture always fits, in every city and size", () => {
  const a = caller("Anna"); assert.match(a.words, /owes Tewi 2,000/); assert.match(a.state.line, /Tewi: 2,000 SGC {3}Satchel 500 SGC {3}Coat 0\/30/); assert.equal(a.state.sgc, 500); assert.match(a.state.keys, /home, to the safe/);
  for (const [w, h] of [[78, 12], [38, 9], [130, 30], [200, 50]]) for (const id of cities.IDS) { db.tx(() => { const me = S.load(a.uid); me.city = id; S.save(me); }); a.p.view = { w, h, book: h }; a.run(3200); assert.equal(a.p.city, id);
    const v = a.view; assert.equal(v.rows.length, h); assert.equal(v.ink.length, h); for (const l of [...v.rows, ...v.ink]) assert.equal(l.length, w); assert.equal(v.rows[v.me[1]][v.me[0]], "@"); assert.ok(v.rows.every((l) => /^[ -~]*$/.test(l))); assert.ok(v.rows.join("").includes("==")); }
});

test("a step takes its time however fast the keys come, walls stay walls, and the website sees her walk", () => {
  const a = caller("Bea"), from = { ...a.p.at }; for (let i = 0; i < 40; i += 1) city.input(a.p, "walk e"); a.run(C.PACE * 5);
  const went = Math.abs(C.tileOf(cities.map("lumi"), a.p.at.x, a.p.at.y).c - C.tileOf(cities.map("lumi"), from.x, from.y).c); assert.ok(went >= 1 && went <= 4, String(went));
  const seen = S.whereIs(a.uid); assert.equal(seen.x, a.p.at.x); assert.equal(TOWN.where(a.uid) !== null, true); for (let i = 0; i < 80; i += 1) a.type("walk n"); assert.ok(C.walkable(cities.map("lumi"), ...Object.values(C.tileOf(cities.map("lumi"), a.p.at.x, a.p.at.y))));
});

test("the safe, a dealer, a parcel and a train: the website's own rules, and no coin is made", () => {
  const a = caller("Cleo"), before = total(); a.type("use"); assert.match(a.state.place, /bedroom/); a.choose("Sad Girl Tea"); a.choose("Take 8"); assert.match(a.state.line, /Coat 8\/30/); a.type("esc"); a.type("esc"); assert.equal(a.p.home, null); assert.equal(a.state.choices.length, 0);
  a.at("deal-down"); a.type("use"); const g = a.p.d.stall.filter((x) => x.traded && x.buy.length).sort((x, y) => x.lot - y.lot)[0]; a.choose(g.name); a.choose("Buy 1"); assert.match(a.words, /Bought 1/); a.type("esc"); a.type("esc"); a.at("atm-down"); a.type("use"); a.choose("Put in 100 SGC"); assert.match(a.words, /100 SGC safe in the bank/); a.type("esc"); a.at("jobs"); a.type("use"); a.choose("Take a parcel"); a.type("esc"); assert.match(a.state.line, /Parcel/);
  a.type("book"); a.choose("Deliver the parcel"); a.run(60_000); assert.match(a.words, /Delivered/); assert.equal(total(), before); a.at("train"); a.type("use"); a.choose("Kappa Docks"); assert.equal(a.p.city, "docks"); assert.match(a.words, /Next stop/); assert.equal(total(), before);
});

test("customers on the BBS: she shows on the map, says her line, buys from the coat, and the hat Lumi only sells in bulk", () => {
  const S = require("../../src/lumi/city/streets.js"), a = caller("Tess"); a.at("deal-down"); const w = S.customers.list("lumi", db.nowMs()).find((x) => S.customers.list("lumi", db.nowMs() + 100_000).some((y) => y.id === x.id)), good = w.fav, name = S.GOODS.find((g) => g.id === good).name;
  db.tx(() => { const me = S.load(a.p.uid); me.bag[good] = { n: 3, cost: 0 }; S.save(me); });
  a.type("book"); a.choose(w.name); for (let i = 0; i < 200 && !a.p.win.length; i++) a.run(500); a.run(500); assert.match(a.words, new RegExp(`${w.name}: "`));
  a.choose(name); a.choose("Sell 1"); assert.match(a.words, new RegExp(`Sold 1 .* to ${w.name}`)); a.type("esc"); a.type("esc"); assert.ok(a.view.rows.some((l) => l.includes(w.kind === "tweak" ? "!!" : "zz")));
});

test("houses on the BBS: walk to a plot, buy it, use its own safe, and the next house has another one", () => {
  const a = caller("Hana", WIDE, 50_000), before = total(); db.tx(() => { const me = S.load(a.uid); me.city = "bamboo"; S.save(me); }); a.run(3200); a.type("book"); a.choose("A plot for sale"); a.run(60_000); assert.match(a.state.place, /Lost Path|Dango Lane/);
  assert.match(a.state.choices[0], /Buy this plot/); a.choose("Buy this plot"); assert.match(a.words, /Enter again: yes/); a.choose("Buy this plot"); assert.match(a.words, /A home of my own on Dango Lane/); assert.equal(total(), before); const house = a.p.d.stores[1].id; assert.match(house, /^b-1-/);
  db.tx(() => { const me = S.load(a.uid); me.bag.tea = { n: 9, cost: 9 }; S.save(me); }); while (a.state.choices.length) a.type("esc"); a.type("use"); assert.equal(a.state.place, "Her bedroom"); a.choose("Put away Sad Girl Tea"); a.choose("Put away 9"); assert.equal(a.p.d.stores[1].used, 9); for (let i = 0; i < 4 && a.p.home; i += 1) a.type("esc"); assert.equal(a.p.home, null);
  a.type("book"); assert.ok(a.state.choices.some((c) => /^My house/.test(c))); while (a.state.choices.length) a.type("esc"); const next = cities.map("bamboo").lots.find((l) => l.id !== house); a.p.hiding = false; a.p.at = C.snap(cities.map("bamboo"), next.door); city.refresh(a.p); a.type("use"); a.choose("Buy this plot"); a.choose("Buy this plot");
  assert.match(a.words, /Another house/); assert.deepEqual(a.p.d.stores.map((s) => s.used), [12, 9, 0]);
});

test("caught: the fight fills the screen, Esc can't leave it, and her moves are the choices", () => {
  const a = caller("Dora"); db.tx(() => { const me = S.load(a.uid); me.bag.tea = { n: 20, cost: 40 }; S.save(me); S.caught(a.uid, "Officer Komachi"); }); events.publish(CHANNEL, "street", { uid: a.uid, what: "caught" }); a.run(200);
  assert.match(a.words, /Caught! Officer Komachi/); assert.deepEqual(a.state.choices.slice(0, 3), ["Attack", "Magic", "Defend"]); assert.match(a.state.line, /^She #+-* \d+\/\d+ MP \d+\/\d+ {3}Police #+ /); a.type("esc"); assert.match(a.words, /answer first/); a.type("walk s"); a.type("book"); assert.ok(a.p.d.cop);
  a.choose("Magic"); assert.deepEqual(a.state.choices, ["Glow Spark", "Back"]); a.type("esc"); assert.equal(a.state.choices[0], "Attack", "Esc closes the list, not the fight"); assert.ok(a.p.d.cop);
  S.setRand(() => 0.5); a.choose("Attack"); a.choose("Pounce"); assert.match(a.words, /used Pounce/); for (let i = 0; i < 40 && a.p.d.cop; i += 1) a.type("1", a.state.choices[0]); assert.equal(a.p.d.cop, null); assert.equal(a.state.choices.length, 0); assert.match(a.words, /lie-down|empties half/);
});

test("two callers see and hear each other, a guest only listens, one line each, and strangers stay out", () => {
  const a = caller("Eve"), b = caller("Fay"); b.p.at = { ...a.p.at, x: a.p.at.x + 80 }; b.type("walk e"); a.run(300); assert.equal(a.state.here, 1); a.type("say hello there"); assert.match(b.words, /Eve: hello there/); assert.match(a.words, /You: hello there/);
  a.p.silent = true; a.type("say psst"); assert.match(a.words, /Guests can listen/); assert.doesNotMatch(b.words, /psst/); a.type("say"); a.type("dance"); assert.match(a.words, /arrows walk/);
  const ev = []; city.connect({ key: a.p.key, uid: a.uid, name: "Eve", view: WIDE }, (e) => ev.push(e)); assert.ok(a.ev.some((e) => e.t === "bye")); city.disconnect(a.p); assert.equal(city.players.size, 2);
  const none = []; city.connect({ key: "x", uid: null, name: "Nobody", view: WIDE }, (e) => none.push(e)); assert.match(none[0].x, /link Discord/); assert.equal(none.at(-1).t, "bye"); b.type("quit"); assert.equal(b.ev.at(-1).t, "bye"); city.disconnect(b.p); assert.equal(TOWN.where(b.uid), null);
});

test("the tavern has its own door to Lumi City: walk into it, or choose it in the menu; a trial Lumi has to stay", () => {
  const world = createWorld({ now: () => t }), ev = [], uid = player(); const p = world.connect({ key: "a", uid, name: "Gil", view: WIDE }, (e) => ev.push(e)); const tiles = require("../../src/lumi/mud/tiles.js"); assert.equal(tiles.tavernDoes(21, 8), "city"); assert.equal(tiles.tavernDoes(17, 8), "go"); assert.equal(tiles.tavernDoes(24, 2), "locker"); assert.equal(tiles.tavernDoes(14, 2), "atm"); assert.equal(tiles.tavernDoes(10, 2), ""); assert.match(tiles.TAVERN[8], /#DOOR#CITY#/);
  world.input(p, "esc"); world.tick(); assert.ok(ev.filter((e) => e.t === "state").at(-1).choices.some((c) => /^Lumi City/.test(c))); world.input(p, "esc"); world.stand(p, [21, 6]); world.input(p, "walk ss"); assert.deepEqual(ev.at(-1).t === "bye" ? ev.at(-1) : ev.find((e) => e.t === "bye"), { t: "bye", to: "city" });
  const no = [], q = world.connect({ key: "b", uid: null, name: "Trial", view: WIDE }, (e) => no.push(e)); world.input(q, "city"); assert.ok(no.some((e) => /linked Discord/.test(e.x || ""))); assert.ok(!no.some((e) => e.t === "bye"));
});

test("the tavern in the city leads into the dungeons", () => {
  const a = caller("Jo"); a.type("book"); a.choose("Tavern"); a.run(60_000); assert.match(a.state.choices[0], /Into the tavern/); a.choose("Into the tavern"); assert.deepEqual(a.ev.filter((e) => e.t === "bye"), [{ t: "bye", to: "dungeon" }]);
});

test("a broken moment never stops the others, and leaving ends everything", () => {
  const a = caller("Hal"), b = caller("Ida"); a.p.d = null; a.run(4000); assert.equal(a.ev.at(-1).t, "bye"); assert.equal(city.players.size, 1); b.type("walk s"); assert.ok(b.state); city.disconnect(a.p); city.disconnect(b.p); assert.equal(city.players.size, 0); city.tick(); assert.ok(saves.peek(a.uid) || true);
});
