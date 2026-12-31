'use strict';

/**
 * Work in Lumi City (Doll, 2026-12-31, SLB-18): the legal way to pay Tewi back, and up the ladder at Lumi Holdings Inc.
 *
 * A workplace is a spot on the map of kind "work" (city.json) whose "place" says which jobs it has (data/career.json). A
 * shift is a minigame. The server gives it a secret-free seed, the page plays it, and the server plays its log again
 * (public/lumi/lumi-pet/job-rules.js, the same file on both sides): only that score pays. A shift counts when it STARTS, so
 * nobody can keep opening shifts until an easy one comes.
 *
 * Three stats grow with the work: smarts, charm and hustle, one point a star. Enough shifts and stats, and a clean record
 * (no arrest for some days), bring a promotion at the Lumi Holdings tower, and each rank is a raise on every shift.
 *
 * COINS: wages go through streets.wage(), like the parcels: out of Lumi-Town Bank, with Momiji Casino behind it when the
 * bank is low, and under one daily limit for all honest work (tuning game "jobs"). Nothing is minted.
 *   ledger: lumi_jobs_shift
 * Every function that writes runs inside db.tx().
 */

const crypto = require('node:crypto');
const { getDb, nowMs, dayKey, parseJson } = require('../db');
const sgc = require('../sgc');
const tuning = require('../tuning');
const { conflict, badRequest, forbidden } = require('../errors');
const streets = require('./streets');
const cities = require('./cities');
const Jobs = require('../../../public/lumi/lumi-pet/job-rules.js');                 // the minigames: pure, shared with the page
const RULES = require('../data/career.json');

const GAME = 'jobs';                                                                // tuning / ledger id, the parcels' too
const STATS = ['smarts', 'charm', 'hustle'];                                        // what work teaches her
const RANKS = RULES.ranks;                                                          // the ladder, lowest first
const HOME = 'holdings';                                                            // where promotions are given
const DAY_MS = 86_400_000;                                                          // one day

/** One table: a person's row is made the first time they look for work. */
function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lumi_career (
      user_id TEXT PRIMARY KEY,                        -- Discord id
      state   TEXT NOT NULL,                           -- JSON: stats, rank, shifts, day, today, shift, caught
      made_at INTEGER NOT NULL
    );`);
}

/** Her working life, with whatever is missing filled in. A new day brings new shifts. Read-only. */
function load(uid) {
  const row = getDb().prepare('SELECT state FROM lumi_career WHERE user_id = ?').get(uid);
  const me = { smarts: 0, charm: 0, hustle: 0, rank: 0, shifts: 0, day: '', today: 0, shift: null, caught: 0, ...parseJson(row && row.state, {}) };
  if (me.day !== dayKey()) { me.day = dayKey(); me.today = 0; }                     // the LA day, like every daily limit
  me.rank = Math.min(me.rank, RANKS.length - 1);                                    // a shorter ladder one day: the top rung
  return me;
}

/** Write her row (made on the first save). INSIDE db.tx(). */
function save(uid, me) {
  getDb().prepare('INSERT INTO lumi_career (user_id, state, made_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET state = excluded.state')
    .run(uid, JSON.stringify(me), nowMs());
}

/** The workplace she stands at: "holdings", "coffee" ... or null. (Reads her streets row, so INSIDE db.tx().) */
function placeOf(uid) {
  const { city } = streets.load(uid), at = streets.spotOf(uid, city);               // the city she took the train to
  if (at.kind !== 'work') return null;
  return cities.LAYOUTS[city].spots.find((s) => s.id === at.id).place;              // written beside the spot in city.json
}

const wage = (job, rank, score) => Math.floor((job.base + job.bonus * score) * RANKS[rank].times); // what a shift pays

/** What the next rank asks for, one line each: [{what, need, have, ok}]. */
function wants(me) {
  const next = RANKS[me.rank + 1];
  if (!next) return [];                                                             // the top of the ladder
  const list = Object.entries(next.needs).map(([what, need]) => ({ what, need, have: me[what], ok: me[what] >= need }));
  const free = Math.max(0, Math.ceil((me.caught + RULES.clean_days * DAY_MS - nowMs()) / DAY_MS)); // days until her record is clean
  if (me.caught && free) list.push({ what: 'clean', need: 0, have: free, ok: false }); // only said when it stands in the way
  return list;
}

const ACTS = {
  /** Clock in: a new shift with its own seed. */
  start(uid, me, { job: id }) {
    const job = Object.prototype.hasOwnProperty.call(RULES.jobs, id) ? RULES.jobs[id] : null;
    if (!job) throw badRequest("I don't know that job.");
    if (!tuning.enabled(GAME)) throw forbidden('Nobody is hiring right now. Please try again later.', 'game_off'); // switched off by an admin
    if (placeOf(uid) !== job.place) throw conflict("I'm not at work! Let's walk up to the door.");
    if (me.rank < job.rank) throw conflict(`That's a job for the ${RANKS[job.rank].name} and up.`);
    if (me.today >= RULES.shifts_day) throw conflict("That's enough work for today. My paws hurt! Let's come back tomorrow.");
    if (streets.count(streets.load(uid).bag)) throw conflict("I can't go to work with goods in my coat! I'll hide them first."); // and so no officer comes to the door
    me.today += 1;                                                                  // it counts now, finished or not
    me.shift = { id: crypto.randomBytes(8).toString('hex'), job: id, seed: crypto.randomInt(1, 2 ** 31), at: nowMs() };
    return { said: `Clocked in! ${job.name}, ready for duty. ✨` };
  },

  /** Clock out: play the log again and pay for it. */
  finish(uid, me, { id, log }, name) {
    const shift = me.shift, now = nowMs();
    if (!shift || shift.id !== id) throw conflict("I'm not on that shift any more.");
    const job = RULES.jobs[shift.job], took = now - shift.at, played = job && Jobs.run(shift.job, shift.seed, log);
    me.shift = null;                                                                // over, whatever comes next
    if (!played || played.least > took + 1500) return { said: "That shift doesn't add up, so it isn't paid. Did the page trip over itself?", done: { stars: 0, paid: 0 } }; // impossible, or faster than time
    if (took > (Jobs.SECONDS[shift.job] + RULES.grace) * 1000) return { said: 'I clocked out far too late, so nobody pays for that shift.', done: { stars: 0, paid: 0 } };
    const stars = Jobs.stars(played.score);
    if (!stars) return { said: 'Oof. That was not my day, and nobody pays for that. Next time!', done: { stars, paid: 0 } }; // turning up isn't enough
    const pay = wage(job, me.rank, played.score);
    const got = streets.wage(uid, name, pay, 'shift', `lumi-shift:${shift.id}`);     // the one door for wages: the daily limit and the casino's help are in there
    me.shifts += 1;
    job.trains.forEach((stat, i) => { me[stat] += i ? Math.max(0, stars - 1) : stars; }); // the first one it teaches gets a point a star, the second a little less
    const coins = got.paid + got.owed, wow = ['', 'Done.', 'Good work!', 'A perfect shift! ✨'][stars];
    return { said: coins ? `${wow} ${coins} SGC, honestly earned.${got.owed ? ' The bank will pay it a little later.' : ''}` : `${wow} But there's no more pay for me today.`, done: { stars, paid: coins } };
  },

  /** One rung up at the Lumi Holdings tower. */
  promote(uid, me) {
    if (placeOf(uid) !== HOME) throw conflict('Promotions are given at the Lumi Holdings tower.');
    const next = RANKS[me.rank + 1];
    if (!next) throw conflict("There's nothing higher for me yet. The view is lovely, though!");
    if (wants(me).some((w) => !w.ok)) throw conflict("Not yet. The boss wants to see a little more from me.");
    me.rank += 1;
    return { said: `Promoted! I'm in: ${next.name}. Every shift pays ${next.times} times now! 🎉`, promoted: true };
  },
};

/** One thing she does. INSIDE db.tx(). opts: {job} | {id, log}. */
function act(uid, action, opts = {}, username = '') {
  uid = String(uid);
  if (!Object.prototype.hasOwnProperty.call(ACTS, action)) throw badRequest("I don't know how to do that.");
  const me = load(uid), out = ACTS[action](uid, me, opts, username);
  save(uid, me);
  return { ...out, ...view(uid) };
}

/** Everything her page shows. INSIDE db.tx() (placeOf). */
function view(uid) {
  uid = String(uid);
  const me = load(uid), place = placeOf(uid), next = RANKS[me.rank + 1], needs = wants(me);
  return {
    coins: sgc.balance(uid), stats: Object.fromEntries(STATS.map((s) => [s, me[s]])), shifts: me.shifts, left: Math.max(0, RULES.shifts_day - me.today),
    rank: { n: me.rank, name: RANKS[me.rank].name, times: RANKS[me.rank].times },
    next: next ? { name: next.name, times: next.times, needs, ok: needs.every((w) => w.ok), here: place === HOME } : null,
    place,
    jobs: Object.entries(RULES.jobs).filter(([, j]) => j.place === place).map(([id, j]) => ({ id, name: j.name, trains: j.trains, most: wage(j, me.rank, 1), open: me.rank >= j.rank, from: RANKS[j.rank].name })),
    shift: me.shift && { id: me.shift.id, job: me.shift.job, seed: me.shift.seed },
  };
}

/** An officer found goods on her: her record isn't clean for a while. INSIDE db.tx() (streets.js caught). */
function caught(uid) {
  const me = load(String(uid));
  me.caught = nowMs();
  save(String(uid), me);
}

module.exports = { GAME, RULES, STATS, RANKS, ACTS: Object.keys(ACTS), createTables, load, save, wage, wants, act, view, caught };
