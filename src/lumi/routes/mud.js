'use strict';

/**
 * The door between the SadGirlComm BBS (vm-chan) and the Lumi-Dungeons MUD (src/lumi/mud). Only the BBS comes in: it
 * shows its key, BBS_DOOR_KEY (32 characters or more; the BBS casino uses the same one). Without it there is no door (404).
 * The BBS has checked who the caller is (its own sign-in) and which Discord account is theirs, and says so here.
 *
 *   POST /api/mud/door          { line, name, id?, guest?, silent?, view? }   Authorization: Bearer <key>   -> { ticket }
 *        with game: "city" it opens Lumi City (src/lumi/mud/city.js) instead; that needs a member's id and a view
 *   GET  /api/mud/live/stream   X-Mud-Ticket: <ticket>                 the game's lines and status (SSE, "event: mud")
 *   POST /api/mud/send          { line, pick? }   X-Mud-Ticket         what the caller typed; pick = the words of the numbered choice they saw
 *
 * The same world in a browser (/lumipet/dungeon-world), only while LUMI_DUNGEON_WEB=1; otherwise these answer 404:
 *   POST /api/mud/web/door      { narrow? }                                  a logged-in club member                          -> { ticket }
 *   GET  /api/mud/web/stream?ticket=<ticket>                         the same player's browser listens (EventSource can't send headers)
 *   POST /api/mud/web/send      { line, pick? }   X-Mud-Ticket       what they did
 * One Lumi is in one place: whoever comes in by the other door takes her along, and the first window closes.
 *
 * `view` = [tiles wide, tiles high, lines for the Lumi book] of the caller's map; without the third her skills and stats are lists in words, without it they play in words (for terminals that can't draw).
 * `line` in the door is the caller's own mark on the BBS (their subscriber number, or the node of a guest).
 * A ticket is random, opens one stream, and dies with it. The path ends in /stream because nginx passes those unbuffered.
 */

const crypto = require('node:crypto');                                             // tickets, comparing keys
const { LumiError } = require('../errors');                                        // "no" answers
const { logger } = require('../../logger');                                        // breadcrumbs
const events = require('../events');                                               // the SSE writer
const users = require('../users');                                                 // remembers a player's name for their SGC account
const { nowMs } = require('../db');                                                // the clock
const trips = require('../mud/trips');                                             // saved trips
const { createCity } = require('../mud/city');                                     // Lumi City, for the BBS
const { createWorld } = require('../mud/world');                                   // the game

const MAX_PLAYERS = 100;                                                           // the BBS's lines and the browsers together
const TICKET_MS = 60_000;                                                          // a ticket that opens no stream dies
const tickets = new Map();                                                         // ticket -> { who, at, p, send }
let world = null;                                                                  // made when the first caller comes
let timer = null;                                                                  // the world's second hand
let city = null;                                                                   // Lumi City on the BBS, the same way
let beat = null;                                                                   // its clock
const BEAT_MS = 60;                                                                // often enough for smooth steps

/** Is this request from our BBS? Compared in constant time; no key set = no door. */
function fromBbs(ctx) {
  const key = String(process.env.BBS_DOOR_KEY || '').trim();                                      // our key
  if (key.length < 32) throw new LumiError(404, 'not_found', 'Not found.');        // switched off
  const said = String(ctx.req.headers.authorization || '').replace(/^Bearer /u, ''); // theirs
  const hash = (t) => crypto.createHash('sha256').update(t).digest();              // the same length for both
  if (!crypto.timingSafeEqual(hash(said), hash(key))) throw new LumiError(404, 'not_found', 'Not found.'); // strangers don't even learn that there is a door
}

/** The game, started on first use. */
function theWorld() {
  if (world) return world;                                                         // running
  trips.allAway();                                                                 // after a restart nobody is connected
  world = createWorld();                                                           // an empty world
  timer = setInterval(() => { try { world.tick(); } catch (error) { logger.error(`Lumi MUD tick: ${error.stack || error.message}`); } }, 1000); // turns, respawns, dropped lines
  timer.unref();                                                                   // never keeps the process alive
  return world;
}

/** Lumi City for the BBS, started on first use. */
function theCity() {
  if (city) return city;                                                           // running
  city = createCity();
  beat = setInterval(() => city.tick(), BEAT_MS); beat.unref();                    // (an empty city costs nothing: no players, no work)
  return city;
}

/** Stop the clock and close the world (tests, shutdown). Trips are saved already. */
function stop() {
  if (timer) clearInterval(timer);
  if (beat) clearInterval(beat);
  if (city) city.stop();                                                           // no more news from town
  timer = null; world = null; beat = null; city = null; tickets.clear();                                     // a new start next time
}

/** Members of the club only, like the website and /lumi-pet. Without the bot (tests) the BBS's word counts. */
async function member(id) {
  const discord = require('../discord');                                           // late: the bot starts after the routes
  const client = typeof discord.getClient === 'function' ? discord.getClient() : null; // the bot
  return !client || require('../discord/member').isClubMember(client, id);         // asks Discord, remembers for a while
}

function ticketOf(ctx) {
  const t = tickets.get(String(ctx.req.headers['x-mud-ticket'] || ''));            // theirs
  if (!t) throw new LumiError(403, 'no_ticket', 'That ticket is not valid any more.'); // unknown or used up
  return t;
}

/** All callers come from the BBS's one address, so each valid ticket has its own rate limit. A made-up one gets none. */
function rateKey(req) {
  const id = String(req.headers['x-mud-ticket'] || '');                            // theirs
  return tickets.has(id) ? `mud:${id}` : null;                                     // null: counted for the address
}

const webOpen = () => String(process.env.LUMI_DUNGEON_WEB || '1') !== '0';           // is the browser's door switched on?
const WEB_VIEW = { w: 78, h: 16, book: 16, scene: true };                          // windows and the book have this much room; the page draws the rest itself
/** The ticket of a browser, if it belongs to the player who is logged in. */
function webTicket(ctx, id) {
  if (!webOpen()) throw new LumiError(404, 'not_found', 'Not found.');             // switched off
  const t = tickets.get(String(id || ''));
  if (!t || !t.web || t.who.uid !== String(ctx.user.id)) throw new LumiError(403, 'no_ticket', 'That ticket is not valid any more.'); // somebody else's, or used up
  return t;
}
function sweepTickets() { for (const [k, t] of tickets) if (!t.p && nowMs() - t.at > TICKET_MS) tickets.delete(k); } // tickets that opened no stream
/** Opens a ticket's stream: they come in, and leave with it. */
function openStream(ctx, t, id) {
  if (t.p) throw new LumiError(409, 'used', 'That ticket is in use.');             // one stream each
  events.sse(ctx, null, {                                                          // our own stream
    heartbeatMs: 15_000,                                                           // the other side notices a dead line by the missing ones
    onOpen: (stream) => { t.send = (event) => stream.send('mud', event); t.world = t.city ? theCity() : theWorld(); t.p = t.world.connect(t.who, t.send); }, // in they come
    onClose: () => { tickets.delete(id); if (t.p && (t.world === world || t.world === city)) t.world.disconnect(t.p, t.send); }, // the line dropped, or they left
  });
}
/** What somebody typed or pressed. */
function typed(ctx, t) {
  if (!t.p) throw new LumiError(409, 'no_stream', 'Open the stream first.');       // nobody would see the answer
  if (typeof ctx.body.line !== 'string' || ctx.body.line.length > 300) throw new LumiError(422, 'invalid', 'That line is too long.');
  t.world.input(t.p, ctx.body.line, typeof ctx.body.pick === 'string' ? ctx.body.pick : null); // the answer comes through the stream
}

function register(router) {
  router.post('/api/mud/door', async (ctx) => {
    fromBbs(ctx);                                                                  // only the BBS
    const { line, name, id = null, guest = false, silent = false, view = null, game = 'dungeon' } = ctx.body; // who
    if (!['dungeon', 'city'].includes(game)) throw new LumiError(422, 'invalid', 'Which game?');
    if (typeof line !== 'string' || !/^[a-z0-9-]{1,40}$/u.test(line) || typeof name !== 'string' || !name.trim() || name.length > 40) throw new LumiError(422, 'invalid', 'Who is calling?'); // nonsense
    if (id !== null && !(typeof id === 'string' && /^\d{17,20}$/u.test(id))) throw new LumiError(422, 'invalid', 'That is not a Discord id.'); // nonsense
    if (view !== null && !(Array.isArray(view) && [2, 3].includes(view.length) && view.every(Number.isInteger) && view[0] >= 20 && view[0] <= 120 && view[1] >= 6 && view[1] <= 40 && (view.length === 2 || (view[2] >= 12 && view[2] <= 40)))) throw new LumiError(422, 'invalid', 'That is not a map size.'); // nonsense
    sweepTickets();                                                                // old ones
    if (tickets.size >= MAX_PLAYERS) throw new LumiError(503, 'full', 'The dungeon is full right now.'); // enough
    const uid = id && !guest && await member(id) ? id : null;                      // a member's own Lumi, or a trial one
    if (game === 'city' && !uid) throw new LumiError(403, 'members_only', 'Lumi City is for club members with a linked Discord account.'); // real coins
    if (uid && users.displayName(uid) === 'Someone') users.remember(uid, name);    // first time in Lumi-Town: a name for their account
    const ticket = crypto.randomBytes(24).toString('hex');                         // nobody guesses that
    tickets.set(ticket, { city: game === 'city', who: { key: uid ? `u${uid}` : `t-${line}`, uid, name, guest: Boolean(guest), silent: Boolean(guest || silent), view: view && { w: view[0], h: view[1], book: view[2] || 0 } }, at: nowMs(), p: null, send: null }); // waits for its stream
    return { ticket, game };
  }, { auth: false });

  router.get('/api/mud/live/stream', (ctx) => {
    openStream(ctx, ticketOf(ctx), String(ctx.req.headers['x-mud-ticket']));       // theirs
  }, { auth: false, rateKey });

  router.post('/api/mud/send', (ctx) => {
    typed(ctx, ticketOf(ctx));                                                     // theirs
  }, { auth: false, maxBody: 2048, rateKey });

  router.post('/api/mud/web/door', async (ctx) => {                                // a browser
    if (!webOpen()) throw new LumiError(404, 'not_found', 'Not found.');           // switched off
    const uid = String(ctx.user.id);
    if (!await member(uid)) throw new LumiError(403, 'members_only', 'The dungeon is for club members.'); // like everywhere in Lumi-Town
    sweepTickets();
    if (tickets.size >= MAX_PLAYERS) throw new LumiError(503, 'full', 'The dungeon is full right now.'); // enough
    const ticket = crypto.randomBytes(24).toString('hex');                         // nobody guesses that
    tickets.set(ticket, { web: true, who: { key: `u${uid}`, uid, name: ctx.user.name || users.displayName(uid), guest: false, silent: false, view: { ...WEB_VIEW, ...(ctx.body?.narrow === true ? { w: 40 } : {}) } }, at: nowMs(), p: null, send: null }); // the same key as through the BBS: one Lumi, one place
    return { ticket };
  });
  router.get('/api/mud/web/stream', (ctx) => openStream(ctx, webTicket(ctx, ctx.query.ticket), String(ctx.query.ticket)));
  router.post('/api/mud/web/send', (ctx) => typed(ctx, webTicket(ctx, ctx.req.headers['x-mud-ticket'])), { maxBody: 2048 });
}

module.exports = { register, stop, theWorld, theCity };
