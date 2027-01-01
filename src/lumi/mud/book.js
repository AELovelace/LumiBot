'use strict';

/**
 * The Lumi book: skills, stats, moves and mods of a player's Lumi, on pages that cover the map. For players with a map only;
 * the others keep the lists in words (desk.js). The arrows move, Enter chooses, "book next" turns the page.
 * It only draws and points: whatever changes the Lumi goes through the commands of desk.js, with the same rules and prices.
 *
 * p.book = { page, top (the cursor is on the names of the pages), tree, at (skill id), row (line of the other pages; under the
 *            stats a line of buttons), col (which button), add (stat points being tried out) }
 * Questions, and what else a skill offers, are windows over the page (menu.js).
 * A drawing has two layers: rows (characters) and ink (one letter for each character, the BBS picks the colours):
 *   n text  d quiet  t headline  s the line she's on  g learned/ready  y can be learned  k locked  r warning
 *   l lines, L lines of a learned skill: | and -, and corners as on a number pad (7 8 9 / 4 5 6 / 1 2 3)
 *   B bar  P points being tried out  b empty bar
 */

const B = require('../dungeon/lumibattle');                                        // the rules
const text = require('./text');                                                    // plain ASCII
const { price } = require('./desk');                                               // SGC

const PAGES = [['skills', 'Skills'], ['stats', 'Stats'], ['moves', 'Moves'], ['mods', 'Mods']];
const TREES = B.CATALOG.trees;
const WIDE = 70;                                                                   // from here on details stand beside the list
const BONUS = { ...B.STAT_NAMES, crit: 'Critical hits', dodge: 'Dodging', coins: 'Coins found' }; // names of the percentages
const EFFECT = { pierce: 'Breaks through armor', first: 'Strikes first', poison: 'Can poison', crit: 'Often a critical hit', stun: 'Can stun', burn: 'Can burn' };
const CORNERS = { 5: '|', 1: '|', 4: '|', 10: '-', 2: '-', 8: '-', 6: '7', 12: '9', 3: '1', 9: '3', 7: '4', 13: '6', 14: '8', 11: '2', 15: '5' }; // ways out of a tile (n 1, e 2, s 4, w 8) -> its sign
const bonusWords = (bonus) => Object.entries(bonus || {}).map(([k, v]) => `${BONUS[k] || k} +${v}%`).join(', ');

const treeOf = (p) => TREES.find((t) => t.id === p.book.tree);                     // the open tree
const nodeOf = (p) => treeOf(p).nodes.find((n) => n.id === p.book.at);             // the skill she's on
const missing = (pet, node) => node.needs.filter((id) => !pet.skills.includes(id)); // what has to come first
const cost = (node) => B.NODE_COSTS[treeOfNode(node).nodes.indexOf(node)];         // in skill points
const treeOfNode = (node) => TREES.find((t) => t.nodes.includes(node));
const tried = (p) => Object.values(p.book.add).reduce((a, b) => a + b, 0);         // points being tried out
/** Where the cursor starts in a tree: the first skill she could learn, else the first one. */
const firstIn = (tree, pet) => (tree.nodes.find((n) => !pet.skills.includes(n.id) && !missing(pet, n).length) || tree.nodes[0]).id;

/** Opens the book on a page (and a tree). */
function open(world, p, page, tree = null) {
  const pet = world.peek(p); const old = p.book;
  const t = tree || (old && treeOf(p)) || TREES.reduce((best, x) => (x.nodes.filter((n) => pet.skills.includes(n.id)).length > best.nodes.filter((n) => pet.skills.includes(n.id)).length ? x : best)); // the one she knows best
  p.book = { page, tree: t.id, at: old && old.tree === t.id ? old.at : firstIn(t, pet), row: 0, col: 0, top: false, add: old ? old.add : {} };
}
/** Closes it. Points that were only tried out aren't placed. */
function close(world, p) {
  if (p.book && tried(p)) world.tell(p, 'help', 'The points you tried out are not placed.');
  p.book = null;
}

/** What the lines of the pages Moves and Mods are about. */
function items(world, p) {
  const pet = world.peek(p);
  if (p.book.page === 'moves') { const ready = B.readyMoves(pet); return B.knownMoves(pet).sort((a, b) => Number(a.magic) - Number(b.magic)).map((m) => ({ move: m, on: ready.includes(m.id), label: `[${ready.includes(m.id) ? 'x' : ' '}] ${m.name}${m.points ? ` (${m.points})` : ''}` })); } // attacks first, then magic; the number: its move points, none for the basic attack
  if (p.book.page !== 'mods') return [];
  const slots = B.MOD_SLOTS.map(([tek, opens], slot) => { const mod = B._MODS[pet.mods[slot]]; return { slot, tek, opens, mod, on: Boolean(mod), shut: pet.level < opens, label: `${slot + 1} ${tek.padEnd(8)} ${pet.level < opens ? `level ${opens}` : mod ? mod.name : '-'}` }; }); // the five
  return [...slots, ...pet.mods_owned.filter((id) => B._MODS[id] && !pet.mods.includes(id)).map((id) => ({ mod: B._MODS[id], label: `  ${B._MODS[id].name}` }))]; // and the drawer
}

/** The arrows. */
function steps(world, p, ways) {
  const { book } = p; const pet = world.peek(p);
  for (const way of ways) {
    if (book.top) { if (way === 's') book.top = false; else if (way !== 'n') turnPage(p, way === 'w' ? -1 : 1); continue; } // on the names of the pages
    if (way === 'n' && (book.page === 'skills' ? nodeOf(p).at[1] === Math.min(...treeOf(p).nodes.map((n) => n.at[1])) : book.row === 0)) { book.top = true; continue; } // up there
    if (book.page === 'skills') {
      const tree = treeOf(p); const [x, y] = nodeOf(p).at;
      if (way === 'n' || way === 's') {                                            // the nearest skill of the next row
        const d = way === 'n' ? -1 : 1; const next = tree.nodes.filter((n) => (n.at[1] - y) * d > 0).sort((a, b) => (a.at[1] - b.at[1]) * d || Math.abs(a.at[0] - x) - Math.abs(b.at[0] - x))[0];
        if (next) book.at = next.id;
      } else {
        const d = way === 'w' ? -1 : 1; const next = tree.nodes.filter((n) => n.at[1] === y && (n.at[0] - x) * d > 0).sort((a, b) => (a.at[0] - b.at[0]) * d)[0];
        if (next) book.at = next.id; else turnTree(world, p, d);                   // over the edge: the next tree
      }
    } else if (book.page === 'stats') {
      const stat = B.STAT_KEYS[book.row]; const now = book.add[stat] || 0; const last = buttons(p, pet).length - 1;
      if (way === 'n' || way === 's') { book.row = Math.max(0, Math.min(B.STAT_KEYS.length, book.row + (way === 'n' ? -1 : 1))); book.col = 0; }
      else if (!stat) book.col = Math.max(0, Math.min(last, book.col + (way === 'w' ? -1 : 1))); // the buttons
      else if (way === 'w') book.add[stat] = Math.max(0, now - 1);                 // only what is tried out can be taken off again
      else if (tried(p) < B.statPointsLeft(pet) && (pet.stat_points[stat] || 0) + now < B.statCap(pet)) book.add[stat] = now + 1;
    } else if (way === 'n' || way === 's') book.row = Math.max(0, Math.min(items(world, p).length - 1, book.row + (way === 'n' ? -1 : 1)));
  }
}
/** The buttons under the stats: [what "book ..." calls it, its words, what it does]. */
function buttons(p, pet) {
  return [...(B.statPointsLeft(pet) ? [['place', 'Place for me', 'Spends all waiting points at once']] : []), ['auto', `Auto: ${pet.auto_stats ? 'on' : 'off'}`, 'On: new points place themselves'],
    ...(p.uid && !p.trip && Object.values(pet.stat_points).some(Boolean) ? [['reset', 'Take all back', 'Every point comes back']] : [])]; // costs coins, so only at home
}
const button = (p, pet) => { const all = buttons(p, pet); return all[Math.min(p.book.col, all.length - 1)]; }; // the one she's on
function turnPage(p, d) { const i = PAGES.findIndex(([id]) => id === p.book.page); [p.book.page] = PAGES[(i + d + PAGES.length) % PAGES.length]; p.book.row = 0; p.book.col = 0; }
function turnTree(world, p, d) { const i = TREES.indexOf(treeOf(p)); const t = TREES[(i + d + TREES.length) % TREES.length]; p.book.tree = t.id; p.book.at = firstIn(t, world.peek(p)); }

/** Enter. run(command, rest) = as if it was typed. */
function use(world, p, run) {
  const { book } = p; const pet = world.peek(p);
  if (book.top) { book.top = false; return; }                                      // onto the page
  if (book.page === 'skills') {
    const node = nodeOf(p); const gap = missing(pet, node);
    if (pet.skills.includes(node.id)) { world.window(p, 'known', node.name); return; } // hand them all back?
    if (gap.length) world.no(`${node.name} needs ${text.list(gap.map((id) => B._NODES[id].name))} first.`);
    if (cost(node) > B.points(pet)) world.no(`${node.name} costs ${cost(node)} skill points, she has ${B.points(pet)}. Each level brings one more.`);
    world.ask(p, { title: `Learn ${node.name}?`, about: `It costs ${cost(node)} of her ${B.points(pet)} skill point${B.points(pet) === 1 ? '' : 's'}.`, yes: 'Learn', no: 'Not yet', run: () => run('learn', node.id) }); // handing points back costs coins: ask first
  } else if (book.page === 'stats') {
    if (!B.STAT_KEYS[book.row]) { word(world, p, button(p, pet)[0], run); return; } // a button
    if (!tried(p)) world.no(B.statPointsLeft(pet) ? 'Right adds points to a stat, Enter keeps them.' : 'No stat points waiting. Each level brings more.');
    const add = book.add; book.add = {}; for (const [stat, n] of Object.entries(add)) if (n) run('raise', `${stat} ${n}`); // now they count
  } else {
    const it = items(world, p)[book.row];
    if (it.move) run('equip', it.move.id);                                         // along, or at home
    else if (it.slot === undefined) run('fit', it.mod.id);                         // out of the drawer
    else if (it.mod) run('unfit', it.mod.id);                                      // into it
    else world.no(it.shut ? `This slot opens at level ${it.opens}.` : 'Empty. Choose a mod from the drawer below; the Outfitters sell some.');
    book.row = Math.min(book.row, items(world, p).length - 1);                     // the list may be shorter now
  }
}

/** "book word": what Tab and the buttons do. */
function word(world, p, what, run) {
  const { book } = p;
  if (what === 'next') { turnPage(p, 1); return; }
  if (what === 'tree') { turnTree(world, p, 1); return; }
  if (what === 'place') { world.withPet(p, (pet) => B.progress(p.uid || p.key, pet, 'stats_auto', null, null, 0, world.now(), p.name)); book.add = {}; world.tell(p, 'good', 'All points are placed.'); return; } // once, the website's way
  if (what === 'auto') { book.add = {}; run('auto', ''); return; }
  if (what === 'reset') world.ask(p, { title: 'Take back every point?', about: world.peek(p).stat_reset_free ? 'It is free this once.' : `It costs ${price('reset', B.STAT_RESET_PRICE)} SGC.`, careful: true, run: () => { run('reset', 'yes'); if (p.book) p.book.add = {}; } }); // asks first; the command checks the rest
}

// ---------------------------------------------------------------------------------- drawing

/** An empty sheet. put(x, y, words, ink) writes on it; what doesn't fit is cut off. */
function sheet(w, h) {
  const rows = Array.from({ length: h }, () => Array(w).fill(' ')); const inks = Array.from({ length: h }, () => Array(w).fill(' '));
  const put = (x, y, words, ink) => { [...String(words).replace(/[^ -~]/gu, '?')].forEach((c, i) => { if (rows[y] && x + i >= 0 && x + i < w) { rows[y][x + i] = c; inks[y][x + i] = ink; } }); return x + words.length; };
  return { rows, inks, put };
}
const bar = (put, x, y, wide, max, held, add) => { const at = (n) => (max > 0 ? Math.min(wide, Math.ceil((wide * n) / max)) : 0); const a = at(held); const b = Math.max(at(held + add), Math.min(wide, a + (add ? 1 : 0))); put(x, y, '#'.repeat(a), 'B'); put(x + a, y, '#'.repeat(b - a), 'P'); put(x + b, y, '-'.repeat(wide - b), 'b'); };

/** A tree in an area of `wide` x `high` characters, from line y. */
function drawTree({ rows, inks, put }, tree, pet, at, y, wide, high) {
  const deep = Math.max(...tree.nodes.map((n) => n.at[1])) + 1; const gap = deep * 2 - 1 <= high ? 2 : 1; // lines between the skills, if there's room
  const mid = [Math.floor(wide / 6), Math.floor(wide / 2), wide - 1 - Math.floor(wide / 6)]; // the three columns
  if (gap === 2) {                                                                 // first the lines, then the names over them
    const net = {};                                                                // "x,y" -> [ways out, learned?]
    const mark = (x, yy, ways, lit) => { const k = `${x},${yy}`; const old = net[k] || [0, false]; net[k] = [old[0] | ways, old[1] || lit]; };
    for (const n of tree.nodes) for (const id of n.needs) {
      const from = B._NODES[id]; const a = mid[from.at[0]]; const b = mid[n.at[0]]; const last = n.at[1] * 2 - 1; const lit = pet.skills.includes(id);
      for (let yy = from.at[1] * 2 + 1; yy < last; yy += 1) mark(a, yy, 5, lit);   // straight down
      if (a === b) { mark(a, last, 5, lit); continue; }
      mark(a, last, 1 | (b > a ? 2 : 8), lit); mark(b, last, 4 | (b > a ? 8 : 2), lit); for (let x = Math.min(a, b) + 1; x < Math.max(a, b); x += 1) mark(x, last, 10, lit); // and across
    }
    for (const [k, [ways, lit]] of Object.entries(net)) { const [x, yy] = k.split(',').map(Number); rows[y + yy][x] = CORNERS[ways]; inks[y + yy][x] = lit ? 'L' : 'l'; }
  }
  for (let r = 0; r < deep; r += 1) {
    const line = tree.nodes.filter((n) => n.at[1] === r).sort((a, b) => a.at[0] - b.at[0]).map((n) => { const has = pet.skills.includes(n.id); const ready = !has && !missing(pet, n).length; const words = `${has ? '*' : ready ? 'o' : '.'} ${n.name}`; return { n, words, ink: has ? 'g' : ready ? 'y' : 'k', x: mid[n.at[0]] - Math.floor(words.length / 2) }; });
    let edge = 1; for (const o of line) { o.x = Math.max(o.x, edge); edge = o.x + o.words.length + 2; } // side by side from the left,
    edge = wide - 1; for (const o of [...line].reverse()) { o.x = Math.min(o.x, edge - o.words.length); edge = o.x - 1; } // and none over the right edge
    for (const o of line) { const on = o.n.id === at; const yy = y + r * gap; put(o.x, yy, o.words, on ? 's' : o.ink); if (on) { if (o.x > 0 && rows[yy][o.x - 1] === ' ') put(o.x - 1, yy, '>', 't'); if (rows[yy][o.x + o.words.length] === ' ') put(o.x + o.words.length, yy, '<', 't'); } }
  }
}
/** A move in words. */
function moveWords(m) {
  const out = [];
  if (m.power) out.push(`Power ${m.power}${m.hits > 1 ? `, ${m.hits} times` : ''}, ${m.accuracy}% to hit`);
  if (m.heal) out.push(`Heals ${m.heal}% of her health`);
  if (m.effect === 'ward') out.push(`Guards her for ${m.turns || 1} turns`); else if (EFFECT[m.effect]) out.push(EFFECT[m.effect]);
  out.push(`${m.magic ? 'Magic' : 'Claws'}${m.element && m.element !== 'none' ? `, ${m.element}` : ''}, ${m.mp ? `${m.mp} MP` : 'no MP'}`);
  return out;
}

/** Draws the open page: { t: 'view', land: 'book', rows, ink, me }. */
function view(world, p) {
  const { book } = p; const pet = world.peek(p); const { w, book: h } = p.view; const s = sheet(w, h); const { put } = s; const wide = w >= WIDE;
  const count = { skills: B.points(pet), stats: B.statPointsLeft(pet) };           // points that wait
  let x = 1; for (const [id, name] of PAGES) { const words = ` ${name}${count[id] > 0 ? ` ${count[id]}` : ''} `; x = put(x, 0, words, id === book.page ? (book.top ? 's' : 't') : count[id] > 0 ? 'y' : 'd') + (wide ? 2 : 1); } // the pages
  const about = [];                                                                // the details: [words, ink]
  let top = 2; const side = wide ? Math.floor(w * 0.6) : w; const below = wide ? 0 : h >= 16 ? 3 : 1; // where the details go

  if (book.page === 'skills') {
    const tree = treeOf(p); const node = nodeOf(p); const has = pet.skills.includes(node.id); const gap = missing(pet, node);
    if (wide) { let at = 1; for (const t of TREES) { const n = t.nodes.filter((o) => pet.skills.includes(o.id)).length; at = put(at, 1, ` ${t.name}${n ? ` ${n}/${t.nodes.length}` : ''} `, t === tree ? 't' : 'd') + 1; } top = h >= 15 ? 3 : 2; }
    else put(1, 1, `< ${tree.name} ${tree.nodes.filter((o) => pet.skills.includes(o.id)).length}/${tree.nodes.length} >`, 't');
    drawTree(s, tree, pet, book.top ? null : node.id, top, side, h - top - below);
    const state = has ? ['Learned', 'g'] : gap.length ? [`First: ${text.list(gap.map((id) => B._NODES[id].name))}`, 'r'] : cost(node) > count.skills ? [`Costs ${cost(node)} points, she has ${count.skills}`, 'r'] : [`Enter: learn it (${cost(node)} point${cost(node) > 1 ? 's' : ''})`, 'y'];
    const facts = node.kind === 'move' ? moveWords(node) : [bonusWords(node.bonus), 'Always works'];
    if (wide) about.push([node.name, 't'], [node.kind === 'move' ? 'A move' : 'A gift', 'd'], ['', 'n'], ...facts.map((f) => [f, 'n']), ['', 'n'], state);
    else about.push([node.name, 't', state], [facts.slice(0, 1).join(), 'n'], [facts.slice(1).join('. '), 'n']);
  } else if (book.page === 'stats') {
    const nowStats = B.stats(pet); const then = B.stats({ ...pet, stat_points: Object.fromEntries(B.STAT_KEYS.map((k) => [k, (pet.stat_points[k] || 0) + (book.add[k] || 0)])) }); const cap = B.statCap(pet);
    const need = B.levelThreshold(pet.level); const size = wide ? 20 : 8; let at = put(1, top, `Level ${pet.level}  `, 't');
    if (pet.level < B.MAX_LEVEL) { bar(put, at, top, size, need, pet.exp, 0); at = put(at + size + 1, top, `${pet.exp}/${need} EXP`, 'n'); } else at = put(at, top, 'the highest!', 'g');
    const past = `Won ${pet.wins || 0}, lost ${pet.losses || 0}. Element: ${B.GLOW_ELEMENT[pet.glow] || 'fire'}`; if (wide) put(at + 3, top, past, 'd'); else put(1, top + 1, past, 'd');
    const bag = [[pet.potions, 'Potion'], ...Object.entries(B.KIT).map(([id, k]) => [(pet.kit || {})[id] || 0, k.name])].filter(([n]) => n).map(([n, name]) => `${n} ${name}`).join(', '); // what she carries
    if (wide) put(1, top + 1, `Carries: ${bag || 'nothing'}`, 'd');
    top += 3; const barWide = wide ? 24 : 10;
    B.STAT_KEYS.forEach((k, i) => {
      const y = top + i; const on = i === book.row && !book.top; const held = pet.stat_points[k] || 0; const add = book.add[k] || 0;
      if (on) put(0, y, '>', 't'); put(1, y, ` ${B.STAT_NAMES[k].padEnd(8)}${String(nowStats[k]).padStart(4)} `, on ? 's' : 'n'); bar(put, 16, y, barWide, cap, held, add); // name, value, her points
      const end = put(17 + barWide, y, wide ? `${String(held).padStart(3)}/${cap}` : String(held).padStart(3), 'd'); if (add) put(end + 1, y, wide ? `+${add}   ${nowStats[k]} -> ${then[k]}` : `+${add} =${then[k]}`, 'y');
    });
    const left = count.stats - tried(p); top += B.STAT_KEYS.length; const down = !B.STAT_KEYS[book.row] && !book.top; if (h - top > 2) top += 1; // a line of air, if there's room
    let from = 1; for (const b of buttons(p, pet)) { const on = down && b[0] === button(p, pet)[0]; if (on) put(from - 1, top, '>', 't'); from = put(from, top, ` ${b[1]} `, on ? 's' : 'n') + 1; } // the buttons
    top += 1;
    const stat = book.top ? null : B.STAT_KEYS[book.row]; const full = left > 0 && stat && (pet.stat_points[stat] || 0) + (book.add[stat] || 0) >= cap; // points wait, but this stat can't take one
    const keep = tried(p) ? '. Enter: keep them' : ''; const each = B.statCap({ level: 2 }); // the room that every level brings
    const why = pet.level >= B.MAX_LEVEL ? 'Full: that is the most' : wide ? `Full for level ${pet.level}. Each level makes room for ${each} more` : keep ? `Full (${each} a level)` : `Full for level ${pet.level}. ${each} more each level`; // why Right does nothing
    const hint = down ? [button(p, pet)[2], 'y'] : full ? [why + keep, 'y'] : tried(p) ? [`${left} left. Enter: keep them`, 't'] : left ? [`${left} to place. Right adds, left takes off`, 'y'] : ['Every point is placed', 'd'];
    put(1, Math.min(top, h - 1), hint[0], hint[1]);
  } else {
    const list = items(world, p); const it = list[book.row]; const room = h - top - 1 - below - (wide ? 0 : 1);
    put(1, top - 1, book.page === 'moves' ? `Move points: ${B.movePointsUsed(pet)} of ${B.movePoints(pet)} used` : 'Five slots, and the drawer below', 'd');
    const from = Math.max(0, Math.min(list.length - room, book.row - Math.floor(room / 2))); // a long list moves along
    list.slice(from, from + room).forEach((o, i) => { const on = from + i === book.row && !book.top; put(1, top + i, ` ${o.label.padEnd(wide ? side - 6 : w - 4)}`.slice(0, wide ? side - 4 : w - 2), on ? 's' : o.on ? 'g' : o.shut ? 'k' : 'n'); if (on) put(0, top + i, '>', 't'); });
    if (from > 0) put(side - 2, top, '^', 't'); if (from + room < list.length) put(side - 2, top + room - 1, 'v', 't'); // more above, more below
    const free = B.movePoints(pet) - B.movePointsUsed(pet); // move points she has left
    const facts = it.move ? [...moveWords(it.move), ...(it.move.points ? [`Takes ${it.move.points} move point${it.move.points > 1 ? 's' : ''}`] : [])] : it.mod ? [bonusWords(it.mod.bonus), `A ${it.mod.tek} mod`] : [it.shut ? `Opens at level ${it.opens}` : `Empty: takes a ${it.tek} mod`];
    const state = it.move ? (it.move.id === B.BASIC ? ['Always with her', 'g'] : it.on ? ['Enter: leave it at home', 'y'] : it.move.points > free ? [`Needs ${it.move.points} move points, ${Math.max(0, free)} free`, 'r'] : ['Enter: take it along', 'y']) : it.slot === undefined ? ['Enter: put it in', 'y'] : it.mod ? ['Enter: take it out', 'y'] : ['', 'n'];
    const title = it.move ? it.move.name : it.mod ? it.mod.name : `Slot ${it.slot + 1}`;
    if (wide) about.push([title, 't'], ['', 'n'], ...facts.map((f) => [f, 'n']), ['', 'n'], state); else about.push([title, 't', state], [facts[0], 'n'], [facts.slice(1).join('. '), 'n']);
  }

  if (wide && about.length) {                                                      // beside the list
    for (let y = 2; y < h; y += 1) put(side, y, '|', 'l');
    let y = 3; for (const [words, ink] of about) for (const line of words ? wrap(words, w - side - 3) : ['']) { put(side + 2, y, line, ink); y += 1; }
  } else about.slice(0, below).forEach(([words, ink, state], i) => { const y = h - below + i; const both = state && words.length + state[0].length + 3 <= w; if (state && !both) put(1, y, state[0], state[1]); else { const end = put(1, y, words, ink); if (state) put(end + 2, y, state[0], state[1]); } }); // too long for one line: the name is marked in the list anyway
  const cut = (lines) => lines.map((l) => l.join('').trimEnd());
  return { t: 'view', land: 'book', rows: cut(s.rows), ink: cut(s.inks), me: [-1, -1] };
}
/** Words in lines of at most n characters. */
function wrap(words, n) { const out = ['']; for (const word_ of words.split(' ')) { const last = out[out.length - 1]; if (last && last.length + 1 + word_.length > n) out.push(word_); else out[out.length - 1] = last ? `${last} ${word_}` : word_; } return out; }

module.exports = { open, close, steps, use, word, view, moveWords, bonusWords, wrap, PAGES, TREES };
