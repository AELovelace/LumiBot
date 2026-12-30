'use strict';

/**
 * Pure horseracing logic — track render, win-stats math, betting content.
 * No Discord, no DB.
 */

const { randomInt } = require('../secureRandom'); // crypto-backed integer rolls for horse steps (audit #36)

const HORSES = ['A', 'B', 'C', 'D'];
const HORSE_EMOJI = '🐎';

const DEFAULTS = {
  trackWidth: 50,
  raceTickMs: 600,
  bettingWindowMs: 30_000,
  defaultBet: 5,
};

const WIN_STATS_KEY = 'horse_race_wins';

function emptyWinStats() {
  return { A: 0, B: 0, C: 0, D: 0 };
}

function statsLine(winStats) {
  return HORSES.map((h) => `${h}: ${winStats[h]}W`).join('  |  ');
}

function getUnderdog(winStats) {
  let min = Infinity;
  let dog = null;
  for (const h of HORSES) {
    if (winStats[h] < min) { min = winStats[h]; dog = h; }
  }
  const allSame = HORSES.every((h) => winStats[h] === min);
  return allSame ? null : dog;
}

function renderTrack(positions, trackWidth) {
  const border = `*${'-'.repeat(trackWidth + 4)}*`;
  const lines = [border];
  for (let i = 0; i < HORSES.length; i++) {
    const pos = Math.min(positions[i], trackWidth);
    const before = ' '.repeat(pos);
    const after = ' '.repeat(trackWidth - pos);
    lines.push(`|${HORSES[i]}${before}${HORSE_EMOJI}${after}  |`);
    if (i < HORSES.length - 1) {
      lines.push(`|${'-'.repeat(trackWidth + 4)}|`);
    }
  }
  lines.push(border);
  return lines.join('\n');
}

function tickPositions(positions, trackWidth) {
  const over = [];                                           // everybody who crosses the line in this very moment
  for (let i = 0; i < HORSES.length; i++) {
    positions[i] += randomInt(5); // crypto roll: each horse moves 0-4 spaces, all equally likely
    if (positions[i] >= trackWidth) {
      positions[i] = trackWidth;
      over.push(HORSES[i]);
    }
  }
  return { finished: over.length > 0, winner: over.length ? over[randomInt(over.length)] : null }; // a photo finish is decided by chance, so all horses are equally good
}

/**
 * Who gets what after a race. racers: [{ horse, bet, ... }], only bets that were really paid.
 * The winners share the pool by how much each of them bet; what rounding leaves over stays with the house.
 * The underdog's double pool counts only when one person bets alone: with several, friends could cover all
 * four horses and gain on average, as the second half of a double pool is nobody's bet but the casino's own coins.
 */
function settle(racers, winner, underdog) {
  const pool = racers.reduce((sum, r) => sum + r.bet, 0);
  const bonus = racers.length === 1 && underdog === winner;
  const prize = bonus ? pool * 2 : pool;
  const onWinner = racers.reduce((sum, r) => sum + (r.horse === winner ? r.bet : 0), 0);
  return { pool, bonus, won: racers.map((r) => (r.horse === winner ? Math.floor((prize * r.bet) / onWinner) : 0)) };
}

/** The line about the underdog while people bet; '' when there is none. */
function underdogNote(underdog) {
  return underdog ? `\n🔥 **Horse ${underdog}** is the underdog — 2× payout if it wins and you bet alone!` : '';
}

function createPlayer(userId, username, defaultBet) {
  return { userId, username, horse: null, bet: defaultBet };
}

function makeLobby(channelId) {
  return {
    channelId,
    players: new Map(),
    phase: 'betting',
    raceNumber: 1,
  };
}

module.exports = {
  HORSES,
  HORSE_EMOJI,
  DEFAULTS,
  WIN_STATS_KEY,
  emptyWinStats,
  statsLine,
  getUnderdog,
  renderTrack,
  tickPositions,
  settle,
  underdogNote,
  createPlayer,
  makeLobby,
};
