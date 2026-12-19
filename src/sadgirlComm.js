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
 * For calls only two things can be asked: quote() "may this person call, and for how long?" and takeStep() "take step N
 * of call X" (step 1 begins when somebody picks up, step 2 after 12 seconds, ...). The caller never names an amount. There is no way to pay out, create coins or read a history here.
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
const LEDGER_TYPE = 'comm_call';                 // not lumi_...: the Lumi-Town news would count it as its own money

const PERSON = /^\d{17,20}$/u;                   // a Discord id, as text
const CALL_ID = /^[A-Za-z0-9_-]{16,64}$/u;       // PBXBot's random id of one call (16+ characters: no counters)
const FREE_REASONS = Object.freeze(['', 'admin']); // '' = pays, 'admin' = calls for free

/** A refusal with a fixed code. When it is thrown, nothing was charged and nothing was saved. */
class CommError extends Error {
  constructor(code, message, extra = {}) {
    super(message);                              // human-readable reason
    this.name = 'CommError';                     // shows up in logs
    this.code = code;                            // bad_person | bad_call | bad_step | bad_fax | bad_free | key_mismatch | day_limit | not_enough_coins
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
  `);                                            // one row per call and step, and one per printed photo, kept for good. (The first version made comm_charges; nothing was ever written to it)
  db.prepare('INSERT OR IGNORE INTO accounts (user_id, username) VALUES (?, ?)').run(COMM_USER_ID, COMM_NAME); // 0 coins at first, never overwritten
}

// Person must be TEXT: a Discord id sent as a JSON number is rounded by JavaScript and would be somebody else's.
function checkPerson(person) {
  if (typeof person !== 'string' || !PERSON.test(person)) throw new CommError('bad_person', 'person must be a Discord id, as text.');
}

/** Paid steps of this person in the last 24 hours (free ones don't count: they cost nobody coins). */
function paidSteps(db, person, now) {
  return db.prepare('SELECT COUNT(*) AS n FROM comm_steps WHERE user_id = ? AND amount > 0 AND at > ?').get(person, now - DAY_MS).n;
}

/** The part of every answer that says how things stand: balance, and how many more steps are possible. */
function standing(db, person, now) {
  const balance = eco.getBalance(person);        // 0 when there is no account yet
  const byCoins = Math.max(0, Math.floor(balance / PRICE_PER_STEP));       // steps the coins pay for
  const byDay = Math.max(0, DAY_LIMIT_STEPS - paidSteps(db, person, now)); // what the 24-hour limit leaves
  const steps = Math.min(byCoins, byDay);        // the smaller one counts
  return { price: PRICE_PER_STEP, every_s: STEP_SECONDS, balance, steps, minutes: Math.floor(steps * STEP_SECONDS / 60) }; // whole minutes, to show to people
}

/**
 * "May this person call, and for how long?" Changes nothing.
 * @returns {{ price: number, every_s: number, balance: number, steps: number, minutes: number }} steps 0 = no call
 */
function quote(person, { now = Date.now() } = {}) {
  checkPerson(person);                           // text Discord id only
  return standing(getDb(), person, now);         // just a look
}

/**
 * Take one step (12 seconds) of one call, exactly once. The same call and step again gives the same answer and takes nothing.
 * @param {{ person: string, callId: string, step: number, free?: string }} order
 * @returns {{ charged: number, repeated: boolean, price: number, every_s: number, balance: number, steps: number, minutes: number }}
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
    const row = db.prepare('SELECT amount FROM comm_steps WHERE call_id = ? AND step = ?').get(callId, step);  // charged before?
    if (row) return { charged: row.amount, repeated: true, ...standing(db, person, now) }; // same answer, nothing taken

    const amount = free ? 0 : PRICE_PER_STEP;    // admins: saved with 0 coins
    if (amount > 0) {
      if (paidSteps(db, person, now) >= DAY_LIMIT_STEPS) throw new CommError('day_limit', `No more than ${DAY_LIMIT_STEPS * STEP_SECONDS / 3600} hours of paid calls in 24 hours.`);
      const balance = eco.getBalance(person);    // read under the lock
      if (balance < amount) throw new CommError('not_enough_coins', `The next ${STEP_SECONDS} seconds cost ${amount} SGC.`, { need: amount, balance });
      eco.moveCoins(person, COMM_USER_ID, amount, LEDGER_TYPE, `Phone call ${callId.slice(0, 8)}, step ${step}`); // fee-free, checks the balance itself too
    }
    db.prepare('INSERT INTO comm_steps (call_id, step, user_id, amount, free, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(callId, step, person, amount, free, now); // the key, in the same transaction as the coins
    return { charged: amount, repeated: false, ...standing(db, person, now) };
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

module.exports = {
  PRICE_PER_FAX, DAY_LIMIT_FAXES,                // the fax's facts
  takeFax,                                       // "take the coins for this one printed photo"
  COMM_USER_ID, COMM_NAME, PRICE_PER_STEP, STEP_SECONDS, DAY_LIMIT_STEPS, // facts the API and the tests need
  CommError,                                     // refusals with a code
  initSadGirlComm,                               // account + table
  quote,                                         // "may this person call, and for how long?"
  takeStep,                                      // "take step N of call X"
};
