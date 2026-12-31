'use strict';

/**
 * Work in the six cities (Doll, 2026-12-31, SLB-18): the legal way to pay Tewi back, and up the ladder to a CEO's chair.
 *
 * A workplace is a spot on the map of kind "work" (city.json, cities.json) whose "place" says which jobs it has
 * (data/career.json). A shift is a minigame. The server gives it a seed, the page plays it, and the server plays its log
 * again (public/lumi/lumi-pet/job-rules.js, the same file on both sides): only that score pays. A shift counts when it
 * STARTS, so nobody can keep opening shifts until an easy one comes.
 *
 * Every city has ONE company (its spot with place "holdings"), and every company its own ladder: she starts at the bottom
 * in each, but what she has learned (smarts, charm, hustle: one point a star) comes along. Enough shifts there, the stats
 * and a clean record (no arrest for some days) bring a promotion, and each rank is a raise on the shifts in that city.
 *
 * THE CHAIR (Doll: "one ceo per city"): a Vice President can take an empty chair, or a taken one with more stars from that
 * company in the last days than its CEO has. So a CEO has to keep working. A new CEO is safe for a day; one who was arrested
 * is not safe at all. Nobody holds two chairs. The CEO draws a salary once a day, on a day they have worked there.
 *
 * COINS: wages go through streets.wage(), like the parcels: out of Lumi-Town Bank, with Momiji Casino behind it when the
 * bank is low. So does the CEO's salary, one a day for each city, whoever sits there. There is no daily limit in SGC (Doll,
 * 2026-12-31), but an admin can set one for all honest work together (game "jobs"). Nothing is minted.
 *   ledger: lumi_jobs_shift, lumi_jobs_salary
 * Every function that writes runs inside db.tx().
 */

const crypto = require('node:crypto');
const { getDb, nowMs, dayKey, parseJson } = require('../db');
const sgc = require('../sgc');
const tuning = require('../tuning');
const users = require('../users');
const { conflict, badRequest, forbidden } = require('../errors');
const streets = require('./streets');
const cities = require('./cities');
const Jobs = require('../../../public/lumi/lumi-pet/job-rules.js');                 // the minigames: pure, shared with the page
const RULES = require('../data/career.json');

const GAME = 'jobs';                                                                // tuning / ledger id, the parcels' too
const STATS = ['smarts', 'charm', 'hustle'];                                        // what work teaches her
const RANKS = RULES.ranks, CEO = RULES.ceo;                                         // the ladder, lowest first, and the chair above it
const HOME = 'holdings';                                                            // the place of every city's company
const DAY_MS = 86_400_000;                                                          // one day
const COMPANY = Object.fromEntries(cities.IDS.map((id) => [id, (cities.LAYOUTS[id].spots.find((s) => s.kind === 'work' && s.place === HOME) || {}).name || cities.name(id)])); // city -> its company's name

/** Three tables: her working life, what was done in each company each day, and who sits in the six chairs. */
function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lumi_career (
      user_id TEXT PRIMARY KEY,                        -- Discord id
      state   TEXT NOT NULL,                           -- JSON: stats, at (city -> {rank, shifts}), day, today, shift, caught
      made_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lumi_career_days (
      city    TEXT NOT NULL,                           -- whose company
      day     TEXT NOT NULL,                           -- LA day
      user_id TEXT NOT NULL,
      stars   INTEGER NOT NULL,                        -- earned there that day
      wages   INTEGER NOT NULL,                        -- SGC earned there that day
      PRIMARY KEY (city, day, user_id)
    );
    CREATE TABLE IF NOT EXISTS lumi_ceos (
      city    TEXT PRIMARY KEY,                        -- one chair a city
      user_id TEXT NOT NULL UNIQUE,                    -- and one chair a person
      since   INTEGER NOT NULL                         -- ms
    );`);
}

/** Her working life, with whatever is missing filled in. A new day brings new shifts. Read-only. */
function load(uid) {
  const row = getDb().prepare('SELECT state FROM lumi_career WHERE user_id = ?').get(uid);
  const me = { smarts: 0, charm: 0, hustle: 0, at: null, day: '', today: 0, shift: null, caught: 0, ...parseJson(row && row.state, {}) };
  if (!me.at) me.at = me.shifts || me.rank ? { [cities.HOME]: { rank: me.rank || 0, shifts: me.shifts || 0 } } : {}; // a row from when only Lumi City had a company
  delete me.rank; delete me.shifts;                                                 // (they live in "at" now)
  if (me.day !== dayKey()) { me.day = dayKey(); me.today = 0; }                     // the LA day, like every daily limit
  return me;
}

/** Write her row (made on the first save). INSIDE db.tx(). */
function save(uid, me) {
  getDb().prepare('INSERT INTO lumi_career (user_id, state, made_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET state = excluded.state')
    .run(uid, JSON.stringify(me), nowMs());
}

/** Her place in one city's company: {rank, shifts} (the object in her row, so it can be changed). */
function jobAt(me, city) {
  const at = me.at[city] || (me.at[city] = { rank: 0, shifts: 0 });
  at.rank = Math.min(at.rank, RANKS.length - 1);                                    // a shorter ladder one day: the top rung
  return at;
}

/** Where she stands: {city, place} with place "holdings", "coffee" ... or null. (Reads her streets row, so INSIDE db.tx().) */
function whereAt(uid) {
  const { city } = streets.load(uid), at = streets.spotOf(uid, city);               // the city she took the train to
  return { city, place: at.kind === 'work' ? cities.LAYOUTS[city].spots.find((s) => s.id === at.id).place : null }; // written beside the spot
}

// ---------------------------------------------------------------------------------------------- the chairs

const chairOf = (city) => getDb().prepare('SELECT user_id AS uid, since FROM lumi_ceos WHERE city = ?').get(city) || null; // who runs a city's company
const seatOf = (uid) => (getDb().prepare('SELECT city FROM lumi_ceos WHERE user_id = ?').get(uid) || {}).city || null; // which chair is hers
const dayAgo = (n) => dayKey(nowMs() - n * DAY_MS);                                 // the LA day n days back

/** Her stars from a company in the last days, today included. */
function week(uid, city) {
  return getDb().prepare('SELECT COALESCE(SUM(stars), 0) AS n FROM lumi_career_days WHERE city = ? AND user_id = ? AND day > ?').get(city, uid, dayAgo(CEO.days)).n;
}

/** Days until somebody's record is clean again (0: clean). */
const unclean = (me) => (me.caught ? Math.max(0, Math.ceil((me.caught + RULES.clean_days * DAY_MS - nowMs()) / DAY_MS)) : 0);

/** Can she take this city's chair? {ok, why}. `why` says what stands in the way, in her words. */
function chance(uid, me, city) {
  const seat = seatOf(uid), chair = chairOf(city), days = unclean(me);
  if (seat === city) return { ok: false, why: "It's my chair already!" };
  if (jobAt(me, city).rank < RANKS.length - 1) return { ok: false, why: `Only a ${RANKS.at(-1).name} can ask for the chair.` };
  if (seat) return { ok: false, why: `I already run ${COMPANY[seat]}. One chair is enough for one bottom!` };
  if (days) return { ok: false, why: `The board read about my arrest. ${days} more ${days === 1 ? 'day' : 'days'}.` };
  const mine = week(uid, city);
  if (!mine) return { ok: false, why: `The board wants to see some work first: not one star here in ${CEO.days} days.` };
  if (!chair) return { ok: true, why: 'The chair is empty.' };
  const boss = users.displayName(chair.uid), theirs = week(chair.uid, city);
  if (unclean(load(chair.uid))) return { ok: true, why: `${boss} was arrested. What a scandal!` };
  const safe = Math.ceil((chair.since + CEO.safe_hours * 3_600_000 - nowMs()) / 3_600_000);
  if (safe > 0) return { ok: false, why: `${boss} is new. The board looks again in ${safe} ${safe === 1 ? 'hour' : 'hours'}.` };
  if (mine <= theirs) return { ok: false, why: `${boss} has ${theirs} ★ in ${CEO.days} days, and I have ${mine}. I need more!` };
  return { ok: true, why: `I have ${mine} ★ in ${CEO.days} days, and ${boss} has ${theirs}.` };
}

/** Today's salary for a city's CEO: a fixed part, and a share of what everybody else earned there yesterday. */
function salary(uid, city) {
  const others = getDb().prepare('SELECT COALESCE(SUM(wages), 0) AS n FROM lumi_career_days WHERE city = ? AND day = ? AND user_id <> ?').get(city, dayAgo(1), uid).n;
  const worked = Boolean(getDb().prepare('SELECT 1 FROM lumi_career_days WHERE city = ? AND day = ? AND user_id = ? AND stars > 0').get(city, dayKey(), uid));
  const drawn = Boolean(getDb().prepare('SELECT 1 FROM lumi_coin_refs WHERE ref = ?').get(salaryRef(city))); // one a day, whoever sat there first
  return { amount: Math.floor(CEO.salary + CEO.share * others), worked, drawn };
}
const salaryRef = (city) => `lumi-ceo:${city}:${dayKey()}`;                         // pays once

// ---------------------------------------------------------------------------------------------- what she can do

const times = (uid, me, city) => (seatOf(uid) === city ? CEO.times : RANKS[jobAt(me, city).rank].times); // her raise there
const wage = (job, raise, score) => Math.floor((job.base + job.bonus * score) * raise); // what a shift pays

/** What the next rank in a city asks for, one line each: [{what, need, have, ok}]. */
function wants(me, city) {
  const at = jobAt(me, city), next = RANKS[at.rank + 1], days = unclean(me);
  if (!next) return [];                                                             // only the chair is higher
  const list = Object.entries(next.needs).map(([what, need]) => { const have = what === 'shifts' ? at.shifts : me[what]; return { what, need, have, ok: have >= need }; });
  if (days) list.push({ what: 'clean', need: 0, have: days, ok: false });           // only said when it stands in the way
  return list;
}

/** She has to stand in front of a company. Returns the city. */
function atOffice(uid, words) {
  const { city, place } = whereAt(uid);
  if (place !== HOME) throw conflict(words);
  return city;
}

const ACTS = {
  /** Clock in: a new shift with its own seed. */
  start(uid, me, { job: id }) {
    const job = Object.prototype.hasOwnProperty.call(RULES.jobs, id) ? RULES.jobs[id] : null, { city, place } = whereAt(uid);
    if (!job) throw badRequest("I don't know that job.");
    if (!tuning.enabled(GAME)) throw forbidden('Nobody is hiring right now. Please try again later.', 'game_off'); // switched off by an admin
    if (place !== job.place) throw conflict("I'm not at work! Let's walk up to the door.");
    if (jobAt(me, city).rank < job.rank) throw conflict(`That's a job for the ${RANKS[job.rank].name} and up.`);
    if (me.today >= RULES.shifts_day) throw conflict("That's enough work for today. My paws hurt! Let's come back tomorrow.");
    if (streets.count(streets.load(uid).bag)) throw conflict("I can't go to work with goods in my coat! I'll hide them first."); // and so no officer comes to the door
    me.today += 1;                                                                  // it counts now, finished or not
    me.shift = { id: crypto.randomBytes(8).toString('hex'), job: id, city, seed: crypto.randomInt(1, 2 ** 31), at: nowMs() };
    return { said: `Clocked in! ${job.name}, ready for duty. ✨` };
  },

  /** Clock out: play the log again and pay for it. */
  finish(uid, me, { id, log }, name) {
    const shift = me.shift, now = nowMs();
    if (!shift || shift.id !== id) throw conflict("I'm not on that shift any more.");
    const job = RULES.jobs[shift.job], city = shift.city || cities.HOME, took = now - shift.at, played = job && Jobs.run(shift.job, shift.seed, log); // (a shift from before had no city)
    me.shift = null;                                                                // over, whatever comes next
    if (!played || played.least > took + 1500) return { said: "That shift doesn't add up, so it isn't paid. Did the page trip over itself?", done: { stars: 0, paid: 0 } }; // impossible, or faster than time
    if (took > (Jobs.SECONDS[shift.job] + RULES.grace) * 1000) return { said: 'I clocked out far too late, so nobody pays for that shift.', done: { stars: 0, paid: 0 } };
    const stars = Jobs.stars(played.score);
    if (!stars) return { said: 'Oof. That was not my day, and nobody pays for that. Next time!', done: { stars, paid: 0 } }; // turning up isn't enough
    const got = streets.wage(uid, name, wage(job, times(uid, me, city), played.score), 'shift', `lumi-shift:${shift.id}`); // the one door for wages: an admin's limit and the casino's help are in there
    const coins = got.paid + got.owed, wow = ['', 'Done.', 'Good work!', 'A perfect shift! ✨'][stars];
    job.trains.forEach((stat, i) => { me[stat] += i ? Math.max(0, stars - 1) : stars; }); // the first one it teaches gets a point a star, the second a little less
    if (job.place === HOME) {                                                       // for the company: it counts for the ladder and the chair (a coffee cart has neither)
      jobAt(me, city).shifts += 1;
      getDb().prepare('INSERT INTO lumi_career_days (city, day, user_id, stars, wages) VALUES (?, ?, ?, ?, ?) ON CONFLICT(city, day, user_id) DO UPDATE SET stars = stars + excluded.stars, wages = wages + excluded.wages').run(city, dayKey(), uid, stars, coins);
      getDb().prepare('DELETE FROM lumi_career_days WHERE day < ?').run(dayAgo(60)); // nobody asks about older days
    }
    return { said: coins ? `${wow} ${coins} SGC, honestly earned.${got.owed ? ' The bank will pay it a little later.' : ''}` : `${wow} But there's no more pay for me today.`, done: { stars, paid: coins } };
  },

  /** One rung up in the company she stands at. */
  promote(uid, me) {
    const city = atOffice(uid, "Promotions are given at the company's door."), at = jobAt(me, city), next = RANKS[at.rank + 1];
    if (!next) throw conflict("There's only one thing higher: the big chair!");
    if (wants(me, city).some((w) => !w.ok)) throw conflict("Not yet. The boss wants to see a little more from me.");
    at.rank += 1;
    return { said: `Promoted at ${COMPANY[city]}! I'm in: ${next.name}. Every shift here pays ${next.times} times now! 🎉`, promoted: true };
  },

  /** Take the chair: from nobody, or from a CEO who has done less. */
  chair(uid, me) {
    const city = atOffice(uid, "The board meets behind the company's door."), can = chance(uid, me, city), old = chairOf(city);
    if (!can.ok) throw conflict(can.why);
    getDb().prepare('INSERT INTO lumi_ceos (city, user_id, since) VALUES (?, ?, ?) ON CONFLICT(city) DO UPDATE SET user_id = excluded.user_id, since = excluded.since').run(city, uid, nowMs());
    return { said: `I'm the CEO of ${COMPANY[city]}!${old ? ` ${users.displayName(old.uid)} packs up a cactus and a mug.` : ''} 👑`, promoted: true };
  },

  /** Leave the chair of the city she is in. */
  resign(uid) {
    const city = atOffice(uid, "I'll do that at the company's door.");
    if (seatOf(uid) !== city) throw conflict("This isn't my chair.");
    getDb().prepare('DELETE FROM lumi_ceos WHERE city = ?').run(city);
    return { said: `I stepped down at ${COMPANY[city]}. ${RANKS.at(-1).name} is a nice job too!` };
  },

  /** The CEO's pay for today. */
  salary(uid, me, _, name) {
    const city = atOffice(uid, "My pay is waiting at the company's door.");
    if (seatOf(uid) !== city) throw conflict('Only the CEO gets that.');
    if (!tuning.enabled(GAME)) throw forbidden('The company is closed for now. Please try again later.', 'game_off'); // switched off by an admin
    const s = salary(uid, city);
    if (s.drawn) throw conflict("Today's salary has been paid already. Tomorrow again!");
    if (!s.worked) throw conflict('A good boss works too! One good shift here first, then my salary.');
    const got = streets.wage(uid, name, s.amount, 'salary', salaryRef(city));
    if (!(got.paid + got.owed)) throw conflict("I've earned all I can today. My salary has to wait for a day with fewer shifts."); // (thrown: nothing is used up)
    return { said: `${got.paid + got.owed} SGC, the CEO's salary for today! 👑${got.owed ? ' The bank will pay it a little later.' : ''}` };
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

/** Everything her page shows. INSIDE db.tx() (whereAt). */
function view(uid) {
  uid = String(uid);
  const me = load(uid), { city, place } = whereAt(uid), office = place === HOME, at = jobAt(me, city), boss = seatOf(uid) === city, raise = times(uid, me, city);
  const next = RANKS[at.rank + 1], needs = wants(me, city), chair = office ? chairOf(city) : null, can = office ? chance(uid, me, city) : null;
  return {
    coins: sgc.balance(uid), stats: Object.fromEntries(STATS.map((s) => [s, me[s]])), shifts: at.shifts, left: Math.max(0, RULES.shifts_day - me.today),
    city, company: COMPANY[city], rank: { n: at.rank, name: boss ? CEO.name : RANKS[at.rank].name, times: raise, boss },
    next: next && !boss ? { name: next.name, times: next.times, needs, ok: needs.every((w) => w.ok), here: office } : null,
    place,
    jobs: Object.entries(RULES.jobs).filter(([, j]) => j.place === place).map(([id, j]) => ({ id, name: j.name, trains: j.trains, most: wage(j, raise, 1), open: at.rank >= j.rank, from: RANKS[j.rank].name })),
    chair: office ? { ceo: chair && { name: users.displayName(chair.uid), stars: week(chair.uid, city) }, mine: boss, stars: week(uid, city), days: CEO.days, times: CEO.times, ask: at.rank === RANKS.length - 1 && !boss, ok: can.ok, why: can.why, salary: boss ? salary(uid, city) : null } : null,
    bosses: office ? cities.IDS.map((id) => { const c = chairOf(id); return { city: cities.name(id), name: c ? users.displayName(c.uid) : null }; }) : [], // who runs the six cities
    shift: me.shift && { id: me.shift.id, job: me.shift.job, seed: me.shift.seed },
  };
}

/** An officer found goods on her: her record isn't clean for a while. INSIDE db.tx() (streets.js caught). */
function caught(uid) {
  const me = load(String(uid));
  me.caught = nowMs();
  save(String(uid), me);
}

module.exports = { GAME, RULES, STATS, RANKS, CEO, COMPANY, ACTS: Object.keys(ACTS), createTables, load, save, jobAt, wage, wants, week, chairOf, seatOf, act, view, caught };
