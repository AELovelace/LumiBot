// Helper (not a test itself): the real games web server, the real game workers and a pretend bank in memory. For bbs_casino.test.mjs,
// and by hand to try the BBS against something without real coins:
//   BBS_DOOR_KEY=<32 letters or more> node tests/lumi/bbs_casino_server.mjs PORT [person coins ...]
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setBalance } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "error";
process.env.GAME_WEB_BASE_PATH = "/games";                          // as on doll-chan
process.env.LUMI_WEB_ENABLED = "false";

/** Starts everything. speed: how many ms a blackjack pause, a race step ... take; the rules stay the same. */
export async function start({ port, host = "127.0.0.1", settings = {} }) {
  const eco = require("../../src/sadgirlEconomyStore.js"), { manager } = require("../../src/workers/workerManager.js");
  eco.initEconomyStore(":memory:");
  const engines = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/workers/engines");
  const games = ["blackjack", "holdem", "slots", "horseracing", "pachinko"];
  for (const name of games) manager.registerEngine(name, { scriptPath: path.join(engines, name, "worker.js"), poolSize: 2 }); // two each, as live
  manager.start();
  for (const name of games) for (const i of [0, 1]) { const ch = [...Array(99).keys()].map((n) => `s:${n}`).find((c) => manager._routeWorker(name, c) === manager.engines.get(name).pool[i]); await manager.sendCommand(name, "setSettings", settings[name] || {}, { channelId: ch }); }
  const web = require("../../src/gameWebServer.js"); web.startGameWebServer({ port, host });
  for (let i = 0; i < 200; i++) { try { await fetch(`http://127.0.0.1:${port}/games/login`); break; } catch { await new Promise((r) => setTimeout(r, 25)); } }
  return { eco, manager, web, stop: async () => { web.stopGameWebServer(); await manager.shutdown(); eco.closeEconomyStore(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , port, ...people] = process.argv;
  const { eco } = await start({ port: Number(port) }); // real speed, only for this machine
  for (let i = 0; i + 1 < people.length; i += 2) setBalance(eco, people[i], Number(people[i + 1]));
  console.log(`pretend casino on port ${port}, coins only in memory`);
}
