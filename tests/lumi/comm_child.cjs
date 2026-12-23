'use strict';
// Helper program for sadgirlcomm.test.mjs (not a test itself): a second process on the same database FILE.
// Usage: node comm_child.cjs <db file> <mode> <person> <call id> [steps]     (buy, crashbuy: <order id> [minutes])
//   race  = take steps 1..N, retrying nothing, and print how many were really taken
//   crash = die by SIGKILL right after the coins moved and before the key is saved
//   buy   = buy one pack of plan minutes and print 1, or 0 when it was bought before; crashbuy = the same, dying like crash
process.env.LOG_LEVEL = 'error';                                  // keep stdout for our one line
const [, , file, mode, person, callId, steps = '1'] = process.argv;
const eco = require('../../src/sadgirlEconomyStore.js');          // the same store the bot and SGCServer use
const comm = require('../../src/sadgirlComm.js');
eco.initEconomyStore(file);                                       // open the shared file
comm.initSadGirlComm();                                           // account + table (already there: no change)
if (mode === 'crash' || mode === 'crashbuy') {
  const move = eco.moveCoins;                                     // the real move
  eco.moveCoins = (...args) => { move(...args); process.kill(process.pid, 'SIGKILL'); }; // coins moved, then lights out
}
let charged = 0;                                                  // steps this process really took
if (mode.endsWith('buy')) charged = comm.buyPlan({ person, orderId: callId, minutes: Number(steps) }).repeated ? 0 : 1; // here the id is the order's
else for (let s = 1; s <= Number(steps); s++) if (!comm.takeStep({ person, callId, step: s }).repeated) charged++;
process.stdout.write(String(charged));                            // the parent adds these up
