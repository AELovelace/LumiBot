// Not a test: the real MUD behind HTTPS with a throwaway database, for trying the BBS side (nec-re fleet/bbs/test_dungeon.py).
//   node tests/lumi/mud_try_server.mjs PORT KEY.pem CERT.pem     BBS_DOOR_KEY from the environment
// Listens on this machine only. /try?... moves things along for the test: it exists only here, never in the bot.
import https from "node:https";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { env, setPet, petOf, coins, D } from "./dungeon_helpers.mjs";
import { setBalance } from "./lumi_env.mjs";

const require = createRequire(import.meta.url); const mud = require("../../src/lumi/routes/mud.js"); const trips = require("../../src/lumi/mud/trips.js");
const tiles = require("../../src/lumi/mud/tiles.js");
const streets = require("../../src/lumi/city/streets.js"), police = require("../../src/lumi/city/police.js"), cities = require("../../src/lumi/city/cities.js"), payout = require("../../src/bbs/streets.js"); police.start(); // Lumi City, its police, and the old game's payout
const [port, key, cert] = process.argv.slice(2); const LAG = Number(process.env.TRY_LAG) || 0; // ms that every typed line and step takes longer: the live one needs about 60
const find = (name) => [...mud.theWorld().players.values()].find((p) => p.name === name);

/** The test's shortcuts. */
const TRY = {
  pet: (q) => { setBalance(env.eco, q.id, 1000); setBalance(env.eco, env.eco.LUMI_TOWN_BANK_USER_ID, 1_000_000); setPet(q.id, { level: Number(q.level), wound: 0, faint_until: 0 }); return {}; }, // a Lumi of this level and 1000 SGC
  next: (q) => { // stands next to a room of this kind: which way is it?
    const p = find(q.name); const { rooms } = p.floor; const k = Object.keys(rooms).find((x) => rooms[x].kind === q.kind && !rooms[x].done);
    if (q.lock) { let i = 1; let l; do { l = D._lock(1, { random: Math.random, randrange: (n) => Math.floor(Math.random() * n) }); i += 1; } while (l.kind !== q.lock && i < 999); rooms[k].lock = l; }
    const way = rooms[k].exits[0]; p.at = D._step(k, way); p.floor.mine.get(p.key).seen.add(p.at); mud.theWorld().stand(p, tiles.middle(p.at)); p.facing = null; p.menu = null; return { way: { n: "north", e: "east", s: "south", w: "west" }[D.BACK[way]], lock: rooms[k].lock || null };
  },
  route: (q) => { // the arrows from where they stand to the thing of the nearest room of this kind
    const p = find(q.name); const { rooms, map } = p.floor; const ends = new Set(Object.keys(rooms).filter((x) => rooms[x].kind === q.kind).map((x) => map.spot[x].join())); if (q.kind === "fight") for (const r of Object.values(rooms)) if (r.fight) ends.add(r.mob.join()); const came = new Map([[`${p.x},${p.y}`, ""]]); const queue = [[p.x, p.y]];
    for (const [x, y] of queue) { if (ends.has(`${x},${y}`)) return { walk: came.get(`${x},${y}`) }; for (const [way, [dx, dy]] of Object.entries(tiles.STEP)) { const k = `${x + dx},${y + dy}`; const room = rooms[tiles.cellOf(x + dx, y + dy)]; if (!came.has(k) && (ends.has(k) || !Object.values(map.spot).some((s) => s.join() === k)) && tiles.walkable(map, x + dx, y + dy) && !(room.lock && !room.open)) { came.set(k, came.get(`${x},${y}`) + way); queue.push([x + dx, y + dy]); } } }
    return { walk: "" };
  },
  calm: (q) => { for (const r of Object.values(find(q.name).floor.rooms)) if (r.kind === "enemy") { r.done = true; r.again = Infinity; } return {}; }, // no creatures on this floor
  tough: (q) => { const { fight } = find(q.name).floor.rooms[find(q.name).at]; for (const f of fight.foes) f.hp = f.hpMax = Number(q.hp); return {}; }, // creatures with so much health
  start: (q) => { const p = find(q.name); p.at = p.floor.start; p.facing = null; mud.theWorld().stand(p, p.floor.map.spot[p.at]); return {}; },                 // at the way home
  unspent: (q) => { const zero = Object.fromEntries(Object.keys(petOf(q.id).stat_points).map((k) => [k, 0])); setPet(q.id, { level: 20, skills: [], stat_points: zero, mods_owned: ['aether-coil'], mods: [null, null, null, null, null] }); return {}; }, // every point waits
  drop: () => { server.closeAllConnections(); return {}; },                                                 // every line drops
  restart: () => { server.closeAllConnections(); mud.stop(); return {}; },                                  // like a restart of the bot
  bag: (q) => env.db.tx(() => { const me = streets.load(q.id); me.bag = Number(q.n) ? { tea: { n: Number(q.n), cost: 40 } } : {}; me.calm = 0; streets.save(me); return {}; }), // goods in her coat
  spot: (q) => { const p = [...mud.theCity().players.values()].find((x) => x.uid === q.id), s = cities.map(p.city).spots.find((x) => x.id === q.spot); p.at = { x: s.x, y: s.y }; p.hiding = false; mud.theCity().refresh(p); return {}; }, // to this place in Lumi City
  caught: (q) => { env.db.tx(() => streets.caught(q.id, "Officer Komachi")); require("../../src/lumi/events.js").publish(require("../../src/lumi/town/lumitown.js").CHANNEL, "street", { uid: q.id, what: "caught" }); return {}; }, // an officer has her
  look: (q) => ({ trip: trips.get(q.id), coins: coins(q.id), pet: petOf(q.id) }),                           // what is stored
};
const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  req.headers.host = `localhost:${port}`;                                                                    // the BBS leaves the port out; live there is none
  const url = new URL(req.url, `https://${req.headers.host}`);
  if (url.pathname.startsWith("/try/")) { let out; try { out = TRY[url.pathname.slice(5)](Object.fromEntries(url.searchParams)); } catch (e) { out = { error: String(e.stack) }; } if (!res.destroyed) { res.end(JSON.stringify(out)); } return; }
  if (url.pathname === "/games/bbs/streets") { let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => { let a; try { a = { ok: true, ...payout.answer(JSON.parse(body)) }; } catch (e) { a = { ok: false, error: e.message }; } res.end(JSON.stringify(a)); }); return; } // as src/bbs/door.js does
  const go = () => env.lumi.handleLumiRequest(req, res, url).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } });
  if (LAG && url.pathname.endsWith("/send")) setTimeout(go, LAG); else go();                                 // as slow as the real way there
});
server.listen(Number(port), "127.0.0.1", () => console.log(`MUD on https://localhost:${port}`));
