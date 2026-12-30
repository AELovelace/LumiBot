'use strict';

/**
 * Lumi-Dungeons MUD: words and little pictures. Nothing here changes the game.
 * Old terminals only know plain ASCII, so everything that goes out to the BBS passes ascii() first.
 */

const D = require('../dungeon/lumidungeon');                                       // floors, runes, Sokoban

const SWAPS = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '×': 'x', '·': '-', '•': '*' }; // typographic -> plain
const WAY_WORDS = { n: 'north', e: 'east', s: 'south', w: 'west' };                // the four ways

/** Plain ASCII, one line, at most `max` characters: accents lose their marks, emoji and control characters vanish. */
function ascii(text, max = 400) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/[’‘“”–—…×·•]/gu, (ch) => SWAPS[ch])                                  // quotes and dashes
    .normalize('NFKD').replace(/[^\x20-\x7e]/gu, '')                               // letters without marks; the rest goes
    .replace(/ {2,}/gu, ' ').trim().slice(0, max);                                 // tidy
}

/** "a, b and c" */
function list(words) {
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] || ''; // joined
}

/** A bar of ten: [######....] */
function bar(value, full) {
  const n = value <= 0 ? 0 : Math.max(1, Math.round((10 * value) / Math.max(1, full))); // at least one while she stands
  return `[${'#'.repeat(Math.min(10, n))}${'.'.repeat(Math.max(0, 10 - n))}]`;     // drawn
}

/**
 * The map of a floor as this player knows it, as lines. seen: Set of "x,y"; at: where she stands; people: "x,y" -> how many others.
 *   @ her   ! creature   $ something to take   ? a game   # vault   > stairs   < the way in   . nothing left   ~ not seen yet
 */
function map(rooms, seen, at, left, people = {}) {
  const known = {};                                                                // "x,y" -> sign
  for (const k of seen) {
    const room = rooms[k];                                                         // a room she stood in
    if (!room) continue;                                                           // of another floor
    known[k] = k === at ? '@' : people[k] ? '&' : room.kind === 'start' ? '<' : room.kind === 'stairs' ? '>' : !left(k) ? '.' : { enemy: '!', game: '?', vault: '#' }[room.kind] || '$'; // its sign
    for (const way of room.exits) { const next = D._step(k, way); if (!known[next] && !seen.has(next)) known[next] = '~'; } // doors she hasn't tried
  }
  const lines = [];                                                                // the drawing
  for (let y = 0; y < D.GRID_H; y += 1) {
    let row = '';                                                                  // rooms and the doors between them
    let under = '';                                                                // doors to the south
    for (let x = 0; x < D.GRID_W; x += 1) {
      const k = `${x},${y}`;                                                       // this square
      const door = (way) => { const next = D._step(k, way); return (seen.has(k) && rooms[k].exits.includes(way)) || (seen.has(next) && rooms[next].exits.includes(D.BACK[way])); }; // a door she knows of
      row += (known[k] ? `[${known[k]}]` : '   ') + (door('e') ? '--' : '  ');     // the room, the door east
      under += door('s') ? ' |   ' : '     ';                                      // the door south
    }
    if (row.trim()) lines.push(row.trimEnd());                                     // only rows with something
    if (under.trim()) lines.push(under.trimEnd());                                 // and their doors
  }
  return lines;                                                                    // ready
}

/** A crate puzzle after `moves`: { rows, solved } or null when a move is impossible. # wall, o crate, x mark, O crate on its mark, @ her */
function crates(level, moves) {
  const [walls, goals, boxes, start] = D.sokobanParse(level);                      // the level
  const held = new Set(boxes);                                                     // crates as they move
  let [x, y] = start;                                                              // where she is
  const step = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] };                   // each move
  for (const move of moves) {
    const [dx, dy] = step[move];                                                   // the step
    const to = `${x + dx},${y + dy}`;                                              // where she'd go
    if (walls.has(to)) return null;                                                // a wall
    if (held.has(to)) {
      const beyond = `${x + 2 * dx},${y + 2 * dy}`;                                // where the crate would go
      if (walls.has(beyond) || held.has(beyond)) return null;                      // stuck
      held.delete(to); held.add(beyond);                                           // pushed
    }
    x += dx; y += dy;                                                              // she follows
  }
  const wide = Math.max(...level.map((row) => row.length));                        // how wide
  const rows = level.map((_, j) => Array.from({ length: wide }, (__, i) => {
    const k = `${i},${j}`;                                                         // this square
    if (i === x && j === y) return '@';                                            // her
    if (held.has(k)) return goals.has(k) ? 'O' : 'o';                              // a crate
    return walls.has(k) ? '#' : goals.has(k) ? 'x' : ' ';                          // wall, mark or floor
  }).join(''));
  return { rows, solved: [...held].every((k) => goals.has(k)) };                   // and is it done?
}

/** The lamps: a number for each, * = lit. */
function lamps(board, size) {
  const out = [];                                                                  // rows
  for (let r = 0; r < size; r += 1) out.push(board.slice(r * size, (r + 1) * size).map((lit, c) => `${String(r * size + c + 1).padStart(3)}${lit ? '*' : '-'}`).join(' ')); // " 1* 2-"
  return out;                                                                      // ready
}

module.exports = { ascii, list, bar, map, crates, lamps, WAY_WORDS };
