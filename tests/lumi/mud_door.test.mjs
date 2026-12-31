// The BBS's door into the Lumi-Dungeons MUD (src/lumi/routes/mud.js), over real HTTP: the key, tickets, the stream, typing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { env, player } from "./dungeon_helpers.mjs";

const require = createRequire(import.meta.url);
const mud = require("../../src/lumi/routes/mud.js"); const trips = require("../../src/lumi/mud/trips.js");
const KEY = "k".repeat(40); process.env.BBS_DOOR_KEY = KEY;                      // the BBS's key in this test
const server = http.createServer((req, res) => { const url = new URL(req.url, `http://${req.headers.host}`); env.lumi.handleLumiRequest(req, res, url).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const PORT = server.address().port;
after(() => { agent.destroy(); env.lumi.stopLumiGames(); server.closeAllConnections(); server.close(); });

const agent = new http.Agent({ keepAlive: true, maxSockets: 40 });                // at most 40 connections at a time, as many callers as there may be
/** One request, like the BBS makes it. */
function call(path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ agent, host: "127.0.0.1", port: PORT, path: `/lumipet/api/mud/${path}`, method: body === undefined ? "GET" : "POST", headers: { origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json", ...headers } }, (res) => { let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null })); });
    req.on("error", reject); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
}
const key = { authorization: `Bearer ${KEY}` };
/** Opens a stream; .events fills up. */
function stream(ticket) {
  return new Promise((resolve) => {
    const s = { events: [], ended: false };
    s.req = http.get({ host: "127.0.0.1", port: PORT, path: "/lumipet/api/mud/live/stream", headers: { "x-mud-ticket": ticket } }, (res) => {
      s.status = res.statusCode; let rest = ""; res.setEncoding("utf8"); res.on("data", (d) => { rest += d; const parts = rest.split("\n\n"); rest = parts.pop(); for (const p of parts) { const m = /^event: mud\ndata: (.*)$/.exec(p); if (m) s.events.push(JSON.parse(m[1])); } });
      res.on("close", () => { s.ended = true; }); res.on("error", () => {}); resolve(s);
    }); s.req.on("error", () => { s.ended = true; });
  });
}
const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };
const lines = (s) => s.events.filter((e) => e.t === "line").map((e) => e.x).join("\n");

test("no key, a wrong key, no key set: there is no door", async () => {
  const who = { line: "u-5", name: "Anna" };
  assert.equal((await call("door", who)).status, 404); assert.equal((await call("door", who, { authorization: "Bearer nope" })).status, 404);
  for (const bad of ["", "short"]) { process.env.BBS_DOOR_KEY = bad; assert.equal((await call("door", who, { authorization: `Bearer ${bad}` })).status, 404); } process.env.BBS_DOOR_KEY = KEY;
  for (const bad of [{}, { line: "X Y", name: "A" }, { ...who, id: "12" }, { ...who, id: 123456789012345678 }, { ...who, name: " " }]) assert.equal((await call("door", bad, key)).status, 422);
  assert.equal((await call("send", { line: "look" })).status, 403); assert.equal((await stream("nope")).status, 403);
});

test("a player with Discord: ticket, stream, typing, the same Lumi, and leaving", async () => {
  const uid = player(); const { ticket } = (await call("door", { line: "u-5", name: "Anna", id: uid }, key)).body; const t = { "x-mud-ticket": ticket };
  assert.equal((await call("send", { line: "look" }, t)).status, 409); const s = await stream(ticket); await until(() => /Welcome to Lumi-Dungeons, Anna/.test(lines(s)) && s.events.some((e) => e.t === "state"));
  assert.equal((await stream(ticket)).status, 409); assert.equal((await call("send", { line: "go 1" }, t)).status, 200); await until(() => /Moonlit Shrine, floor 1/.test(lines(s))); assert.ok(trips.onTrip(uid));
  assert.equal((await call("send", { line: "x".repeat(301) }, t)).status, 422); s.req.destroy(); await until(() => trips.get(uid) && trips.get(uid).away > 0); assert.equal((await call("send", { line: "look" }, t)).status, 403);
  const again = (await call("door", { line: "u-5", name: "Anna", id: uid }, key)).body.ticket; const s2 = await stream(again); await until(() => /where you left her/.test(lines(s2))); s2.req.destroy();
});

test("Lumi City through the same door: its own world, only with a linked Discord account", async () => {
  const uid = player(), who = { line: "u-9", name: "Cora", view: [78, 12, 16], game: "city" }; assert.equal((await call("door", who, key)).status, 403); assert.equal((await call("door", { ...who, id: uid, guest: true }, key)).status, 403); assert.equal((await call("door", { ...who, id: uid, game: "chess" }, key)).status, 422);
  const r = await call("door", { ...who, id: uid }, key), t = { "x-mud-ticket": r.body.ticket }; assert.equal(r.body.game, "city"); const s = await stream(r.body.ticket); await until(() => s.events.some((e) => e.t === "view" && e.land === "city") && /Lumi City, Cora/.test(lines(s)));
  await call("send", { line: "esc" }, t); await until(() => s.events.some((e) => e.t === "state" && e.choices.includes("Go to ..."))); await call("send", { line: "quit" }, t); await until(() => s.events.some((e) => e.t === "bye")); assert.ok(![...mud.theWorld().players.keys()].includes(`u${uid}`)); s.req.destroy(); await until(() => mud.theCity().players.size === 0);
});

test("a guest's Discord id is ignored, and a guest can't talk", async () => {
  const uid = player(); const { ticket } = (await call("door", { line: "n-3", name: "Visitor", id: uid, guest: true }, key)).body; const s = await stream(ticket); await until(() => /trial Lumi/.test(lines(s)));
  await call("send", { line: "say hello" }, { "x-mud-ticket": ticket }); await until(() => /Guests can listen/.test(lines(s))); await call("send", { line: "go 1" }, { "x-mud-ticket": ticket }); assert.ok(!trips.onTrip(uid)); s.req.destroy();
  await until(() => mud.theWorld().players.size <= 2);
});

test("two callers meet, and quit ends the line", async () => {
  const [a, b] = await Promise.all(["Cleo", "Dora"].map(async (name, i) => { const { ticket } = (await call("door", { line: `u-${50 + i}`, name }, key)).body; return { ticket, s: await stream(ticket) }; }));
  await until(() => a.s.events.length && b.s.events.length); const t0 = Date.now(); await call("send", { line: "say meow" }, { "x-mud-ticket": a.ticket }); await until(() => /Cleo says: meow/.test(lines(b.s))); assert.ok(Date.now() - t0 < 500);
  await call("send", { line: "quit" }, { "x-mud-ticket": a.ticket }); await until(() => a.s.events.some((e) => e.t === "bye")); a.s.req.destroy(); b.s.req.destroy();
});

test("32 callers at one address: a flood stops only the one who floods, and made-up tickets don't get around the limit", async () => {
  const all = []; for (let i = 0; i < 32; i += 1) { const { ticket } = (await call("door", { line: `u-${100 + i}`, name: `Many${i}` }, key)).body; all.push({ ticket, s: await stream(ticket) }); }
  const say = (t) => call("send", { line: "me" }, { "x-mud-ticket": t }).then((r) => r.status); const count = (l, n) => l.filter((x) => x === n).length;
  const busy = await Promise.all(all.flatMap((c) => Array.from({ length: 10 }, () => say(c.ticket)))); assert.equal(count(busy, 200), 320, "10 lines each at once: nobody is refused"); // 320 is far over one bucket of 120
  const flood = await Promise.all(Array.from({ length: 400 }, () => say(all[0].ticket))); assert.ok(count(flood, 429) > 100, "the flood is stopped"); assert.equal(await say(all[1].ticket), 200, "the others play on");
  const fake = await Promise.all(Array.from({ length: 400 }, (_, i) => say(`made-up-${i}`))); assert.ok(count(fake, 429) > 100, "counted for the address"); assert.equal(count(fake, 200), 0);
  for (const c of all) c.s.req.destroy();
});
