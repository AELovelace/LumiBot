// SadGirlComm (SLB-15): 1 SGC for every 12 seconds, once per call and step, no fee, its own account. Made-up people only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { boot, setBalance } from "./lumi_env.mjs";
const require = createRequire(import.meta.url);

const { eco, treasury } = boot();                      // in-memory economy + Lumi-Town
const comm = require("../../src/sadgirlComm.js");
comm.initSadGirlComm();                                            // what SGCServer will do at start
const DB = eco.getEconomyDb();
const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "comm_child.cjs");

let n = 0;                                                         // makes every made-up person and call unique
const newPerson = (coins) => { const id = `9000000000000${String(++n).padStart(5, "0")}`; setBalance(eco, id, coins); return id; };
const newCall = () => `testcall_${String(++n).padStart(12, "0")}`;
const company = () => eco.getBalance(comm.COMM_USER_ID);           // what the company holds
const total = () => DB.prepare("SELECT SUM(balance) AS s FROM accounts").get().s; // all coins that exist
const rows = (callId) => DB.prepare("SELECT COUNT(*) AS n FROM comm_steps WHERE call_id = ?").get(callId).n;
const refused = (code) => (e) => e instanceof comm.CommError && e.code === code; // the right refusal

test("a step costs exactly 1, a minute 5, with no fee, and no coin appears or vanishes", () => {
  const p = newPerson(100), before = company(), all = total();
  const r = comm.takeStep({ person: p, callId: newCall(), step: 1 });
  assert.deepEqual(r, { charged: 1, repeated: false, price: 1, every_s: 12, balance: 99, steps: 99, minutes: 19 });
  assert.equal(company(), before + 1);                             // it arrives whole
  assert.equal(total(), all);                                      // nothing minted or burned
  const tx = DB.prepare("SELECT * FROM transactions WHERE from_user_id = ?").get(p);
  assert.equal(tx.type, "comm_call"); assert.equal(tx.fee, 0); assert.equal(tx.amount, 1);
  const callId = newCall(); for (let s = 1; s <= 60 / r.every_s; s++) comm.takeStep({ person: p, callId, step: s });
  assert.equal(eco.getBalance(p), 94);                             // a whole minute is 5
});

test("lotto day (50% fee elsewhere) changes nothing", () => {
  eco.setLottoDay(new Date().toISOString().slice(0, 10));          // today is lotto day
  assert.equal(eco.getTransferFeeRate(), 0.5);                     // really on
  const p = newPerson(10);
  assert.equal(comm.takeStep({ person: p, callId: newCall(), step: 1 }).balance, 9);
  eco.setLottoDay("2000-01-01");                                   // off again
});

test("the same call and step is charged once, also days later", () => {
  const p = newPerson(50), callId = newCall(), t0 = Date.now();
  comm.takeStep({ person: p, callId, step: 1 }, { now: t0 });
  for (const later of [0, 60_000, 25 * 3600_000, 400 * 86400_000]) { // now, a minute, over a day, over a year
    const r = comm.takeStep({ person: p, callId, step: 1 }, { now: t0 + later });
    assert.equal(r.charged, 1); assert.equal(r.repeated, true); assert.equal(r.balance, 49);
  }
  assert.equal(rows(callId), 1);
});

test("a repeat still answers when the coins are gone or the limit is reached", () => {
  const p = newPerson(1), callId = newCall();
  comm.takeStep({ person: p, callId, step: 1 });             // the last coin
  assert.equal(comm.takeStep({ person: p, callId, step: 1 }).repeated, true); // not a 402
});

test("one call has one payer", () => {
  const a = newPerson(50), b = newPerson(50), callId = newCall();
  comm.takeStep({ person: a, callId, step: 1 });
  assert.throws(() => comm.takeStep({ person: b, callId, step: 1 }), refused("key_mismatch"));
  assert.throws(() => comm.takeStep({ person: b, callId, step: 2 }), refused("key_mismatch"));
  assert.equal(eco.getBalance(b), 50);                             // b paid nothing
});

test("not enough coins: nothing is taken or saved, and it works after getting some", () => {
  for (const coins of [0, 0.5]) {
    const p = newPerson(coins), callId = newCall();
    assert.equal(comm.quote(p).steps, 0);                          // "no call"
    assert.throws(() => comm.takeStep({ person: p, callId, step: 1 }), refused("not_enough_coins"));
    assert.equal(eco.getBalance(p), coins); assert.equal(rows(callId), 0);
    setBalance(eco, p, 1);
    assert.equal(comm.takeStep({ person: p, callId, step: 1 }).balance, 0); // exactly to zero, never below
  }
});

test("somebody without an account: no call, no error, and no account is made", () => {
  const p = "900000000000099999";
  assert.deepEqual(comm.quote(p), { price: 1, every_s: 12, balance: 0, steps: 0, minutes: 0 });
  assert.throws(() => comm.takeStep({ person: p, callId: newCall(), step: 1 }), refused("not_enough_coins"));
  assert.equal(eco.getAccountInfo(p), null);
});

test("admins: 0 coins, in the log, no limit, and the first request of a step decides", () => {
  const p = newPerson(50), callId = newCall();
  for (let m = 1; m <= 1300; m++) assert.equal(comm.takeStep({ person: p, callId, step: m, free: "admin" }).charged, 0); // over 1200
  assert.equal(eco.getBalance(p), 50); assert.equal(rows(callId), 1300);
  assert.equal(comm.quote(p).steps, 50);                           // free steps don't use up the paid limit
  assert.equal(comm.takeStep({ person: p, callId, step: 1 }).charged, 0); // repeated without free: stays free
  const paid = newCall();
  comm.takeStep({ person: p, callId: paid, step: 1 });
  assert.equal(comm.takeStep({ person: p, callId: paid, step: 1, free: "admin" }).charged, 1); // stays paid
  assert.equal(comm.takeStep({ person: "900000000000088888", callId: newCall(), step: 1, free: "admin" }).charged, 0); // an admin without an account
});

test("1200 paid steps in 24 hours, then day_limit, then open again", () => {
  const p = newPerson(5000), callId = newCall(), t0 = Date.now();
  for (let m = 1; m <= 1200; m++) comm.takeStep({ person: p, callId, step: m }, { now: t0 });
  assert.deepEqual([comm.quote(p, { now: t0 }).steps, comm.quote(p, { now: t0 }).minutes], [0, 0]);
  assert.throws(() => comm.takeStep({ person: p, callId, step: 1201 }, { now: t0 }), refused("day_limit"));
  assert.equal(eco.getBalance(p), 5000 - 1200);
  assert.equal(comm.takeStep({ person: p, callId, step: 1201 }, { now: t0 + 24 * 3600_000 }).charged, 1);
});

test("nonsense is refused and takes nothing", () => {
  const p = newPerson(100), ok = { person: p, callId: newCall(), step: 1 };
  const bad = [
    [{ person: Number(p) }, "bad_person"], [{ person: "" }, "bad_person"], [{ person: undefined }, "bad_person"], // a JSON number is rounded!
    [{ person: "__CENTRAL_BANK__" }, "bad_person"], [{ person: `${p}\n` }, "bad_person"], [{ person: "12345" }, "bad_person"],
    [{ callId: "7" }, "bad_call"], [{ callId: "a b c d e f g h i" }, "bad_call"], [{ callId: "x".repeat(65) }, "bad_call"], [{ callId: 1234567890123456 }, "bad_call"],
    [{ step: 0 }, "bad_step"], [{ step: -1 }, "bad_step"], [{ step: 1.5 }, "bad_step"], [{ step: "1" }, "bad_step"], [{ step: NaN }, "bad_step"], [{ step: 7201 }, "bad_step"],
    [{ free: "Admin" }, "bad_free"], [{ free: true }, "bad_free"], [{ free: "friend" }, "bad_free"], [{ free: null }, "bad_free"],
  ];
  for (const [change, code] of bad) assert.throws(() => comm.takeStep({ ...ok, ...change }), refused(code), JSON.stringify(change));
  assert.throws(() => comm.takeStep(), refused("bad_person"));
  assert.equal(eco.getBalance(p), 100); assert.equal(rows(ok.callId), 0);
});

test("it is a company of its own: the Lumi-Town sweep never touches it", () => {
  assert.ok(!eco.LUMI_ACCOUNT_IDS.includes(comm.COMM_USER_ID));    // not one of Lumi-Town's nine
  assert.equal(DB.prepare("SELECT COUNT(*) AS n FROM lumi_accounts WHERE account_id = ?").get(comm.COMM_USER_ID).n, 0); // not in the sweep's table
  setBalance(eco, comm.COMM_USER_ID, 1000);
  setBalance(eco, eco.LUMI_SNACKS_USER_ID, 1000);                  // a shop that IS swept, as the control
  const bank = eco.LUMI_TOWN_BANK_USER_ID; setBalance(eco, bank, 0);
  treasury.sweep("test");
  assert.ok(eco.getBalance(eco.LUMI_SNACKS_USER_ID) < 1000);       // the sweep really ran
  assert.equal(company(), 1000);                                   // and left the company alone
  assert.throws(() => treasury.adminMove(comm.COMM_USER_ID, bank, 10, "test")); // Lumi-Town's admin move can't reach it
  assert.equal(company(), 1000);
 
});

test("hidden from the leaderboard and the lottery, and taxed like other companies", () => {
  setBalance(eco, comm.COMM_USER_ID, 999999);
  assert.ok(!eco.getTopHolders(1000).some((a) => a.user_id === comm.COMM_USER_ID));
  for (let i = 0; i < 50; i++) assert.notEqual(eco.runWeeklyLottery()?.userId, comm.COMM_USER_ID);
  for (const coins of [999999, 20000, 500, 100]) {                 // every tax step, and the free one (100 and less)
    setBalance(eco, comm.COMM_USER_ID, coins); setBalance(eco, eco.TOUHOU_MGMT_USER_ID, coins); // another company with the same money
    const { details } = eco.collectMonthlyTaxes();
    const tax = (id) => details.find((d) => d.userId === id)?.tax ?? 0;
    assert.equal(tax(comm.COMM_USER_ID), tax(eco.TOUHOU_MGMT_USER_ID)); // it pays the monthly tax like any other company
    assert.equal(tax(comm.COMM_USER_ID) > 0, coins > 100);
  }
});

test("the table of the first version may stay: it is neither read nor written", () => {
  DB.exec("CREATE TABLE IF NOT EXISTS comm_charges (call_id TEXT, minute INTEGER, user_id TEXT, amount INTEGER, free TEXT, at INTEGER)"); // as on doll-chan
  comm.initSadGirlComm();
  const p = newPerson(10); comm.takeStep({ person: p, callId: newCall(), step: 1 });
  assert.equal(DB.prepare("SELECT COUNT(*) AS n FROM comm_charges").get().n, 0);
});

test("starting again keeps the balance and the rows", () => {
  const p = newPerson(50), callId = newCall();
  comm.takeStep({ person: p, callId, step: 1 });
  const before = company();
  comm.initSadGirlComm(); comm.initSadGirlComm();
  assert.equal(company(), before); assert.equal(rows(callId), 1);
});

// ---- two programs on one database file, as the bot and SGCServer are ----
const run = (...args) => new Promise((done) => {
  const c = spawn(process.execPath, [CHILD, ...args]); let out = "", err = "";
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { err += d; });
  c.on("close", (code, signal) => done({ code, signal, out, err }));
});
// Look at the file from outside, with a connection of our own.
const look = (file, person, callId) => {
  const d = new (require("better-sqlite3"))(file);
  const r = {
    person: d.prepare("SELECT balance FROM accounts WHERE user_id = ?").get(person).balance,
    company: d.prepare("SELECT balance FROM accounts WHERE user_id = ?").get(comm.COMM_USER_ID).balance,
    rows: d.prepare("SELECT COUNT(*) AS n FROM comm_steps WHERE call_id = ?").get(callId).n,
    ledger: d.prepare("SELECT COUNT(*) AS n FROM transactions WHERE type = 'comm_call'").get().n,
  };
  d.close(); return r;
};
// A fresh database file with one made-up person in it.
const makeFile = async (person, coins) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comm-")), file = path.join(dir, "eco.sqlite3");
  const first = await run(file, "race", person, "setup_call_00000", "0"); // 0 steps: only creates everything
  assert.equal(first.code, 0, first.err);
  const d = new (require("better-sqlite3"))(file);
  d.prepare("INSERT INTO accounts (user_id, username, balance) VALUES (?, 'made up', ?)").run(person, coins); d.close();
  return { dir, file };
};

test("six programs take the same 40 steps at once: each step is paid once", async () => {
  const person = "900000000000077777", callId = "race_call_000000001";
  const { dir, file } = await makeFile(person, 1000);
  const all = await Promise.all(Array.from({ length: 6 }, () => run(file, "race", person, callId, "40")));
  for (const r of all) assert.equal(r.code, 0, r.err);             // nobody fell over the lock
  assert.equal(all.reduce((s, r) => s + Number(r.out), 0), 40);    // 40 real charges together
  assert.deepEqual(look(file, person, callId), { person: 960, company: 40, rows: 40, ledger: 40 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("killed right after the coins moved: nothing happened, and the repeat charges once", async () => {
  const person = "900000000000066666", callId = "crash_call_00000001";
  const { dir, file } = await makeFile(person, 100);
  const dead = await run(file, "crash", person, callId);
  assert.notEqual(dead.code, 0); assert.equal(dead.out, "");       // it really died in the middle
  assert.deepEqual(look(file, person, callId), { person: 100, company: 0, rows: 0, ledger: 0 }); // all undone
  assert.equal((await run(file, "race", person, callId)).out, "1"); // PBXBot asks again
  assert.equal((await run(file, "race", person, callId)).out, "0"); // and once more
  assert.deepEqual(look(file, person, callId), { person: 99, company: 1, rows: 1, ledger: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- faxes: 10 SGC for every printed photo (2026-12-18)
const newFax = () => `testfax_${String(++n).padStart(12, "0")}`;
const faxRows = (id) => DB.prepare("SELECT COUNT(*) AS n FROM comm_faxes WHERE fax_id = ?").get(id).n;

test("a fax costs exactly 10, once, with no fee, on lotto day too, and no coin appears or vanishes", () => {
  eco.setLottoDay(new Date().toISOString().slice(0, 10)); assert.equal(eco.getTransferFeeRate(), 0.5);
  const p = newPerson(25), faxId = newFax(), before = company(), all = total(), t0 = Date.now();
  assert.deepEqual(comm.takeFax({ person: p, faxId }, { now: t0 }), { charged: 10, repeated: false, price: 10, balance: 15 });
  assert.deepEqual(comm.takeFax({ person: p, faxId }, { now: t0 + 400 * 86400_000 }), { charged: 10, repeated: true, price: 10, balance: 15 }); // a year later
  eco.setLottoDay("2000-01-01");
  assert.equal(company(), before + 10); assert.equal(total(), all); assert.equal(faxRows(faxId), 1);
  const tx = DB.prepare("SELECT * FROM transactions WHERE from_user_id = ?").all(p);
  assert.deepEqual(tx.map((t) => [t.type, t.amount, t.fee]), [["comm_fax", 10, 0]]);
});

test("a fax with 9 coins is refused, with exactly 10 it works, and a repeat still answers at 0", () => {
  const p = newPerson(9), faxId = newFax();
  assert.throws(() => comm.takeFax({ person: p, faxId }), (e) => refused("not_enough_coins")(e) && e.need === 10 && e.balance === 9);
  assert.equal(eco.getBalance(p), 9); assert.equal(faxRows(faxId), 0);
  setBalance(eco, p, 10);
  assert.equal(comm.takeFax({ person: p, faxId }).balance, 0); assert.equal(comm.takeFax({ person: p, faxId }).repeated, true);
  assert.throws(() => comm.takeFax({ person: "900000000000077777", faxId: newFax() }), refused("not_enough_coins")); // no account
});

test("faxes: one payer, free for admins, 100 paid in 24 hours, and calls are counted apart", () => {
  const a = newPerson(5000), b = newPerson(50), faxId = newFax(), t0 = Date.now();
  comm.takeFax({ person: a, faxId }, { now: t0 });
  assert.throws(() => comm.takeFax({ person: b, faxId }), refused("key_mismatch")); assert.equal(eco.getBalance(b), 50);
  for (let i = 0; i < 150; i++) assert.equal(comm.takeFax({ person: b, faxId: newFax(), free: "admin" }).charged, 0);
  assert.equal(eco.getBalance(b), 50);
  for (let i = 1; i < 100; i++) comm.takeFax({ person: a, faxId: newFax() }, { now: t0 });
  assert.throws(() => comm.takeFax({ person: a, faxId: newFax() }, { now: t0 }), refused("day_limit")); assert.equal(eco.getBalance(a), 4000);
  assert.equal(comm.quote(a, { now: t0 }).steps, 1200);            // phoning is still fully open
  assert.equal(comm.takeFax({ person: a, faxId: newFax() }, { now: t0 + 24 * 3600_000 }).charged, 10);
});

test("a nonsense fax is refused; a crash between coins and key takes nothing", () => {
  const p = newPerson(100), ok = { person: p, faxId: newFax() };
  for (const [change, code] of [[{ person: Number(p) }, "bad_person"], [{ faxId: "7" }, "bad_fax"], [{ faxId: undefined }, "bad_fax"], [{ faxId: "x".repeat(65) }, "bad_fax"], [{ free: true }, "bad_free"], [{ free: null }, "bad_free"]])
    assert.throws(() => comm.takeFax({ ...ok, ...change }), refused(code), JSON.stringify(change));
  const real = eco.moveCoins; eco.moveCoins = (...a) => { real(...a); throw new Error("lights out"); };
  try { assert.throws(() => comm.takeFax(ok), /lights out/); } finally { eco.moveCoins = real; }
  assert.equal(eco.getBalance(p), 100); assert.equal(faxRows(ok.faxId), 0); // the coins went back with the failed transaction
  assert.equal(comm.takeFax(ok).charged, 10);
});
