'use strict';

/**
 * The police of the six cities (Sad Girl Streets, SLB-17): two officers in each. They stroll along the streets, tile by tile, as slowly as the townsfolk
 * (Doll, 2027-01-01: "regular lumi speed unless they smell the stuff on you"), and only hurry to chase a Lumi who carries goods (streets.wanted). A chasing officer is slower than she is, so a clear road or any
 * door shakes them off. Whoever is reached is in a fight (arrest.js), and can also bribe, drop it all, or run (streets.js, face).
 *
 * All in memory, and the clock only does something while somebody is outside. Pages hear every step on the town's event
 * channel as 'police': {city, officers: [{id, name, x, y, chasing: uid | null}]}.
 */

const { tx } = require('../db');
const { logger } = require('../../logger');
const events = require('../events');
const { CHANNEL } = require('../town/lumitown');
const streets = require('./streets');
const cities = require('./cities');
const C = require('../../../public/lumi/lumi-pet/city-map.js');

const P = streets.RULES.police;
const far = (a, b) => Math.max(Math.abs(a.c - b.c), Math.abs(a.r - b.r));           // tiles between two, diagonals count one

class Police {
  constructor(city, { rand = Math.random } = {}) {
    this.city = city; this.rand = rand; this.turn = 0; this.said = '';             // said: what the pages heard last
    this.officers = cities.LAYOUTS[city].officers.map((name, id) => ({ id, name, c: null, r: null, way: [], chasing: null, since: 0 }));
  }

  /** A walkable tile somewhere on the streets. */
  _somewhere(map) {
    for (;;) {                                                                      // most of the avenue is walkable: a few tries at most
      const c = map.x0 + Math.floor(this.rand() * (map.x1 - map.x0)), r = 3 + Math.floor(this.rand() * (map.rows - 5));
      if (C.walkable(map, c, r)) return { c, r };
    }
  }

  /** One step along the shortest way to a tile. */
  _toward(map, o, goal) {
    const next = C.path(map, C.middle(map, o.c, o.r), C.middle(map, goal.c, goal.r))[0];
    if (next) Object.assign(o, C.tileOf(map, next.x, next.y));
  }

  /** One turn: every officer thinks and maybe takes a step. Returns what happened, for the tests. */
  tick() {
    const people = streets.outside(this.city), map = cities.map(this.city), happened = [];
    if (!people.length && !this.officers.some((o) => o.chasing)) return happened;   // an empty city sleeps
    this.turn += 1;
    for (const o of this.officers) {
      if (o.c === null || !C.walkable(map, o.c, o.r)) Object.assign(o, this._somewhere(map));
      if (o.chasing) {
        const uid = o.chasing, her = people.find((p) => p.uid === uid), tired = (this.turn - o.since) * P.step > P.tires * 1000;
        if (!her || tired || far(o, her) > P.loses || !streets.wanted(uid)) {       // gone inside, away, or nothing in the coat any more
          o.chasing = null; o.way = [];
          if (!her && !streets.whereIs(uid)) { tx(() => streets.vanished(uid)); happened.push(['vanished', uid]); } else happened.push(['lost', uid]);
          continue;
        }
        if (far(o, her) > 1) this._toward(map, o, her);
        if (far(o, her) <= 1 && tx(() => streets.caught(uid, o.name))) { happened.push(['caught', uid]); o.chasing = null; }
        continue;
      }
      const taken = this.officers.map((x) => x.chasing);                            // one officer for one Lumi: that is enough
      const her = people.filter((p) => far(o, p) <= P.sees && !taken.includes(p.uid)).sort((a, b) => far(o, a) - far(o, b)).find((p) => streets.wanted(p.uid));
      if (her) { o.chasing = her.uid; o.since = this.turn; o.way = []; happened.push(['chase', her.uid]); continue; }
      if (this.turn % P.stroll) continue;                                           // strolling: a tile every `stroll` turns, about the townsfolk's 35 units a second
      if (!o.way.length) o.way = C.path(map, C.middle(map, o.c, o.r), C.middle(map, ...Object.values(this._somewhere(map))));
      const next = o.way.shift();
      if (next) Object.assign(o, C.tileOf(map, next.x, next.y));
    }
    const list = this.list(), sig = JSON.stringify(list);
    if (sig !== this.said) { this.said = sig; events.publish(CHANNEL, 'police', { kind: 'police', city: this.city, officers: list }); }
    for (const [what, uid] of happened) events.publish(CHANNEL, 'street', { kind: 'street', uid, what }); // only she hears this one
    return happened;
  }

  /** Where they are, for a page. */
  list() {
    const map = cities.map(this.city);
    return this.officers.filter((o) => o.c !== null).map((o) => ({ id: o.id, name: o.name, ...C.middle(map, o.c, o.r), chasing: o.chasing }));
  }
}

const STATIONS = Object.fromEntries(cities.IDS.map((id) => [id, new Police(id)]));  // city id -> its officers
let timer = null;

/** Every city's officers think at the same beat; a city without anybody outside costs next to nothing. */
function start() {
  if (timer) return;
  timer = setInterval(() => {
    for (const id of cities.IDS) {
      try { STATIONS[id].tick(); } catch (error) { logger.error(`Police of ${id}: ${error.stack || error.message}`); } // a bug here must never stop the bot
    }
  }, P.step);
  timer.unref();                                                                    // never keeps the process alive
}

function stop() { clearInterval(timer); timer = null; }

module.exports = { Police, STATIONS, start, stop };
