// Work in Lumi City (src/lumi/city/career.js, routes/career.js, public/lumi/lumi-pet/job-rules.js): the three minigames,
// what a shift pays, the limits, stats, promotions, the clean record and the route. Made-up people, coins in memory.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, setBalance, resetLumi } from "./lumi_env.mjs";
import { serve, client } from "./pet_http.mjs";
import { perfect } from "./job_bot.mjs";

const require = createRequire(import.meta.url);
const { eco, lumi, db } = boot();
const W = require("../../src/lumi/city/career.js"), S = require("../../src/lumi/city/streets.js"), cities = require("../../src/lumi/city/cities.js"), J = require("../../public/lumi/lumi-pet/job-rules.js");
const users = require("../../src/lumi/users.js");
const srv = await serve(lumi);
let clock = Date.now();
after(() => { db.setClock(null); lumi.stopLumiGames(); srv.close(); });
beforeEach(() => { clock = Date.UTC(2026, 11, 31, 20); db.setClock(() => clock); S.forget(); resetLumi(eco); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 200_000); eco.getEconomyDb().exec("DELETE FROM lumi_streets; DELETE FROM lumi_career;"); });

let next = 0;
const person = (coins = 0) => { const id = String(455444444444444000n + BigInt(next++)); setBalance(eco, id, coins); users.remember(id, `W${next}`); return id; };
const total = () => eco.getEconomyDb().prepare("SELECT SUM(balance) AS n FROM accounts").get().n; // every coin there is
const stand = (uid, id) => { const s = cities.map("lumi").spots.find((x) => x.id === id); S.here(uid, { city: "lumi", at: "city", inside: false, x: s.x, y: s.y }); return uid; };
const act = (uid, action, opts) => db.tx(() => W.act(uid, action, opts, "W"));
const view = (uid) => db.tx(() => W.view(uid));
const set = (uid, change) => db.tx(() => { const me = W.load(uid); W.save(uid, Object.assign(me, change)); });
const refused = (fn, re) => assert.throws(fn, (e) => (re.test(e.message) ? true : assert.fail(e.message)));
const AT = { janitor: "holdings", switchboard: "holdings", barista: "coffee" };
const shift = (uid, job, log, secs = 60) => { stand(uid, AT[job]); const { shift: s } = act(uid, "start", { job }); clock += secs * 1000; return act(uid, "finish", { id: s.id, log: log === undefined ? perfect(job, s.seed) : log }); };

test("every seed gives a shift that can be done perfectly, and the same one each time", () => {
  for (const job of Object.keys(J.SECONDS)) for (let seed = 1; seed <= 300; seed++) {
    const p = J.plan(job, seed), r = J.run(job, seed, perfect(job, seed));
    assert.ok(r && Math.abs(r.score - 1) < 1e-9, `${job} ${seed}: ${r && r.score}`); assert.ok(r.least < p.seconds * 1000, `${job} ${seed} takes ${r.least}`);
    assert.deepEqual(J.plan(job, seed), p);
  }
  assert.equal(J.plan("ceo", 1), null); assert.equal(J.run("toString", 1, ""), null);
});

test("the janitor: big enough floors, no crossing wet tiles or furniture, a fresh start and moving on", () => {
  for (let seed = 1; seed <= 300; seed++) J.plan("janitor", seed).floors.forEach((f, i) => assert.ok(f.tiles >= [14, 20, 25][i], `${seed}/${i}: ${f.tiles}`));
  const p = J.plan("janitor", 7), g = J.mop(p), way = perfect("janitor", 7), back = { u: "d", d: "u", l: "r", r: "l" };
  assert.equal(g.step(way[0]), true); assert.equal(g.step(back[way[0]]), false); assert.equal(g.count, 2);      // wet behind her
  assert.equal(J.run("janitor", 7, way[0] + back[way[0]]), null); assert.equal(g.step("x"), true); assert.equal(g.count, 1);
  assert.equal(J.run("janitor", 7, way[0] + "x" + way).score, 1); const lazy = J.run("janitor", 7, "nnn"); assert.ok(lazy.score < 0.1); assert.equal(J.run("janitor", 7, "nnnn"), null); assert.equal(J.run("janitor", 7, "q"), null);
});

test("the barista: each wrong part and a bad pour cost their share", () => {
  const seed = 5, log = perfect("barista", seed), c = J.plan("barista", seed).customers[0], wrong = log.map((x) => x.slice());
  wrong[0][0] = (wrong[0][0] + 1) % 4; assert.ok(Math.abs(J.run("barista", seed, wrong).score - (1 - 0.2 / 5)) < 1e-9);
  assert.ok(Math.abs(J.served(c, [...c.order, 0]) - 0.6) < 1e-9); assert.ok(Math.abs(J.served(c, [...c.order, 60000]) - 0.6) < 0.35); // nothing poured, or all over the counter
  assert.equal(J.run("barista", seed, log.slice(0, 2)).score.toFixed(6), "0.400000");
  for (const bad of [[[9, 0, 0, 1]], [[0, 0, 0]], [[0, 0, 0, -1]], [[0, 0, 0, 1.5]], [null], "x", [...log, log[0]]]) assert.equal(J.run("barista", seed, bad), null);
});

test("the switchboard: wrong lines are lost, and nobody can be plugged in before they ring, after they hang up, or twice", () => {
  const seed = 9, log = perfect("switchboard", seed), p = J.plan("switchboard", seed), c = p.calls[0], one = [[c.at, 0, c.line]];
  assert.ok(p.calls.at(-1).at + p.calls.at(-1).patience <= p.seconds * 1000 + 6000); assert.equal(J.run("switchboard", seed, one).score, 1 / p.calls.length);
  assert.equal(J.run("switchboard", seed, [[c.at, 0, (c.line + 1) % 6]]).score, 0); assert.equal(J.run("switchboard", seed, []).score, 0);
  for (const bad of [[[c.at - 1, 0, 0]], [[c.at + c.patience + 1, 0, 0]], [...one, ...one], [log[1], log[0]], [[c.at, 99, 0]], [[c.at, 0, 6]], {}]) assert.equal(J.run("switchboard", seed, bad), null);
});

test("a perfect shift pays base and bonus out of the bank, once, and teaches her something; no coin is made", () => {
  const p = person(), before = total(), r = shift(p, "janitor"), job = W.RULES.jobs.janitor;
  assert.equal(r.done.paid, job.base + job.bonus); assert.equal(r.done.stars, 3); assert.equal(r.coins, 60); assert.equal(total(), before);
  assert.deepEqual(r.stats, { smarts: 0, charm: 0, hustle: 3 }); assert.equal(r.shifts, 1); assert.equal(r.shift, null);
  refused(() => act(p, "finish", { id: "nope", log: "" }), /not on that shift/);
  const b = shift(p, "barista"); assert.equal(b.stats.charm, 3); assert.equal(b.done.paid, 65);
});

test("a poor shift pays less, a hopeless one nothing, and neither is a way around the limit of shifts", () => {
  const p = person(), half = shift(p, "janitor", perfect("janitor", 1).slice(0, 0)); assert.equal(half.done.paid, 0); assert.equal(half.shifts, 0); assert.equal(half.left, W.RULES.shifts_day - 1);
  stand(p, "coffee"); const s = act(p, "start", { job: "barista" }).shift; clock += 60_000; const r = act(p, "finish", { id: s.id, log: perfect("barista", s.seed).slice(0, 3) });
  assert.equal(r.done.stars, 1); assert.equal(r.done.paid, Math.floor(10 + 55 * 0.6)); assert.equal(r.stats.charm, 1);
  shift(p, "barista"); stand(p, "holdings"); act(p, "start", { job: "janitor" }); assert.equal(view(p).left, 0);        // started counts, even if the page is closed
  refused(() => act(p, "start", { job: "janitor" }), /tomorrow/); clock += 86_400_000; stand(p, "holdings"); assert.equal(act(p, "start", { job: "janitor" }).left, W.RULES.shifts_day - 1);
});

test("a log that can't have happened, came too fast or far too late isn't paid", () => {
  const p = person(); assert.match(shift(p, "janitor", "zzz").said, /doesn't add up/); assert.match(shift(p, "janitor", undefined, 0.5).said, /doesn't add up/);
  assert.match(shift(p, "janitor", undefined, 600).said, /too late/); assert.match(shift(p, "barista", null).said, /doesn't add up/); assert.equal(eco.getBalance(p), 0);
});

test("work is where the work is: not elsewhere, not from a silent page, not with goods in her coat", () => {
  const p = person(); refused(() => act(p, "start", { job: "janitor" }), /not at work/); stand(p, "coffee"); refused(() => act(p, "start", { job: "janitor" }), /not at work/);
  assert.deepEqual(view(p).jobs.map((j) => j.id), ["barista"]); stand(p, "holdings"); assert.deepEqual(view(p).jobs.map((j) => [j.id, j.open]), [["janitor", true], ["switchboard", false]]);
  refused(() => act(p, "start", { job: "switchboard" }), /for the Mail room/); refused(() => act(p, "start", { job: "__proto__" }), /don't know that job/); refused(() => act(p, "toString"), /don't know how/);
  db.tx(() => { const me = S.load(p); me.bag.tea = { n: 1, cost: 1 }; S.save(me); }); refused(() => act(p, "start", { job: "janitor" }), /goods in my coat/); assert.equal(view(p).left, W.RULES.shifts_day);
  db.tx(() => { const me = S.load(p); me.bag = {}; S.save(me); }); clock += 60_000; refused(() => act(p, "start", { job: "janitor" }), /not at work/);
});

test("up the ladder: shifts and stats, at the tower only, one rung at a time, and each rung is a raise", () => {
  const p = person(); stand(p, "holdings"); refused(() => act(p, "promote"), /Not yet/); set(p, { shifts: 3, hustle: 4 }); stand(p, "coffee"); refused(() => act(p, "promote"), /at the Lumi Holdings tower/);
  stand(p, "holdings"); assert.equal(view(p).next.ok, true); const r = act(p, "promote"); assert.equal(r.rank.name, "Mail room"); assert.equal(r.promoted, true);
  assert.equal(shift(p, "switchboard").done.paid, Math.floor(90 * 1.2)); assert.deepEqual([view(p).stats.smarts, view(p).stats.charm], [3, 2]);
  set(p, { shifts: 99, smarts: 99, charm: 99, hustle: 99 }); stand(p, "holdings"); act(p, "promote"); const top = act(p, "promote"); assert.equal(top.rank.name, "Accountant"); assert.equal(top.next, null); refused(() => act(p, "promote"), /nothing higher/);
  assert.equal(shift(p, "switchboard").done.paid, 180);
});

test("an arrest keeps her waiting for a promotion, and then it is forgotten", () => {
  const p = person(); db.tx(() => { const me = S.load(p); me.bag.tea = { n: 2, cost: 2 }; S.save(me); assert.equal(S.caught(p, "Officer Komachi"), true); });
  db.tx(() => S.act(p, "face", { how: "drop" })); set(p, { shifts: 3, hustle: 4 }); stand(p, "holdings");
  assert.deepEqual(view(p).next.needs.at(-1), { what: "clean", need: 0, have: 3, ok: false }); refused(() => act(p, "promote"), /Not yet/);
  clock += 3 * 86_400_000; stand(p, "holdings"); assert.equal(act(p, "promote").rank.name, "Mail room");
});

test("parcels and shifts share one daily limit, and the casino helps when the bank is low", () => {
  const p = person(), cap = S.RULES.job.day; db.tx(() => S.wage(p, "W", cap - 20, "delivery", "lumi-job:test")); assert.equal(shift(p, "janitor").done.paid, 20);
  assert.match(shift(p, "janitor").said, /no more pay/); assert.equal(eco.getBalance(p), cap);
  const q = person(), casino = eco.MOMIJI_CASINO_USER_ID; setBalance(eco, casino, 900_000); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 10); assert.equal(shift(q, "janitor").done.paid, 60); assert.equal(eco.getBalance(casino), 899_940);
});

test("over HTTP: look, clock in, clock out; bad bodies and strangers are sent away", async () => {
  db.setClock(null); const p = person(), c = client(srv.port, p, "Worker"); stand(p, "holdings");
  const v = await c.get("lumi-pet/career"); assert.equal(v.status, 200); assert.equal(v.json.place, "holdings");
  const s = await c.post("lumi-pet/career", { action: "start", job: "janitor" }); assert.equal(s.status, 200); assert.ok(s.json.shift.seed);
  const f = await c.post("lumi-pet/career", { action: "finish", id: s.json.shift.id, log: perfect("janitor", s.json.shift.seed) }); assert.equal(f.status, 200); assert.match(f.json.said, /doesn't add up/); // at once: faster than anyone
  assert.equal((await c.post("lumi-pet/career", { action: "start", job: "ceo" })).status, 422); assert.equal((await c.post("lumi-pet/career", { action: "finish", id: "x", log: 5 })).status, 422);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/lumipet/api/lumi-pet/career`)).status, 401);
});

test("the menu says what the server says: work, locked work, no shifts left, a promotion; and every workplace has a picture", () => {
  const Ui = require("../../public/lumi/lumi-pet/career-ui.js"), Play = require("../../public/lumi/lumi-pet/job-play.js"), asked = [], ctx = { act: (s) => asked.push(s), back: () => ({ key: "back" }) }, keys = (d) => Ui.rows(d, ctx).map((r) => r.key);
  const p = person(); stand(p, "holdings"); let d = view(p); assert.deepEqual(keys(d), ["work-janitor", "work-switchboard", "work-left", "work-me", "work-next", "back"]);
  const rows = Ui.rows(d, ctx); rows[0].local(); assert.deepEqual(asked, [{ action: "start", job: "janitor" }]); assert.equal(rows[1].local, undefined); assert.match(rows[4].hint, /Shifts 0\/3 · Hustle 0\/4/);
  set(p, { shifts: 3, hustle: 4, day: db.dayKey(), today: 4 }); d = view(p); assert.equal(keys(d)[0], "work-promote"); assert.equal(Ui.rows(d, ctx)[1].local, undefined); stand(p, "coffee"); assert.match(Ui.rows(view(p), ctx).find((r) => r.key === "work-next").hint, /tower/);
  assert.deepEqual(keys(null), ["work-wait", "back"]); S.forget(); assert.deepEqual(keys(view(p)), ["work-none", "back"]);
  const spots = cities.map("lumi").spots.filter((s) => s.kind === "work"); assert.equal(spots.length, 2); for (const s of spots) { assert.ok(!/NaN|undefined/.test(Ui.spot(s, 100, 300))); assert.ok(Ui.word(s).hint); }
  assert.deepEqual(Object.keys(Play.GAMES).sort(), Object.keys(W.RULES.jobs).sort()); assert.deepEqual(Object.keys(J.SECONDS).sort(), Object.keys(W.RULES.jobs).sort());
});
