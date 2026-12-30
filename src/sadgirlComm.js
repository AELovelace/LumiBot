'use strict';

/**
 * SadGirlComm, the phone company (SLB-15): it takes SadGirlCoin for outside phone calls made through PBXBot.
 *
 * The rules: 1 SGC for every 12 seconds (5 a minute), no fee (on lotto day too), admins call for free, and it is a company of its
 * own, separate from Lumi Holdings. So its account is deliberately NOT in LUMI_ACCOUNTS and never gets a row in
 * lumi_accounts: that is what keeps the Lumi-Town treasury from sweeping it into the bank.
 *
 * Since 2026-12-18 also faxes: 10 SGC for every photo PBXBot prints (takeFax), by the same rules.
 *
 * Since 2026-12-23 also plan minutes: people buy minutes ahead (buyPlan), and every step of a call uses those up first (takeStep).
 * Only when none are left does a step cost a coin. Plan minutes don't expire, and the coins are paid when they are bought.
 *
 * For calls only two things can be asked: quote() "may this person call, and for how long?" and takeStep() "take step N
 * of call X" (step 1 begins when somebody picks up, step 2 after 12 seconds, ...). The caller never names an amount. There is no way to pay out or create coins here.
 *
 * Since 2026-12-29 also spending(): what ONE person paid, for that person's own eyes (the phone menu of the BBS). It only reads.
 *
 * Why a table of our own instead of the API's idempotency cache: that cache is written after the charge (a crash in
 * between charges twice) and forgets keys after 24 hours. Here the charge and its key are one transaction, for good.
 */

const eco = require('./sadgirlEconomyStore');    // used as eco.xyz so it is always the one shared economy store

const COMM_USER_ID = '__SADGIRLCOMM__';          // __NAME__ form: hidden from the leaderboard, skipped by the lottery
const COMM_NAME = 'SadGirlComm';                 // name shown on the account
const PRICE_PER_STEP = 1;                        // SGC; callers can't change it
const STEP_SECONDS = 12;                         // so a minute costs exactly 5
const DAY_LIMIT_STEPS = 1200;                    // paid steps per person in 24 hours (4 hours of talking), a brake for a leaked key
const DAY_MS = 24 * 60 * 60 * 1000;              // the 24 hours above, in milliseconds
const MAX_STEP = 7200;                           // no call is longer than a day, so a bigger number is a mistake
const PRICE_PER_FAX = 10;                        // SGC for one printed photo; callers can't change it either
const DAY_LIMIT_FAXES = 100;                     // paid faxes per person in 24 hours, the same kind of brake
const FAX_LEDGER_TYPE = 'comm_fax';              // faxes have their own label in the ledger
const PLAN_PACKS = Object.freeze([10, 30, 60, 120]); // the packs of minutes people can buy
const STEPS_PER_MINUTE = 60 / STEP_SECONDS;      // 5: plan minutes are kept in steps, so a short call uses up only what it talked
const PRICE_PER_PLAN_MINUTE = PRICE_PER_STEP * STEPS_PER_MINUTE; // SGC; the same 5 a minute as without a plan
const DAY_LIMIT_PLAN_MINUTES = 600;              // minutes one person can buy in 24 hours, the same kind of brake
const PLAN_LEDGER_TYPE = 'comm_plan';            // bought minutes have their own label in the ledger
const SPENDING_ROWS = 50;                        // lines of spending(): callout.py reads at most 8 kB
const LEDGER_TYPE = 'comm_call';                 // not lumi_...: the Lumi-Town news would count it as its own money

const PERSON = /^\d{17,20}$/u;                   // a Discord id, as text
const CALL_ID = /^[A-Za-z0-9_-]{16,64}$/u;       // PBXBot's random id of one call (16+ characters: no counters)
const FREE_REASONS = Object.freeze(['', 'admin']); // '' = pays, 'admin' = calls for free

/** A refusal with a fixed code. When it is thrown, nothing was charged and nothing was saved. */
class CommError extends Error {
  constructor(code, message, extra = {}) {
    super(message);                              // human-readable reason
    this.name = 'CommError';                     // shows up in logs
    this.code = code;                            // bad_person | bad_call | bad_step | bad_fax | bad_order | bad_pack | bad_free | key_mismatch | day_limit | not_enough_coins
    Object.assign(this, extra);                  // e.g. { need, balance }
  }
}

/** The open economy database, or a clear error when the store was never started. */
function getDb() {
  const db = eco.getEconomyDb();                 // shared with the rest of the process
  if (!db) throw new Error('SadGirlComm: the economy store is not open.'); // a start-up bug, not a refusal
  return db;
}

/** Create the account and the table if they are missing. Safe to call on every start. */
function initSadGirlComm() {
  const db = getDb();                            // the live economy DB
  db.exec(`
    CREATE TABLE IF NOT EXISTS comm_steps (
      call_id TEXT NOT NULL,
      step    INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      amount  INTEGER NOT NULL,
      free    TEXT NOT NULL DEFAULT '',
      at      INTEGER NOT NULL,
      PRIMARY KEY (call_id, step)
    );
    CREATE INDEX IF NOT EXISTS idx_comm_steps_user ON comm_steps (user_id, at);
    CREATE TABLE IF NOT EXISTS comm_faxes (
      fax_id  TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      amount  INTEGER NOT NULL,
      free    TEXT NOT NULL DEFAULT '',
      at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comm_faxes_user ON comm_faxes (user_id, at);
    CREATE TABLE IF NOT EXISTS comm_plans (
      user_id TEXT PRIMARY KEY,
      steps   INTEGER NOT NULL CHECK (steps >= 0)
    );
    CREATE TABLE IF NOT EXISTS comm_plan_orders (
      order_id TEXT PRIMARY KEY,
      user_id  TEXT NOT NULL,
      minutes  INTEGER NOT NULL,
      amount   INTEGER NOT NULL,
      at       INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comm_plan_orders_user ON comm_plan_orders (user_id, at);
  `);                                            // one row per call and step, one per printed photo, one per bought pack, kept for good; comm_plans = what each person has left. (The first version made comm_charges; nothing was ever written to it)
  db.prepare('INSERT OR IGNORE INTO accounts (user_id, username) VALUES (?, ?)').run(COMM_USER_ID, COMM_NAME); // 0 coins at first, never overwritten
}

// Person must be TEXT: a Discord id sent as a JSON number is rounded by JavaScript and would be somebody else's.
function checkPerson(person) {
  if (typeof person !== 'string' || !PERSON.test(person)) throw new CommError('bad_person', 'person must be a Discord id, as text.');
}

/** Paid steps of this person in the last 24 hours, by coin or by plan (an admin's free ones don't count). */
function paidSteps(db, person, now) {
  return db.prepare("SELECT COUNT(*) AS n FROM comm_steps WHERE user_id = ? AND (amount > 0 OR free = 'plan') AND at > ?").get(person, now - DAY_MS).n;
}

/** Steps left from the minutes this person bought. */
function planSteps(db, person) {
  return db.prepare('SELECT steps FROM comm_plans WHERE user_id = ?').get(person)?.steps ?? 0; // no row = never bought any
}

/** The part of every answer that says how things stand: balance, plan, and how many more steps are possible (plan and coins together). */
function standing(db, person, now) {
  const balance = eco.getBalance(person);        // 0 when there is no account yet
  const byCoins = Math.max(0, Math.floor(balance / PRICE_PER_STEP));       // steps the coins pay for
  const byDay = Math.max(0, DAY_LIMIT_STEPS - paidSteps(db, person, now)); // what the 24-hour limit leaves
  const plan = planSteps(db, person);            // bought ahead, used first
  const steps = Math.min(plan + byCoins, byDay); // the smaller one counts
  return { price: PRICE_PER_STEP, every_s: STEP_SECONDS, balance, plan_steps: plan, steps, minutes: Math.floor(steps * STEP_SECONDS / 60) }; // whole minutes, to show to people
}

/**
 * "May this person call, and for how long?" Changes nothing.
 * @returns {{ price: number, every_s: number, balance: number, plan_steps: number, steps: number, minutes: number }} steps 0 = no call
 */
function quote(person, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  return standing(getDb(), person, now);         // just a look
}

/**
 * Take one step (12 seconds) of one call, exactly once. The same call and step again gives the same answer and takes nothing.
 * Bought plan minutes go first: then `plan` is true and no coin is taken. Without any left, the step costs its coin.
 * @param {{ person: string, callId: string, step: number, free?: string }} order
 * @returns {{ charged: number, plan: boolean, repeated: boolean, price: number, every_s: number, balance: number, plan_steps: number, steps: number, minutes: number }}
 * @throws CommError when refused (nothing charged, nothing saved)
 */
function takeStep({ person, callId, step, free = '' } = {}, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  if (typeof callId !== 'string' || !CALL_ID.test(callId)) throw new CommError('bad_call', 'call_id must be 16 to 64 letters, digits, - or _.');
  if (!Number.isInteger(step) || step < 1 || step > MAX_STEP) throw new CommError('bad_step', `step must be a whole number from 1 to ${MAX_STEP}.`);
  if (!FREE_REASONS.includes(free)) throw new CommError('bad_free', 'free may only be "admin".');
  const db = getDb();                            // the live economy DB

  // .immediate() takes the write lock BEFORE the first look: the bot and the API server are two programs on one file,
  // so without it two equal requests could both see "not charged yet".
  return db.transaction(() => {
    const payer = db.prepare('SELECT user_id FROM comm_steps WHERE call_id = ? LIMIT 1').get(callId); // one call has one payer
    if (payer && payer.user_id !== person) throw new CommError('key_mismatch', 'This call belongs to another person.');
    const row = db.prepare('SELECT amount, free FROM comm_steps WHERE call_id = ? AND step = ?').get(callId, step);  // charged before?
    if (row) return { charged: row.amount, plan: row.free === 'plan', repeated: true, ...standing(db, person, now) }; // same answer, nothing taken

    const plan = !free && planSteps(db, person) > 0; // bought minutes first; an admin's stay untouched
    const amount = free || plan ? 0 : PRICE_PER_STEP; // admins and plan minutes: saved with 0 coins
    if (!free) {                                 // the 24-hour limit counts for plan minutes too
      if (paidSteps(db, person, now) >= DAY_LIMIT_STEPS) throw new CommError('day_limit', `No more than ${DAY_LIMIT_STEPS * STEP_SECONDS / 3600} hours of paid calls in 24 hours.`);
    }
    if (plan) {
      db.prepare('UPDATE comm_plans SET steps = steps - 1 WHERE user_id = ?').run(person); // under the write lock; the table refuses to go below 0
    } else if (amount > 0) {
      const balance = eco.getBalance(person);    // read under the lock
      if (balance < amount) throw new CommError('not_enough_coins', `The next ${STEP_SECONDS} seconds cost ${amount} SGC.`, { need: amount, balance });
      eco.moveCoins(person, COMM_USER_ID, amount, LEDGER_TYPE, `Phone call ${callId.slice(0, 8)}, step ${step}`); // fee-free, checks the balance itself too
    }
    db.prepare('INSERT INTO comm_steps (call_id, step, user_id, amount, free, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(callId, step, person, amount, plan ? 'plan' : free, now); // the key, in the same transaction as the coins. 'plan' is ours: a caller can't send it
    return { charged: amount, plan, repeated: false, ...standing(db, person, now) };
  }).immediate();
}

/**
 * Take the coins for ONE printed photo, exactly once. The same fax id again gives the same answer and takes nothing.
 * @param {{ person: string, faxId: string, free?: string }} order  faxId: random and new for every photo
 * @returns {{ charged: number, repeated: boolean, price: number, balance: number }}
 * @throws CommError when refused (nothing charged, nothing saved)
 */
function takeFax({ person, faxId, free = '' } = {}, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  if (typeof faxId !== 'string' || !CALL_ID.test(faxId)) throw new CommError('bad_fax', 'fax_id must be 16 to 64 letters, digits, - or _.');
  if (!FREE_REASONS.includes(free)) throw new CommError('bad_free', 'free may only be "admin".');
  const db = getDb();                            // the live economy DB
  return db.transaction(() => {                  // .immediate() below: the write lock comes first, as in takeStep
    const row = db.prepare('SELECT user_id, amount FROM comm_faxes WHERE fax_id = ?').get(faxId); // charged before?
    if (row && row.user_id !== person) throw new CommError('key_mismatch', 'This fax belongs to another person.');
    if (row) return { charged: row.amount, repeated: true, price: PRICE_PER_FAX, balance: eco.getBalance(person) }; // same answer, nothing taken
    const amount = free ? 0 : PRICE_PER_FAX;     // admins: saved with 0 coins
    if (amount > 0) {
      const today = db.prepare('SELECT COUNT(*) AS n FROM comm_faxes WHERE user_id = ? AND amount > 0 AND at > ?').get(person, now - DAY_MS).n;
      if (today >= DAY_LIMIT_FAXES) throw new CommError('day_limit', `No more than ${DAY_LIMIT_FAXES} paid faxes in 24 hours.`);
      const balance = eco.getBalance(person);    // read under the lock
      if (balance < amount) throw new CommError('not_enough_coins', `A fax costs ${amount} SGC.`, { need: amount, balance });
      eco.moveCoins(person, COMM_USER_ID, amount, FAX_LEDGER_TYPE, `Fax ${faxId.slice(0, 8)}`); // fee-free, checks the balance itself too
    }
    db.prepare('INSERT INTO comm_faxes (fax_id, user_id, amount, free, at) VALUES (?, ?, ?, ?, ?)').run(faxId, person, amount, free, now); // the key, with the coins
    return { charged: amount, repeated: false, price: PRICE_PER_FAX, balance: eco.getBalance(person) };
  }).immediate();
}

/** What this person's plan menu shows. Changes nothing. `plan_steps` x `every_s` = the seconds left. */
function planMenu(person) {
  checkPerson(person);                           // text Discord id only
  const packs = PLAN_PACKS.map((minutes) => ({ minutes, price: minutes * PRICE_PER_PLAN_MINUTE })); // the only place a price comes from
  return { plan_steps: planSteps(getDb(), person), every_s: STEP_SECONDS, balance: eco.getBalance(person), packs };
}

/**
 * What this person paid SadGirlComm: the newest calls, packs and photos, and the sum of the last 30 days. Changes nothing.
 * No call or order ids in it: nobody needs them to read their own bill.
 * @returns {{ every_s: number, balance: number, month: { call: number, pack: number, fax: number }, rows: object[] }} at = seconds since 1970, newest first
 */
function spending(person, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  const db = getDb(), since = now - 30 * DAY_MS; // the live economy DB
  const sum = (table) => db.prepare(`SELECT COALESCE(SUM(amount), 0) AS n FROM ${table} WHERE user_id = ? AND at > ?`).get(person, since).n; // table: only the three names below
  const rows = [
    ...db.prepare(`SELECT 'call' AS kind, MIN(at) AS at, SUM(amount) AS amount, COUNT(*) AS steps, SUM(free = 'plan') AS plan, SUM(free = 'admin') AS free
      FROM comm_steps WHERE user_id = ? GROUP BY call_id ORDER BY 2 DESC LIMIT ?`).all(person, SPENDING_ROWS), // one line for each call, not for each step
    ...db.prepare("SELECT 'pack' AS kind, at, amount, minutes FROM comm_plan_orders WHERE user_id = ? ORDER BY at DESC LIMIT ?").all(person, SPENDING_ROWS),
    ...db.prepare("SELECT 'fax' AS kind, at, amount FROM comm_faxes WHERE user_id = ? ORDER BY at DESC LIMIT ?").all(person, SPENDING_ROWS),
  ].sort((a, b) => b.at - a.at).slice(0, SPENDING_ROWS).map((r) => ({ ...r, at: Math.floor(r.at / 1000) }));
  return { every_s: STEP_SECONDS, balance: eco.getBalance(person), month: { call: sum('comm_steps'), pack: sum('comm_plan_orders'), fax: sum('comm_faxes') }, rows };
}

/**
 * Sell ONE pack of minutes, exactly once. The same order id again gives the same answer and takes nothing.
 * @param {{ person: string, orderId: string, minutes: number, price?: number }} order  minutes: one of PLAN_PACKS. orderId: random, new for every purchase.
 *   price: the price the person was shown; when it isn't today's price any more, nothing is sold
 * @returns {{ charged: number, minutes: number, repeated: boolean, plan_steps: number, every_s: number, balance: number, packs: object[] }}
 * @throws CommError when refused (nothing charged, nothing saved)
 */
function buyPlan({ person, orderId, minutes, price } = {}, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  if (typeof orderId !== 'string' || !CALL_ID.test(orderId)) throw new CommError('bad_order', 'order_id must be 16 to 64 letters, digits, - or _.');
  if (!PLAN_PACKS.includes(minutes)) throw new CommError('bad_pack', `minutes must be one of ${PLAN_PACKS.join(', ')}.`);
  const db = getDb();                            // the live economy DB
  return db.transaction(() => {                  // .immediate() below: the write lock comes first, as in takeStep
    const row = db.prepare('SELECT user_id, minutes, amount FROM comm_plan_orders WHERE order_id = ?').get(orderId); // bought before?
    if (row && (row.user_id !== person || row.minutes !== minutes)) throw new CommError('key_mismatch', 'This order belongs to another person or pack.');
    if (row) return { charged: row.amount, minutes, repeated: true, ...planMenu(person) }; // same answer, nothing taken
    const amount = minutes * PRICE_PER_PLAN_MINUTE; // LumiBot names the price, never the caller
    if (price !== undefined && price !== amount) throw new CommError('price_changed', `${minutes} minutes cost ${amount} SGC now.`, { need: amount }); // an old menu: never charge another price than the one on the button
    const today = db.prepare('SELECT COALESCE(SUM(minutes), 0) AS n FROM comm_plan_orders WHERE user_id = ? AND at > ?').get(person, now - DAY_MS).n;
    if (today + minutes > DAY_LIMIT_PLAN_MINUTES) throw new CommError('day_limit', `No more than ${DAY_LIMIT_PLAN_MINUTES} plan minutes in 24 hours.`);
    const balance = eco.getBalance(person);      // read under the lock
    if (balance < amount) throw new CommError('not_enough_coins', `${minutes} minutes cost ${amount} SGC.`, { need: amount, balance });
    eco.moveCoins(person, COMM_USER_ID, amount, PLAN_LEDGER_TYPE, `Phone plan, ${minutes} minutes, order ${orderId.slice(0, 8)}`); // fee-free, checks the balance itself too
    db.prepare('INSERT INTO comm_plans (user_id, steps) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET steps = steps + excluded.steps')
      .run(person, minutes * STEPS_PER_MINUTE);  // on top of what is left
    db.prepare('INSERT INTO comm_plan_orders (order_id, user_id, minutes, amount, at) VALUES (?, ?, ?, ?, ?)').run(orderId, person, minutes, amount, now); // the key, with the coins and the minutes
    return { charged: amount, minutes, repeated: false, ...planMenu(person) };
  }).immediate();
}

module.exports = {
  PLAN_PACKS, PRICE_PER_PLAN_MINUTE, STEPS_PER_MINUTE, DAY_LIMIT_PLAN_MINUTES, // the plan's facts
  planMenu,                                      // "what does this person have, and what can they buy?"
  buyPlan,                                       // "sell this person one pack of minutes"
  spending,                                      // "what did this person pay?" (only reads)
  PRICE_PER_FAX, DAY_LIMIT_FAXES,                // the fax's facts
  takeFax,                                       // "take the coins for this one printed photo"
  COMM_USER_ID, COMM_NAME, PRICE_PER_STEP, STEP_SECONDS, DAY_LIMIT_STEPS, // facts the API and the tests need
  CommError,                                     // refusals with a code
  initSadGirlComm,                               // account + table
  quote,                                         // "may this person call, and for how long?"
  takeStep,                                      // "take step N of call X"
};
