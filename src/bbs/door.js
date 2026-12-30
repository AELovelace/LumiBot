'use strict';

/**
 * The door for the BBS (SadGirlComm Subscriber Forums on vm-chan): POST /games/bbs/<area>, a JSON question, a JSON answer.
 *
 * The BBS shows its key (Authorization: Bearer ..., the same text as BBS_DOOR_KEY here) and says for which Discord id it asks.
 * It may do that because it has checked the person itself: they signed in there with Discord. So whoever has the key can play
 * for anybody: it belongs in the bot's settings and on the BBS, nowhere else. Without BBS_DOOR_KEY the door doesn't exist.
 *
 * A new area: one line in AREAS. An area is a function (question, tools) => answer; throw new Refusal(...) to say no.
 */

const crypto = require('node:crypto');

const { logger } = require('../logger');

const AREAS = {
  casino: (question) => require('./casino').answer(question), // slots, blackjack, hold'em, horses, pachinko
  streets: (question) => require('./streets').answer(question), // Sad Girl Streets: a finished run becomes coins
  name: (question) => require('./name').answer(question),    // a new name and mail address at SadGirlComm
  money: (question) => require('./money').answer(question),  // LumiStocks and the SadGirlCoin bank
};

const KEY_MIN = 32;                                            // a shorter key counts as none

/** A "no" with a code for the program and a sentence for people. */
class Refusal extends Error {
  constructor(code, message, status = 400) {
    super(message);                                            // shown to the caller on the BBS
    this.name = 'Refusal';
    this.code = code;
    this.status = status;                                      // HTTP status
  }
}

/** Is that our key? Takes the same time for every wrong one. */
function knows(header) {
  const key = String(process.env.BBS_DOOR_KEY || '').trim();
  if (key.length < KEY_MIN) return false;                      // not set up
  const given = String(header || '').replace(/^Bearer\s+/iu, '');
  const digest = (text) => crypto.createHash('sha256').update(text, 'utf8').digest(); // equal length for the comparison
  return crypto.timingSafeEqual(digest(given), digest(key));
}

/** Answers one request. `web` = the helpers of gameWebServer.js. */
async function handleBbsRequest(req, res, area, web) {
  if (!knows(req.headers.authorization)) return web.sendError(res, 404, 'not_found', 'Unknown route'); // strangers don't even learn that there is a door
  if (req.method !== 'POST' || !Object.hasOwn(AREAS, area)) return web.sendError(res, 404, 'not_found', 'Unknown route');
  let question;
  try { question = await web.readJsonBody(req); } catch { return web.sendError(res, 400, 'bad_request', 'That is not JSON.'); }
  if (!question || typeof question !== 'object' || Array.isArray(question)) return web.sendError(res, 400, 'bad_request', 'That is not a question.');
  try {
    return web.sendJson(res, 200, { ok: true, ...await AREAS[area](question) });
  } catch (error) {
    if (error && error.name === 'Refusal') return web.sendJson(res, error.status, { ok: false, code: error.code, why: error.message });
    logger.error(`BBS door: ${area}: ${error && error.stack ? error.stack : error}`); // a fault of ours: details stay here
    return web.sendJson(res, 503, { ok: false, code: 'unavailable', why: 'That has a problem right now. Please try again later.' });
  }
}

module.exports = { handleBbsRequest, Refusal };
