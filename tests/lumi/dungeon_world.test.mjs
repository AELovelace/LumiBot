// Lumi-Dungeons in the browser (src/lumi/mud/scene.js, the web door in routes/mud.js, views/dungeon-world.js), over real HTTP.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
process.env.WEB_PANEL_SESSION_SECRET ||= "test-".repeat(10); // for the made-up logins
const { env, player } = await import("./dungeon_helpers.mjs");
const require = createRequire(import.meta.url); const auth = require("../../src/webPanelAuth.js"); const mud = require("../../src/lumi/routes/mud.js"); const scene = require("../../src/lumi/mud/scene.js");
const server = http.createServer((req, res) => { const url = new URL(req.url, `http://${req.headers.host}`); env.lumi.handleLumiRequest(req, res, url).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const PORT = server.address().port;
after(() => { env.lumi.stopLumiGames(); server.closeAllConnections(); server.close(); });

const cookie = (uid, name) => ({ cookie: `lumi_sess=${encodeURIComponent(auth.createSession(uid, name, "", []))}` });
const post = async (path, body, headers = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/lumipet/api/mud/web/${path}`, { method: "POST", headers: { origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
/** Opens a browser's stream; .events fills up. */
function stream(ticket, headers) {
  return new Promise((resolve) => {
    const s = { events: [], ended: false, last: (t) => s.events.filter((e) => e.t === t).at(-1) };
    s.req = http.get({ host: "127.0.0.1", port: PORT, path: `/lumipet/api/mud/web/stream?ticket=${ticket}`, headers }, (res) => {
      s.status = res.statusCode; let rest = ""; res.setEncoding("utf8"); res.on("data", (d) => { rest += d; const parts = rest.split("\n\n"); rest = parts.pop(); for (const p of parts) { const m = /^event: mud\ndata: (.*)$/m.exec(p); if (m) s.events.push(JSON.parse(m[1])); } });
      res.on("close", () => { s.ended = true; }); res.on("error", () => {}); resolve(s);
    }); s.req.on("error", () => { s.ended = true; });
  });
}
const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };
/** A player in the browser, all the way in. */
async function browser(name, body = {}) { const uid = player(); const c = cookie(uid, name); const { ticket } = (await post("door", body, c)).body; const s = await stream(ticket, c); await until(() => s.last("scene")); return { uid, c, ticket, s, say: (line, pick) => post("send", { line, pick }, { ...c, "x-mud-ticket": ticket }), p: mud.theWorld().players.get(`u${uid}`) }; }

test("the door: off without the switch, only when logged in, and nobody else's ticket", async () => {
  const a = player(); const b = player(); const ca = cookie(a, "Anna"); const cb = cookie(b, "Bea");
  assert.equal((await post("door", {})).status, 401);
  process.env.LUMI_DUNGEON_WEB = "0"; assert.equal((await post("door", {}, ca)).status, 404); process.env.LUMI_DUNGEON_WEB = "1";
  const { ticket } = (await post("door", {}, ca)).body; assert.match(ticket, /^[0-9a-f]{48}$/);
  assert.equal((await stream(ticket, cb)).status, 403); assert.equal((await post("send", { line: "look" }, { ...cb, "x-mud-ticket": ticket })).status, 403); assert.equal((await stream("nope", ca)).status, 403);
  const s = await stream(ticket, ca); await until(() => s.last("scene")); process.env.LUMI_DUNGEON_WEB = "0"; assert.equal((await post("send", { line: "look" }, { ...ca, "x-mud-ticket": ticket })).status, 404); process.env.LUMI_DUNGEON_WEB = "1"; s.req.destroy();
});

test("the page is there with its art, and only files that exist", async () => {
  const uid = player(); const get = (p) => fetch(`http://127.0.0.1:${PORT}${p}`, { headers: cookie(uid, "Anna"), redirect: "manual" }); const html = await (await get("/lumipet/lumi-dungeons")).text(); assert.match(html, /id="dw-field"/);
  const files = [...html.matchAll(/(?:src|href)="(\/lumipet\/static\/[^"]+)"/g)].map((m) => m[1]); assert.ok(files.some((f) => /tavern-art/.test(f)) && files.some((f) => /paint\.js/.test(f)));
  for (const f of files) assert.equal((await get(f)).status, 200, f);
  const code = readFileSync(new URL("../../public/lumi/dungeon-world/game.js", import.meta.url), "utf8"); for (const id of new Set([...code.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]))) assert.ok(html.includes(`id="${id}"`), id); // everything the code looks for
  for (const old of ["dungeons", "dungeon-world"]) assert.match((await get(`/lumipet/${old}`)).headers.get("location"), /\/lumipet\/lumi-dungeons$/); assert.match(await (await get("/lumipet/dungeon-classic")).text(), /data-game="dungeon-classic"/); // old addresses, and the first one still there
});

test("a browser and a caller of the BBS see each other; ids and unseen rooms stay here", async () => {
  const a = await browser("Anna"); const uid = player(); const got = []; const b = mud.theWorld().connect({ key: `u${uid}`, uid, name: "Bea", view: { w: 78, h: 12, book: 16 } }, (e) => got.push(e));
  await until(() => a.s.last("scene").folk.some((o) => o.name === "Bea")); assert.ok(got.some((e) => e.t === "view")); assert.equal(a.s.last("view"), undefined);
  const before = a.s.last("scene").folk.find((o) => o.id === a.s.last("scene").me); assert.equal((await a.say("walk w")).status, 200); await until(() => { const now = a.s.last("scene").folk.find((o) => o.id === a.s.last("scene").me); return now.x === before.x - 1; }); // one step, one tile
  await a.say("go 1"); await until(() => a.s.last("floor").no > 0); const f = a.s.last("floor"); for (const [k, r] of Object.entries(f.rooms)) if (k !== f.at) assert.deepEqual(r, { kind: "unknown", exits: [] }); assert.ok(Object.keys(a.p.floor.rooms).length > Object.keys(f.rooms).length); // only the first room, and that there are doors
  assert.ok(f.rows.join("").replace(/ /g, "").length < 200); const all = JSON.stringify(a.s.events); assert.ok(!all.includes(uid) && !all.includes(a.uid)); // no Discord ids
  assert.equal(a.s.events.filter((e) => e.t === "floor" && e.no === f.no).length, 1); a.s.req.destroy(); mud.theWorld().leave?.(b); // the ground goes once
});

test("the menu and the book come as data; a phone gets the narrow book; a late click does nothing else", async () => {
  const a = await browser("Anna", { narrow: true }); await a.say("esc"); await until(() => a.s.last("scene").win); const w = a.s.last("scene").win; assert.equal(w.id, "main"); assert.ok(w.items[0].on); assert.ok(a.s.last("state").choices.length >= 5);
  const shop = w.items.find((i) => i?.label === "Shop"); await a.say(String(shop.n), a.s.last("state").choices[shop.n - 1]); await until(() => a.s.last("scene").win?.id === "shop");
  const sgc = a.s.last("state").sgc; await a.say("1", "something that is gone"); await a.say("look"); assert.equal(a.s.last("state").sgc, sgc);
  await a.say("esc"); await a.say("esc"); await a.say("book"); await until(() => a.s.last("scene").book); const { rows, ink } = a.s.last("scene").book; assert.ok(rows.length && ink.length && rows.every((r) => r.length <= 40)); a.s.req.destroy();
});

test("every lock can be shown, and a scene that breaks harms nobody", async () => {
  const { D } = await import("./dungeon_helpers.mjs"); const a = await browser("Anna"); await a.say("go 1"); await until(() => a.s.last("floor").no > 0);
  const room = Object.keys(a.p.floor.rooms).find((k) => k !== a.p.at); const own = mud.theWorld(); const seen = new Set();
  for (let i = 0; i < 200 && seen.size < 4; i += 1) { const lock = D._lock(1, { random: Math.random, randrange: (m) => Math.floor(Math.random() * m) }); if (seen.has(lock.kind)) continue; seen.add(lock.kind); a.p.floor.rooms[room].lock = lock; a.p.facing = room; const n = a.s.events.length; own.touch(a.p); await a.say("look"); await until(() => a.s.events.slice(n).some((e) => e.t === "scene" && e.board?.kind === lock.kind) || a.s.last("scene").board?.kind === lock.kind); }
  assert.deepEqual([...seen].sort(), ["key", "lights", "runes", "sokoban"]);
  a.p.floor.rooms[room].lock = { kind: "sokoban", level: "no such level" }; assert.throws(() => scene.sceneOf({ ...own }, a.p)); assert.equal((await a.say("look")).status, 200); // the last picture stays, the answer still comes
  a.p.facing = null; a.s.req.destroy();
});

test("the login page in a frame of our own site: a small window for Discord, then the game; the popup's last page reports to our own address only", async () => {
  const at = `http://127.0.0.1:${PORT}/lumipet`; const page = await fetch(`${at}/login?next=${encodeURIComponent("/lumipet/lumi-dungeons")}`); const html = await page.text();
  assert.match(html, /data-signin data-next="\/lumipet\/lumi-dungeons"/); assert.match(html, /static\/frame-login\.js" defer/);
  assert.match(await (await fetch(`${at}/login?next=https://evil.example/`)).text(), /data-next="\/lumipet\/"/); // only ever inside Lumi
  const js = await (await fetch(`${at}/static/frame-login.js`)).text(); assert.match(js, /e\.origin === location\.origin/); assert.match(js, /popup=1/);
});
