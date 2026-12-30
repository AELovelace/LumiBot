'use strict';

/**
 * Pachinko engine worker.
 *
 * One drop = one command. The worker:
 *   - validates balance, places the bet via the DB broker
 *   - simulates the path
 *   - emits 'frame' events for each animation row
 *   - pays out, emits 'finalresult'
 *
 * The adapter on the main thread translates these events into editReply
 * calls on the original interaction's message.
 */

const { registerCommand, emitEvent, dbCall } = require('../../runtime');
const E = require('./engine');

let settings = { ...E.DEFAULTS };

const activeChannels = new Set();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

registerCommand('setSettings', async (next) => {
  if (next && typeof next === 'object') {
    const merged = { ...settings };
    for (const [k, v] of Object.entries(next)) {
      if (typeof v === 'number' && Number.isFinite(v)) merged[k] = v;
    }
    settings = merged;
  }
  return { settings };
});

registerCommand('drop', async ({ channelId, userId, username, peg, bet } = {}) => {
  if (typeof channelId !== 'string' || typeof userId !== 'string') {
    return { ok: false, reason: 'bad_args' };
  }
  if (!Number.isInteger(peg) || peg < 1 || peg > settings.gridWidth) {
    return { ok: false, reason: 'bad_peg' };
  }
  if (!Number.isInteger(bet) || bet <= 0) {
    return { ok: false, reason: 'bad_bet' };
  }

  if (activeChannels.has(channelId)) {
    return { ok: false, reason: 'busy' };
  }
  activeChannels.add(channelId); // claim the channel BEFORE any await so a double click can't start two drops

  let placed; // debit result, filled in below
  try {
    await dbCall('ensureAccount', { userId, username });
    const balance = await dbCall('getBalance', { userId });
    if (balance < bet) {
      activeChannels.delete(channelId); // early return: free the channel again
      return { ok: false, reason: 'insufficient', balance, bet };
    }

    placed = await dbCall('placePachinkoBet', { userId, username, amount: bet });
  } catch (err) {
    activeChannels.delete(channelId); // DB error: free the channel so it isn't stuck 'busy' forever
    throw err; // report the error to the caller as before
  }
  if (!placed || !placed.success) {
    activeChannels.delete(channelId); // debit refused: free the channel
    return { ok: false, reason: 'bet_failed', error: placed && placed.error };
  }
  // The channel stays claimed from here; runAnimation's finally{} releases it when the drop is done.

  // Run animation asynchronously; reply immediately so adapter can post the
  // initial message and listen for events.
  const path = E.simulateDrop(settings);
  const landedPos = path[path.length - 1];
  const landedPeg = landedPos + 1;
  const multiplier = E.getMultiplier(peg, landedPeg);
  const payout = Math.floor(bet * multiplier);

  setImmediate(() => { void runAnimation({ channelId, userId, username, peg, bet, path, landedPeg, multiplier, payout }); });

  return {
    ok: true,
    initial: {
      header: `🎰 **Pachinko!** ${username} bet **${bet.toLocaleString()} SGC** on peg **${peg}**`,
      firstRow: E.renderRow(path[0], settings.gridWidth),
    },
  };
});

async function runAnimation(ctx) {
  const { channelId, userId, peg, bet, path, landedPeg, multiplier, payout } = ctx;
  const header = `🎰 **Pachinko!** ${ctx.username} bet **${bet.toLocaleString()} SGC** on peg **${peg}**`;
  const rows = [E.renderRow(path[0], settings.gridWidth)];

  try {
    for (let row = 1; row < path.length; row++) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(settings.rowDelayMs);
      rows.push(E.renderRow(path[row], settings.gridWidth));
      emitEvent('frame', { channelId, content: `${header}\n${rows.join('\n')}` });
    }

    await sleep(settings.rowDelayMs);
    rows.push(E.renderPegNumbers(settings.gridWidth));
    emitEvent('frame', { channelId, content: `${header}\n${rows.join('\n')}` });

    if (payout > 0) {
      try {
        await dbCall('payPachinkoPayout', { userId, amount: payout });
      } catch (err) {
        emitEvent('payoutFailed', { channelId, userId, amount: payout, error: err && err.message });
      }
    }

    await sleep(Math.floor(settings.rowDelayMs / 2));

    const resultLines = [`<@${userId}> — Ball landed on peg **${landedPeg}**!`];
    if (multiplier === 2) {
      resultLines.push(`🎉 **EXACT HIT!** You win **${payout.toLocaleString()} SGC** (2×)!`);
    } else if (multiplier === 1.5) {
      resultLines.push(`✨ Close! 1 off — you win **${payout.toLocaleString()} SGC** (1.5×).`);
    } else if (multiplier === 1) {
      resultLines.push(`😐 2 off — you get your bet back: **${payout.toLocaleString()} SGC** (1×).`);
    } else {
      resultLines.push(`💀 Too far off — you lose **${bet.toLocaleString()} SGC**. Better luck next time!`);
    }

    emitEvent('finalresult', {
      channelId, userId, peg, bet, landedPeg, multiplier, payout,
      resultText: resultLines.join('\n'),
    });
  } finally {
    activeChannels.delete(channelId);
  }
}

// ---------------------------------------------------------------------------
// One machine for several people (the BBS, src/bbs/casino.js). `drop` above stays as it is: one ball per channel.
// Here everybody at the machine has one ball of their own in the air at a time, and all see all balls fall. Same path, same payouts.
// ---------------------------------------------------------------------------

const machines = new Map();                                  // channelId -> { players: userId -> { name, spot }, balls: [], log: [] }
const MACHINE_SEATS = 6;                                     // people at one machine
const MACHINE_LOG = 8;                                       // last results that stay on show
const LANDED_MS = 3_000;                                     // how long a ball that has landed stays on show

/** The machine of a channel; makes it when somebody sits down. */
function machineAt(channelId) {
  if (!machines.has(channelId)) machines.set(channelId, { players: new Map(), balls: [], log: [] });
  return machines.get(channelId);
}

/** Forget a machine nobody sits at any more, once its last ball has been paid. */
function tidyMachine(channelId) {
  const m = machines.get(channelId);
  if (m && m.players.size === 0 && !m.balls.some((b) => !b.done)) machines.delete(channelId);
}

registerCommand('join', async ({ channelId, userId, username } = {}) => {
  if (typeof channelId !== 'string' || typeof userId !== 'string') return { ok: false, reason: 'bad_args' };
  const m = machineAt(channelId);
  if (m.players.has(userId)) return { ok: false, reason: 'already_joined' };
  if (m.players.size >= MACHINE_SEATS) return { ok: false, reason: 'full', max: MACHINE_SEATS };
  const taken = [...m.players.values()].map((p) => p.spot);  // every seat has a number: its ball's colour on the screen
  m.players.set(userId, { name: username, spot: [0, 1, 2, 3, 4, 5].find((n) => !taken.includes(n)) });
  return { ok: true };
});

registerCommand('leave', async ({ channelId, userId } = {}) => {
  const m = machines.get(channelId);
  if (!m || !m.players.delete(userId)) return { ok: false, reason: 'not_seated' };
  tidyMachine(channelId);                                    // a ball still in the air is paid all the same
  return { ok: true };
});

registerCommand('machineDrop', async ({ channelId, userId, peg, bet } = {}) => {
  const m = machines.get(channelId);
  const player = m && m.players.get(userId);
  if (!player) return { ok: false, reason: 'not_seated' };
  if (!Number.isInteger(peg) || peg < 1 || peg > settings.gridWidth) return { ok: false, reason: 'bad_peg' };
  if (!Number.isSafeInteger(bet) || bet <= 0) return { ok: false, reason: 'bad_bet' };
  if (player.busy) return { ok: false, reason: 'busy' };     // one ball at a time
  player.busy = true;                                        // claimed BEFORE any await, so a double press can't bet twice
  let placed;                                                // debit result
  try {
    await dbCall('ensureAccount', { userId, username: player.name });
    const balance = await dbCall('getBalance', { userId });
    if (balance < bet) { player.busy = false; return { ok: false, reason: 'insufficient', balance, bet }; }
    placed = await dbCall('placePachinkoBet', { userId, username: player.name, amount: bet });
  } catch (err) {
    player.busy = false;                                     // not stuck forever after a database error
    throw err;
  }
  if (!placed || !placed.success) { player.busy = false; return { ok: false, reason: 'bet_failed', error: placed && placed.error }; }

  const path = E.simulateDrop(settings);                     // decided now, shown row by row
  const landed = path[path.length - 1] + 1;                  // peg numbers start at 1
  const payout = Math.floor(bet * E.getMultiplier(peg, landed)); // the same table as `drop`
  const ball = { userId, name: player.name, spot: player.spot, peg, bet, path, landed, payout, startedAt: Date.now(), done: false };
  machineAt(channelId).balls.push(ball);
  setTimeout(() => { void settleBall(channelId, ball, player); }, settings.rowDelayMs * settings.gridRows);
  return { ok: true };
});

/** The ball has landed: pay, write it down, free the player. */
async function settleBall(channelId, ball, player) {
  if (ball.payout > 0) {
    try {
      await dbCall('payPachinkoPayout', { userId: ball.userId, amount: ball.payout });
    } catch (err) {
      emitEvent('payoutFailed', { channelId, userId: ball.userId, amount: ball.payout, error: err && err.message }); // same alarm as the other games
    }
  }
  ball.done = true;
  player.busy = false;                                       // the next ball may go
  const m = machineAt(channelId);
  m.log.unshift(ball);
  m.log.length = Math.min(m.log.length, MACHINE_LOG);        // only the newest
  setTimeout(() => {                                         // it lies there for a moment
    m.balls = m.balls.filter((b) => b !== ball);
    tidyMachine(channelId);
  }, LANDED_MS);
  tidyMachine(channelId);
}

/** The machine as data. A ball's way is told only as far as it has fallen. */
registerCommand('state', async ({ channelId, userId } = {}) => {
  const m = machines.get(channelId);
  if (!m) return null;                                       // nobody plays here right now
  return {
    phase: 'open', max: MACHINE_SEATS, pegs: settings.gridWidth, rows: settings.gridRows,
    players: [...m.players].map(([id, p]) => ({ name: p.name, spot: p.spot, you: id === userId, busy: Boolean(p.busy) })),
    balls: m.balls.map((b) => {
      const row = Math.min(settings.gridRows - 1, Math.floor((Date.now() - b.startedAt) / settings.rowDelayMs)); // how far down it is
      return { name: b.name, spot: b.spot, you: b.userId === userId, peg: b.peg, bet: b.bet, row, at: b.path[row] + 1, done: b.done };
    }),
    log: m.log.map((b) => ({ name: b.name, spot: b.spot, you: b.userId === userId, peg: b.peg, bet: b.bet, landed: b.landed, payout: b.payout })),
  };
});

registerCommand('listTables', async () => ({ ok: true, tables: [...machines].map(([channelId, m]) => ({ channelId, playerCount: m.players.size })) }));
