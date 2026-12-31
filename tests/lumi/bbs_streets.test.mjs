// Sad Girl Streets' payout (src/bbs/streets.js), asked over real HTTP through the BBS's door. Made-up people, coins only in memory.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import { setBalance } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);
const KEY = "bbs_door_key_for_tests_only_0123456789"; process.env.BBS_DOOR_KEY = KEY; process.env.LOG_LEVEL = "error"; process.env.GAME_WEB_BASE_PATH = "/games"; process.env.LUMI_WEB_ENABLED = "false"; delete process.env.BBS_STREETS_DAY_LIMIT;
const eco = require("../../src/sadgirlEconomyStore.js"), web = require("../../src/gameWebServer.js"), streets = require("../../src/bbs/streets.js");
const port = await new Promise((done) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
let n = 0; const person = (coins = 0) => { const id = `9200000000000${String(++n).padStart(5, "0")}`; setBalance(eco, id, coins); return id; }, run = () => `streets-77-u${++n}-1-1767000000`;
const ask = async (q, key = KEY) => { const r = await fetch(`http://127.0.0.1:${port}/games/bbs/streets`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(q) }); return { status: r.status, ...(await r.json()) }; };
before(async () => { eco.initEconomyStore(":memory:"); setBalance(eco, eco.LUMI_TOWN_BANK_USER_ID, 10_000_000); web.startGameWebServer({ port, host: "127.0.0.1" }); for (let i = 0; i < 200; i++) { try { await fetch(`http://127.0.0.1:${port}/games/login`); return; } catch { await new Promise((r) => setTimeout(r, 25)); } } });
after(() => { web.stopGameWebServer(); eco.closeEconomyStore(); });

test("$74,000 pay 74 coins, with a line in the ledger", async () => {
  const p = person(6), r = await ask({ do: "pay", person: p, run: run(), dollars: 74000 });
  assert.deepEqual(r, { status: 200, ok: true, coins: 74, repeated: false, rate: 1000, limit: null, left: null, balance: 80 });
  const t = eco.getUserTransactions(p, 5)[0]; assert.equal(t.amount, 74); assert.equal(t.type, "streets_run"); assert.equal(eco.getBalance(p), 80); assert.equal(eco.getBalance(eco.LUMI_TOWN_BANK_USER_ID), 10_000_000 - 74); // out of the bank: no new coins
});
test("only whole thousands count", async () => { for (const [d, c] of [[0, 0], [999, 0], [1000, 1], [74999, 74]]) assert.equal((await ask({ do: "pay", person: person(), run: run(), dollars: d })).coins, c); });
test("the same run pays once, also thirty times at once", async () => {
  const p = person(), q = { do: "pay", person: p, run: run(), dollars: 50000 }, all = await Promise.all(Array.from({ length: 30 }, () => ask(q)));
  assert.ok(all.every((r) => r.coins === 50 && r.balance === 50)); assert.equal(all.filter((r) => !r.repeated).length, 1); assert.equal(eco.getBalance(p), 50);
});
test("a run can't be taken over or grow", async () => {
  const p = person(), q = { do: "pay", person: p, run: run(), dollars: 5000 }; await ask(q); const thief = person();
  assert.equal((await ask({ ...q, person: thief })).code, "run_mismatch"); assert.equal((await ask({ ...q, dollars: 9000 })).code, "run_mismatch"); assert.equal(eco.getBalance(thief), 0); assert.equal(eco.getBalance(p), 5);
});
test("no limit: the best run pays in full, again and again", async () => { const p = person(); for (let i = 1; i <= 3; i++) assert.equal((await ask({ do: "pay", person: p, run: run(), dollars: 2850000 })).balance, 2850 * i); });
test("with a limit set: the rest of the run is lost, tomorrow it pays again", async () => {
  process.env.BBS_STREETS_DAY_LIMIT = "500"; const p = person(); let r = await ask({ do: "pay", person: p, run: run(), dollars: 480000 }); assert.equal(r.left, 20); r = await ask({ do: "pay", person: p, run: run(), dollars: 2850000 }); assert.equal(r.coins, 20); assert.equal(r.left, 0);
  assert.equal((await ask({ do: "pay", person: p, run: run(), dollars: 90000 })).coins, 0); assert.equal(eco.getBalance(p), 500); assert.equal((await ask({ do: "rate", person: person() })).left, 500);
  assert.equal(streets.answer({ do: "pay", person: p, run: run(), dollars: 90000 }, { now: Date.now() + 25 * 3600e3 }).coins, 90); delete process.env.BBS_STREETS_DAY_LIMIT;
});
test("the limit is a setting; 0 switches the payout off", async () => {
  process.env.BBS_STREETS_DAY_LIMIT = "2000"; assert.equal((await ask({ do: "pay", person: person(), run: run(), dollars: 1234567 })).coins, 1234); process.env.BBS_STREETS_DAY_LIMIT = "0"; assert.equal((await ask({ do: "pay", person: person(), run: run(), dollars: 90000 })).coins, 0);
  process.env.BBS_STREETS_DAY_LIMIT = "lots"; assert.equal((await ask({ do: "rate", person: person() })).limit, null); delete process.env.BBS_STREETS_DAY_LIMIT;
});
test("somebody without coins so far gets an account", async () => { const id = "92000000000099999"; assert.equal((await ask({ do: "pay", person: id, run: run(), dollars: 3000, name: "Newbie" })).balance, 3); });
test("nonsense pays nothing", async () => {
  const p = person(); for (const x of [{ dollars: -1 }, { dollars: 1.5 }, { dollars: "9000" }, { dollars: null }, { dollars: 1e300 }, { run: "x" }, { run: 5 }, { run: undefined }, { person: "1" }, { person: Number(p) }, { do: "mint" }, { do: undefined }]) { const r = await ask({ do: "pay", person: p, run: run(), dollars: 9000, ...x }); assert.equal(r.status, 400, JSON.stringify(x)); }
  assert.equal(eco.getBalance(p), 0); assert.equal((await ask({ do: "pay", person: p, run: run(), dollars: 9000 }, "wrong")).status, 404);
});
