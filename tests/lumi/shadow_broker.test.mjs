// The Shadow Broker (src/shadowBroker.js): opens once with 9 million, feeds the bot's own businesses, and nobody else.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, setBalance, resetLumi } from "./lumi_env.mjs";
const env = boot(), { eco, db, sgc } = env, require = createRequire(import.meta.url), B = require("../../src/shadowBroker.js"), raw = eco.getEconomyDb();
const total = () => raw.prepare("SELECT SUM(balance) n FROM accounts").get().n, bal = eco.getBalance, BANK = eco.LUMI_TOWN_BANK_USER_ID, CASINO = eco.MOMIJI_CASINO_USER_ID;
const other = [[BANK, 200_000], [CASINO, 900_000], [eco.CENTRAL_BANK_USER_ID, 90_000], [eco.LUMI_HOLDINGS_USER_ID, 90_000], [eco.TOUHOU_MGMT_USER_ID, 9_000], [eco.TAYS_TOBACCO_USER_ID, 9_000], [eco.DOLL_STREET_USER_ID, 9_000]];

test("closed: nothing is covered and nothing is fed, as before", () => { assert.equal(B.cover(BANK, 5), false); assert.deepEqual(B.feed(), {}); });

test("it opens once, with 9 million new coins and one ledger row", () => {
  const before = total(); assert.equal(B.open(), true); assert.equal(B.open(), false); assert.equal(bal(B.BROKER_USER_ID), 9_000_000); assert.equal(total(), before + 9_000_000);
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM transactions WHERE type = 'shadow_broker_opening'").get().n, 1); setBalance(eco, B.BROKER_USER_ID, 5); assert.equal(B.open(), false); assert.equal(bal(B.BROKER_USER_ID), 5);
});

const rich = () => { resetLumi(eco); for (const [id, n] of other) setBalance(eco, id, n); setBalance(eco, B.BROKER_USER_ID, 9_000_000); B.feed(); setBalance(eco, B.BROKER_USER_ID, 9_000_000); };

test("whoever runs low is filled up; whoever doesn't, gets nothing; no coin is made", () => {
  rich(); assert.deepEqual(B.feed(), {}); setBalance(eco, BANK, 49_999); setBalance(eco, CASINO, -300); eco.ensureGuildBigBusiness("__BIG_BUSINESS_77__", "Test Inc"); setBalance(eco, "__BIG_BUSINESS_77__", 12.4); setBalance(eco, eco.LUMI_SNACKS_USER_ID, 0); const before = total();
  assert.deepEqual(B.feed(), { [BANK]: 50_001, [CASINO]: 500_300, "__BIG_BUSINESS_77__": 2_488, [eco.LUMI_SNACKS_USER_ID]: 100 }); assert.ok(Math.abs(total() - before) < 0.001); assert.deepEqual(B.feed(), {});
});

test("people, apps, old and test accounts never get anything", () => {
  rich(); for (const id of ["123456789012345678", "__APP_app_1234__", "__BIG_BUSINESS__", "__hr_smoke_user__"]) { eco.ensureAccount(id, id); setBalance(eco, id, 0); assert.equal(B.cover(id, 5), false); assert.equal(B.lineOf(id), null); } assert.deepEqual(B.feed(), {});
});

test("a prize bigger than the bank is paid at once, not owed, and the shops keep theirs", () => {
  rich(); setBalance(eco, BANK, 10); setBalance(eco, eco.LUMI_ARCADE_USER_ID, 700); eco.ensureAccount("9001", "W"); setBalance(eco, "9001", 0);
  const r = db.tx(() => sgc.pay("9001", "W", 80_000, "streets", "sale", "broker-test:1", { exact: true, cap: false })); assert.equal(r.paid, 80_000); assert.equal(r.owed, 0); assert.equal(bal("9001"), 80_000); assert.equal(bal(BANK), 100_000); assert.equal(bal(eco.LUMI_ARCADE_USER_ID), 700);
});

test("a casino win can't leave the house in the red", () => { rich(); setBalance(eco, CASINO, 100); eco.ensureAccount("9002", "X"); setBalance(eco, "9002", 0); const before = total(); eco.payCasinoPayout("9002", 5_000, "slots"); assert.equal(bal("9002"), 5_000); assert.equal(bal(CASINO), 500_000); assert.equal(total(), before); });

test("nearly broke, it gives what it has; it can't cover more than it holds", () => { rich(); setBalance(eco, BANK, 0); setBalance(eco, B.BROKER_USER_ID, 30); assert.equal(B.cover(BANK, 31), false); assert.deepEqual(B.feed(), { [BANK]: 30 }); assert.equal(bal(B.BROKER_USER_ID), 0); assert.deepEqual(B.feed(), {}); });

test("the taxman never finds it, and it isn't on the leaderboard", () => { rich(); const r = eco.collectMonthlyTaxes(); assert.ok(!r.details.some((d) => d.userId === B.BROKER_USER_ID)); assert.equal(bal(B.BROKER_USER_ID), 9_000_000); assert.ok(!eco.getTopHolders(50).some((x) => x.user_id === B.BROKER_USER_ID)); });
