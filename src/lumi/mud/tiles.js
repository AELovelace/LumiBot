'use strict';

/**
 * Lumi-Dungeons MUD: the floor seen from above, as characters.
 * The website's generator says which rooms there are and where their doors lead ("x,y" -> exits). Here each room gets a
 * cell of CELL_W x CELL_H tiles, with a room of its own size in it. All corridors run along the middle of a cell, so
 * walking straight on always leads through a door. Everything in a cell belongs to its room: which room somebody is in
 * follows from the tile they stand on. Nothing here changes the game.
 *
 *   #  wall    .  floor (and the place's own ornaments)    +  locked door    $  something to take    %  a key
 *   ?  a little game    >  stairs down    <  the way home    A-Z  a creature    @  Lumis
 *   c  coins    &  a pouch    u  a pot    ^  a trap    f  a spring    m  a golden moth    !  somebody with a choice (extras.js)
 */

const D = require('../dungeon/lumidungeon');                                       // the grid and its ways

const CELL_W = 15; const CELL_H = 6;                                               // tiles in a cell
const MID_X = 7; const MID_Y = 3;                                                  // its middle: where the corridors run
const STEP = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };                     // one step each way
const ORNAMENTS = {                                                                // what lies about on the floor of each place
  'moonlit-shrine': ',"', 'crystal-cavern': '*,', 'mushroom-hollow': '"t', 'cloud-library': '=,', 'sunken-temple': '~~', 'clockwork-tower': 'o:', 'candy-catacombs': 'o*', 'toy-attic': '=:',
  'starship-wreck': ':=', 'neon-arcade': ':*', 'data-vault': '01', 'rooftop-garden': '"t',
};

/** The tavern: words are signs; walking against one does what TAVERN_DOES says. */
const TAVERN = [
  '#######################################',
  '#.SHOP.......ATM..^^^..LOCKER..SKILLS.#',
  '#.====.......===..^^^..======..======.#',
  '#.....................................#',
  '#....oTo......................oTo.....#',
  '#.....................................#',
  '#....oTo......................oTo.....#',
  '#.....................................#',
  '###############DOOR#CITY###############',
];
const TAVERN_START = [19, 6];                                                      // just inside, between the two doors
/** What walking against this tile of the tavern does: a command, or '' for a wall. */
function tavernDoes(x, y) {
  if (y <= 2 && x >= 2 && x <= 5) return 'shop';                                   // the counter
  if (y <= 2 && x >= 13 && x <= 15) return 'atm';                                  // her satchel and the bank
  if (y <= 2 && x >= 23 && x <= 28) return 'locker';                               // a few things can stay here
  if (y <= 2 && x >= 31 && x <= 36) return 'skills';                               // the trainer's corner
  if (y === 8 && x >= 15 && x <= 18) return 'go';                                  // the two doors at the bottom: off to adventure
  if (y === 8 && x >= 20 && x <= 23) return 'city';                                // and back out to Lumi City
  if (y <= 2 && x >= 18 && x <= 20) return 'fire';                                 // warm
  return '';
}

const cellOf = (x, y) => `${Math.floor(x / CELL_W)},${Math.floor(y / CELL_H)}`;    // the room a tile belongs to
const middle = (k) => { const [x, y] = k.split(',').map(Number); return [x * CELL_W + MID_X, y * CELL_H + MID_Y]; }; // the middle of a room: always floor
/** The last tile of a room before the door on this side. */
function doorstep(k, way) {
  const [x, y] = middle(k);
  return way === 'n' ? [x, y - MID_Y] : way === 's' ? [x, y - MID_Y + CELL_H - 1] : way === 'w' ? [x - MID_X, y] : [x - MID_X + CELL_W - 1, y]; // the edge of its cell
}

/** Lays a floor out: { w, h, grid (rows of characters), spot: room -> [x, y] where its thing lies, free: room -> tiles for extras.js, off the straight ways }. */
function build(rooms, env, rng) {
  const w = D.GRID_W * CELL_W; const h = D.GRID_H * CELL_H;                        // the whole floor
  const grid = Array.from({ length: h }, () => Array(w).fill(' '));                // nothing yet
  const spot = {}; const free = {};                                                // where things lie, and where more may lie
  const marks = ORNAMENTS[env] || ',,';
  for (const [k, room] of Object.entries(rooms)) {
    const [mx, my] = middle(k); const left = mx - 3 - rng.randrange(3); const right = mx + 3 + rng.randrange(3); const top = my - 1 - rng.randrange(2); const low = my + 1; // its own size
    const inside = [];                                                             // tiles off the straight ways
    for (let y = top; y <= low; y += 1) for (let x = left; x <= right; x += 1) { grid[y][x] = rng.randrange(14) ? '.' : marks[rng.randrange(marks.length)]; if (x !== mx && y !== my) inside.push([x, y]); } // the floor
    for (const way of room.exits) { const [ex, ey] = doorstep(k, way); for (let x = mx, y = my; ; x += STEP[way][0], y += STEP[way][1]) { if (grid[y][x] === ' ') grid[y][x] = '.'; if (x === ex && y === ey) break; } } // its corridors
    spot[k] = inside[rng.randrange(inside.length)];                                // its thing, never in the way
    free[k] = inside.filter((t) => t !== spot[k]);                                 // the rest
  }
  const floor = grid.map((row) => row.map((c) => c !== ' '));                      // where one can walk
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (floor[y][x]) continue;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (floor[y + dy] && floor[y + dy][x + dx]) grid[y][x] = '#'; // walls around everything
  }
  return { w, h, grid, spot, free };
}
const walkable = (map, x, y) => Boolean(map.grid[y] && map.grid[y][x] && map.grid[y][x] !== '#' && map.grid[y][x] !== ' '); // floor?

/** One step of a creature towards somebody, within its own room. */
function chase(map, k, [x, y], [tx, ty]) {
  const across = [Math.sign(tx - x), 0]; const down = [0, Math.sign(ty - y)];      // the two ways nearer
  for (const [dx, dy] of Math.abs(tx - x) >= Math.abs(ty - y) ? [across, down] : [down, across]) { // the longer one first
    if ((dx || dy) && walkable(map, x + dx, y + dy) && cellOf(x + dx, y + dy) === k) return [x + dx, y + dy];
  }
  return [x, y];                                                                   // stuck: it stays
}

/**
 * Cuts the player's window out of a drawing of w x h tiles. cam = where the window stood ({ x, y } or null): it stays
 * until they come near its edge, then it jumps, because old terminals are slow at scrolling.
 */
function frame(at, w, h, size, [x, y], cam) {
  const along = (me, all, wide, was, near) => {
    if (all <= wide) return -Math.floor((wide - all) / 2);                         // it all fits: in the middle
    if (was !== null && me - was >= near && was + wide - 1 - me >= near) return was; // still well inside
    return Math.max(0, Math.min(all - wide, me - Math.floor(wide / 2)));           // jump: them in the middle
  };
  const to = { x: along(x, w, size.w, cam && cam.x, Math.floor(size.w / 6)), y: along(y, h, size.h, cam && cam.y, 2) };
  const rows = Array.from({ length: size.h }, (_, j) => Array.from({ length: size.w }, (__, i) => at(to.x + i, to.y + j) || ' ').join('').trimEnd());
  return { rows, me: [x - to.x, y - to.y], cam: to };
}

module.exports = { CELL_W, CELL_H, STEP, TAVERN, TAVERN_START, tavernDoes, cellOf, middle, doorstep, build, walkable, chase, frame };
