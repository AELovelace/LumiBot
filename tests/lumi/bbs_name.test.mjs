// A new name at SadGirlComm (src/bbs/name.js), asked over real HTTP through the BBS's door. Made-up people, coins only in memory.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import { setBalance } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);
const KEY = "bbs_door_key_for_tests_only_0123456789"; process.env.BBS_DOOR_KEY = KEY; process.env.LOG_LEVEL = "error"; process.env.GAME_WEB_BASE_PATH = "/games"; process.env.LUMI_WEB_ENABLED = "false";
const eco = require("../../src/sadgirlEconomyStore.js"), web = require("../../src/gameWebServer.js"), { COMM_USER_ID } = require("../../src/sadgirlComm.js");
const port = await new Promise((done) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
let n = 0; const person = (coins = 0) => { const id = `9300000000000${String(++n).padStart(5, "0")}`; setBalance(eco, id, coins); return id; }, order = () => `order-${String(++n).padStart(20, "0")}`;
const ask = async (q, key = KEY) => { const r = await fetch(`http://127.0.0.1:${port}/games/bbs/name`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(q) }); return { status: r.status, ...await r.json() }; };
const till = () => eco.getBalance(COMM_USER_ID);
before(async () => { eco.initEconomyStore(":memory:"); web.startGameWebServer({ port, host: "127.0.0.1" }); for (let i = 0; i < 200; i++) { try { await fetch(`http://127.0.0.1:${port}/games/login`); return; } catch { await new Promise((r) => setTimeout(r, 25)); } } });
after(() => { web.stopGameWebServer(); eco.closeEconomyStore(); });

test("looking costs nothing and says the price", async () => { const p = person(700); assert.deepEqual(await ask({ do: "look", person: p }), { status: 200, ok: true, price: 500, balance: 700 }); assert.equal(eco.getBalance(p), 700); });
test("a name costs 500, with a line in the ledger; the coins go to SadGirlComm", async () => {
  const p = person(700), was = till(); assert.deepEqual(await ask({ do: "pay", person: p, order: order(), price: 500 }), { status: 200, ok: true, charged: 500, repeated: false, price: 500, balance: 200 });
  assert.equal(till(), was + 500); const t = eco.getUserTransactions(p, 5)[0]; assert.equal(t.type, "comm_name"); assert.equal(t.amount, 500);
});
test("the same order thirty times at once: paid once", async () => {
  const p = person(5000), q = { do: "pay", person: p, order: order(), price: 500 }, all = await Promise.all(Array.from({ length: 30 }, () => ask(q)));
  assert.ok(all.every((r) => r.ok && r.balance === 4500)); assert.equal(all.filter((r) => !r.repeated).length, 1);
});
test("coins back, once, also thirty times at once; then the order is over", async () => {
  const p = person(600), o = order(); await ask({ do: "pay", person: p, order: o, price: 500 }); const all = await Promise.all(Array.from({ length: 30 }, () => ask({ do: "back", person: p, order: o })));
  assert.equal(all.reduce((s, r) => s + r.returned, 0), 500); assert.equal(eco.getBalance(p), 600); assert.equal((await ask({ do: "pay", person: p, order: o, price: 500 })).code, "order_over"); assert.equal(eco.getBalance(p), 600);
});
test("back for an order that was never paid: nothing comes, and a late pay takes nothing", async () => {
  const p = person(600), o = order(); assert.equal((await ask({ do: "back", person: p, order: o })).returned, 0); assert.equal((await ask({ do: "pay", person: p, order: o, price: 500 })).code, "order_over"); assert.equal(eco.getBalance(p), 600);
});
test("too few coins, another price, somebody else's order: nothing is taken", async () => {
  const p = person(499), q = person(900), o = order(); assert.equal((await ask({ do: "pay", person: p, order: order(), price: 500 })).code, "not_enough_coins"); assert.equal(eco.getBalance(p), 499);
  for (const price of [1, 499, 501, "500", null, undefined]) assert.equal((await ask({ do: "pay", person: q, order: order(), price })).code, "price_changed"); assert.equal(eco.getBalance(q), 900);
  await ask({ do: "pay", person: q, order: o, price: 500 }); const thief = person(0); for (const d of ["pay", "back"]) assert.equal((await ask({ do: d, person: thief, order: o, price: 500 })).code, "key_mismatch"); assert.equal(eco.getBalance(thief), 0); assert.equal(eco.getBalance(q), 400);
});
test("nonsense and strangers", async () => {
  const p = person(900); for (const x of [{ person: "1" }, { person: Number(p) }, { order: "x" }, { order: 5 }, { do: "mint" }, { do: "__proto__" }]) assert.equal((await ask({ do: "pay", person: p, order: order(), price: 500, ...x })).ok, false);
  assert.equal(eco.getBalance(p), 900); assert.equal((await ask({ do: "look", person: p }, "wrong")).status, 404);
});
