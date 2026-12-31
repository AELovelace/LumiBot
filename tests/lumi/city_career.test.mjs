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
const users = require("../../src/lumi/users.js"), tuning = require("../../src/lumi/tuning.js");
const srv = await serve(lumi);
let clock = Date.now();
after(() => { db.setClock(null); lumi.stopLumiGames(); srv.close(); });
beforeEach(() => { clock = Date.UTC(2026, 11, 31, 20); db.setClock(() => clock); S.forget(); resetLumi(eco); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 200_000); eco.getEconomyDb().exec("DELETE FROM lumi_streets; DELETE FROM lumi_career; DELETE FROM lumi_career_days; DELETE FROM lumi_ceos;"); });

let next = 0;
const person = (coins = 0) => { const id = String(455444444444444000n + BigInt(next++)); setBalance(eco, id, coins); users.remember(id, `W${next}`); return id; };
const total = () => eco.getEconomyDb().prepare("SELECT SUM(balance) AS n FROM accounts").get().n; // every coin there is
const OFFICE = { lumi: "holdings", bamboo: "bam-work", scarlet: "sca-work", docks: "doc-work", forest: "for-work", hell: "hel-work" }; // every city's company
const stand = (uid, id, city = "lumi") => { const s = cities.map(city).spots.find((x) => x.id === id); db.tx(() => { const me = S.load(uid); if (me.city !== city) { me.city = city; S.save(me); } }); S.here(uid, { city, at: "city", inside: false, x: s.x, y: s.y }); return uid; };
const act = (uid, action, opts) => db.tx(() => W.act(uid, action, opts, "W"));
const view = (uid) => db.tx(() => W.view(uid));
const set = (uid, change) => db.tx(() => { const me = W.load(uid); const { rank, shifts, city = "lumi", ...rest } = change, at = W.jobAt(me, city); if (rank !== undefined) at.rank = rank; if (shifts !== undefined) at.shifts = shifts; W.save(uid, Object.assign(me, rest)); });
const refused = (fn, re) => assert.throws(fn, (e) => (re.test(e.message) ? true : assert.fail(e.message)));
const AT = { janitor: "holdings", switchboard: "holdings", books: "holdings", barista: "coffee" };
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
  const b = shift(p, "barista"); assert.equal(b.stats.charm, 3); assert.equal(b.done.paid, 65); assert.equal(b.shifts, 1); assert.equal(db.tx(() => W.week(p, "lumi")), 3); // coffee isn't the company's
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
  assert.deepEqual(view(p).jobs.map((j) => j.id), ["barista"]); stand(p, "holdings"); assert.deepEqual(view(p).jobs.map((j) => [j.id, j.open]), [["janitor", true], ["switchboard", false], ["books", false]]);
  refused(() => act(p, "start", { job: "switchboard" }), /for the Mail room/); refused(() => act(p, "start", { job: "__proto__" }), /don't know that job/); refused(() => act(p, "toString"), /don't know how/);
  db.tx(() => { const me = S.load(p); me.bag.tea = { n: 1, cost: 1 }; S.save(me); }); refused(() => act(p, "start", { job: "janitor" }), /goods in my coat/); assert.equal(view(p).left, W.RULES.shifts_day);
  db.tx(() => { const me = S.load(p); me.bag = {}; S.save(me); }); clock += 60_000; refused(() => act(p, "start", { job: "janitor" }), /not at work/);
});

test("up the ladder: shifts and stats, at the tower only, one rung at a time, and each rung is a raise", () => {
  const p = person(); stand(p, "holdings"); refused(() => act(p, "promote"), /Not yet/); set(p, { shifts: 3, hustle: 4 }); stand(p, "coffee"); refused(() => act(p, "promote"), /at the company's door/);
  stand(p, "holdings"); assert.equal(view(p).next.ok, true); const r = act(p, "promote"); assert.equal(r.rank.name, "Mail room"); assert.equal(r.promoted, true);
  assert.equal(shift(p, "switchboard").done.paid, Math.floor(90 * 1.2)); assert.deepEqual([view(p).stats.smarts, view(p).stats.charm], [3, 2]);
  set(p, { shifts: 99, smarts: 99, charm: 99, hustle: 99 }); stand(p, "holdings"); act(p, "promote"); const top = act(p, "promote"); assert.equal(top.rank.name, "Accountant"); assert.equal(shift(p, "books").done.paid, 200); stand(p, "holdings"); act(p, "promote"); const vp = act(p, "promote"); assert.equal(vp.rank.name, "Vice President"); assert.equal(vp.next, null); refused(() => act(p, "promote"), /big chair/);
  assert.equal(shift(p, "switchboard").done.paid, 270); assert.equal(eco.getBalance(p), 108 + 200 + 270);
});

test("an arrest keeps her waiting for a promotion, and then it is forgotten", () => {
  const p = person(); db.tx(() => { const me = S.load(p); me.bag.tea = { n: 2, cost: 2 }; S.save(me); assert.equal(S.caught(p, "Officer Komachi"), true); });
  db.tx(() => S.act(p, "face", { how: "drop" })); set(p, { shifts: 3, hustle: 4 }); stand(p, "holdings");
  assert.deepEqual(view(p).next.needs.at(-1), { what: "clean", need: 0, have: 3, ok: false }); refused(() => act(p, "promote"), /Not yet/);
  clock += 3 * 86_400_000; stand(p, "holdings"); assert.equal(act(p, "promote").rank.name, "Mail room");
});

test("no daily limit in SGC; one set by an admin counts for parcels and shifts together; and the casino helps when the bank is low", () => {
  const free = person(); db.tx(() => S.wage(free, "W", 50_000, "delivery", "lumi-job:lots")); assert.equal(shift(free, "janitor").done.paid, 60);
  const p = person(), cap = 1000; tuning.setGame("jobs", "dailyCap", cap, "test"); db.tx(() => S.wage(p, "W", cap - 20, "delivery", "lumi-job:test")); assert.equal(shift(p, "janitor").done.paid, 20);
  assert.match(shift(p, "janitor").said, /no more pay/); assert.equal(eco.getBalance(p), cap); tuning.setGame("jobs", "dailyCap", null, "test");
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
  const Ui = require("../../public/lumi/lumi-pet/career-ui.js"), Play = require("../../public/lumi/lumi-pet/job-play.js"), asked = [], ctx = { act: (s) => asked.push(s), back: () => ({ key: "back" }), sure: (key, ask, send) => () => asked.push(send) }, keys = (d) => Ui.rows(d, ctx).map((r) => r.key);
  const p = person(); stand(p, "holdings"); let d = view(p); assert.deepEqual(keys(d), ["work-janitor", "work-switchboard", "work-books", "work-chair", "work-bosses", "work-left", "work-me", "work-next", "back"]);
  const rows = Ui.rows(d, ctx); rows[0].local(); assert.deepEqual(asked, [{ action: "start", job: "janitor" }]); assert.equal(rows[1].local, undefined); assert.match(rows.find((r) => r.key === "work-next").hint, /Shifts 0\/3 · Hustle 0\/4/);
  set(p, { shifts: 3, hustle: 4, day: db.dayKey(), today: 4 }); d = view(p); assert.equal(keys(d)[0], "work-promote"); assert.equal(Ui.rows(d, ctx)[1].local, undefined); stand(p, "coffee"); assert.match(Ui.rows(view(p), ctx).find((r) => r.key === "work-next").hint, /company's door/);
  assert.deepEqual(keys(null), ["work-wait", "back"]); S.forget(); assert.deepEqual(keys(view(p)), ["work-none", "back"]);
  const spots = cities.IDS.flatMap((c) => cities.map(c).spots.filter((s) => s.kind === "work")); assert.equal(spots.length, 7); assert.ok(spots.every((s) => s.place === "coffee" || (s.sign && s.neon))); for (const s of spots) { assert.ok(!/NaN|undefined/.test(Ui.spot(s, 100, 300))); assert.ok(Ui.word(s).hint); }
  assert.deepEqual(Object.keys(Play.GAMES).sort(), Object.keys(W.RULES.jobs).sort()); assert.deepEqual(Object.keys(J.SECONDS).sort(), Object.keys(W.RULES.jobs).sort());
});

const vice = (uid, city = "lumi", caught = 0) => { set(uid, { city, rank: 5, shifts: 50, smarts: 60, charm: 60, hustle: 60, caught }); return stand(uid, OFFICE[city], city); };
const stars = (uid, n, city = "lumi", ago = 0, wages = 0) => eco.getEconomyDb().prepare("INSERT OR REPLACE INTO lumi_career_days VALUES (?, ?, ?, ?, ?)").run(city, db.dayKey(clock - ago * 86_400_000), uid, n, wages);

test("the bookkeeper: exactly one line is wrong on every receipt, and only that one counts", () => {
  for (let seed = 1; seed <= 300; seed++) for (const page of J.plan("books", seed).pages) { page.lines.forEach((l, n) => assert.equal(l.many * l.each === l.sum, n !== page.wrong)); assert.ok(page.lines.every((l) => l.sum > 0)); assert.equal(new Set(page.lines.map((l) => l.what)).size, 5); }
  const log = perfect("books", 3), off = log.slice(); off[0] = (off[0] + 1) % 5; assert.equal(J.run("books", 3, off).score, 5 / 6); assert.equal(J.run("books", 3, []).score, 0);
  for (const bad of [[5], [-1], ["0"], [...log, 0], {}, "000000"]) assert.equal(J.run("books", 3, bad), null);
});

test("every city has its own company and ladder; what she has learned comes along", () => {
  const p = person(); set(p, { rank: 3, shifts: 20, hustle: 9 }); assert.equal(new Set(Object.values(W.COMPANY)).size, 6);
  for (const [city, id] of Object.entries(OFFICE)) { stand(p, id, city); const v = view(p); assert.equal(v.place, "holdings"); assert.equal(v.city, city); assert.equal(v.company, W.COMPANY[city]); assert.equal(v.rank.n, city === "lumi" ? 3 : 0); assert.equal(v.stats.hustle, 9); }
  stand(p, "doc-work", "docks"); const s = act(p, "start", { job: "janitor" }).shift; clock += 60_000; const r = act(p, "finish", { id: s.id, log: perfect("janitor", s.seed) }); assert.equal(r.done.paid, 60); // a beginner here
  stand(p, "doc-work", "docks"); assert.equal(view(p).shifts, 1); assert.equal(view(p).chair.stars, 3); stand(p, "holdings"); assert.equal(view(p).shifts, 20); assert.equal(view(p).chair.stars, 0);
});

test("a row from the first version keeps its rank and shifts, in Lumi City", () => {
  const p = person(); eco.getEconomyDb().prepare("INSERT INTO lumi_career VALUES (?, ?, 1)").run(p, JSON.stringify({ smarts: 1, charm: 2, hustle: 5, rank: 1, shifts: 4, day: "", today: 0, shift: null, caught: 0 }));
  stand(p, "holdings"); const v = view(p); assert.equal(v.rank.name, "Mail room"); assert.equal(v.shifts, 4); act(p, "start", { job: "janitor" }); assert.deepEqual(W.load(p).at, { lumi: { rank: 1, shifts: 4 } }); assert.equal(W.load(p).rank, undefined);
});

test("an empty chair: for a Vice President with some stars here and a clean record, and one chair a person", () => {
  const p = person(); stand(p, "holdings"); refused(() => act(p, "chair"), /Only a Vice President/); vice(p); refused(() => act(p, "chair"), /not one star/); stars(p, 9, "lumi", 7); refused(() => act(p, "chair"), /not one star/); // too long ago
  stars(p, 1, "lumi", 6); set(p, { caught: clock - 1000 }); refused(() => act(p, "chair"), /arrest/); set(p, { caught: 0 }); stand(p, "coffee"); refused(() => act(p, "chair"), /company's door/); stand(p, "holdings");
  const r = act(p, "chair"); assert.equal(r.rank.name, "CEO"); assert.equal(r.rank.times, 3.5); assert.equal(r.chair.mine, true); assert.equal(r.bosses.filter((b) => b.name).length, 1); refused(() => act(p, "chair"), /my chair already/);
  vice(p, "hell"); stars(p, 5, "hell"); refused(() => act(p, "chair"), /already run Lumi Holdings/); assert.equal(view(p).rank.times, 3);
  stand(p, "holdings"); assert.match(act(p, "resign").said, /stepped down/); assert.equal(W.chairOf("lumi"), null); refused(() => act(p, "resign"), /isn't my chair/); stand(p, "hel-work", "hell"); assert.equal(act(p, "chair").rank.boss, true);
});

test("a taken chair: more stars than the CEO, not in their first day, unless they were arrested", () => {
  const a = person(), b = person(); vice(a); stars(a, 5); act(a, "chair"); vice(b); stars(b, 9); refused(() => act(b, "chair"), /is new\. The board looks again in 24 hours/);
  clock += 25 * 3_600_000; stand(b, "holdings"); stars(a, 9); refused(() => act(b, "chair"), /I need more/); // 14 against 9
  stars(b, 8); assert.match(act(b, "chair").said, /packs up a cactus/); assert.equal(W.chairOf("lumi").uid, b); stand(a, "holdings"); assert.equal(view(a).rank.name, "Vice President");
  refused(() => act(a, "chair"), /is new/); db.tx(() => W.caught(b)); assert.match(view(a).chair.why, /scandal/); assert.equal(act(a, "chair").chair.mine, true); assert.equal(eco.getEconomyDb().prepare("SELECT COUNT(*) AS n FROM lumi_ceos").get().n, 1);
});

test("the salary: after a good shift there, once a day for each chair, with a share of what the others earned", () => {
  const a = person(), b = person(), before = total(); vice(a); stars(a, 3, "lumi", 1, 5000); act(a, "chair"); refused(() => act(a, "salary"), /works too/); stars(b, 3, "lumi", 1, 400);
  stars(a, 3); assert.deepEqual(view(a).chair.salary, { amount: 340, worked: true, drawn: false }); assert.match(act(a, "salary").said, /340 SGC/); assert.equal(eco.getBalance(a), 340); assert.equal(total(), before); refused(() => act(a, "salary"), /paid already/);
  vice(b); refused(() => act(b, "salary"), /Only the CEO/); stars(b, 9); db.tx(() => W.caught(a)); act(b, "chair"); refused(() => act(b, "salary"), /paid already/);                 // a new face in the chair: still one a day
  clock += 86_400_000; stand(b, "holdings"); stars(b, 3); tuning.setGame("jobs", "dailyCap", 1000, "test"); db.tx(() => S.wage(b, "W", 1000, "delivery", "lumi-job:full")); refused(() => act(b, "salary"), /all I can today/); assert.equal(view(b).chair.salary.drawn, false);
  tuning.setGame("jobs", "dailyCap", null, "test"); stars(a, 1, "lumi", 1, 90_000); assert.equal(view(b).chair.salary.amount, 9300); assert.match(act(b, "salary").said, /9300 SGC/);
});

test("the CEO's menu: salary, stars and stepping down for the CEO; the way to the chair for the others", () => {
  const Ui = require("../../public/lumi/lumi-pet/career-ui.js"), asked = [], ctx = { act: (s) => asked.push(s), back: () => ({ key: "back" }), sure: (k, ask, send) => () => asked.push(send) }, find = (uid, key) => Ui.rows(view(uid), ctx).find((r) => r.key === key);
  const a = person(), b = person(); vice(a); stars(a, 3); assert.equal(find(a, "work-chair").name, "Become the CEO"); find(a, "work-chair").local(); assert.deepEqual(asked.pop(), { action: "chair" }); act(a, "chair");
  find(a, "work-pay").local(); assert.deepEqual(asked.pop(), { action: "salary" }); find(a, "work-resign").local(); assert.deepEqual(asked.pop(), { action: "resign" }); assert.equal(find(a, "work-me").name, "CEO at Lumi Holdings Inc.");
  vice(b); stars(b, 5); assert.equal(find(b, "work-chair").local, undefined); clock += 25 * 3_600_000; stand(b, "holdings"); assert.match(find(b, "work-chair").name, /^Take the chair from W/); assert.match(find(b, "work-bosses").hint, /Lumi City: W\d+ · Bamboo Bottoms: nobody yet/);
});
