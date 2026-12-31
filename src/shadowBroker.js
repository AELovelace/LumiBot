'use strict';

/**
 * The Shadow Broker (Doll, 2026-12-31): a very rich account that nobody sees, which feeds the bot's own businesses when
 * they run dry. It opened with 9,000,000 SGC, once, and nothing refills it.
 *
 * Two ways of feeding, both plain ledger rows of type 'shadow_broker' from its account:
 *   feed()          every 30 seconds: whoever is below its `low` line is filled up to `full`
 *   cover(id, n)    at once, inside a payment: the account has to pay n now and can't (Lumi-Town prizes, wages and street
 *                   sales: treasury.ensureCovers; casino wins: payCasinoPayout)
 *
 * NOT fed, on purpose: people, the App Treasuries (__APP_...__: they belong to whoever runs the app, who can pay them out, so
 * feeding them would be free coins without end), the old closed __BIG_BUSINESS__ account and leftover test accounts.
 * The Broker is never taxed (collectMonthlyTaxes) or swept, and its __NAME__ keeps it out of leaderboard and lottery.
 */

const { logger } = require('./logger');
const eco = require('./sadgirlEconomyStore');                                       // the one economy store

const BROKER_USER_ID = '__SHADOW_BROKER__';                                         // its account
const OPENING = 9_000_000;                                                          // SGC it started with
const OPENED_KEY = 'shadow_broker.opened_at';                                       // system_state: it opened, never again
const EVERY_MS = 30_000;                                                            // how often it looks round
const NEARLY_EMPTY = 1_000_000;                                                     // from here on it says so in the log

/** Who is fed: below `low` they are filled up to `full`. Change the numbers here. */
const LINES = {
  [eco.LUMI_TOWN_BANK_USER_ID]: { low: 50_000, full: 100_000 },                     // pays every prize, wage and street sale (100,000 = its health target)
  [eco.MOMIJI_CASINO_USER_ID]: { low: 250_000, full: 500_000 },                     // under what it keeps for itself when it helps the streets
  [eco.CENTRAL_BANK_USER_ID]: { low: 25_000, full: 50_000 },
  [eco.LUMI_HOLDINGS_USER_ID]: { low: 25_000, full: 50_000 },                       // never above the reserve floor (50,000): selling LUMI shares can't milk the Broker
  [eco.TOUHOU_MGMT_USER_ID]: { low: 2_000, full: 6_000 },                           // its trader always keeps 1,000 back
  [eco.TAYS_TOBACCO_USER_ID]: { low: 1_000, full: 5_000 },
  [eco.DOLL_STREET_USER_ID]: { low: 1_000, full: 5_000 },
  __SADGIRLCOMM__: { low: 500, full: 1_000 },                                       // the phone company
};
const SHOP = { low: 1, full: 100 };                                                 // Lumi-Town's shops only collect, and are swept into the bank: never empty is enough
const COMPANY = { low: 500, full: 2_500 };                                          // each server's Big Business; small, because this money is also its share price
for (const id of eco.LUMI_ACCOUNT_IDS) if (!LINES[id]) LINES[id] = SHOP;

/** The line of an account, or null when the Broker doesn't know it. */
function lineOf(id) {
  if (Object.prototype.hasOwnProperty.call(LINES, id)) return LINES[id];
  return /^__BIG_BUSINESS_\d+__$/u.test(id) ? COMPANY : null;
}

/** Opens the account with its 9 million. Only ever once: the coins and the mark are one transaction. True when it did. */
function open() {
  return eco.getEconomyDb().transaction(() => {
    if (eco.getSystemState(OPENED_KEY)) return false;                               // long open
    const db = eco.getEconomyDb();
    eco.ensureAccount(BROKER_USER_ID, 'Shadow Broker');
    db.prepare('UPDATE accounts SET balance = balance + ?, total_earned = total_earned + ? WHERE user_id = ?').run(OPENING, OPENING, BROKER_USER_ID);
    db.prepare("INSERT INTO transactions (from_user_id, to_user_id, amount, type, note) VALUES (NULL, ?, ?, 'shadow_broker_opening', 'New coins, put in by Doll')").run(BROKER_USER_ID, OPENING);
    eco.setSystemState(OPENED_KEY, new Date().toISOString());
    logger.info(`Shadow Broker: open for business with ${OPENING} SGC.`);
    return true;
  })();
}

/** Hands an account up to `coins`; what it really gave. Inside a transaction. */
function give(id, coins, why) {
  const has = eco.getBalance(BROKER_USER_ID), given = Math.min(coins, Math.floor(has));
  if (given <= 0) return 0;
  eco.moveCoins(BROKER_USER_ID, id, given, 'shadow_broker', why);
  logger.info(`Shadow Broker: ${given} SGC to ${id} (${why}).`);
  if (has - given < NEARLY_EMPTY) logger.warn(`Shadow Broker: only ${has - given} SGC left.`); // Doll should know
  return given;
}

/** Looks at every account it knows and fills up the low ones. Returns { id: coins given }. */
function feed() {
  return eco.getEconomyDb().transaction(() => {
    const given = {};
    if (eco.getBalance(BROKER_USER_ID) < 1) return given;                           // not open, or broke
    for (const { user_id: id, balance } of eco.getEconomyDb().prepare("SELECT user_id, balance FROM accounts WHERE user_id GLOB '__*__'").all()) {
      const line = lineOf(id);
      if (line && balance < line.low) given[id] = give(id, Math.ceil(line.full - balance), balance < 0 ? 'in the red' : 'running low');
    }
    return given;
  })();
}

/** Makes sure an account can pay `amount` right now, and has its full line left after it. True when it can. Inside the payer's transaction. */
function cover(id, amount = 0) {
  const balance = eco.getBalance(id), line = lineOf(id);
  if (balance >= amount) return true;
  if (!line || eco.getBalance(BROKER_USER_ID) < amount - balance) return false;     // it doesn't know them, or can't help enough
  give(id, Math.ceil(amount - balance + line.full), 'had to pay more than it had');
  return eco.getBalance(id) >= amount;
}

let timer = null;

/** From now on it looks round by itself. */
function start() {
  if (timer) return;
  timer = setInterval(() => { try { feed(); } catch (error) { logger.error(`Shadow Broker: ${error.message}`); } }, EVERY_MS); // a bug here must never stop the bot
  timer.unref();
}

function stop() { clearInterval(timer); timer = null; }

module.exports = { BROKER_USER_ID, OPENING, LINES, lineOf, open, feed, cover, start, stop };
