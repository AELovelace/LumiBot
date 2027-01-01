// The menu "Money" of the BBS (src/bbs/money.js), asked over real HTTP with the real store and market. Made-up people and coins only.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { start, person as make, history } from "./bbs_money_server.mjs";
const KEY = "bbs_door_key_for_tests_only_0123456789"; process.env.BBS_DOOR_KEY = KEY;
const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.on("error", fail); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
let S, URL_, db, n = 0, orders = 0;

before(async () => { const port = await freePort(); URL_ = `http://127.0.0.1:${port}/games/bbs/money`; S = await start({ port }); db = S.eco.getEconomyDb(); make(S.eco, "__LUMI_HOLDINGS__", "", 90000); make(S.eco, "__CENTRAL_BANK__", "", 10000); calm(); });
after(async () => { await S.stop(); });

const ask = async (q, key = KEY) => { const r = await fetch(URL_, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(q) }); return { status: r.status, ...await r.json() }; };
const good = async (q) => { const a = await ask(q); assert.equal(a.ok, true, JSON.stringify(a)); return a; };
const person = (coins, name = `P${n + 1}`) => { const id = `9300000000000${String(++n).padStart(5, "0")}`; make(S.eco, id, name, coins); return id; };
const order = () => `order${String(++orders).padStart(16, "0")}`;
const coins = (id) => S.eco.getBalance(id);
const sum = () => db.prepare("SELECT SUM(balance) AS s FROM accounts").get().s;
const state = () => JSON.stringify([db.prepare("SELECT * FROM bb_stocks ORDER BY id").all(), db.prepare("SELECT COUNT(*) n FROM bb_transactions").get(), db.prepare("SELECT user_id, username, balance FROM accounts ORDER BY user_id").all()]);
const first = async (skip = 0) => (await good({ do: "market", person: null })).stocks.filter((s) => s.ticker !== "LUMI")[skip];
const lumi = async () => (await good({ do: "market", person: null })).stocks.find((s) => s.ticker === "LUMI");
const calm = () => { for (let i = 0; i < 30; i++) S.stock.syncStockUniverse(); };  // prices settle after the start and after big trades
const buy = async (p, id, amount, more = {}) => { calm(); const q = await good({ do: "quote", person: p, side: "buy", id, amount }); return ask({ do: "buy", person: p, name: "X", id, amount, price: q.price, order: order(), ...more }); };

test("without the key there is no door", async () => { assert.equal((await ask({ do: "market" }, "wrong")).status, 404); });

test("the market: 11 stocks, and looking changes nothing at all", async () => {
  const p = person(1000), m = await good({ do: "market", person: p }); assert.equal(m.stocks.length, 11); assert.equal(m.balance, 1000);
  for (const s of m.stocks) { assert.ok(s.price > 0); assert.equal(s.line.length, 12); assert.match(s.ticker + s.name, /^[\x20-\x7e]+$/u); assert.equal(s.line.at(-1), s.price); }
  assert.equal((await buy(p, m.stocks[1].id, 100)).ok, true); const was = state();
  for (let i = 0; i < 20; i++) for (const q of [{ do: "market" }, { do: "stock", id: m.stocks[1].id, days: 30 }, { do: "shares" }, { do: "account" }, { do: "top" }, { do: "raffle" }, { do: "find", text: "P1" }, { do: "quote", side: "buy", id: m.stocks[1].id, amount: 50 }, { do: "quote", side: "sell", id: m.stocks[1].id, all: true }, { do: "quote", side: "send", amount: 5 }, { do: "order", order: order() }]) await good({ person: p, ...q });
  assert.equal(state(), was);
});

test("nonsense and strangers are refused, and no coin moves", async () => {
  const p = person(500), s = await first(), all = sum(), o = order();
  for (const q of [{}, { do: "steal" }, { do: "constructor" }, { do: "market", person: 9300000000000001 }, { do: "shares", person: "__CENTRAL_BANK__" }, { do: "account" }, { do: "buy", id: s.id, amount: 5, price: s.price, order: o }, { do: "stock", id: 9999 }, { do: "stock", id: "1" },
    ...[0, -5, 1.5, "10", null, 1e300, 1].map((amount) => ({ do: "buy", person: p, id: s.id, amount, price: s.price, order: order() })), { do: "buy", person: p, id: s.id, amount: 10, price: s.price }, { do: "buy", person: p, id: s.id, amount: 10, price: s.price, order: "x" }, { do: "buy", person: p, id: s.id, amount: 10, order: o },
    { do: "buy", person: p, id: s.id, amount: 501, price: s.price, order: o }, { do: "quote", person: p, side: "buy", id: s.id, amount: 501 }, ...[0, -1, "2", null, 5].map((shares) => ({ do: "sell", person: p, id: s.id, shares, price: s.price, order: order() })), { do: "sell", person: p, id: s.id, all: true, price: s.price, order: o },
    { do: "send", person: p, to: p, amount: 5, fee: 1, order: o }, { do: "send", person: p, to: "__CENTRAL_BANK__", amount: 5, fee: 1, order: o }, { do: "send", person: p, to: person(0), amount: 500, fee: 5, order: o }, { do: "send", person: p, to: person(0), amount: 100, fee: 0, order: o }, { do: "find", person: p, text: "a" }, { do: "ticket", person: p, cost: 1, order: o }]) {
    const a = await ask(q); assert.equal(a.ok, false, JSON.stringify(q)); assert.ok(a.why.length > 5 && a.status < 500, JSON.stringify([q, a]));
  }
  assert.equal(coins(p), 500); assert.equal(sum(), all);
});

test("buying: the quote is what happens, 5% goes to Doll Street, and the same order counts once", async () => {
  const p = person(1000, "Nitori"), s = await first(), street = coins("__DOLL_STREET__"); calm();
  const q = await good({ do: "quote", person: p, side: "buy", id: s.id, amount: 300 }); assert.equal(q.fee, 15);
  const o = order(), deal = { do: "buy", person: p, name: "Other", id: s.id, amount: 300, price: q.price, order: o }, a = await good(deal);
  assert.equal(a.balance, 700); assert.equal(coins("__DOLL_STREET__"), street + 15); assert.ok(Math.abs(a.shares - q.shares) / q.shares < 0.051, `${a.shares} ${q.shares}`);
  assert.deepEqual(await good(deal), a); assert.deepEqual((await good({ do: "order", person: p, order: o })).done.shares, a.shares); assert.equal(coins(p), 700); assert.equal((await good({ do: "order", person: person(1), order: o })).done, null);
  assert.equal(S.eco.getAccountInfo(p).username, "Nitori");       // a trade doesn't rename the account
  const mine = await good({ do: "shares", person: p }); assert.equal(mine.shares.length, 1); assert.equal(mine.shares[0].paid, 300); assert.equal((await good({ do: "stock", person: p, id: s.id })).holders.some((h) => h.you && h.name === "Nitori"), true);
});

test("the price ran away: nothing happens, and the next look shows the new price", async () => {
  const p = person(1000), s = await first(1), was = coins(p);
  const a = await ask({ do: "buy", person: p, id: s.id, amount: 100, price: s.price * 0.5, order: order() }); assert.equal(a.code, "moved"); assert.equal(coins(p), was); assert.equal((await good({ do: "shares", person: p })).shares.length, 0);
  assert.equal((await buy(p, s.id, 100)).ok, true);
  const h = (await good({ do: "shares", person: p })).shares[0], b = await ask({ do: "sell", person: p, id: s.id, all: true, price: h.price * 3, order: order() }); assert.equal(b.code, "moved"); assert.equal((await good({ do: "shares", person: p })).shares[0].shares, h.shares);
});

test("selling: a part, then all, no crumbs; inside 24 hours never above the price paid", async () => {
  const p = person(5000), s = await first(2); assert.equal((await buy(p, s.id, 2000)).ok, true); calm();
  const h = (await good({ do: "shares", person: p })).shares[0], half = Math.round(h.shares * 5000) / 10000;
  let q = await good({ do: "quote", person: p, side: "sell", id: s.id, shares: half }); if (h.lockPrice) { assert.equal(q.each, h.lockPrice); assert.ok(q.lockHours >= 23); }
  let a = await good({ do: "sell", person: p, id: s.id, shares: half, price: q.each, order: order() }); assert.ok(Math.abs(a.brings - q.brings) <= q.brings * 0.051 + 1); assert.equal(a.balance, 3000 + a.brings);
  calm(); const left = (await good({ do: "shares", person: p })).shares[0]; q = await good({ do: "quote", person: p, side: "sell", id: s.id, shares: left.shares });
  a = await good({ do: "sell", person: p, id: s.id, shares: left.shares, price: q.each, order: order() }); assert.equal(a.have, 0); assert.equal((await good({ do: "shares", person: p })).shares.length, 0); assert.ok(coins(p) <= 5000);
});

test("LUMI: coins go to Lumi Holdings and come back, none appear or vanish", async () => {
  const p = person(3000), s = await lumi(), all = sum(); assert.equal((await buy(p, s.id, 1000)).ok, true); assert.equal(sum(), all);
  const q = await good({ do: "quote", person: p, side: "sell", id: s.id, all: true }); await good({ do: "sell", person: p, id: s.id, all: true, price: q.each, order: order() }); assert.equal(sum(), all); calm();
});

test("sending: fee, names, the statement of both; a new account for somebody from the BBS", async () => {
  const a = person(200, "Reimu"), b = person(0, "Mar%isa"), all = sum(); assert.deepEqual((await good({ do: "find", person: a, text: "r%i" })).people, [{ id: b, name: "Mar%isa" }]); assert.equal((await good({ do: "find", person: a, text: "%%" })).people.length, 0); assert.equal(JSON.stringify(await good({ do: "find", person: a, text: "mar" })).includes("coins"), false);
  const q = await good({ do: "quote", person: a, side: "send", amount: 100 }), o = order(), deal = { do: "send", person: a, to: b, amount: 100, fee: q.fee, note: "for tea \u{1f375}", order: o }; assert.equal(q.total, 101);
  await good(deal); await good(deal); assert.equal(coins(a), 99); assert.equal(coins(b), 100); assert.equal(sum(), all);
  assert.deepEqual({ ...(await good({ do: "account", person: a })).rows[0], at: 0 }, { at: 0, what: "To Mar%isa: for tea", coins: -101 }); assert.deepEqual({ ...(await good({ do: "account", person: b })).rows[0], at: 0 }, { at: 0, what: "From Reimu: for tea", coins: 100 });
  const c = "930000000000099999"; assert.equal((await ask({ do: "send", person: a, to: c, toName: "Newbie", amount: 99, fee: 1, order: order() })).ok, false); assert.equal(S.eco.getAccountInfo(c), null);
  await good({ do: "send", person: a, to: c, toName: "Newbie", amount: 50, fee: 1, order: order() }); assert.equal(S.eco.getAccountInfo(c).username, "Newbie"); assert.equal(sum(), all);
});

test("the raffle: a ticket each, not after the draw", async () => {
  const p = person(200), r = await good({ do: "raffle", person: p }); assert.equal(r.cost, 50); assert.equal(r.over, false);
  await good({ do: "ticket", person: p, cost: 50, order: order() }); const a = await good({ do: "ticket", person: p, cost: 50, order: order() }); assert.equal(a.tickets, 2); assert.equal(coins(p), 100);
  S.eco.setSystemState("last_yearly_raffle", String(new Date().getUTCFullYear())); assert.equal((await ask({ do: "ticket", person: p, cost: 50, order: order() })).code, "over"); assert.equal(coins(p), 100);
});

test("lines end at today's price, and a long history stays quick", async () => {
  history(S.eco, S.stock, 200, 20000); const s = (await good({ do: "market", person: null })).stocks[1];
  for (const days of [1, 7, 30, 365]) { const v = await good({ do: "stock", person: null, id: s.id, days }); assert.equal(v.line.length, 60); assert.equal(v.line.at(-1), v.stock.price); assert.ok(new Set(v.line).size > 5, `${days}`); assert.ok(v.days <= days && v.days > 0); }
  const t = performance.now(); await good({ do: "market", person: null }); const ms = performance.now() - t; console.log(`the market with 220,000 price changes: ${Math.round(ms)} ms`); assert.ok(ms < 400, `${ms}`);
});

test("who has the most: SadGirlComm stands with the houses, never among the people", async () => {
  make(S.eco, "__SADGIRLCOMM__", "SadGirlComm", 7654321); const a = await good({ do: "top", person: null });  // more than anybody, and still no person
  assert.deepEqual(a.houses.filter((h) => h.name === "SadGirlComm"), [{ name: "SadGirlComm", coins: 7654321 }]);
  assert.ok(!a.people.some((p) => p.name === "SadGirlComm"));
});
