'use strict';

/**
 * The six cities of Sad Girl Streets (SLB-17): Lumi City itself (lumicity.js, data/city.json) and five smaller ones
 * (data/cities.json). Each small one is one piece of map, and at its right-hand end a street of
 * plots for houses that grows a block when it is full, exactly like Lumi City's towns (lumicity.js, LAND). city-map.js builds them all.
 * The data is checked when the server starts: a bad edit stops it with words that say what is wrong.
 */

const lumicity = require('./lumicity');
const C = require('../../../public/lumi/lumi-pet/city-map.js');                     // the map: pure, shared with the page
const { cities: SMALL_RAW } = require('../data/cities.json');

const HOME = 'lumi';                                                                // Lumi City's id: where everyone lives
const KINDS = ['atm', 'dealer', 'shark', 'jobs', 'train', 'work'];                         // what can stand on a street

/** A small city's data, with everything that is the same in all of them filled in. */
function complete(raw) {
  const L = lumicity.CITY;
  return { ...raw, tile: L.tile, rows: L.rows, avenue: L.avenue, walk: L.walk, block: 'T~w', template: L.template, start_blocks: 1, // the same tiles, main street and blocks of houses
    towns: { [raw.id]: { name: raw.name, lanes: raw.land.lanes } } };
}

/** Every street spot and every door must stand on the street and be reachable from the station. Throws with words. */
function check(layout, map) {
  const bad = (words) => { throw new Error(`${layout.name || layout.id}: ${words}`); };
  const { rows } = layout.downtown || {};
  if (layout.small && (!Array.isArray(rows) || rows.length !== layout.rows || rows.some((r) => r.length !== rows[0].length))) bad('its map needs 17 rows of the same length.');
  const station = map.spots.find((s) => s.kind === 'train') || bad('it needs a station.'), ids = new Set();
  for (const s of map.spots) {
    const t = C.tileOf(map, s.x, s.y);
    if (!KINDS.includes(s.kind) || !/^[a-z][a-z0-9-]{1,23}$/u.test(s.id) || ids.has(s.id)) bad(`the spot "${s.id}" needs a kind and an id of its own.`);
    ids.add(s.id);
    if (!C.walkable(map, t.c, t.r)) bad(`nobody can stand at "${s.id}".`);
  }
  for (const s of [...map.spots, ...[...map.places, ...map.lots].map((p) => ({ id: p.id, ...p.door }))]) {
    if (s !== station && !C.path(map, station, s).length && JSON.stringify(C.snap(map, s)) !== JSON.stringify(C.snap(map, station))) bad(`nobody can walk to "${s.id}".`);
    const at = C.snap(map, s), t = C.tileOf(map, s.x, s.y), on = C.tileOf(map, at.x, at.y);
    if (Math.abs(on.c - t.c) > 1 || on.r !== t.r) bad(`the door of "${s.id}" isn't on a street.`);
  }
  return layout;
}

const SMALL = SMALL_RAW.map(complete);
const LAYOUTS = { [HOME]: { ...lumicity.CITY, name: 'Lumi City' }, ...Object.fromEntries(SMALL.map((c) => [c.id, c])) }; // id -> layout
const IDS = Object.keys(LAYOUTS);

const built = new Map();                                                            // id -> [towns key, map]
/** A city's map as it is now (it grows with its houses). */
function map(id) {
  const towns = lumicity._blocks(), key = JSON.stringify(towns), kept = built.get(id);
  if (kept && kept[0] === key) return kept[1];
  const made = C.build(LAYOUTS[id], towns);
  built.set(id, [key, made]);
  return made;
}

for (const c of SMALL) check(c, map(c.id));                                         // at start
const spotIds = IDS.flatMap((id) => (LAYOUTS[id].spots || []).map((s) => s.id));
if (new Set(spotIds).size !== spotIds.length) throw new Error('Two street spots in the six cities share an id.');

/** Every dealer in every city: [{id, name, city}]. */
const DEALERS = IDS.flatMap((city) => LAYOUTS[city].spots.filter((s) => s.kind === 'dealer').map((s) => ({ id: s.id, name: s.name, city })));

module.exports = { HOME, IDS, LAYOUTS, SMALL, DEALERS, map, check, name: (id) => LAYOUTS[id].name };
