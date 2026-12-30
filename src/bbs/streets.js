'use strict';

/**
 * Sad Girl Streets, the trading game on the BBS (SRE-60): the street money of a finished run becomes SadGirlCoins.
 *
 * The game itself runs on the BBS (nec-re fleet/bbs/mods/load/sgc_city.js). It only reports "this person finished run X with so many dollars".
 * The RATE stands here, never in the question. Every run pays once: its id is saved together with the coins, so the BBS may ask
 * again after a lost answer. Coins only come out of the game; there is no way to buy street money with them.
 *
 *   { do: "rate", person }                 -> { rate, limit, left }
 *   { do: "pay", person, run, dollars }    -> { coins, repeated, rate, limit, left, balance }    limit and left are null without a limit
 */

const eco = require('../sadgirlEconomyStore');                 // used as eco.xyz so it is always the one shared economy store
const { Refusal } = require('./door');

const DOLLARS_PER_COIN = 1000;                                 // Doll, 2026-12-29: a run with $74,000 pays 74 SGC
const DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_TYPE = 'streets_run';                             // its own label in the ledger, for the bill and for counting

const PERSON = /^\d{17,20}$/u;                                 // a Discord id, as text
const RUN = /^[A-Za-z0-9_-]{12,80}$/u;                         // the BBS's name for one run

/**
 * The most SGC one person can earn here in 24 hours, or null: no limit (Doll, 2026-12-29: the game is too obscure to need one).
 * If somebody farms it one day: BBS_STREETS_DAY_LIMIT=<coins> in the bot's settings; 0 switches the payout off.
 */
function dayLimit() {
  const set = String(process.env.BBS_STREETS_DAY_LIMIT ?? '').trim();
  return /^\d{1,7}$/u.test(set) ? Number(set) : null;          // nonsense counts as not set
}

/** The coin database, with our table in it. */
function database() {
  const db = eco.getEconomyDb();
  db.exec(`CREATE TABLE IF NOT EXISTS bbs_street_runs (
      run     TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      dollars INTEGER NOT NULL,
      coins   INTEGER NOT NULL,
      at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bbs_street_runs_user ON bbs_street_runs (user_id, at);`); // cheap when it is there already
  return db;
}

/** What this person may still earn in these 24 hours; null = as much as they like. */
function left(db, person, now) {
  if (dayLimit() === null) return null;
  const had = db.prepare('SELECT COALESCE(SUM(coins), 0) AS n FROM bbs_street_runs WHERE user_id = ? AND at > ?').get(person, now - DAY_MS).n;
  return Math.max(0, dayLimit() - had);
}

/** Pays one finished run, once. */
function pay({ person, run, dollars, name }, now) {
  if (typeof run !== 'string' || !RUN.test(run)) throw new Refusal('bad_run', 'That is no run.');
  if (!Number.isSafeInteger(dollars) || dollars < 0) throw new Refusal('bad_dollars', 'Dollars must be a whole number, 0 or more.');
  const db = database();
  return db.transaction(() => {                                // .immediate() below: the write lock comes first, so two equal questions can't both pay
    const row = db.prepare('SELECT user_id, dollars, coins FROM bbs_street_runs WHERE run = ?').get(run);
    if (row && (row.user_id !== person || row.dollars !== dollars)) throw new Refusal('run_mismatch', 'That run belongs to somebody else.', 409);
    const coins = row ? row.coins : Math.min(Math.floor(dollars / DOLLARS_PER_COIN), left(db, person, now) ?? Infinity);
    if (!row) {
      eco.ensureAccount(person, typeof name === 'string' ? name.slice(0, 40) : ''); // someone who never had coins gets an account now
      if (coins > 0) {                                         // new coins, like the rewards for voice chat
        db.prepare(`UPDATE accounts SET balance = balance + ?, total_earned = total_earned + ?, updated_at = datetime('now') WHERE user_id = ?`).run(coins, coins, person);
        db.prepare('INSERT INTO transactions (from_user_id, to_user_id, amount, type, note) VALUES (NULL, ?, ?, ?, ?)').run(person, coins, LEDGER_TYPE, `Sad Girl Streets, $${dollars}`);
      }
      db.prepare('INSERT INTO bbs_street_runs (run, user_id, dollars, coins, at) VALUES (?, ?, ?, ?, ?)').run(run, person, dollars, coins, now); // the run, together with its coins
    }
    return { coins, repeated: Boolean(row), rate: DOLLARS_PER_COIN, limit: dayLimit(), left: left(db, person, now), balance: eco.getBalance(person) };
  }).immediate();
}

/** Answers one question of the BBS (door.js has checked the key). */
function answer(question, { now = Date.now() } = {}) {
  if (typeof question.person !== 'string' || !PERSON.test(question.person)) throw new Refusal('bad_person', 'That is no Discord account.');
  if (question.do === 'pay') return pay(question, now);
  if (question.do === 'rate') return { rate: DOLLARS_PER_COIN, limit: dayLimit(), left: left(database(), question.person, now) };
  throw new Refusal('bad_question', 'I don\'t know that one.');
}

module.exports = { answer, DOLLARS_PER_COIN };
