// Not a test: Lumi-Dungeons in the browser with a throwaway database in memory, to look at and play on this PC.
//   node tests/lumi/dungeon_world_try.mjs [PORT]        then open http://127.0.0.1:PORT/try/login   (default 8480)
// Listens on this machine only. No real account, coin or save is touched, and everything is gone when it stops.
// /try/... exists only here: login?name=&n=1..9 (a made-up player each), and shortcuts for the browser test.
import http from "node:http";
import { createRequire } from "node:module";
process.env.WEB_PANEL_SESSION_SECRET ||= "try-".repeat(12);                          // only for this process
const { env, setPet, D } = await import("./dungeon_helpers.mjs"); const { setBalance } = await import("./lumi_env.mjs");
const require = createRequire(import.meta.url); const auth = require("../../src/webPanelAuth.js"); const mud = require("../../src/lumi/routes/mud.js"); const tiles = require("../../src/lumi/mud/tiles.js");
const streets = require("../../src/lumi/city/streets.js"), police = require("../../src/lumi/city/police.js"); police.start(); // Sad Girl Streets
const PORT = Number(process.argv[2]) || 8480; const world = mud.theWorld();
setBalance(env.eco, env.eco.LUMI_TOWN_BANK_USER_ID, 1_000_000);                  // the bank can pay

/** A made-up player's id and Lumi. */
const idOf = (n) => `9000000000000000${String(n).padStart(2, "0")}`;
const LOOKS = [["rose", {}], ["lagoon", { head: "acc-star-clip", neck: "acc-scarf" }], ["wisp", { head: "acc-witch-hat", back: "acc-cape" }], ["zephyr", { neck: "acc-bowtie", paws: "acc-boots" }], ["starlight", { head: "acc-flower-crown", back: "acc-backpack" }]];
function lumi(n, level = 20) { const [glow, outfit] = LOOKS[n % LOOKS.length]; setBalance(env.eco, idOf(n), 1000); setPet(idOf(n), { level, glow, outfit, wound: 0, faint_until: 0, potions: 5, onboarded: true }); return idOf(n); }

/** Two friends as if on the BBS (they have the map in characters): they stroll about, and one follows into the dungeon. */
const friends = ["Maple", "Juniper"].map((name, i) => { const uid = lumi(i + 2); const p = world.connect({ key: `u${uid}`, uid, name, view: { w: 78, h: 12, book: 16 } }, () => {}); return p; });
let quiet = false; setInterval(() => { if (!quiet) for (const p of friends) if (p.fight) world.input(p, "1"); else if (!p.win.length && Math.random() < 0.6) world.input(p, `walk ${"nesw"[Math.floor(Math.random() * 4)].repeat(1 + Math.floor(Math.random() * 3))}`); else if (p.win.length) world.input(p, "esc"); }, 600);

const find = (n) => world.players.get(`u${idOf(n)}`);
const TRY = {
  login: (q, res) => { const n = Number(q.n) || 1; lumi(n, Number(q.level) || 20); res.setHeader("set-cookie", `lumi_sess=${encodeURIComponent(auth.createSession(idOf(n), String(q.name || "Doll").slice(0, 20), "", []))}; Path=/lumipet; HttpOnly; SameSite=Lax`); res.writeHead(302, { location: "/lumipet/lumi-dungeons" }); res.end(); },
  near: (q) => { const p = find(q.n || 1); const { rooms, map } = p.floor; const k = Object.keys(rooms).find((x) => rooms[x].kind === q.kind && (!rooms[x].done || q.kind === 'start' || q.kind === 'stairs')); if (!k) return { none: true }; const way = rooms[k].exits[0]; if (q.lock) { let l; do l = D._lock(1, { random: Math.random, randrange: (m) => Math.floor(Math.random() * m) }); while (l.kind !== q.lock); rooms[k].lock = l; }
    p.at = rooms[k].lock ? D._step(k, way) : k; p.floor.mine.get(p.key).seen.add(p.at); if (!rooms[k].lock) p.floor.mine.get(p.key).seen.add(k); world.stand(p, tiles.middle(p.at)); p.facing = null; world.touch(p); world.input(p, "look"); return { at: p.at, to: { n: "s", s: "n", e: "w", w: "e" }[way], spot: map.spot[k], x: p.x, y: p.y }; },
  see: (q) => { const p = find(q.n || 1); for (const k of Object.keys(p.floor.rooms)) p.floor.mine.get(p.key).seen.add(k); world.touch(p); world.input(p, "look"); return {}; }, // the whole floor
  friend: (q) => { const p = friends[0]; const me = find(q.n || 1); if (!p.trip) world.input(p, `go ${q.go || 1}`); if (p.floor && p.floor === me.floor) { p.at = me.at; p.floor.mine.get(p.key).seen.add(me.at); world.stand(p, [me.x - 1, me.y]); world.touch(p, me); } return { floor: Boolean(p.floor), same: p.floor === me.floor }; },
  gather: (q) => { const me = find(q.n || 1); quiet = true; [[me, 19, 5], [friends[0], 16, 5], [friends[1], 22, 5]].forEach(([p, x, y]) => { world.stand(p, [x, y]); world.touch(p); world.input(p, "look"); }); return {}; }, // everybody on the rug, for a picture
  learn: (q) => { const B = require("../../src/lumi/dungeon/lumibattle.js"), all = B.CATALOG.trees.filter((t) => String(q.trees).split(",").includes(t.id)).flatMap((t) => t.nodes); setPet(idOf(q.n || 1), { level: Number(q.level) || 20, skills: all.map((x) => x.id), moves: String(q.moves || "pounce").split(",") }); return { skills: all.length }; }, // whole trees at once, and what she takes along
  spend: (q) => { setPet(idOf(q.n || 1), { level: 20, skills: [], stat_points: {} }); return {}; },
  street: (q) => { const me = idOf(q.n || 1); if (q.coins) setBalance(env.eco, me, Number(q.coins)); return env.db.tx(() => { const s = streets.load(me); if (q.bag !== undefined) s.bag = Object.fromEntries(q.bag.split(",").filter(Boolean).map((x) => { const [g, k] = x.split(":"); return [g, { n: +k, cost: 0 }]; })); if (q.debt) s.debt = +q.debt; if (q.satchel) s.satchel += env.sgc.withdraw(me, "Try", +q.satchel); s.calm = 0; streets.save(s); return s; }); }, // Lumi City: her goods (bag=tea:20,dust:1) and debt
  work: (q) => { const me = idOf(q.n || 1), W = require("../../src/lumi/city/career.js"); return env.db.tx(() => { const s = W.load(me); const at = W.jobAt(s, q.city || "lumi"); for (const k of ["smarts", "charm", "hustle", "today"]) if (q[k] !== undefined) s[k] = +q[k]; for (const k of ["rank", "shifts"]) if (q[k] !== undefined) at[k] = +q[k]; W.save(me, s); if (q.city) { const r = streets.load(me); r.city = q.city; streets.save(r); } if (q.stars) env.eco.getEconomyDb().prepare("INSERT OR REPLACE INTO lumi_career_days VALUES (?, ?, ?, ?, 0)").run(q.city || "lumi", env.db.dayKey(), me, +q.stars); return s; }); }, // Lumi City: her stats, and her rank (0-5) and shifts in a city's company (and she goes there), stars=9: today's stars there
  cop: (q) => { const p = streets.outside(q.city || "lumi").find((x) => x.uid === idOf(q.n || 1)); if (p) Object.assign(police.STATIONS[q.city || "lumi"].officers[0], { c: p.c + (+q.dx || 0), r: p.r, way: [], chasing: null }); return { at: p }; }, // an officer steps out of an alley beside her
  lay: (q) => { const p = find(q.n || 1), { floor } = p; if (!q.keep) for (const [id, x] of Object.entries(floor.extras)) if (x.k === p.at) delete floor.extras[id]; const made = String(q.kinds).split(",").map((kind) => world.extras.person(floor, p.at, kind, { until: 0, ...(kind === "moth" ? { until: Date.now() + 60_000 } : {}) })).filter(Boolean); for (const x of made) { if (q.mood && x.kind === "lost") x.mood = q.mood; if (q.mimic !== undefined && x.kind === "chest") x.mimic = q.mimic === "1"; } if (q.coins) p.trip.satchel.coins = Number(q.coins); world.touch(p); world.input(p, "look"); return { made, me: [p.x, p.y] }; }, // things in her room (extras.js)
  by: (q) => { const p = find(q.n || 1), x = Object.values(p.floor.extras).find((o) => o.k === p.at && o.kind === q.kind); const [way, [dx, dy]] = Object.entries(tiles.STEP).find(([, [ex, ey]]) => tiles.walkable(p.floor.map, x.x - ex, x.y - ey) && !Object.values(p.floor.extras).some((o) => o.x === x.x - ex && o.y === x.y - ey)); world.stand(p, [x.x - dx, x.y - dy]); world.touch(p); world.input(p, "walk"); return { way }; }, // right before one of them
  event: (q) => { const p = find(q.n || 1); p.floor.next = 0; return { in: 1 }; }, // the next event, now
  where: (q) => { const p = find(q.n || 1); return p ? { x: p.x, y: p.y, at: p.at } : {}; },
};
http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/try/")) { let out; try { out = TRY[url.pathname.slice(5)](Object.fromEntries(url.searchParams), res); } catch (e) { out = { error: String(e.stack) }; } if (!res.headersSent) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(out)); } return; }
  if (url.pathname === "/") { res.writeHead(302, { location: "/try/login" }); res.end(); return; }
  env.lumi.handleLumiRequest(req, res, url).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } });
}).listen(PORT, "127.0.0.1", () => console.log(`Open http://127.0.0.1:${PORT}/try/login`));
