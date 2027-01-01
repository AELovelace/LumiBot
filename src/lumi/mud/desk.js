'use strict';

/**
 * Lumi-Dungeons MUD: the commands around a player's Lumi: me, skills, moves, mods, stats and the Outfitters' shop.
 * Everything goes through lumibattle.progress(), exactly like the website's Battle tab: the same prices (tuning.js),
 * the same refusals, the same accounts. A trial Lumi can learn and place points, but has no purse to buy with.
 */

const tuning = require('../tuning');                                               // native price -> SGC, as the website shows it
const B = require('../dungeon/lumibattle');                                        // skills, moves, mods, stats, items
const text = require('./text');                                                    // plain ASCII

const price = (key, native) => tuning.scalePrice('battle', key, native);           // what it costs in SGC
const plain = (t) => text.ascii(t).toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim(); // for comparing names
/** The one thing meant by `word`: its id, its whole name, or the only name that begins with (or has) it. */
function pick(things, word) {
  const w = plain(word);                                                           // what was typed
  if (!w) return null;                                                             // nothing
  const exact = things.find((x) => plain(x.id) === w || plain(x.name) === w);      // exactly
  if (exact) return exact;
  const some = things.filter((x) => plain(x.name).startsWith(w));                  // the beginning
  const more = some.length ? some : things.filter((x) => plain(x.name).includes(w)); // or a part
  return more.length === 1 ? more[0] : null;                                       // only if it's clear
}

/** One step through lumibattle.progress, saved. Returns its note. */
function progress(world, p, action, item = null, slot = null, count = 0) {
  return world.withPet(p, (pet) => B.progress(p.uid || p.key, pet, action, item, slot, count, world.now(), p.name)); // the website's own function
}

/** A potion at the tavern. */
function drink(world, p) {
  if (p.trip) world.no('Your Lumi is out exploring: "potion" there.');             // out: world.js does it
  progress(world, p, 'drink'); world.tell(p, 'good', 'She drinks a potion and feels much better.'); world.touch(p); // half back
}

/** The numbered choices of an open menu: [[command, words], ...]. */
function menu(world, p, name, extra) {
  const pet = world.peek(p);
  if (name === 'shop') return [['buy potion', 'Potion'], ...Object.entries(B.KIT).map(([id, k]) => [`buy ${id}`, k.name]), ['shop mods', 'Mods']]; // the counter
  if (name === 'skills') return B.CATALOG.trees.map((t) => [`skills ${t.id}`, t.name]); // the six trees
  const tree = B.CATALOG.trees.find((t) => t.id === extra); if (!tree) return [];
  return [...tree.nodes.filter((n) => !pet.skills.includes(n.id) && n.needs.every((id) => pet.skills.includes(id))).slice(0, 7).map((n) => [`learn ${n.id}`, `Learn ${n.name}`]), ['skills', 'Trees']]; // what could be next
}

function commands(get, { calm, no }) {
  const purse = (p) => { if (!p.uid) no('A trial Lumi has no purse. Link Discord (You > Discord) to play with your own.'); }; // needs an account
  const home = (p) => { if (p.trip) no('The Outfitters are in the tavern. Bring her home first.'); }; // needs the tavern
  const done = (p, words) => { const w = get(); w.tell(p, 'good', words); w.touch(p); }; // said and refreshed

  return {
    me: (p) => {
      const w = get(); const pet = w.peek(p); const s = B.stats(pet);              // her numbers
      w.tell(p, 'title', `${pet.name || 'Lumi'}, level ${pet.level}`);
      w.tell(p, 'info', pet.level < B.MAX_LEVEL ? `EXP ${pet.exp} of ${B.levelThreshold(pet.level)}. Wins ${pet.wins || 0}, losses ${pet.losses || 0}.` : `The highest level! Wins ${pet.wins || 0}, losses ${pet.losses || 0}.`);
      w.tell(p, 'info', B.STAT_KEYS.map((k) => `${B.STAT_NAMES[k]} ${s[k]}`).join(', ') + '.');
      w.tell(p, 'info', `Element: ${B.GLOW_ELEMENT[pet.glow] || 'fire'}. Potions ${pet.potions}${Object.entries(B.KIT).map(([id, k]) => `, ${k.name} ${(pet.kit || {})[id] || 0}`).join('')}.`);
      if (p.trip) { const bag = p.trip.satchel; w.tell(p, 'info', `Satchel: about ${tuning.scalePayout('dungeon', 'win', bag.coins)} SGC, ${bag.potions} potions, ${bag.trophies.length} trophies, ${bag.mods.length} mods. It counts once she is home.`); }
      const points = B.points(pet); const free = B.statPointsLeft(pet);            // something to spend?
      if (points > 0) w.tell(p, 'good', `${points} skill point${points > 1 ? 's' : ''} to spend: "skills".`);
      if (free > 0) w.tell(p, 'good', `${free} stat points to place: "stats", or "auto" does it for you.`);
    },

    skills: (p, rest) => {
      const w = get(); const pet = w.peek(p);
      const tree = rest && pick(B.CATALOG.trees, rest);                            // one tree?
      p.menu = tree ? `tree ${tree.id}` : 'skills';                                // the numbers choose
      if (rest && !tree) no(`Trees: ${B.CATALOG.trees.map((t) => t.name).join(', ')}.`);
      w.tell(p, 'title', `Skill points: ${B.points(pet)}`);
      if (!tree) {
        for (const t of B.CATALOG.trees) w.tell(p, 'info', `${t.name} ${t.nodes.filter((n) => pet.skills.includes(n.id)).length}/${t.nodes.length}: ${t.about}`); // the six
        w.tell(p, 'help', '"skills fighter" shows one tree, "learn Name" learns.'); return;
      }
      tree.nodes.forEach((n, i) => {
        const has = pet.skills.includes(n.id); const ready = n.needs.every((id) => pet.skills.includes(id)); // learned / could be next
        w.tell(p, has ? 'good' : ready ? 'info' : 'help', `${has ? '[x]' : ready ? '[ ]' : ' - '} ${n.name} (${B.NODE_COSTS[i]})${n.about ? `: ${n.about}` : n.kind === 'move' ? `: power ${n.power || 0}, ${n.mp || 0} MP` : ''}${has || ready ? '' : `, after ${text.list(n.needs.map((id) => B._NODES[id].name))}`}`); // one line each
      });
    },
    learn: (p, rest) => {
      calm(p); const node = pick(Object.values(B._NODES), rest); if (!node) no('Learn what? "skills fighter" shows the names.');
      p.menu = `tree ${B.CATALOG.trees.find((t) => t.nodes.some((n) => n.id === node.id)).id}`; // stay in the tree
      progress(get(), p, 'learn', node.id); done(p, `She learned ${node.name}!${node.kind === 'move' ? ' "moves" shows if it is ready to use.' : ''}`);
    },
    respec: (p, rest) => {
      purse(p); home(p); if (rest !== 'yes') no(`Handing back every skill point costs ${price('respec', B.RESPEC_PRICE)} SGC: "respec yes".`);
      const note = progress(get(), p, 'respec'); done(p, `Every skill point is back. (${note.paid} SGC)`);
    },

    moves: (p) => {
      const w = get(); const pet = w.peek(p);
      w.tell(p, 'title', `Move points: ${B.movePointsUsed(pet)} of ${B.movePoints(pet)} used`);
      const ready = B.readyMoves(pet); for (const m of B.knownMoves(pet)) w.tell(p, ready.includes(m.id) ? 'good' : 'help', `${ready.includes(m.id) ? '[x]' : '[ ]'} ${m.name} (${m.points ? `${m.points} point${m.points > 1 ? 's' : ''}` : 'always ready'}): power ${m.power || 0}, ${m.mp || 0} MP, ${m.magic ? 'magic' : 'claws'}`); // all she knows
      w.tell(p, 'help', '"equip Name" takes a move along or puts it away.');
    },
    equip: (p, rest) => {
      calm(p); const move = pick(B.knownMoves(get().peek(p)), rest); if (!move) no('Which move? "moves" shows them.');
      progress(get(), p, 'equip', move.id); done(p, get().peek(p).moves.includes(move.id) ? `${move.name} is ready.` : `${move.name} stays at home.`);
    },

    mods: (p) => {
      const w = get(); const pet = w.peek(p);
      w.tell(p, 'title', 'Mod slots');
      B.MOD_SLOTS.forEach(([tek, opens], i) => w.tell(p, 'raw', `  ${i + 1}. ${tek.padEnd(9)}${pet.level < opens ? `from level ${opens}` : pet.mods[i] ? text.ascii(B._MODS[pet.mods[i]].name) : 'empty'}`)); // the five
      const spare = pet.mods_owned.filter((id) => !pet.mods.includes(id)); if (spare.length) w.tell(p, 'info', `In the drawer: ${text.list(spare.map((id) => B._MODS[id].name))}.`); // owned, not fitted
      w.tell(p, 'help', '"fit Name" puts one in, "unfit Name" takes it out. "shop mods" shows new ones.');
    },
    fit: (p, rest) => { calm(p); const pet = get().peek(p); const mod = pick(pet.mods_owned.map((id) => B._MODS[id]), rest); if (!mod) no('Which mod? "mods" shows yours.'); progress(get(), p, 'mod', mod.id, slotFor(pet, mod, no)); done(p, `${mod.name} is fitted.`); },
    unfit: (p, rest) => { calm(p); const pet = get().peek(p); const mod = pick(pet.mods.filter(Boolean).map((id) => B._MODS[id]), rest); if (!mod) no('Which mod? "mods" shows them.'); progress(get(), p, 'mod', null, pet.mods.indexOf(mod.id)); done(p, `${mod.name} is in the drawer.`); },

    stats: (p) => {
      const w = get(); const pet = w.peek(p); const s = B.stats(pet);
      w.tell(p, 'title', `Stat points to place: ${B.statPointsLeft(pet)}`);
      for (const k of B.STAT_KEYS) w.tell(p, 'raw', `  ${B.STAT_NAMES[k].padEnd(9)}${String(s[k]).padStart(4)}   ${Number(pet.stat_points[k]) || 0} of ${B.statCap(pet)} points`); // the seven
      w.tell(p, 'help', `"raise attack 2" places points. "auto" places them all, now and from then on (now ${pet.auto_stats ? 'on' : 'off'}).`);
    },
    raise: (p, rest) => {
      calm(p); const m = /^([a-z]+)\s*(\d+)?$/u.exec(rest); const stat = m && pick(B.STAT_KEYS.map((id) => ({ id, name: B.STAT_NAMES[id] })), m[1]); if (!stat) no('Like "raise attack 2".');
      progress(get(), p, 'stat', stat.id, null, Number(m[2] || 1)); done(p, `${stat.name} goes up!`);
    },
    auto: (p) => { calm(p); progress(get(), p, 'auto_stats'); const pet = get().peek(p); done(p, pet.auto_stats ? 'Points place themselves from now on.' : 'You place the points yourself from now on.'); },
    reset: (p, rest) => {
      purse(p); home(p); const free = get().peek(p).stat_reset_free; if (rest !== 'yes') no(`Taking back every stat point ${free ? 'is free this once' : `costs ${price('reset', B.STAT_RESET_PRICE)} SGC`}: "reset yes".`);
      const note = progress(get(), p, 'stats_reset'); done(p, `Every stat point is back. (${note.paid} SGC)`);
    },

    shop: (p, rest) => {
      const w = get(); home(p); const pet = w.peek(p); p.menu = 'shop';
      w.tell(p, 'title', 'Dungeon Outfitters');
      if (rest.startsWith('mod')) { for (const m of B.CATALOG.mods.filter((x) => x.price)) w.tell(p, pet.mods_owned.includes(m.id) ? 'good' : 'info', `${pet.mods_owned.includes(m.id) ? '[x] ' : ''}${m.name} (${m.tek}): ${price(m.id, m.price)} SGC. ${Object.entries(m.bonus || {}).map(([k, v]) => `${k} +${v}`).join(', ')}`); w.tell(p, 'help', '"buy Name" buys and fits it.'); return; } // mods
      w.tell(p, 'info', `Potion: ${price('potion', B.POTION_PRICE)} SGC. Half her health back. You have ${pet.potions} of ${B.POTION_CAP}.`);
      for (const [id, k] of Object.entries(B.KIT)) w.tell(p, 'info', `${k.name}: ${price(id, k.price)} SGC. ${k.about}. You have ${(pet.kit || {})[id] || 0} of ${B.KIT_CAP}.`); // fight items
      w.tell(p, 'help', '"buy potion 2", "buy x-attack". "shop mods" shows mods.');
    },
    buy: (p, rest) => {
      purse(p); home(p); p.menu = 'shop'; const m = /^(.*?)\s*(\d{1,2})?$/u.exec(rest); const count = Number(m[2] || 1); // what and how many
      const things = [{ id: 'potion', name: 'Potion' }, ...Object.entries(B.KIT).map(([id, k]) => ({ id, name: k.name })), ...B.CATALOG.mods.filter((x) => x.price)];
      const thing = pick(things, m[1]) || pick(things, rest); if (!thing) no('Buy what? "shop" shows everything.'); // clear?
      const pet = get().peek(p); let note;
      if (thing.id === 'potion') note = progress(get(), p, 'potions', null, null, count);
      else if (thing.id in B.KIT) note = progress(get(), p, 'kit', thing.id, null, count);
      else { if (pet.mods_owned.includes(thing.id)) no(`${thing.name} is yours already: "fit ${thing.name}".`); note = progress(get(), p, 'mod', thing.id, slotFor(pet, thing, no)); } // bought and fitted
      done(p, `${note.count > 1 ? `${note.count} x ` : ''}${thing.name} for ${note.paid} SGC. Thank you!`);
    },
    drink: (p) => { if (p.trip) no('Out here it is "potion".'); drink(get(), p); },
  };
}

/** The slot for a mod: an empty one of its kind, else the first of its kind she has. */
function slotFor(pet, mod, no) {
  const open = B.MOD_SLOTS.map(([tek, opens], i) => (tek === mod.tek && pet.level >= opens ? i : -1)).filter((i) => i >= 0); // hers, of this kind
  if (!open.length) no(`The first ${mod.tek} slot opens at level ${B.MOD_SLOTS.find(([tek]) => tek === mod.tek)[1]}.`); // none yet
  const empty = open.find((i) => !pet.mods[i]);                                    // free?
  return empty === undefined ? open[0] : empty;                                    // or swap the first
}

module.exports = { commands, menu, drink, pick, price };
