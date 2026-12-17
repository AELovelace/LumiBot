'use strict';
// Helper program for sadgirlcomm.test.mjs (not a test itself): a second process on the same database FILE.
// Usage: node comm_child.cjs <db file> <mode> <person> <call id> [minutes]
//   race  = charge minutes 1..N, retrying nothing, and print how many were really charged
//   crash = die by SIGKILL right after the coins moved and before the key is saved
process.env.LOG_LEVEL = 'error';                                  // keep stdout for our one line
const [, , file, mode, person, callId, minutes = '1'] = process.argv;
const eco = require('../../src/sadgirlEconomyStore.js');          // the same store the bot and SGCServer use
const comm = require('../../src/sadgirlComm.js');
eco.initEconomyStore(file);                                       // open the shared file
comm.initSadGirlComm();                                           // account + table (already there: no change)
if (mode === 'crash') {
  const move = eco.moveCoins;                                     // the real move
  eco.moveCoins = (...args) => { move(...args); process.kill(process.pid, 'SIGKILL'); }; // coins moved, then lights out
}
let charged = 0;                                                  // minutes this process really took
for (let m = 1; m <= Number(minutes); m++) if (!comm.chargeMinute({ person, callId, minute: m }).repeated) charged++;
process.stdout.write(String(charged));                            // the parent adds these up
