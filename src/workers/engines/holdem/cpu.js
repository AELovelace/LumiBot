/**
 * How Lumi CPU answers a raise, and how much may be raised against Lumi CPU.
 *
 * Lumi CPU plays with the casino's coins and never raises, so whoever plays against it can only gain by raising well.
 * Two rules keep that small:
 *  - it folds the weakest hands, exactly as many as the price of the raise asks for. Folding more would let
 *    people win its ante with a tiny bluff; folding fewer pays strong hands too much.
 *  - all raises of one hand together stay within CPU_RAISE_LIMIT, and within two antes at a cheap table.
 * Only its own cards and the open ones count: it never looks at the other player's cards.  -- Lumi
 */

const E = require('./engine');
const { randomInt } = require('../secureRandom');

const CPU_RAISE_LIMIT = 10;   // SGC, all raises of one hand together, while Lumi CPU is in it
const TRIES = 200;            // so many imagined opponents and boards for one decision

const cardKey = (c) => `${c.rank}${c.suit}`;

/** How often these cards would beat a stranger's random cards, 0 to 1 (a tie counts half). */
function strength(holeCards, community, tries = TRIES) {
  const known = new Set([...holeCards, ...community].map(cardKey));
  const rest = E.createDeck().filter((c) => !known.has(cardKey(c)));
  const missing = 5 - community.length;
  let won = 0;
  for (let n = 0; n < tries; n += 1) {
    for (let i = 0; i < missing + 2; i += 1) {               // shuffle only as many cards as this try needs
      const j = i + randomInt(rest.length - i);
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const board = community.concat(rest.slice(2, 2 + missing));
    const order = E.compareEvaluations(E.evaluateSeven([...holeCards, ...board]), E.evaluateSeven([rest[0], rest[1], ...board]));
    won += order > 0 ? 1 : order === 0 ? 0.5 : 0;
  }
  return won / tries;
}

/** true: Lumi CPU pays `toCall`; false: it folds. `pot` already has the other player's raise in it. */
function shouldCall({ holeCards, community, pot, toCall }) {
  if (toCall <= 0) return true;                              // nothing to pay: never fold
  return strength(holeCards, community) >= toCall / pot;     // the share of hands a raise of this size may push out
}

/** How many coins this table may still raise in this hand; Infinity while no Lumi CPU plays in it. */
function raiseRoom(table) {
  const cpu = E.getCpuPlayer(table);
  if (!cpu || !cpu.inHand || cpu.status !== 'active') return Infinity;
  return Math.max(0, Math.min(CPU_RAISE_LIMIT, 2 * cpu.bet) - (table.raisedInHand || 0));
}

/** The words for a raise that is over the limit. */
function cpuLimitMessage(room) {
  return room > 0 ? `Against Lumi CPU you can only raise by ${room} more SGC in this hand.` : "You can't raise any more against Lumi CPU in this hand.";
}

module.exports = { CPU_RAISE_LIMIT, cpuLimitMessage, strength, shouldCall, raiseRoom };
