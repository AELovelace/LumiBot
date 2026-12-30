/**
 * Pachinko Minigame — drop a ball down a 10-wide grid and bet on the landing peg.
 *
 * The ball starts in one of the middle four pegs (positions 3–6, displayed as 4–7)
 * and drifts left or right randomly each row; the hazards (bumpers, gaps, Rumia) are in workers/engines/pachinko/engine.js.
 *
 * Display format per row:  |.....o....|
 *   |  = wall   .  = empty   o  = ball
 *
 * Payouts (based on distance from guessed peg):
 *   exact  → 2×    (distance 0)
 *   1 off  → 1.5×  (distance 1)
 *   2 off  → 1×    (distance 2)
 *   3+ off → 0×
 */

const { SlashCommandBuilder } = require('discord.js');
const { logger } = require('./logger');
const {
  ensureAccount,
  getBalance,
  placePachinkoBet,
  payPachinkoPayout,
} = require('./sadgirlEconomyStore');
const { getSetting } = require('./panelSettings');

let GRID_WIDTH = 10;   // number of peg positions (0-indexed 0–9)
let GRID_ROWS  = 18;   // rows the ball falls through
let ROW_DELAY  = 500;  // ms between animated rows

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

const Engine = require('./workers/engines/pachinko/engine'); // hazards, ball and payouts: the same as at the shared machines

// Active games per channel to prevent spam
const activeGames = new Set();

// ---------------------------------------------------------------------------
// Command definition
// ---------------------------------------------------------------------------

function buildPachinkoCommand() {
  return new SlashCommandBuilder()
    .setName('lumi-pachinko')
    .setDescription('Drop a pachinko ball and bet on the landing peg!')
    .addIntegerOption((opt) => opt
      .setName('peg')
      .setDescription('Peg number you think the ball will land on (1–10)')
      .setMinValue(1)
      .setMaxValue(10)
      .setRequired(true))
    .addIntegerOption((opt) => opt
      .setName('bet')
      .setDescription('Amount of SGC to wager')
      .setMinValue(1)
      .setRequired(true))
    .toJSON();
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

async function handlePachinkoCommand(interaction) {
  const userId   = interaction.user.id;
  const username = interaction.user.username;
  const peg      = interaction.options.getInteger('peg', true);   // 1-indexed
  const bet      = interaction.options.getInteger('bet', true);
  const channelId = interaction.channelId;

  // Prevent multiple concurrent games in the same channel
  if (activeGames.has(channelId)) {
    await interaction.reply({ content: '🎰 A pachinko game is already running in this channel! Wait for it to finish.', ephemeral: true });
    return;
  }

  // Validate balance
  ensureAccount(userId, username);
  const balance = getBalance(userId);
  if (balance < bet) {
    await interaction.reply({ content: `❌ You only have **${balance.toLocaleString()} SGC** but tried to bet **${bet.toLocaleString()}**.`, ephemeral: true });
    return;
  }

  // Place bet (deduct coins)
  const betResult = placePachinkoBet(userId, username, bet);
  if (!betResult.success) {
    await interaction.reply({ content: `❌ ${betResult.error}`, ephemeral: true });
    return;
  }

  activeGames.add(channelId);

  try {
    // Simulate the full path up front
    const machine = { gridWidth: GRID_WIDTH, gridRows: GRID_ROWS };
    const hazards = Engine.makeHazards(machine, { blind: true });
    const { path, landed: landedPeg } = Engine.dropBall(machine, hazards); // from 1; 0 = eaten on the way
    const multiplier = Engine.getMultiplier(peg, landedPeg);
    const payout = Math.floor(bet * multiplier);

    // Start the animation — single message that gets edited with each new row
    const header = `🎰 **Pachinko!** ${username} bet **${bet.toLocaleString()} SGC** on peg **${peg}**`;
    await interaction.reply(`${header}\n${Engine.renderBoard(machine, hazards, path, 0)}`);

    // Animate by editing the same message; Discord takes about one edit a second, so every other row
    for (let row = 1; row < path.length; row++) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(ROW_DELAY);
      if (row % 2 && row !== path.length - 1) continue;
      // eslint-disable-next-line no-await-in-loop
      await interaction.editReply(`${header}\n${Engine.renderBoard(machine, hazards, path, row)}`);
    }

    // Payout
    if (payout > 0) {
      payPachinkoPayout(userId, payout);
    }

    // Result message — separate message that tags the user
    await sleep(ROW_DELAY / 2);
    const resultLines = [
      landedPeg ? `<@${userId}> — Ball landed on peg **${landedPeg}**!` : `<@${userId}> — Rumia ate the ball!`,
    ];

    if (multiplier === 2) {
      resultLines.push(`🎉 **EXACT HIT!** You win **${payout.toLocaleString()} SGC** (2×)!`);
    } else if (multiplier === 1.5) {
      resultLines.push(`✨ Close! 1 off — you win **${payout.toLocaleString()} SGC** (1.5×).`);
    } else if (multiplier === 1) {
      resultLines.push(`😐 2 off — you get your bet back: **${payout.toLocaleString()} SGC** (1×).`);
    } else {
      resultLines.push(`💀 Too far off — you lose **${bet.toLocaleString()} SGC**. Better luck next time!`);
    }

    await interaction.followUp(resultLines.join('\n'));
    logger.info(`Pachinko: ${username} bet ${bet} on peg ${peg}, landed ${landedPeg}, mult ${multiplier}×, payout ${payout}`);
  } finally {
    activeGames.delete(channelId);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function reloadSettings() {
  try {
    GRID_WIDTH = getSetting('pachinko.gridWidth');
    GRID_ROWS = getSetting('pachinko.gridRows');
    ROW_DELAY = getSetting('pachinko.rowDelay');
  } catch { /* DB not ready */ }
}

const { config } = require('./config');
if (config.gameWorkersEnabled && config.gameWorkersPachinko) {
  module.exports = require('./pachinkoAdapter');
} else {
  module.exports = {
    buildPachinkoCommand,
    handlePachinkoCommand,
    reloadSettings,
  };
}
