'use strict';

/**
 * One sign-in for the phone and the games (Doll, 2026-12-31): whoever is signed in at SadGirlComm's page
 * (comms.sadgirlsclub.wtf, also with Discord, also only members of Doll's server) doesn't have to sign in here again.
 *
 *   browser                       /lumipet/login?next=...    nobody is signed in: static/frame-login.js goes to
 *   1. GET /auth/comms/start      we give the browser a trip cookie and send it to  comms.../games/pass?s=<sum of the trip>
 *   2. nginx there                asks the members' page who this is, and then us:
 *      GET /auth/comms/give       only with nginx's key; we send the browser back with a code
 *   3. GET /auth/comms/back?c=... the code counts once, for one minute, and only in the browser that has the trip cookie
 * Not signed in there, or anything goes wrong: step 3 comes with c=no, and the ordinary login page stays open.
 *
 * Why it is safe: who it is never comes from the browser (nginx says it, and proves itself with LUMI_COMMS_KEY), and a link
 * with somebody else's code does nothing, because the trip cookie of that code is in another browser.
 * Off unless LUMI_COMMS_URL, LUMI_COMMS_KEY (64 hex digits) and LUMI_PUBLIC_URL are set.
 */

const crypto = require('node:crypto');
const { createSession, buildSessionCookieHeader, buildSetCookieHeader, parseCookies } = require('../webPanelAuth');
const { logger } = require('../logger');
const users = require('./users');

const TRIP_COOKIE = 'lumi_trip';          // the browser's half: "<random>.<where to go afterwards>"
const TRIP_SECONDS = 120;                 // how long the way there and back may take
const CODE_MS = 60_000;                   // how long a code counts
const CODES_MAX = 1000;                   // never more codes than this in memory
const codes = new Map();                  // sum of a code -> { sum, id, name, until }

const sum = (text) => crypto.createHash('sha256').update(text).digest('hex');       // we keep and send only sums of the secret halves
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sum(a)), Buffer.from(sum(b))); // compares without giving anything away by its time

/** The settings, or null while this is switched off. */
function settings() {
  const comms = String(process.env.LUMI_COMMS_URL || '').trim().replace(/\/+$/u, ''); // https://comms.sadgirlsclub.wtf
  const key = String(process.env.LUMI_COMMS_KEY || '').trim();                      // what nginx proves itself with
  const home = String(process.env.LUMI_PUBLIC_URL || '').trim().replace(/\/+$/u, ''); // https://sadgirlsclub.wtf/lumipet
  return /^https?:\/\/[^/\s]+$/u.test(comms) && /^[0-9a-f]{64}$/u.test(key) && /^https?:\/\//u.test(home) ? { comms, key, home } : null;
}

/** Takes a code out: who it is for, or null. It counts once, even when the browser is the wrong one. */
function takeCode(code, trip) {
  const k = sum(code), found = codes.get(k);
  codes.delete(k);                                                                  // used up, right or wrong
  return found && found.until > Date.now() && same(found.sum, sum(trip)) ? found : null;
}

/** Registers the three steps. `own` is what auth.js gives us: { BASE, cookieOptions, lumiNext }. */
function register(router, { BASE, cookieOptions, lumiNext }) {
  const path = `${BASE}/auth/comms`;                                                // the trip cookie is sent nowhere else
  const tripCookie = (value, seconds) => buildSetCookieHeader(TRIP_COOKIE, value, { maxAgeSeconds: seconds, secure: cookieOptions().secure, httpOnly: true, sameSite: 'Lax', path });
  const go = (ctx, to, cookies = []) => { ctx.res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': cookies }); ctx.res.end(); };
  const plain = (next) => `${BASE}/login?stay=1&next=${encodeURIComponent(lumiNext(next))}`; // the login page that stays open

  // 1. off to SadGirlComm
  router.route('GET', '/auth/comms/start', (ctx) => {
    const set = settings(), next = lumiNext(ctx.query.next);
    if (!set || next.length > 1000) return go(ctx, plain(''));                      // switched off, or an address no game has
    const trip = crypto.randomBytes(32).toString('hex');                            // the secret half stays in the browser's cookie
    return go(ctx, `${set.comms}/games/pass?s=${sum(trip)}`, [tripCookie(`${trip}.${Buffer.from(next).toString('base64url')}`, TRIP_SECONDS)]);
  }, { auth: false, raw: true });

  // 2. nginx of comms.sadgirlsclub.wtf says who it is
  router.route('GET', '/auth/comms/give', (ctx) => {
    const set = settings(), h = ctx.req.headers, id = String(h['x-sgc-id'] || ''), s = String(ctx.query.s || '');
    if (!set || !same(String(h['x-sgc-key'] || ''), set.key)) { ctx.res.writeHead(404); ctx.res.end(); return; } // for everybody else this address doesn't exist
    if (!/^\d{17,20}$/u.test(id) || !/^[0-9a-f]{64}$/u.test(s)) return go(ctx, `${set.home}/auth/comms/back?c=no`);
    const now = Date.now();
    for (const [k, c] of codes) if (c.until <= now || codes.size >= CODES_MAX) codes.delete(k); // old ones out; when full, the oldest
    const code = crypto.randomBytes(32).toString('hex');
    codes.set(sum(code), { sum: s, id, name: String(h['x-sgc-name'] || '').replace(/[^A-Za-z0-9._-]/gu, '').slice(0, 32), until: now + CODE_MS });
    return go(ctx, `${set.home}/auth/comms/back?c=${code}`);
  }, { auth: false, raw: true });

  // 3. back in the browser that started
  router.route('GET', '/auth/comms/back', (ctx) => {
    const [trip = '', to = ''] = String(parseCookies(ctx.req)[TRIP_COOKIE] || '').split('.'), next = lumiNext(Buffer.from(to, 'base64url').toString());
    const code = String(ctx.query.c || ''), gone = tripCookie('', 0);               // the trip is over either way
    const who = settings() && /^[0-9a-f]{64}$/u.test(code) && takeCode(code, trip);
    if (!who) return go(ctx, plain(next), [gone]);
    const known = users.lookup(who.id);                                             // comms knows no picture: keep the one we have
    const session = createSession(who.id, who.name || known?.name || 'member', known?.avatar || '', []); // a player, never a panel admin
    logger.info(`[auth] Signed in through SadGirlComm: ${who.id}`);
    return go(ctx, next, [buildSessionCookieHeader(session, cookieOptions()), gone]);
  }, { auth: false, raw: true });
}

module.exports = {
  settings,   // {} -> { comms, key, home } | null
  register,   // the routes (auth.js calls it)
};
