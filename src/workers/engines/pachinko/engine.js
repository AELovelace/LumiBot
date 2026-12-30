'use strict';

/**
 * Pure pachinko logic — the hazards, drop simulation, rendering, payout calc.
 * No Discord, no DB.
 */

const { randomInt } = require('../secureRandom'); // crypto-backed integer picks for the ball path (audit #36)

const DEFAULTS = {
  gridWidth: 10,
  gridRows: 18,
  rowDelayMs: 500,
};

const START_POSITIONS = [3, 4, 5, 6];

// ---------------------------------------------------------------------------
// Hazards. A layout is a list of { row, at, kind, to } (at and to count from 0):
//   'left' / 'right'  a bumper: the ball is thrown KICK pegs that way instead of one peg left or right
//   'gap'             one of Yukari's gaps: the ball falls in here and comes out at `to` in the same row (they come in pairs)
//   'trap'            Rumia: she eats the ball, the bet is lost
// Every layout's odds are worked out exactly before it is used, so no layout is a gift or a robbery.
// ---------------------------------------------------------------------------

const KICK = 3;                                              // pegs a bumper throws the ball
const MARKS = { left: '<', right: '>', gap: '@', trap: 'X' }; // how a hazard looks in plain text
const BEST_MIN = 0.78;                                       // the best peg of a layout gives back at least this much of a bet on average ...
const BEST_MAX = 0.86;                                       // ... and at most this much (the old machine's best peg: 0.835)
const TRAPPED_MAX = 0.2;                                     // Rumia gets at most this share of the balls

const clampTo = (settings, pos) => Math.max(0, Math.min(settings.gridWidth - 1, pos));
const hazardAt = (hazards, row, pos) => hazards.find((h) => h.row === row && h.at === pos) || null;

/** The pegs a ball at `pos` in `row` may be at in the next row, each equally likely. [] = the ball is gone. */
function nextPositions(settings, hazards, row, pos) {
  const h = hazardAt(hazards, row, pos);
  if (h && h.kind === 'trap') return [];
  if (h && h.kind === 'left') return [clampTo(settings, pos - KICK)];
  if (h && h.kind === 'right') return [clampTo(settings, pos + KICK)];
  const from = h && h.kind === 'gap' ? h.to : pos;
  return [clampTo(settings, from - 1), clampTo(settings, from + 1)];
}

/** Exact odds of a layout: how often a ball lands on each peg, how often it is eaten, and what the best peg gives back per coin. */
function oddsOf(settings, hazards) {
  let now = Array(settings.gridWidth).fill(0);
  for (const s of START_POSITIONS) now[clampTo(settings, s)] += 1 / START_POSITIONS.length;
  let trapped = 0;
  for (let row = 0; row < settings.gridRows - 1; row += 1) {
    const next = Array(settings.gridWidth).fill(0);
    now.forEach((p, pos) => {
      if (!p) return;
      const ways = nextPositions(settings, hazards, row, pos);
      if (!ways.length) trapped += p;
      for (const w of ways) next[w] += p / ways.length;
    });
    now = next;
  }
  const back = now.map((_, peg) => now.reduce((sum, p, landed) => sum + p * getMultiplier(peg + 1, landed + 1), 0));
  return { pegs: now, trapped, back, best: Math.max(...back) };
}

/**
 * A new random layout with fair odds. `blind`: for people who choose their peg before they see the machine (Discord);
 * there the middle pegs, not just any peg, have to be worth BEST_MIN to BEST_MAX. Without one (a machine of an odd size): no hazards.
 */
function makeHazards(settings, { blind = false } = {}) {
  const { gridWidth, gridRows } = settings;
  if (gridWidth < 6 || gridRows < 9) return [];
  const kinds = [];                                          // more rows, more trouble
  for (let i = 0; i < Math.round(gridRows / 2.5); i += 1) kinds.push('bumper');
  for (let i = 0; i < Math.round(gridRows / 9); i += 1) kinds.push('trap');
  kinds.push('gap');
  const perKind = Math.min(kinds.length, gridRows - 4);
  for (let tries = 0; tries < 3000; tries += 1) {
    const rows = Array.from({ length: gridRows - 4 }, (_, i) => i + 2); // never in the first two rows or the last two
    const hazards = [];
    for (const kind of kinds.slice(-perKind)) {
      const [row] = rows.splice(randomInt(rows.length), 1);  // one kind per row
      const at = randomInt(gridWidth);
      if (kind === 'gap') {
        const to = (at + 4 + randomInt(gridWidth - 7)) % gridWidth; // the other gap, some way off
        hazards.push({ row, at, kind, to }, { row, at: to, kind, to: at });
      } else if (kind === 'trap') hazards.push({ row, at, kind });
      else hazards.push({ row, at, kind: at < KICK ? 'right' : at >= gridWidth - KICK ? 'left' : randomInt(2) ? 'left' : 'right' }); // never thrown at a wall
    }
    const odds = oddsOf(settings, hazards);
    const mid = Math.floor(gridWidth / 2);
    const worth = blind ? (odds.back[mid - 1] + odds.back[mid]) / 2 : odds.best;
    if (worth >= BEST_MIN && worth <= BEST_MAX && odds.trapped > 0 && odds.trapped <= TRAPPED_MAX) return hazards.sort((a, b) => a.row - b.row || a.at - b.at);
  }
  return [];
}

/** A ball's whole way: { path, landed }. path has one peg (from 0) per row; landed is the peg's number (from 1), 0 = eaten on the path's last row. */
function dropBall(settings, hazards) {
  const path = [clampTo(settings, START_POSITIONS[randomInt(START_POSITIONS.length)])]; // crypto pick of one of the 4 start columns, each equally likely
  for (let row = 0; row < settings.gridRows - 1; row += 1) {
    const ways = nextPositions(settings, hazards, row, path[row]);
    if (!ways.length) return { path, landed: 0 };
    path.push(ways[randomInt(ways.length)]);                 // crypto coin flip between left and right
  }
  return { path, landed: path[path.length - 1] + 1 };
}

/** One row as text; ballPos null = no ball there. */
function renderRow(ballPos, gridWidth, hazards = [], row = -1) {
  const cells = Array(gridWidth).fill('.');
  for (const h of hazards) if (h.row === row) cells[h.at] = MARKS[h.kind];
  if (ballPos !== null && ballPos !== undefined) cells[ballPos] = 'o';
  return `\`|${cells.join('')}|\``;
}

/** The whole machine as text, with the ball's way down to `row`. */
function renderBoard(settings, hazards, path, row) {
  const lines = Array.from({ length: settings.gridRows }, (_, y) => renderRow(y <= row && y < path.length ? path[y] : null, settings.gridWidth, hazards, y));
  return [...lines, renderPegNumbers(settings.gridWidth)].join('\n');
}

function renderPegNumbers(gridWidth) {
  const nums = Array.from({ length: gridWidth }, (_, i) => ((i + 1) % 10).toString());
  return `\`|${nums.join('')}|\``;
}

function getMultiplier(guessedPeg, landedPeg) {
  if (!landedPeg) return 0;                                  // eaten: nothing back, also not for the peg next to it
  const dist = Math.abs(guessedPeg - landedPeg);
  if (dist === 0) return 2;
  if (dist === 1) return 1.5;
  if (dist === 2) return 1;
  return 0;
}

module.exports = {
  DEFAULTS,
  KICK,
  makeHazards,
  oddsOf,
  dropBall,
  renderRow,
  renderBoard,
  renderPegNumbers,
  getMultiplier,
};
