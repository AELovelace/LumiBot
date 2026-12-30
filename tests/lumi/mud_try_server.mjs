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
const [port, key, cert] = process.argv.slice(2);
const find = (name) => [...mud.theWorld().players.values()].find((p) => p.name === name);

/** The test's shortcuts. */
const TRY = {
  pet: (q) => { setBalance(env.eco, q.id, 1000); setBalance(env.eco, env.eco.LUMI_TOWN_BANK_USER_ID, 1_000_000); setPet(q.id, { level: Number(q.level), wound: 0, faint_until: 0 }); return {}; }, // a Lumi of this level and 1000 SGC
  next: (q) => { // stands next to a room of this kind: which way is it?
    const p = find(q.name); const { rooms } = p.floor; const k = Object.keys(rooms).find((x) => rooms[x].kind === q.kind && !rooms[x].done);
    if (q.lock) { let i = 1; let l; do { l = D._lock(1, { random: Math.random, randrange: (n) => Math.floor(Math.random() * n) }); i += 1; } while (l.kind !== q.lock && i < 999); rooms[k].lock = l; }
    const way = rooms[k].exits[0]; p.at = D._step(k, way); p.floor.mine.get(p.key).seen.add(p.at); mud.theWorld().stand(p, tiles.middle(p.at)); p.facing = null; p.menu = null; return { way: { n: "north", e: "east", s: "south", w: "west" }[D.BACK[way]], lock: rooms[k].lock || null };
  },
  tough: (q) => { const { fight } = find(q.name).floor.rooms[find(q.name).at]; for (const f of fight.foes) f.hp = f.hpMax = Number(q.hp); return {}; }, // creatures with so much health
  start: (q) => { const p = find(q.name); p.at = p.floor.start; p.facing = null; mud.theWorld().stand(p, p.floor.map.spot[p.at]); return {}; },                 // at the way home
  drop: () => { server.closeAllConnections(); return {}; },                                                 // every line drops
  restart: () => { server.closeAllConnections(); mud.stop(); return {}; },                                  // like a restart of the bot
  look: (q) => ({ trip: trips.get(q.id), coins: coins(q.id), pet: petOf(q.id) }),                           // what is stored
};
const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  req.headers.host = `localhost:${port}`;                                                                    // the BBS leaves the port out; live there is none
  const url = new URL(req.url, `https://${req.headers.host}`);
  if (url.pathname.startsWith("/try/")) { let out; try { out = TRY[url.pathname.slice(5)](Object.fromEntries(url.searchParams)); } catch (e) { out = { error: String(e.stack) }; } if (!res.destroyed) { res.end(JSON.stringify(out)); } return; }
  env.lumi.handleLumiRequest(req, res, url).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } });
});
server.listen(Number(port), "127.0.0.1", () => console.log(`MUD on https://localhost:${port}`));
