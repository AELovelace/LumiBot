'use strict';

/**
 * The doors for SadGirlComm, the phone company (SLB-15). The rules and the coins live in src/sadgirlComm.js.
 *
 *   GET  /v1/phone/people/<discord id>   "may this person call, and for how long?"
 *   POST /v1/phone/steps                 "take step N of call X"    { person, call_id, step, free? }   a step = 12 seconds
 *   GET  /v1/phone/plans/<discord id>    "how many plan minutes are left, and what do more cost?"
 *   POST /v1/phone/plans                 "sell one pack of minutes"   { person, order_id, minutes, price? }
 *   GET  /v1/phone/spending/<discord id> "what did this person pay?" (their own bill, only read)
 *   POST /v1/phone/faxes                 "take the coins for this printed photo"   { person, fax_id, free? }
 *
 * Callers don't link their account for this, unlike with the other apps. So the key carries all the trust, and the
 * doors open for ONE app only: the one named in SGC_PHONE_APP_ID. That app needs no scopes, so its key can do nothing
 * else. Without the setting the doors are shut for everybody, the internal app included.
 */

const { logger } = require('./logger');
const comm = require('../../src/sadgirlComm');   // same economy store module as ./economyStore

const PREFIX = '/v1/phone/';                     // everything here starts with this

// How each refusal looks over HTTP. Anything that is not in this list is a fault of ours: 500, "ask again".
const STATUS = Object.freeze({
  bad_person: 400, bad_call: 400, bad_step: 400, bad_fax: 400, bad_order: 400, bad_pack: 400, bad_free: 400, // nonsense in the request
  not_enough_coins: 402,                         // nothing taken, nothing saved: may be tried again
  day_limit: 403,                                // too many paid steps (or faxes, or plan minutes) in 24 hours
  price_changed: 409,                            // the price on the button isn't today's: nothing taken
  key_mismatch: 409,                             // this call (or fax, or order) belongs to somebody else
});

/** Is this PBXBot's own key? An OAuth token is never enough: those belong to a person, not to the phone company. */
function mayUsePhone(auth) {
  const only = String(process.env.SGC_PHONE_APP_ID || '').trim(); // read each time, so tests can change it
  return Boolean(only) && auth.via === 'api_key' && auth.app.id === only;
}

/** Turn a refusal into an answer; anything unknown becomes a plain 500 without details. */
function sendRefusal(res, err, sendError) {
  const status = err instanceof comm.CommError ? STATUS[err.code] : undefined; // a known refusal?
  if (!status) {
    logger.error(`Phone door failed: ${err.message}`); // the real reason is for the log only
    return sendError(res, 500, 'internal_error', 'Internal error');
  }
  const extra = err.code === 'not_enough_coins' ? { need: err.need, balance: err.balance } : {}; // helps PBXBot say why
  return sendError(res, status, err.code, err.message, extra);
}

/**
 * Handle one request if it is for the phone company.
 * @returns {Promise<boolean>} false = not ours, the normal routes go on
 */
async function handlePhoneRequest(req, res, { pathname, method, auth, readJsonBody, sendJson, sendError }) {
  if (!pathname.startsWith(PREFIX)) return false; // somebody else's route
  if (!mayUsePhone(auth)) { sendError(res, 403, 'forbidden', 'This key may not use the phone company.'); return true; }

  const who = pathname.match(/^\/v1\/phone\/(people|plans|spending)\/([^/]*)$/u); // the id stays text, it is never made a number
  if (who && method === 'GET') {
    try { sendJson(res, 200, { ok: true, ...{ people: comm.quote, plans: comm.planMenu, spending: comm.spending }[who[1]](who[2]) }); } catch (err) { sendRefusal(res, err, sendError); }
    return true;
  }

  const fax = pathname === '/v1/phone/faxes';    // a printed photo instead of a step of a call
  const plan = pathname === '/v1/phone/plans';   // a pack of minutes
  if ((fax || plan || pathname === '/v1/phone/steps') && method === 'POST') {
    let body;                                    // the order
    try { body = await readJsonBody(req); } catch (err) { sendError(res, err.statusCode || 400, 'bad_request', err.message); return true; }
    try {
      if ('free' in body && body.free !== 'admin') throw new comm.CommError('bad_free', 'free may only be "admin", or left out.');
      const r = fax ? comm.takeFax({ person: body.person, faxId: body.fax_id, free: body.free })
        : plan ? comm.buyPlan({ person: body.person, orderId: body.order_id, minutes: body.minutes, price: body.price })
        : comm.takeStep({ person: body.person, callId: body.call_id, step: body.step, free: body.free }); // an amount in the body is ignored
      sendJson(res, 200, { ok: true, ...r });
    } catch (err) { sendRefusal(res, err, sendError); }
    return true;
  }

  sendError(res, 404, 'not_found', `Unknown route: ${method} ${pathname}`); // a typo must not reach other routes
  return true;
}

module.exports = { handlePhoneRequest };
