// Helper (not a test itself): the games web server with a pretend bank and a pretend stock market in memory. For bbs_money.test.mjs,
// and by hand to try the BBS's menu "Money" against something without real coins:
//   BBS_DOOR_KEY=<32 letters or more> node tests/lumi/bbs_money_server.mjs PORT [person name coins ...]
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { boot } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);
process.env.GAME_WEB_BASE_PATH = "/games";                          // as on doll-chan
process.env.LUMI_WEB_ENABLED = "false";

/** Somebody with a name and coins. */
export function person(eco, id, name, coins) { eco.ensureAccount(id, name); eco.getEconomyDb().prepare("UPDATE accounts SET balance = ? WHERE user_id = ?").run(coins, id); }

/** Prices of the last `days` days, made up, so there is something to draw: a walk that ends at today's price. */
export function history(eco, stock, days = 40, steps = 400) {
  const db = eco.getEconomyDb(), put = db.prepare("INSERT INTO bb_transactions (stock_id, user_id, type, price_per_share, total_amount, note, created_at) VALUES (?, '__SYSTEM__', 'price_change', ?, 0, 'made up', ?)");
  db.transaction(() => {
    for (const s of stock.getAllStocks()) {
      let p = s.share_price; const walk = [p]; for (let i = 1; i < steps; i++) { p = Math.max(1, p * (1 + Math.sin(i / 23 + s.id) * 0.012 + ((i * 7919 * s.id) % 100 - 50) / 2600)); walk.unshift(p); }
      db.prepare("DELETE FROM bb_transactions WHERE stock_id = ? AND type = 'price_change'").run(s.id);
      db.prepare("UPDATE bb_stocks SET ipo_date = ? WHERE id = ?").run(new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace("T", " "), s.id);
      walk.forEach((v, i) => put.run(s.id, Math.round(v * 100) / 100, new Date(Date.now() - ((steps - i) / steps) * days * 86_400_000).toISOString().slice(0, 19).replace("T", " ")));
    }
  })();
}

export async function start({ port, host = "127.0.0.1" }) {
  const all = boot(), web = require("../../src/gameWebServer.js"); web.startGameWebServer({ port, host });
  for (let i = 0; i < 200; i++) { try { await fetch(`http://127.0.0.1:${port}/games/login`); break; } catch { await new Promise((r) => setTimeout(r, 25)); } }
  return { ...all, stop: async () => { web.stopGameWebServer(); all.eco.closeEconomyStore(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , port, ...people] = process.argv, { eco, stock } = await start({ port: Number(port) });
  person(eco, "__CENTRAL_BANK__", "Central Bank", 182000); person(eco, "__LUMI_HOLDINGS__", "Lumi Holdings", 90000); for (let i = 0; i < 40; i++) stock.syncStockUniverse(); history(eco, stock); // prices settle first
  for (let i = 0; i + 2 < people.length; i += 3) person(eco, people[i], people[i + 1], Number(people[i + 2]));
  console.log(`pretend bank on port ${port}, coins only in memory`);
}
