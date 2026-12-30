// Momiji Casino for the BBS (src/bbs), asked over real HTTP with the real workers. Made-up people and coins only.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import { setBalance } from "./lumi_env.mjs";
import { start } from "./bbs_casino_server.mjs";
const require = createRequire(import.meta.url);
const KEY = "bbs_door_key_for_tests_only_0123456789"; process.env.BBS_DOOR_KEY = KEY;
const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.on("error", fail); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let S, casino, BASE, n = 0, total = 0;

before(async () => {
  const port = await freePort(); BASE = `http://127.0.0.1:${port}/games`;
  S = await start({ port, settings: { blackjack: { betweenHandsMs: 300 }, holdem: { betweenHandsMs: 400, cpuActionDelayMs: 30 }, slots: { spinFrames: 5, spinFrameMs: 20 }, horseracing: { bettingWindowMs: 700, raceTickMs: 5 }, pachinko: { rowDelayMs: 15 } } });
  casino = require("../../src/bbs/casino.js");
});
after(async () => { await S.stop(); });

const person = (coins, name = `P${n + 1}`) => { const id = `9200000000000${String(++n).padStart(5, "0")}`; setBalance(S.eco, id, coins); total = sum(); return { id, name }; };
const sum = () => S.eco.getEconomyDb().prepare("SELECT SUM(balance) AS s FROM accounts").get().s; // every coin there is
const raw = async (body, { key = KEY, method = "POST", area = "casino" } = {}) => { const r = await fetch(`${BASE}/bbs/${area}`, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined }); return { status: r.status, ...(await r.json()) }; };
const table = (game, i = 0) => casino.houseId(game, i);
const look = async (p, game, i = 0) => (await raw({ do: "look", person: p && p.id, game, table: table(game, i) })).state;
const act = (p, game, what, more = {}, i = 0) => raw({ do: "act", person: p && p.id, name: p && p.name, game, table: table(game, i), act: what, ...more });
const ok = async (...a) => { const r = await act(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const until = async (what, most = 6000) => { const end = Date.now() + most; for (;;) { const v = await what(); if (v) return v; assert.ok(Date.now() < end, `never: ${what}`); await wait(15); } };
const coins = (p) => S.eco.getBalance(p.id);

test("strangers don't find a door", async () => {
  for (const o of [{ key: "" }, { key: "wrong" }, { key: `${KEY}x` }, { method: "GET" }, { area: "bank" }, { area: "__proto__" }, { area: "toString" }]) assert.equal((await raw({ do: "lobby" }, o)).status, 404, JSON.stringify(o));
  delete process.env.BBS_DOOR_KEY; assert.equal((await raw({ do: "lobby" }, { key: "" })).status, 404); process.env.BBS_DOOR_KEY = "short"; assert.equal((await raw({ do: "lobby" }, { key: "short" })).status, 404); process.env.BBS_DOOR_KEY = KEY;
});

test("nonsense is refused and moves no coin", async () => {
  const p = person(100), t = table("slots");
  for (const q of ["{", "[]", "null", {}, { do: "steal" }, { do: "lobby", person: 9200000000000001 }, { do: "lobby", person: "__CENTRAL_BANK__" }, { do: "look", game: "roulette", table: t }, { do: "look", game: "__proto__", table: t }, { do: "look", game: "slots", table: "slots-1" }, { do: "look", game: "slots", table: table("holdem") },
    { do: "act", person: p.id, game: "slots", table: t, act: "setSettings" }, { do: "act", person: p.id, game: "slots", table: t, act: "constructor" }, { do: "act", person: p.id, game: "slots", table: "slots-aaaaaaaaaaaa", act: "sit" }]) { const r = await raw(q); assert.notEqual(r.ok, true, JSON.stringify(q)); assert.ok(r.status >= 400 && r.status < 500, JSON.stringify([q, r])); }
  for (const bet of [0, -5, 1.5, "10", null, NaN, 1e300, undefined]) assert.equal((await act(p, "blackjack", "sit", { bet })).code, "bad_amount", String(bet));
  assert.equal((await act(null, "slots", "sit")).code, "guest"); assert.equal(coins(p), 100);
});

test("the lobby lists all tables of all games, on every worker", async () => {
  const a = person(100, "Reimu"), b = person(100, "Marisa"), c = person(100, "Sakuya");
  await ok(a, "slots", "sit", {}, 0); await ok(b, "slots", "sit", {}, 1); await ok(c, "slots", "sit", {}, 2);
  const l = await raw({ do: "lobby", person: a.id }); assert.equal(l.balance, 100); assert.deepEqual(Object.keys(l.games).sort(), ["blackjack", "holdem", "horseracing", "pachinko", "slots"]);
  assert.deepEqual(l.games.slots.map((t) => t.players), [["Reimu"], ["Marisa"], ["Sakuya"]]); assert.equal((await raw({ do: "lobby", person: null })).balance, null);
  for (const [p, i] of [[a, 0], [b, 1], [c, 2]]) await ok(p, "slots", "leave", {}, i);
  assert.equal(await look(null, "slots"), null);
});

test("slots: two people side by side, a guest watches, the coins add up", async () => {
  const a = person(500, "Cirno"), b = person(500, "Rumia"); await ok(a, "slots", "sit"); await ok(b, "slots", "sit"); await ok(a, "slots", "bet", { bet: 25 });
  assert.equal((await act(a, "slots", "bet", { bet: 7 })).code, "bad_amount");
  const halted = new Set();                                       // how many reels stood still
  for (let i = 0; i < 15; i++) {
    const was = [coins(a), coins(b)]; await Promise.all([ok(a, "slots", "spin"), ok(b, "slots", "spin")]); assert.equal((await act(a, "slots", "spin")).code, "spinning");
    const s = await until(async () => { const v = await look(null, "slots"); for (const p of v.players) halted.add(p.stopped); return v.players.every((p) => !p.spinning) && v; });
    s.players.forEach((p, k) => { assert.equal(coins([a, b][k]), was[k] - p.last.bet + p.last.payout); assert.equal(p.lines.length > 0, p.last.payout > 0); assert.equal(p.you, false); assert.ok(p.grid.flat().every((v) => v >= 0 && v <= 5)); });
  }
  assert.ok(halted.has(0) && (halted.has(1) || halted.has(2)) && halted.has(3), `reels stood still: ${[...halted]}`);
  assert.equal(sum(), total); assert.ok(!JSON.stringify(await look(null, "slots")).includes(a.id)); // no Discord ids for others
  await ok(a, "slots", "leave"); await ok(b, "slots", "leave");
});

test("blackjack: one hand together; the dealer's second card stays secret until the end", async () => {
  const a = person(1000, "Reimu"), b = person(1000, "Marisa");
  await ok(a, "blackjack", "sit", { bet: 10 }); await act(b, "blackjack", "sit", { bet: 20 });
  for (let hand = 0; hand < 6; hand++) {
    const s = await until(async () => { const v = await look(a, "blackjack"); return v && v.phase === "play" && v; }, 3000).catch(() => null); if (!s) break;
    assert.equal(s.dealer.cards.length, 1); assert.equal(s.dealer.value, null); assert.equal(s.dealer.hidden, true); assert.ok([...s.dealer.cards, ...s.players.flatMap((p) => p.cards)].every((c) => /^[2-9TJQKA][SHDC]$/u.test(c)));
    for (const p of [a, b]) await act(p, "blackjack", "stay");
    const r = await until(async () => { const v = await look(b, "blackjack"); return v.phase === "results" && v; }); assert.ok(r.dealer.cards.length >= 2 && r.players.every((p) => p.result && /^[\x20-\x7e]+$/u.test(p.result)));
    await until(async () => (await look(a, "blackjack")).phase === "play");
  }
  for (const p of [a, b]) await act(p, "blackjack", "leave"); await until(async () => !(await look(null, "blackjack"))); assert.equal(sum(), total);
});

test("hold'em against Lumi CPU: raises are limited, weak hands fold, the coins still add up", async () => {
  const a = person(100000, "Tewi"); await ok(a, "holdem", "sit", { bet: 5 }); let folded = 0, called = 0, refused = 0;
  for (let hand = 0; hand < 25; hand++) {
    const s = await until(async () => { const v = await look(a, "holdem"); return v.phase === "preflop" && v.players.some((p) => p.you && p.turn !== false && p.inHand) && v; }, 9000); assert.ok(s.players.some((p) => p.cpu));
    const was = coins(a), big = await until(async () => { const r = await act(a, "holdem", "raise", { bet: 5000 }); return r.code !== "not_your_turn" && r; });
    if (big.code === "cpu_limit") { refused++; assert.match(big.why, /only raise by 10 more SGC/); assert.equal(coins(a), was); assert.equal((await act(a, "holdem", "raise", { bet: 11 })).code, "cpu_limit"); }
    const r = await act(a, "holdem", "raise", { bet: 10 }); assert.equal(r.ok, true, JSON.stringify(r));
    const end = await until(async () => { const v = await look(a, "holdem"); if (v.phase !== "results") { const more = await act(a, "holdem", "raise", { bet: 1 }); assert.notEqual(more.ok, true); if (more.code === "cpu_limit") assert.match(more.why, /can't raise any more/); await act(a, "holdem", "check"); return null; } return v; }, 9000);
    if (end.result && end.result.reason) folded++; else called++; await until(async () => (await look(a, "holdem")).phase !== "results", 9000);
  }
  assert.ok(refused >= 20 && folded > 0 && called > 0, JSON.stringify({ refused, folded, called })); await act(a, "holdem", "leave"); await until(async () => !(await look(null, "holdem")));
});

test("hold'em: Lumi CPU's own rules", () => {
  const E = require("../../src/workers/engines/holdem/engine.js"), C = require("../../src/workers/engines/holdem/cpu.js"), card = (t) => ({ rank: t.slice(0, -1), suit: t.slice(-1) }), cards = (t) => t.split(" ").map(card);
  const board = cards("AS KS QD 7H 2C"); assert.ok(C.strength(cards("AD AH"), board) > 0.95); assert.ok(C.strength(cards("3D 4H"), board) < 0.1); assert.ok(C.strength(cards("AS AH"), []) > 0.7);
  const ask = (hole, pot, toCall) => C.shouldCall({ holeCards: cards(hole), community: board, pot, toCall });
  assert.equal(ask("3D 4H", 20, 10), false); assert.equal(ask("AD AH", 20, 10), true); assert.equal(ask("3D 4H", 20, 0), true);          // a check never folds
  let kept = 0; const deck = E.createDeck().filter((c) => !board.some((b) => b.rank === c.rank && b.suit === c.suit)); for (let i = 0; i < 400; i++) { const x = Math.floor(Math.random() * 47); let y = Math.floor(Math.random() * 46); if (y >= x) y++; kept += C.shouldCall({ holeCards: [deck[x], deck[y]], community: board, pot: 2001, toCall: 1 }); }
  assert.ok(kept > 380, `a bluff of 1 coin wins the ante too often: ${400 - kept} of 400`);
  const t = { players: new Map([["me", { userId: "me" }]]), raisedInHand: 0 }; assert.equal(C.raiseRoom(t), Infinity); const cpu = E.createPlayerState(E.CPU_USER_ID, E.CPU_USERNAME, 5, { isCpu: true }); t.players.set(E.CPU_USER_ID, cpu); cpu.inHand = true; cpu.status = "active";
  assert.equal(C.raiseRoom(t), 10); t.raisedInHand = 7; assert.equal(C.raiseRoom(t), 3); cpu.bet = 1; t.raisedInHand = 0; assert.equal(C.raiseRoom(t), 2);
});

test("hold'em: three people, nobody sees the others' cards before a showdown", async () => {
  const ps = [person(1000, "Aya"), person(1000, "Momiji"), person(1000, "Nitori")], ids = Object.fromEntries(ps.map((p) => [p.name, p]));
  for (const p of ps) await ok(p, "holdem", "sit", { bet: 5 });
  await until(async () => { const s = await look(null, "holdem"); return s.phase === "preflop" && s.players.filter((p) => p.inHand).length === 3 && s; }).catch(() => null);
  let raised = false, shows = 0;
  await until(async () => {
    const s = await look(ps[0], "holdem"); if (s.phase !== "results") { for (const p of s.players) if (!p.you) assert.equal(p.cards, null); }
    else { shows++; if (s.result.open) for (const p of s.players.filter((x) => x.inHand && x.status === "active")) assert.equal(p.cards.length, 2); return shows > 5; }
    const t = s.players.find((p) => p.turn); if (!t || t.cpu) return false;
    if (!raised) { const r = await act(ids[t.name], "holdem", "raise", { bet: 7 }); raised = r.ok; } else await act(ids[t.name], "holdem", "check");
    return false;
  }, 15000);
  assert.ok(raised); await until(async () => (await look(null, "holdem")).phase === "results", 9000).catch(() => null);
  for (const p of ps) await act(p, "holdem", "leave"); await until(async () => !(await look(null, "holdem")));
  const cpu = S.eco.getEconomyDb().prepare("SELECT COUNT(*) AS c FROM transactions WHERE type LIKE 'holdem%'").get().c; assert.ok(cpu > 0); assert.equal(sum(), total);
});

test("horses: bets, a race everybody sees, the pool is paid", async () => {
  const a = person(300, "Tewi"), b = person(300, "Reisen"); await ok(a, "horseracing", "sit"); await ok(b, "horseracing", "sit"); await ok(a, "horseracing", "bet", { bet: 20 });
  assert.equal((await act(a, "horseracing", "horse", { horse: "Z" })).code, "bad_horse");
  let races = 0; const seen = new Set();
  while (races < 5) {
    const s = await until(async () => { const v = await look(a, "horseracing"); return v.phase === "betting" && v; }); const race = s.race;
    if (!(await act(a, "horseracing", "horse", { horse: "A" })).ok || !(await act(b, "horseracing", "horse", { horse: "B" })).ok) continue;
    const was = [coins(a), coins(b)];
    const r = await until(async () => { const v = await look(b, "horseracing"); seen.add(v.phase); return v.result && v.result.race === race && v; });
    await wait(30); r.result.racers.forEach((x) => { const k = x.name === "Tewi" ? 0 : 1; assert.equal(coins([a, b][k]), was[k] - x.bet + x.won); assert.equal(x.you, k === 1); assert.equal(x.won > 0, x.horse === r.result.winner); }); races++;
  }
  assert.ok(seen.has("racing")); await ok(a, "horseracing", "leave"); await ok(b, "horseracing", "leave"); assert.equal(sum(), total);
});

test("horses: winners share by their bets, and nobody gains by covering all horses", () => {
  const E = require("../../src/workers/engines/horseracing/engine.js"), r = (horse, bet) => ({ horse, bet });
  assert.deepEqual(E.settle([r("A", 10), r("A", 30), r("B", 20)], "A", "A"), { pool: 60, bonus: false, won: [15, 45, 0] });       // by the bet, no bonus for several
  assert.deepEqual(E.settle([r("A", 10)], "A", "A"), { pool: 10, bonus: true, won: [20] }); assert.deepEqual(E.settle([r("A", 10)], "A", "B").won, [10]); assert.deepEqual(E.settle([r("A", 10)], "B", "A").won, [0]);
  assert.deepEqual(E.settle([r("A", 1), r("A", 1), r("A", 1), r("B", 1)], "A", null).won, [1, 1, 1, 0]);                              // rounding never goes against the house
  for (let i = 0; i < 3000; i++) {
    const racers = Array.from({ length: 2 + Math.floor(Math.random() * 6) }, () => r("ABCD"[Math.floor(Math.random() * 4)], 1 + Math.floor(Math.random() * 1000))), pool = racers.reduce((s, x) => s + x.bet, 0);
    for (const w of "ABCD") for (const dog of ["A", "D", null]) { const { won } = E.settle(racers, w, dog); assert.ok(won.reduce((a, b) => a + b, 0) <= pool); won.forEach((x, k) => { if (racers[k].horse === w) assert.ok(x >= racers[k].bet); }); }
  }
});

test("horses: every horse wins as often as the others, photo finishes too", () => {
  const E = require("../../src/workers/engines/horseracing/engine.js"), n = { A: 0, B: 0, C: 0, D: 0 }, N = 24000;
  for (let i = 0; i < N; i++) { const p = [0, 0, 0, 0]; let r; do { r = E.tickPositions(p, 50); assert.equal(r.finished, r.winner !== null); } while (!r.finished); assert.equal(p["ABCD".indexOf(r.winner)], 50); n[r.winner]++; }
  for (const h of "ABCD") assert.ok(Math.abs(n[h] / N - 0.25) < 0.015, JSON.stringify(n));
});

test("pachinko: everybody has a ball in the air at once; a ball's way isn't told ahead", async () => {
  const ps = [person(400, "Suika"), person(400, "Yuugi"), person(400, "Kasen")]; for (const p of ps) await ok(p, "pachinko", "sit");
  const top = 2; let most = 0;
  for (let i = 0; i < 4; i++) {
    const was = ps.map(coins); await Promise.all(ps.map((p, k) => ok(p, "pachinko", "drop", { peg: 4 + k, bet: 10 }))); assert.equal((await act(ps[0], "pachinko", "drop", { peg: 5, bet: 10 })).code, "busy");
    most = Math.max(most, (await look(null, "pachinko")).balls.filter((b) => !b.done).length); assert.ok(!/"path"|"payout"/u.test(JSON.stringify((await look(ps[0], "pachinko")).balls)));
    const s = await until(async () => { const v = await look(ps[0], "pachinko"); return v.players.every((p) => !p.busy) && v; });
    ps.forEach((p, k) => { const l = s.log.find((x) => x.name === p.name); assert.equal(coins(p), was[k] - 10 + l.payout); const d = Math.abs(l.landed - l.peg); assert.equal(l.payout, l.landed ? [20, 15, 10][d] || 0 : 0); assert.ok(l.payout <= 10 * top); });
  }
  // twelve balls: now the hazards move, and a peg chosen for the old ones bets nothing
  const old = (await look(ps[0], "pachinko")), had = coins(ps[0]); assert.equal(old.rows, 18); assert.equal(old.rebuildIn, 0); assert.ok(old.hazards.some((h) => h.kind === "trap") && old.hazards.filter((h) => h.kind === "gap").length === 2);
  assert.equal((await act(ps[0], "pachinko", "drop", { peg: 5, bet: 10 })).code, "rebuilding"); const now = await until(async () => { const v = await look(ps[0], "pachinko"); return v.build !== old.build && v; });
  assert.equal((await act(ps[0], "pachinko", "drop", { peg: 5, bet: 10, build: old.build })).code, "rebuilt"); assert.equal(coins(ps[0]), had); assert.notDeepEqual(now.hazards, old.hazards);
  await ok(ps[0], "pachinko", "drop", { peg: 5, bet: 10, build: now.build }); await until(async () => !(await look(ps[0], "pachinko")).players[0].busy);
  assert.equal(most, 3); for (const p of ps) await ok(p, "pachinko", "leave"); assert.equal(sum(), total);
});

test("pachinko: every layout is fair, and the ball does what the hazards say", () => {
  const E = require("../../src/workers/engines/pachinko/engine.js"), S = E.DEFAULTS;
  for (let i = 0; i < 300; i++) {
    const h = E.makeHazards(S), o = E.oddsOf(S, h); assert.ok(h.length && o.best >= 0.78 && o.best <= 0.86 && o.trapped <= 0.2, JSON.stringify(o)); assert.ok(Math.abs(o.pegs.reduce((a, b) => a + b, 0) + o.trapped - 1) < 1e-9);
    const b = E.oddsOf(S, E.makeHazards(S, { blind: true })).back, mid = (b[4] + b[5]) / 2; assert.ok(mid >= 0.78 && mid <= 0.86);
    const { path, landed } = E.dropBall(S, h); if (landed) assert.equal(path.length, S.gridRows); else assert.equal(h.find((x) => x.row === path.length - 1 && x.at === path.at(-1)).kind, "trap");
    for (let y = 1; y < path.length; y++) { const x = h.find((q) => q.row === y - 1 && q.at === path[y - 1]), step = path[y] - (x && x.kind === "gap" ? x.to : path[y - 1]); if (x && x.kind === "left") assert.equal(step, -3); else if (x && x.kind === "right") assert.equal(step, 3); else assert.ok(Math.abs(step) <= 1); }
  }
  assert.equal(E.getMultiplier(1, 0), 0); assert.deepEqual(E.makeHazards({ gridWidth: 4, gridRows: 18 }), []);                     // eaten pays nothing, not even next to peg 0
  const h = E.makeHazards(S), o = E.oddsOf(S, h), n = Array(11).fill(0); for (let i = 0; i < 40000; i++) n[E.dropBall(S, h).landed]++; [o.trapped, ...o.pegs].forEach((p, i) => assert.ok(Math.abs(n[i] / 40000 - p) < 0.015, `peg ${i}: ${n[i] / 40000} instead of ${p}`));
});

test("too few coins: refused with the number, nothing taken", async () => {
  const p = person(3); const r = await act(p, "blackjack", "sit", { bet: 10 }, 1); assert.equal(r.code, "insufficient"); assert.match(r.why, /You have 3 SGC, that takes 10/u); assert.equal(coins(p), 3);
  assert.equal((await act(p, "slots", "spin")).code, "not_seated"); assert.equal((await act(p, "horseracing", "horse", { horse: "A" })).code, "not_seated");
});

test("a full table says so", async () => {
  const ps = [1, 2, 3, 4].map(() => person(50)); for (const p of ps.slice(0, 3)) await ok(p, "slots", "sit", {}, 1); assert.equal((await act(ps[3], "slots", "sit", {}, 1)).code, "full"); for (const p of ps.slice(0, 3)) await ok(p, "slots", "leave", {}, 1);
});

test("the name at the table never renames the account", async () => {
  const p = person(100, "D0ll the 2nd"); S.eco.ensureAccount(p.id, "discord_name"); await ok(p, "slots", "sit"); await ok(p, "slots", "spin"); assert.equal((await look(null, "slots")).players[0].name, "D0ll the 2nd"); assert.equal(S.eco.getAccountInfo(p.id).username, "discord_name");
  await until(async () => (await act(p, "slots", "leave")).ok); await ok(p, "blackjack", "sit", { bet: 5 }, 2); assert.equal(S.eco.getAccountInfo(p.id).username, "discord_name"); await act(p, "blackjack", "leave", {}, 2);
  const id = "920000000000099999"; await raw({ do: "act", person: id, name: "<b>New*one", game: "slots", table: table("slots"), act: "sit" }); assert.equal(S.eco.getAccountInfo(id).username, "bNewone"); await raw({ do: "act", person: id, game: "slots", table: table("slots"), act: "leave" });
});

test("a line that drops: the seat becomes free, a blackjack hand is played to its end", async () => {
  const gone = person(100), stays = person(100), later = Date.now() + casino.AWAY_MS + 1000; await ok(gone, "blackjack", "sit", { bet: 10 }, 1); await act(stays, "blackjack", "sit", { bet: 10 }, 1); await ok(gone, "slots", "sit", {}, 2); await ok(gone, "pachinko", "sit", {}, 1);
  await casino.sweep(Date.now()); assert.ok(await look(null, "slots", 2)); // too early: nobody is thrown out
  await casino.sweep(later); assert.equal(await look(null, "slots", 2), null); assert.equal(await look(null, "pachinko", 1), null);
  const s = await look(null, "blackjack", 1); assert.ok(!s || s.players.every((p) => p.status !== "playing")); // it stands, nothing is thrown away
  for (let i = 0; i < 40 && await look(null, "blackjack", 1); i++) { await casino.sweep(later); await wait(20); } assert.equal(await look(null, "blackjack", 1), null); assert.equal(sum(), total);
});
