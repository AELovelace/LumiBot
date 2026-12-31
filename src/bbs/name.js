'use strict';

/**
 * A new name at SadGirlComm (SRE-64): the coins for changing the username and with it the mail address. The renaming itself happens on the
 * BBS (nec-re fleet/bbs/mods/load/sgc_rename.js), which asks here before and, when it couldn't rename, gives the coins back.
 *
 *   { do: "look", person }                -> { price, balance }
 *   { do: "pay", person, order, price }   -> { charged, repeated, price, balance }   the same order again takes nothing
 *   { do: "back", person, order }         -> { returned, price, balance }            the same order again returns nothing. An order that was never
 *                                            paid is closed by this, so a "pay" that comes too late can't take coins any more
 *
 * The PRICE stands here, never in the question; a question with another price (an old page) is refused.
 */

const eco = require('../sadgirlEconomyStore');                 // used as eco.xyz so it is always the one shared economy store
const { COMM_USER_ID } = require('../sadgirlComm');            // SadGirlComm's account: the coins go there, like those for calls
const { initSadGirlComm } = require('../sadgirlComm');
const { Refusal } = require('./door');

const PRICE = 500;                                             // Doll, 2026-12-31: "change your username and e-mail handle for 500 sgc"
const LEDGER_TYPE = 'comm_name';                               // its own label in the ledger

const PERSON = /^\d{17,20}$/u;                                 // a Discord id, as text
const ORDER = /^[A-Za-z0-9_-]{16,64}$/u;                       // random, new for every change

/** The coin database, with our table in it. state: "paid", "back" (returned) or "shut" (closed before anything was paid). */
function database() {
  initSadGirlComm();                                           // SadGirlComm's account is there
  const db = eco.getEconomyDb();
  db.exec(`CREATE TABLE IF NOT EXISTS comm_names (
      order_id TEXT PRIMARY KEY,
      user_id  TEXT NOT NULL,
      amount   INTEGER NOT NULL,
      state    TEXT NOT NULL CHECK (state IN ('paid', 'back', 'shut')),
      at       INTEGER NOT NULL
    );`);                                                      // cheap when it is there already
  return db;
}

/** The order, if there is one; somebody else's is refused. */
function find(db, order, person) {
  const row = db.prepare('SELECT user_id, amount, state FROM comm_names WHERE order_id = ?').get(order);
  if (row && row.user_id !== person) throw new Refusal('key_mismatch', 'That order belongs to somebody else.', 409);
  return row;
}

/** Takes the coins for one change, once. */
function pay({ person, order, price }, now) {
  const db = database();
  return db.transaction(() => {                                // .immediate() below: the write lock comes first, so two equal questions can't both pay
    const row = find(db, order, person);
    if (row && row.state !== 'paid') throw new Refusal('order_over', 'That order is over.', 409);
    if (row) return { charged: row.amount, repeated: true, price: PRICE, balance: eco.getBalance(person) };
    if (price !== PRICE) throw new Refusal('price_changed', `A new name costs ${PRICE} SGC now.`, 409);
    if (eco.getBalance(person) < PRICE) throw new Refusal('not_enough_coins', `A new name costs ${PRICE} SGC.`, 409); // read under the lock
    eco.moveCoins(person, COMM_USER_ID, PRICE, LEDGER_TYPE, `A new name at SadGirlComm, order ${order.slice(0, 8)}`); // fee-free, checks the balance itself too
    db.prepare("INSERT INTO comm_names (order_id, user_id, amount, state, at) VALUES (?, ?, ?, 'paid', ?)").run(order, person, PRICE, now); // the order, together with the coins
    return { charged: PRICE, repeated: false, price: PRICE, balance: eco.getBalance(person) };
  }).immediate();
}

/** The name couldn't be changed: the coins go back, once. */
function back({ person, order }, now) {
  const db = database();
  return db.transaction(() => {
    const row = find(db, order, person);
    if (!row) db.prepare("INSERT INTO comm_names (order_id, user_id, amount, state, at) VALUES (?, ?, 0, 'shut', ?)").run(order, person, now);
    if (row?.state === 'paid') {
      eco.moveCoins(COMM_USER_ID, person, row.amount, LEDGER_TYPE, `Coins back, no new name, order ${order.slice(0, 8)}`);
      db.prepare("UPDATE comm_names SET state = 'back' WHERE order_id = ?").run(order);
    }
    return { returned: row?.state === 'paid' ? row.amount : 0, price: PRICE, balance: eco.getBalance(person) };
  }).immediate();
}

/** Answers one question of the BBS (door.js has checked the key). */
function answer(question, { now = Date.now() } = {}) {
  if (typeof question.person !== 'string' || !PERSON.test(question.person)) throw new Refusal('bad_person', 'That is no Discord account.');
  if (question.do === 'look') return { price: PRICE, balance: eco.getBalance(question.person) };
  if (typeof question.order !== 'string' || !ORDER.test(question.order)) throw new Refusal('bad_order', 'That is no order.');
  if (question.do === 'pay') return pay(question, now);
  if (question.do === 'back') return back(question, now);
  throw new Refusal('bad_question', 'I don\'t know that one.');
}

module.exports = { answer, PRICE };
