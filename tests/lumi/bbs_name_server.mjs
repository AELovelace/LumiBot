// Helper (not a test itself): the BBS's door with a pretend bank in memory, to try the name change by hand:
//   BBS_DOOR_KEY=<32 letters or more> node tests/lumi/bbs_name_server.mjs PORT [person name coins ...]
import { createRequire } from "node:module";
import { boot } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);
process.env.GAME_WEB_BASE_PATH = "/games"; process.env.LUMI_WEB_ENABLED = "false";      // as on doll-chan
const [, , port, ...people] = process.argv, { eco } = boot(), web = require("../../src/gameWebServer.js");
for (let i = 0; i + 2 < people.length; i += 3) { eco.ensureAccount(people[i], people[i + 1]); eco.getEconomyDb().prepare("UPDATE accounts SET balance = ? WHERE user_id = ?").run(Number(people[i + 2]), people[i]); }
web.startGameWebServer({ port: Number(port), host: "127.0.0.1" });
console.log(`pretend bank on port ${port}, coins only in memory`);
