'use strict';

/**
 * Lumi-Dungeons MUD: the saved trips (table lumi_mud_trips), and the one question every other Lumi game asks:
 * "is her Lumi out in the BBS dungeon right now?" (onTrip). It is a file of its own, without the game engine, so
 * pet/lumipet.js and party/lumiparty.js can ask it without loading the MUD (and without a circle of requires).
 *
 * A trip = { id, env, depth, hp, mp, satchel: { coins, potions, trophies, mods }, away }.
 *   coins    NATIVE coins, like every satchel; they become SGC only when she walks home (world.js, bringHome)
 *   away     when her player's line dropped (ms), or 0 while they are here
 * Floors and fights are NOT saved: after a restart she stands at the entrance of a new floor, satchel in paw.
 */

const { getDb, nowMs, parseJson } = require('../db');                              // the economy DB (same file as pets and coins)

const AWAY_MS = 2 * 3_600_000;                                                     // a trip nobody came back to in this long is given up (like a party: IDLE_MS)

/** Make the table (safe to run at every start). schema.js calls this from createLumiSchema. */
function createTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lumi_mud_trips (
      user_id    TEXT PRIMARY KEY,                       -- one BBS trip per player
      state      TEXT NOT NULL,                          -- JSON, owned by src/lumi/mud
      updated_at INTEGER NOT NULL                        -- ms of the last change
    )`);
}

/** This player's trip, or null. A trip that was left alone for AWAY_MS counts as over, even before the sweep removes it. */
function get(uid, now = nowMs()) {
  const row = getDb().prepare('SELECT state FROM lumi_mud_trips WHERE user_id = ?').get(String(uid)); // her row
  const trip = row ? parseJson(row.state) : null;                                  // broken JSON: as if none
  return trip && !(trip.away && now - trip.away > AWAY_MS) ? trip : null;          // still out?
}

/** Write a trip. Call inside db.tx() together with the pet it belongs to. */
function put(uid, trip, now = nowMs()) {
  getDb().prepare(`
    INSERT INTO lumi_mud_trips (user_id, state, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at
  `).run(String(uid), JSON.stringify(trip), now);                                  // one JSON document
}

/** The trip is over (home, beaten or given up). */
function drop(uid) {
  getDb().prepare('DELETE FROM lumi_mud_trips WHERE user_id = ?').run(String(uid)); // gone
}

/** Is this player's Lumi out in the BBS dungeon? The website, Discord and parties ask this before they use her. */
function onTrip(uid, now = nowMs()) {
  return get(uid, now) !== null;                                                   // a live trip
}

/** After a restart every line is cut: trips that still say "here" start their two hours now. */
function allAway(now = nowMs()) {
  for (const { user_id: uid, state } of getDb().prepare('SELECT user_id, state FROM lumi_mud_trips').all()) { // everybody out
    const trip = parseJson(state);                                                 // their trip
    if (!trip) drop(uid);                                                          // unreadable: nothing to come back to
    else if (!trip.away) put(uid, { ...trip, away: now }, now);                    // the clock starts
  }
}

/** Every trip that was left alone for too long: [{ uid, trip }]. world.js takes those Lumis home without their satchel. */
function forgotten(now = nowMs()) {
  return getDb().prepare('SELECT user_id, state FROM lumi_mud_trips').all()        // everybody out
    .map((row) => ({ uid: row.user_id, trip: parseJson(row.state) }))              // parsed
    .filter(({ trip }) => !trip || (trip.away && now - trip.away > AWAY_MS));      // too long ago
}

module.exports = { AWAY_MS, createTable, get, put, drop, onTrip, allAway, forgotten };
