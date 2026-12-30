// SadGirlComm's two doors in SGCServer (SLB-15), asked over real HTTP on this machine. Made-up people only.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import { setBalance } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);

process.env.SGC_INTERNAL_TOKEN = "sgc_internal_test_only";        // the privileged token, made up
const eco = require("../../src/sadgirlEconomyStore.js");
const keys = require("../../SGCServer/src/apiKeyStore.js");
const server = require("../../SGCServer/src/server.js");
const oauth = require("../../SGCServer/src/oauthServer.js");
const comm = require("../../src/sadgirlComm.js");

// A free port from the system (a guessed one can be reserved by Windows).
const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.on("error", fail); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const PORT = await freePort(), INTERNAL_PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
let phone, phoneKey, other, otherKey, n = 0;                       // PBXBot's app, and an app with every right
const newPerson = (coins) => { const id = `9100000000000${String(++n).padStart(5, "0")}`; setBalance(eco, id, coins); return id; };
const newCall = () => `doorcall_${String(++n).padStart(12, "0")}`;
const ask = async (method, path, { key = phoneKey, body, raw } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, ...(await r.json()) };               // status and the answer in one
};
const take = (body, opt = {}) => ask("POST", "/v1/phone/steps", { body, ...opt });

before(async () => {
  eco.initEconomyStore(":memory:"); comm.initSadGirlComm(); oauth.ensureOAuthSchema();
  phone = keys.createApiApp({ name: "PBXBot phone", ownerDiscordId: "1", scopes: [], rateLimitPerMin: 5000 }); // no rights at all
  phoneKey = keys.issueApiKey(phone.id).plaintext;
  other = keys.createApiApp({ name: "Other app", ownerDiscordId: "1", scopes: [...keys.VALID_SCOPES], canMint: true, rateLimitPerMin: 5000 });
  otherKey = keys.issueApiKey(other.id).plaintext;
  process.env.SGC_PHONE_APP_ID = phone.id;                        // the one app that may use the phone doors
  server.startApiServer({ host: "127.0.0.1", port: PORT, internalHost: "127.0.0.1", internalPort: INTERNAL_PORT });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/v1/healthz`)).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 20)); }
  throw new Error("the server did not start");
});
after(() => { server.stopApiServer(); eco.closeEconomyStore(); });

test("look, take a step, ask again: 1 coin once", async () => {
  const p = newPerson(23), call_id = newCall();
  assert.deepEqual(await ask("GET", `/v1/phone/people/${p}`), { status: 200, ok: true, price: 1, every_s: 12, balance: 23, plan_steps: 0, steps: 23, minutes: 4 });
  assert.deepEqual(await take({ person: p, call_id, step: 1 }), { status: 200, ok: true, charged: 1, plan: false, repeated: false, price: 1, every_s: 12, balance: 22, plan_steps: 0, steps: 22, minutes: 4 });
  assert.deepEqual(await take({ person: p, call_id, step: 1 }), { status: 200, ok: true, charged: 1, plan: false, repeated: true, price: 1, every_s: 12, balance: 22, plan_steps: 0, steps: 22, minutes: 4 });
});

test("thirty equal requests at once: 1 coin once", async () => {
  const p = newPerson(100), call_id = newCall();
  const all = await Promise.all(Array.from({ length: 30 }, () => take({ person: p, call_id, step: 1 })));
  assert.ok(all.every((r) => r.status === 200)); assert.equal(all.filter((r) => !r.repeated).length, 1);
  assert.equal(eco.getBalance(p), 99);
});

test("an admin's step is free; anything else in free is refused", async () => {
  const p = newPerson(10), call_id = newCall();
  assert.equal((await take({ person: p, call_id, step: 1, free: "admin" })).charged, 0);
  for (const free of ["", null, true, false, "Admin", ["admin"], 0]) {
    const r = await take({ person: p, call_id, step: 2, free });
    assert.equal(r.status, 400, JSON.stringify(free)); assert.equal(r.error.code, "bad_free");
  }
  assert.equal(eco.getBalance(p), 10);
});

test("each refusal has its own clear answer", async () => {
  const poor = newPerson(0), a = newPerson(50), b = newPerson(50), call_id = newCall();
  const no = await take({ person: poor, call_id: newCall(), step: 1 });
  assert.equal(no.status, 402); assert.deepEqual([no.error.code, no.error.need, no.error.balance], ["not_enough_coins", 1, 0]);
  await take({ person: a, call_id, step: 1 });
  const taken = await take({ person: b, call_id, step: 1 });
  assert.equal(taken.status, 409); assert.equal(taken.error.code, "key_mismatch");
  const rich = newPerson(5000), long = newCall();
  for (let m = 1; m <= comm.DAY_LIMIT_STEPS; m++) comm.takeStep({ person: rich, callId: long, step: m });
  const limit = await take({ person: rich, call_id: long, step: 1201 });
  assert.equal(limit.status, 403); assert.equal(limit.error.code, "day_limit");
});

test("nonsense is a 400 and takes nothing; an amount in the request is ignored", async () => {
  const p = newPerson(1000);
  for (const body of [{}, { person: Number(p), call_id: newCall(), step: 1 }, { person: p, call_id: 7, step: 1 }, { person: p, call_id: newCall(), step: "1" }, { person: p, call_id: newCall() }, { person: "__CENTRAL_BANK__", call_id: newCall(), step: 1 }]) {
    assert.equal((await take(body)).status, 400, JSON.stringify(body));
  }
  for (const raw of ["not json", "[]", "null", "5"]) assert.equal((await ask("POST", "/v1/phone/steps", { raw })).status, 400, raw);
  for (const id of ["", "abc", "123", "%E0%A4%A", "__SADGIRLCOMM__", `${p}%20`]) assert.equal((await ask("GET", `/v1/phone/people/${id}`)).status, 400, id);
  assert.equal(eco.getBalance(p), 1000);
  for (const amount of [500, -500, 0]) assert.equal((await take({ person: p, call_id: newCall(), step: 1, amount, price: amount })).charged, 1);
  assert.equal(eco.getBalance(p), 997);
});

test("only PBXBot's own key gets in, not even the internal one", async () => {
  const p = newPerson(100), order = { person: p, call_id: newCall(), step: 1 };
  const internal = await fetch(`${BASE}/v1/phone/people/${p}`, { headers: { authorization: "Bearer sgc_internal_test_only" } });
  assert.ok([401, 403].includes(internal.status));
  for (const [key, status] of [[null, 401], ["sgc_live_wrong", 401], [otherKey, 403]]) {
    assert.equal((await ask("GET", `/v1/phone/people/${p}`, { key })).status, status);
    assert.equal((await take(order, { key })).status, status);
    assert.equal((await take({ ...order, free: "admin" }, { key })).status, status);
  }
  assert.equal(eco.getBalance(p), 100);
});

test("without the setting the doors are shut, and an OAuth token never opens them", async () => {
  const p = newPerson(100);
  for (const value of ["", "   ", undefined]) {
    if (value === undefined) delete process.env.SGC_PHONE_APP_ID; else process.env.SGC_PHONE_APP_ID = value;
    assert.equal((await ask("GET", `/v1/phone/people/${p}`)).status, 403);
  }
  process.env.SGC_PHONE_APP_ID = phone.id;
  const { handlePhoneRequest } = require("../../SGCServer/src/phoneRoutes.js"); // the same app, but by OAuth
  let status; const handled = await handlePhoneRequest({}, {}, { pathname: `/v1/phone/people/${p}`, method: "GET", auth: { via: "oauth", app: phone }, sendError: (_r, s) => { status = s; }, sendJson: () => { status = 200; } });
  assert.equal(handled, true); assert.equal(status, 403);
});

test("PBXBot's key can do nothing else with coins", async () => {
  const p = newPerson(100);
  for (const [method, path, body] of [["POST", "/v1/charge", { external_id: p, amount: 5 }], ["POST", "/v1/credit", { external_id: p, amount: 5 }], ["POST", "/v1/transfer", { from_external_id: p, to_external_id: p, amount: 5 }], ["POST", "/v1/mint", { external_id: p, amount: 5 }], ["GET", `/v1/users/${p}/balance`], ["GET", `/v1/users/${p}/transactions`]]) {
    assert.equal((await ask(method, path, { body })).status, 403, path);
  }
});

test("wrong addresses end here, and the other routes still work", async () => {
  for (const [method, path] of [["GET", "/v1/phone/steps"], ["POST", "/v1/phone/minutes"], ["DELETE", "/v1/phone/people/910000000000000001"], ["GET", "/v1/phone/"], ["POST", "/v1/phone/refund"]]) {
    assert.equal((await ask(method, path)).status, 404, path);
  }
  assert.equal((await ask("GET", "/v1/me", { key: otherKey })).status, 200);
  assert.equal((await ask("GET", "/v1/phones", { key: otherKey })).status, 404);
});

test("the fax door: 10 once, also for thirty at once; clear refusals; nobody else's key", async () => {
  const fax = (body, opt = {}) => ask("POST", "/v1/phone/faxes", { body, ...opt }), p = newPerson(100), fax_id = newCall();
  const all = await Promise.all(Array.from({ length: 30 }, () => fax({ person: p, fax_id, amount: 500, price: 0 })));
  assert.ok(all.every((r) => r.status === 200 && r.charged === 10)); assert.equal(all.filter((r) => !r.repeated).length, 1); assert.equal(eco.getBalance(p), 90);
  assert.equal((await fax({ person: p, fax_id: newCall(), free: "admin" })).charged, 0);
  for (const free of ["", null, true, "Admin"]) assert.equal((await fax({ person: p, fax_id: newCall(), free })).error.code, "bad_free");
  const no = await fax({ person: newPerson(3), fax_id: newCall() }); assert.deepEqual([no.status, no.error.code, no.error.need, no.error.balance], [402, "not_enough_coins", 10, 3]);
  assert.equal((await fax({ person: newPerson(50), fax_id })).status, 409);
  for (const body of [{}, { person: p }, { person: p, fax_id: 7 }, { person: Number(p), fax_id: newCall() }]) assert.equal((await fax(body)).status, 400, JSON.stringify(body));
  for (const [key, status] of [[null, 401], [otherKey, 403]]) assert.equal((await fax({ person: p, fax_id: newCall() }, { key })).status, status);
  assert.equal((await ask("GET", "/v1/phone/faxes")).status, 404); assert.equal(eco.getBalance(p), 90);
});

test("the plan doors: look, buy once also for thirty clicks at once, then call on it; clear refusals; nobody else's key", async () => {
  const buy = (body, opt = {}) => ask("POST", "/v1/phone/plans", { body, ...opt }), p = newPerson(400), order_id = newCall();
  const menu = await ask("GET", `/v1/phone/plans/${p}`); assert.deepEqual([menu.status, menu.ok, menu.plan_steps, menu.every_s, menu.balance, menu.packs[0]], [200, true, 0, 12, 400, { minutes: 10, price: 50 }]);
  const all = await Promise.all(Array.from({ length: 30 }, () => buy({ person: p, order_id, minutes: 30, amount: 1 }))); // an amount is ignored
  assert.ok(all.every((r) => r.status === 200 && r.charged === 150 && r.plan_steps === 150)); assert.equal(all.filter((r) => !r.repeated).length, 1); assert.equal(eco.getBalance(p), 250);
  const step = await take({ person: p, call_id: newCall(), step: 1 }); assert.deepEqual([step.charged, step.plan, step.plan_steps, step.balance], [0, true, 149, 250]);
  const no = await buy({ person: newPerson(49), order_id: newCall(), minutes: 10 }); assert.deepEqual([no.status, no.error.code, no.error.need, no.error.balance], [402, "not_enough_coins", 50, 49]);
  assert.equal((await buy({ person: p, order_id, minutes: 10 })).status, 409); assert.equal((await buy({ person: newPerson(500), order_id, minutes: 30 })).status, 409);
  for (const body of [{}, { person: p, order_id: newCall() }, { person: p, order_id: newCall(), minutes: 7 }, { person: p, order_id: newCall(), minutes: "10" }, { person: p, order_id: 7, minutes: 10 }, { person: Number(p), order_id: newCall(), minutes: 10 }]) assert.equal((await buy(body)).status, 400, JSON.stringify(body));
  assert.equal((await take({ person: p, call_id: newCall(), step: 1, free: "plan" })).status, 400);
  for (const [key, status] of [[null, 401], [otherKey, 403]]) { assert.equal((await buy({ person: p, order_id: newCall(), minutes: 10 }, { key })).status, status); assert.equal((await ask("GET", `/v1/phone/plans/${p}`, { key })).status, status); }
  assert.equal((await ask("GET", "/v1/phone/plans/abc")).status, 400); assert.equal(eco.getBalance(p), 250);
  for (const price of [49, 51, "50", null]) { const r = await buy({ person: p, order_id: newCall(), minutes: 10, price }); assert.deepEqual([r.status, r.error?.code], [409, "price_changed"]); } // an old menu: another price is never charged
  assert.equal(eco.getBalance(p), 250); const shown = { person: p, order_id: newCall(), minutes: 10, price: 50 }; assert.equal((await buy(shown)).charged, 50); // the right price
  assert.equal((await buy({ ...shown, price: 49 })).repeated, true); assert.equal(eco.getBalance(p), 200); // paid already: still the same answer
});

test("the bill: one line for each call, pack and photo, only one's own; it takes nothing", async () => {
  const p = newPerson(300), stranger = newPerson(50), a = newCall(), b = newCall(), bill = (who, opt) => ask("GET", `/v1/phone/spending/${who}`, opt);
  assert.deepEqual(await bill(p), { status: 200, ok: true, every_s: 12, balance: 300, month: { call: 0, pack: 0, fax: 0 }, rows: [] });
  for (const step of [1, 2, 3]) await take({ person: p, call_id: a, step });                                    // 3 coins
  await ask("POST", "/v1/phone/plans", { body: { person: p, order_id: newCall(), minutes: 10 } });               // 50 coins
  for (const step of [1, 2]) await take({ person: p, call_id: b, step });                                       // from the pack
  await ask("POST", "/v1/phone/faxes", { body: { person: p, fax_id: newCall() } });                              // 10 coins
  await take({ person: stranger, call_id: newCall(), step: 1 });
  const r = await bill(p); assert.deepEqual([r.balance, r.month], [237, { call: 3, pack: 50, fax: 10 }]);
  assert.deepEqual(r.rows.map(({ at, ...x }) => x).sort((x, y) => x.amount - y.amount), [{ kind: "call", amount: 0, steps: 2, plan: 2, free: 0 }, { kind: "call", amount: 3, steps: 3, plan: 0, free: 0 }, { kind: "fax", amount: 10 }, { kind: "pack", amount: 50, minutes: 10 }]);
  assert.ok(r.rows.every((x) => Math.abs(x.at - Date.now() / 1000) < 60)); assert.ok(!JSON.stringify(r).includes(a));
  assert.equal((await bill(stranger)).rows.length, 1); assert.equal(eco.getBalance(p), 237);
  for (const [key, status] of [[null, 401], [otherKey, 403]]) assert.equal((await bill(p, { key })).status, status);
  assert.equal((await bill("abc")).status, 400); assert.equal((await ask("POST", `/v1/phone/spending/${p}`, { body: {} })).status, 404);
  for (let i = 0; i < 60; i++) await take({ person: p, call_id: newCall(), step: 1, free: "admin" });
  const long = await bill(p); assert.equal(long.rows.length, 50); assert.ok(JSON.stringify(long).length < 8000);
});

test("switching the app off shuts the doors at once; a fault of ours is a 500 without details", async () => {
  const p = newPerson(100), real = eco.moveCoins;
  eco.moveCoins = () => { throw new Error("database is locked: /secret/path"); };
  const r = await take({ person: p, call_id: newCall(), step: 1 });
  eco.moveCoins = real;
  assert.equal(r.status, 500); assert.ok(!JSON.stringify(r).includes("secret"));
  keys.disableApp(phone.id);
  assert.equal((await ask("GET", `/v1/phone/people/${p}`)).status, 401);
  assert.equal(eco.getBalance(p), 100);
});
