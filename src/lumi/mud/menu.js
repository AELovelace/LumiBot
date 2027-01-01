'use strict';

/**
 * The menus of Lumi-Dungeons for players with a map: windows over the map, worked with the arrows alone. Up and down (and
 * left and right) move, Enter chooses, Esc goes back. A number chooses at once, for those who like that better.
 *
 * p.win = the open windows, the lowest first: [{ id, arg, row (cell the cursor is on), many (how many to buy) }]
 * WINDOWS[id](world, p, win) says what a window shows right now, or null when it makes no sense any more (then it closes):
 *   { title, cols (1), about: lines kept for the explanation, items: [item or null = an empty cell], dock: beside the map }
 *   item = { label, value, about, off: why not (it's grey), to: [window, arg], run: a line as if typed, or a function,
 *            stay: the window stays open, most: the arrows left and right choose how many }
 * Nothing here changes a Lumi: everything runs through the same commands as typing (world.js, desk.js), so rules, prices and
 * refusals are the same. A fight, a rune door and a key door open their window by themselves (auto).
 */

const B = require('../dungeon/lumibattle');                                        // the rules
const D = require('../dungeon/lumidungeon');                                       // places, cups, runes
const text = require('./text');                                                    // plain ASCII
const { price } = require('./desk');                                               // SGC
const book = require('./book');                                                    // moves and bonuses in words

const WIDE = 60;                                                                   // from here on a fight's window stands beside the map, not under it
const EMOTES = ['waves', 'laughs', 'dances', 'purrs', 'yawns', 'hugs everybody'];  // ready to use
const HELP = [
  ['Keys', 'The arrows walk and choose. Enter uses what is there, or opens the menu. Esc goes back, or opens the menu. Tab opens the Lumi book.'],
  ['Signs on the map', '@ Lumis, you are the pink one. A-Z creatures. $ finds. % a key. ? a little game. + a locked door. > stairs down. < the way home.'],
  ['Fights', 'Walk against a creature, or wait until it comes. You have 30 seconds for each turn; then she defends. Walk against a friend\'s creature to help.'],
  ['Finds', 'What she finds is in her satchel. It is yours once you walk out at < . If she faints, it is lost, and so are the coins she brought along.'],
  ['Satchel and bank', 'It is the same satchel as in Lumi City. The ATM in the tavern moves coins between it and the bank, where nothing can happen to them. The locker keeps street goods.'],
  ['Little things', 'Coins (c) and pouches (&) are picked up in passing. Walk against a pot (u), a spring (f) or somebody (!). A trap (^) pinches: walk around it. A golden moth (m) flies away again.'],
  ['Locked doors', 'Some want a key from the same floor, others a puzzle. Esc and "Start over" begins a puzzle again.'],
  ['Lumi book', 'Her skills, stats, moves and mods. Each level brings points to spend there.'],
  ['Talking', 'Menu, Talk. Or type: say hello, shout hello, tell Name hello. Guests can only listen.'],
  ['Leaving', 'Menu, Leave. On a trip your Lumi waits for two hours, then she goes home without her satchel.'],
];
const WEB_HELP = HELP.filter(([label]) => label !== 'Signs on the map').map(([label, about]) => [label, { // the same for the browser, where some keys differ
  Keys: 'The arrows walk and choose. Enter talks; in a menu it chooses. Space uses what is there: stairs, the way home. Tab or Esc opens the menu. B opens the Lumi book.',
  Finds: 'What she finds is in her satchel. It is yours once you walk out at HOME, where you came in. If she faints, it is lost, and so are the coins she brought along.',
  'Little things': 'Coins and pouches are picked up in passing. Walk against a pot, a spring or somebody who stands there. A trap pinches: walk around it. A golden moth flies away again.',
  Talking: 'Press Enter, type, and press Enter again. Or Menu, Talk. A command goes after a slash, like /look.',
}[label] || about]);
const tries = (lock) => { const n = D.RUNE_TRIES - lock.tries.length; return `${n} ${n === 1 ? 'try' : 'tries'}`; }; // at the runes
const TRIAL = 'A trial Lumi has no purse. Link Discord first (You > Discord).';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Does this player get windows? (The others keep the numbered line and the MUD's words.) */
const has = (p) => Boolean(p.view && p.view.book);

// ---------------------------------------------------------------------------------- what the windows show

const WINDOWS = {
  /** Esc on the map. */
  main(world, p) {
    const pet = world.peek(p); const out = Boolean(p.trip); const points = B.points(pet) + B.statPointsLeft(pet); const items = [];
    if (p.facing) items.push({ label: 'Start over', about: 'The puzzle from the beginning.', run: 'restart' }, { label: 'Step back', about: 'Away from this door.', run: 'back' }); // at a puzzle
    else if (out && world.onSpot(p) && world.roomOf(p).kind === 'stairs') items.push({ label: 'Go down', about: 'One floor deeper: harder, and more to find.', run: 'down' });
    else if (out && world.onSpot(p) && world.roomOf(p).kind === 'start') items.push({ label: 'Go home', about: 'Out with everything in her satchel.', run: 'home' });
    if (!out) items.push({ label: 'Explore', about: 'Choose a place for an adventure.', to: ['places'] }, { label: 'Lumi City', about: 'Out of the door, onto the street.', run: 'city' }, { label: 'Shop', about: 'The Outfitters: potions, fight items and mods.', to: ['shop'] }, { label: 'ATM', value: p.uid ? `${world.pocket(p).satchel} with her` : '', about: 'Coins between her satchel and the bank. Only the satchel can be lost.', off: p.uid ? '' : TRIAL, to: ['atm'] }, { label: 'Locker', about: 'Street goods can stay here.', off: p.uid ? '' : TRIAL, to: ['locker'] });
    items.push({ label: 'Lumi book', value: points > 0 ? plural(points, 'point') : '', about: 'Her skills, stats, moves and mods.', run: 'book' });
    const potions = pet.potions + (out ? p.trip.satchel.potions : 0); const full = B.stats(pet).hp; const hp = out ? p.trip.hp : B.health(pet);
    items.push({ label: 'Drink a potion', value: `${potions} left`, about: `Half her health back. She has ${hp} of ${full}.`, off: !potions ? 'She has no potions.' : hp >= full ? 'She is at full health already.' : '', run: 'potion', stay: true });
    if (out) items.push({ label: 'Look around', about: 'What is in this room?', run: 'look' }, { label: 'Overview', about: 'The rooms of this floor she has seen.', run: 'map' });
    items.push({ label: 'Who is here', value: String(world.online().length), about: 'Everybody in the dungeon. Talk to them, or don\'t.', to: ['who'] });
    items.push({ label: 'Talk', about: 'Say something, or wave.', off: p.silent ? 'Guests can listen, but not talk. Become a subscriber: hang up and sign in as "new".' : '', to: ['talk'] });
    items.push({ label: 'Help', about: 'Keys, signs, fights and doors.', to: ['help'] });
    if (out) items.push({ label: 'Give up', about: 'Straight home, without her satchel.', to: ['ask', { title: 'Give up?', about: 'Everything she found on this trip stays behind.', yes: 'Give up', no: 'Keep going', careful: true, run: () => { p.sure = Infinity; world.run(p, 'give up'); } }] });
    items.push({ label: 'Leave', about: p.view.scene ? 'Back to Lumi Town.' : 'Back to the BBS.', to: ['ask', { title: 'Leave the dungeon?', about: out ? 'Your Lumi waits here for two hours. Then she goes home without her satchel.' : 'See you soon!', yes: 'Leave', no: 'Stay', run: 'quit' }] });
    return { title: out ? 'Menu' : 'The Tavern', about: 2, items };
  },

  /** Where to? */
  places(world, p) {
    if (p.trip) return null;                                                       // she's out already
    const own = p.uid ? world.pocket(p).satchel : 0;                               // coins of her own: asked first
    return { title: 'Where to?', about: 1, items: world.places(world.peek(p)).map((e, i) => ({ label: e.name, value: e.open ? (e.people ? `${e.people} there` : '') : `level ${e.opens}`,
      about: e.open ? `A ${world.FAMILIES[e.family]} place.${e.people ? ' You walk the same floors.' : ''}` : `Opens at level ${e.opens}.`, off: e.open ? '' : `${e.name} opens at level ${e.opens}.`, ...(own ? { to: ['ask', { title: `Take ${own} SGC along?`, about: 'If she faints, the coins in her satchel are lost. In the bank they are safe.', yes: 'Take them', no: 'Wait', run: `go ${i + 1}` }] } : { run: `go ${i + 1}` }) })) };
  },

  /** The cash machine: her satchel and the bank. The same satchel as on the streets of Lumi City. */
  atm(world, p) {
    if (p.trip || !p.uid) return null;
    const bank = world.purse(p); const own = world.pocket(p).satchel; const sums = [50, 100, 500, 1000, 5000, 10000]; const items = [];
    items.push({ label: 'Put everything in the bank', value: `${own} SGC`, about: 'Nothing can happen to it there.', off: own ? '' : 'Her satchel is empty.', run: 'deposit all', stay: true });
    for (const n of sums.filter((x) => x < own).slice(-3)) items.push({ label: `Put in ${n}`, about: `${own - n} SGC stay with her.`, run: `deposit ${n}`, stay: true });
    for (const n of sums.filter((x) => x <= bank).slice(-5)) items.push({ label: `Take out ${n}`, about: 'For the streets of Lumi City. In a dungeon they are lost if she faints.', run: `withdraw ${n}`, stay: true });
    if (bank > 0) items.push({ label: 'Another sum ...', about: 'Type how much to take out.', run: () => world.type(p, p.view.scene ? '/withdraw ' : 'withdraw ') });
    return { title: `ATM - bank ${bank} SGC, satchel ${own}`, about: 2, items };
  },
  /** Her locker: left and right choose how many. */
  locker(world, p, win) {
    if (p.trip || !p.uid) return null;
    const { bag, locker } = world.pocket(p); const rows = [...Object.entries(bag).map(([g, n]) => ['store', 'Put in', g, n]), ...Object.entries(locker).map(([g, n]) => ['fetch', 'Take out', g, n])];
    const used = Object.values(locker).reduce((a, b) => a + b, 0);
    const items = rows.map(([run, label, g, most], i) => { const n = win.row === i ? Math.min(most, win.many) : 1; return { label: `${label}: ${world.goodName(g)}`, value: win.row === i && most > 1 ? `< ${n} >` : `${most}`, about: `${run === 'store' ? 'In her coat' : 'In the locker'}: ${most}. ${run === 'store' ? 'No police in here.' : 'The police like full coats.'}`, most, run: `${run} ${n} ${g}`, stay: true }; });
    return { title: `Her locker - ${used} of ${world.lockerRoom}`, about: 2, items: items.length ? items : [{ label: 'Empty', about: 'Street goods from the dungeons or from Lumi City can stay here.', off: 'Nothing in her coat, and nothing in here.' }] };
  },
  /** Somebody in a room with a choice (extras.js). */
  meet(world, p, { arg }) {
    const x = p.floor && world.partner(p); if (!x || x.id !== arg) return null;    // gone, or she walked on
    const o = world.offer(p, x);
    return { title: o.title, about: 3, items: [...o.items.map((item) => ({ ...item, about: `${o.about} ${item.about === o.about ? '' : item.about}`.trim() })), { label: 'Walk on', about: o.about, back: true }] };
  },

  /** The counter: left and right choose how many. */
  shop(world, p, win) {
    if (p.trip) return null;                                                       // it's in the tavern
    const pet = world.peek(p);
    const goods = [['potion', 'Potion', B.POTION_PRICE, pet.potions, B.POTION_CAP, 'Half her health back.'], ...Object.entries(B.KIT).map(([id, k]) => [id, k.name, k.price, (pet.kit || {})[id] || 0, B.KIT_CAP, `${k.about}.`])];
    const items = goods.map(([id, label, native, held, cap, about], i) => {
      const most = Math.max(1, cap - held); const n = win.row === i ? Math.min(most, win.many) : 1; // how many
      return { label, value: `${n > 1 || (win.row === i && most > 1) ? `< ${n} >  ` : ''}${price(id, native) * n} SGC`, about: `She has ${held} of ${cap}. ${about}`, most, off: held >= cap ? `She can't carry more than ${cap}.` : '', run: `buy ${id} ${n}`, stay: true };
    });
    items.push({ label: 'Mods', value: '...', about: 'Magitek and cybertek for her mod slots.', to: ['mods'] });
    return { title: `Outfitters${p.uid ? ` - ${world.purse(p)} SGC` : ''}`, about: 2, items };
  },
  mods(world, p) {
    if (p.trip) return null;
    const pet = world.peek(p);
    return { title: `Mods${p.uid ? ` - ${world.purse(p)} SGC` : ''}`, about: 2, items: B.CATALOG.mods.filter((m) => m.price).map((m) => { const mine = pet.mods_owned.includes(m.id); const cost = price(m.id, m.price);
      return { label: m.name, value: mine ? 'yours' : `${cost} SGC`, about: `A ${m.tek} mod. ${book.bonusWords(m.bonus)}`, off: mine ? `${m.name} is yours already. The Lumi book fits it.` : '', to: ['ask', { title: `Buy ${m.name}?`, about: `${cost} SGC. It is fitted at once.`, yes: 'Buy', no: 'No', stay: true, run: `buy ${m.id}` }] }; }) };
  },

  who(world, p) {
    const items = world.online().filter((o) => o !== p).map((o) => ({ label: o.name, value: `level ${world.peek(o).level}`, about: `${o.trip ? `${D._ENVS[o.trip.env].name}, floor ${o.trip.depth}` : 'In the tavern'}${o.uid ? '' : ', with a trial Lumi'}${p.ignore.has(o.key) ? '. You ignore them' : ''}.`, to: ['person', o.key] }));
    return { title: 'Who is here', about: 2, items: items.length ? items : [{ label: 'Only you', about: 'Nobody else is in the dungeon right now.', off: 'Nobody else is in the dungeon right now.' }] };
  },
  person(world, p, win) {
    const o = world.online().find((x) => x.key === win.arg); if (!o) return null;  // gone meanwhile
    const deaf = p.ignore.has(o.key);
    return { title: o.name, about: 2, items: [
      { label: 'Tell something', about: `Only ${o.name} reads it.`, off: p.silent ? 'Guests can listen, but not talk.' : '', run: () => world.type(p, `tell ${o.name} `) },
      { label: deaf ? 'Listen again' : 'Ignore', about: deaf ? 'You see again what they say.' : 'You don\'t see any more what they say.', run: `ignore ${o.name}`, stay: true }] };
  },
  talk(world, p) {
    return { title: 'Talk', about: 1, items: [{ label: 'Say', about: 'Everybody in this room reads it.', run: () => world.type(p, 'say ') }, { label: 'Shout', about: 'Everybody in the whole dungeon reads it.', run: () => world.type(p, 'shout ') }, { label: 'Do something', about: 'Wave, laugh, dance ...', to: ['emotes'] }] };
  },
  emotes(world, p) {
    return { title: 'Do something', cols: 2, about: 1, items: [...EMOTES.map((e) => ({ label: e[0].toUpperCase() + e.slice(1), about: `* ${p.name} ${e}`, run: `emote ${e}` })), { label: 'Your own ...', about: `* ${p.name} ...`, run: () => world.type(p, 'emote ') }] };
  },
  help: (world, p) => ({ title: 'Help', about: 5, items: (p.view.scene ? WEB_HELP : HELP).map(([label, about]) => ({ label, about })) }),

  /** A question. arg = { title, about, yes, no, run, careful: the cursor starts at "no", stay: afterwards the window below is there again } */
  ask(world, p, { arg }) {
    return { title: arg.title, cols: 2, about: 2, start: arg.careful ? 1 : 0, items: [{ label: arg.yes || 'Yes', about: arg.about, run: arg.run, stay: arg.stay, once: true }, { label: arg.no || 'No', about: arg.about, back: true }] };
  },
  /** A skill she has learned already (Enter in the book). */
  known(world, p, { arg }) {
    if (!p.book) return null;
    const cost = price('respec', B.RESPEC_PRICE); const away = p.trip ? 'That goes only in the tavern.' : p.uid ? '' : 'A trial Lumi has no purse.';
    return { title: arg, about: 2, items: [{ label: 'Close', about: 'She has learned this one.', back: true },
      { label: 'Hand all skills back', value: `${cost} SGC`, about: 'Every skill point comes back, to learn something else.', off: away, to: ['ask', { title: 'Hand all skills back?', about: `${cost} SGC. Her moves go back to the basics.`, careful: true, run: () => world.runInBook(p, 'respec', 'yes') }] }] };
  },

  /** A fight: attacks, magic, and the rest. */
  fight(world, p) {
    const { fight } = world.roomOf(p); const seat = world.seatOf(p); const lumi = fight.lumis[seat]; const up = fight.foes.map((f, i) => [f, i]).filter(([f]) => f.hp > 0);
    const names = (magic) => lumi.moves.filter((m) => Boolean(m.magic) === magic).map((m) => m.name).join(', '); // what waits in there
    const items = [{ label: 'Attack', about: names(false), to: ['strikes', 'attack'] }, { label: 'Magic', about: names(true) || 'No spells with her.', off: names(true) ? '' : 'She has no magic with her. The Lumi book has her moves.', to: ['strikes', 'magic'] },
      { label: 'Defend', about: 'She braces herself: less damage until her next turn.', run: 'defend' }, { label: 'Items', about: 'Potions and fight items.', to: ['items'] }, { label: 'Run', about: 'Away from here. It works three times in four.', run: 'run' }];
    return { title: lumi.hp <= 0 ? 'She is out cold' : fight.at === seat ? 'Your turn!' : `${fight.lumis[fight.at] ? fight.lumis[fight.at].name : 'Somebody'} is thinking`, cols: 2, about: 2, items, dock: true };
  },
  /** Her attacks, or her magic. It stays open for the next turn; Esc goes back. */
  strikes(world, p, { arg }) {
    const { fight } = world.roomOf(p); const lumi = fight.lumis[world.seatOf(p)]; const many = fight.foes.filter((f) => f.hp > 0).length > 1;
    const items = lumi.moves.map((m, i) => [m, i]).filter(([m]) => Boolean(m.magic) === (arg === 'magic')).map(([m, i]) => ({ label: m.name, value: m.mp ? `${m.mp} MP` : '', about: book.moveWords(m).join('. '), off: m.mp > lumi.mp ? `${m.name} takes ${m.mp} MP, she has ${lumi.mp}.` : '', ...(many ? { to: ['target', i] } : { run: `hit ${i + 1}`, stay: true }) }));
    return { title: `${arg === 'magic' ? 'Magic' : 'Attack'} - ${lumi.mp} MP`, cols: 2, about: 2, items, dock: true };
  },
  target(world, p, win) {
    const { foes } = world.roomOf(p).fight; const move = world.roomOf(p).fight.lumis[world.seatOf(p)].moves[win.arg];
    return { title: `${move.name}: at whom?`, about: 0, start: foes.map((f, i) => [f, i]).filter(([f]) => f.hp > 0).findIndex(([, i]) => i === p.aim), dock: true,
      items: foes.map((f, i) => [f, i]).filter(([f]) => f.hp > 0).map(([f, i]) => ({ label: f.name, value: `${f.hp}/${f.hpMax}`, stay: true, once: true, run: () => { world.run(p, `hit ${win.arg + 1} ${'abc'[i]}`); p.aim = i; } })) }; // the next time the cursor starts at the same one
  },
  items(world, p) {
    const pet = world.peek(p); const held = pet.potions + p.trip.satchel.potions;
    return { title: 'Items', about: 2, dock: true, items: [['potion', 'Potion', held, 'Half her health back.'], ...Object.entries(B.KIT).map(([id, k]) => [id.replace('-', ''), k.name, (pet.kit || {})[id] || 0, `${k.about}.`])]
      .map(([run, label, n, about]) => ({ label, value: `x${n}`, about, off: n ? '' : `She has no ${label} with her.`, run })) };
  },

  /** In front of a door with runes or a keyhole. */
  lock(world, p) {
    const { lock } = p.floor.rooms[p.facing]; const own = world.mine(p); const back = { label: 'Step back', about: 'Away from this door.', run: 'back' };
    if (lock.kind === 'key') return { title: 'A locked door', about: 2, dock: true, items: [{ label: 'Unlock it', value: own.keys ? plural(own.keys, 'key') : 'no key', about: own.keys ? 'The key fits.' : 'The key lies somewhere on this floor: look for a %.', off: own.keys ? '' : 'You need a key for this door. There\'s one somewhere on this floor.', run: 'unlock' }, back] };
    return { title: `Rune ${own.runes.length + 1} of ${D.RUNE_SLOTS}`, cols: 3, about: 2, dock: true, items: [...D.RUNES.map((r) => ({ label: r, about: `${tries(lock)} left. ${p.view.scene ? 'Green: right. Gold: in another place.' : '! = right, ? = in another place.'}`, run: `rune ${r}`, stay: true })), own.runes.length ? { label: 'Start over', about: 'Choose the runes again.', run: () => { own.runes = []; }, stay: true } : back] };
  },

  /** The little game she stands on. */
  game(world, p) {
    if (!p.floor || !world.onSpot(p) || world.roomOf(p).kind !== 'game' || !world.left(p, p.at)) return null; // played, or walked on
    const g = world.game(p);
    if (g.kind === 'cups') return { title: 'Three cups, one prize', cols: 3, about: 1, items: Array.from({ length: D.CUPS }, (_, i) => ({ label: `Cup ${i + 1}`, about: 'Which one is it under?', run: `cup ${i + 1}`, stay: true })) };
    const up = new Set([...g.found, ...(g.shown || []), ...(g.open === null ? [] : [g.open])]); // face up
    return { title: 'Find the pairs', cols: 4, about: 1, items: g.deck.map((c, i) => ({ label: up.has(i) ? c : '???', about: `${plural(D.FLIPS - g.flips, 'turn')} left.`, lit: g.found.includes(i), run: `turn ${i + 1}`, stay: true })) };
  },
};

// ---------------------------------------------------------------------------------- opening, moving, choosing

/** The window that belongs to where she is: it opens by itself, and nothing closes it but the end of that. */
function auto(world, p) {
  if (!has(p) || !p.floor) return null;
  if (world.seatOf(p) >= 0) return 'fight';
  return p.facing && ['runes', 'key'].includes(p.floor.rooms[p.facing].lock.kind) ? 'lock' : null;
}
/** The top window and what it shows: [win, shows], or null. Windows that make no sense any more go away here. */
function top(world, p) {
  const base = auto(world, p); const first = p.win[0] && p.win[0].id;
  if (base ? first !== base : ['fight', 'lock'].includes(first)) p.win = base ? [make(base)] : []; // a fight began or ended
  while (p.win.length) {
    const win = p.win[p.win.length - 1]; const shows = (world.windows || WINDOWS)[win.id](world, p, win); // (Lumi City brings its own: city.js)
    if (shows) {
      if (win.row === null) win.row = Math.max(0, shows.start || 0);               // just opened
      win.row = Math.min(win.row, shows.items.length - 1); while (!shows.items[win.row]) win.row -= 1; // the list got shorter
      return [win, shows];
    }
    p.win.pop();
  }
  return null;
}
const make = (id, arg = null) => ({ id, arg, row: null, many: 1 });
/** Opens a window alone, or on top of the others. */
function open(world, p, id, arg = null, over = false) { p.win = over ? [...p.win, make(id, arg)] : [make(id, arg)]; }
/** A question before something that costs or can't be undone; see WINDOWS.ask. */
const ask = (world, p, arg) => open(world, p, 'ask', arg, true);

/** The arrows. */
function steps(world, p, ways) {
  for (const way of ways) {
    const [win, { items, cols = 1 }] = top(world, p); const d = way === 'n' || way === 'w' ? -1 : 1;
    if (way === 'n' || way === 's') {
      const rows = Math.ceil(items.length / cols); const col = win.row % cols; let y = Math.floor(win.row / cols) + d;
      if (cols === 1) y = (y + rows) % rows; else if (y < 0 || y >= rows) continue; // a list goes round, a table doesn't
      const near = Array.from({ length: cols }, (_, x) => x).filter((x) => items[y * cols + x]).sort((a, b) => Math.abs(a - col) - Math.abs(b - col))[0]; // the nearest cell that isn't empty
      if (near !== undefined) { win.row = y * cols + near; win.many = 1; }
    } else if (cols > 1) {
      const next = win.row + d;
      if (Math.floor(next / cols) === Math.floor(win.row / cols) && items[next]) win.row = next; // within the line
    } else if (items[win.row].most) win.many = Math.max(1, Math.min(items[win.row].most, win.many + d)); // how many
  }
}

/** Enter: does what the cursor stands on. */
function use(world, p) {
  const [win, { items }] = top(world, p); const item = items[win.row];
  if (item.back) { back(world, p); return; }
  if (item.off) world.no(item.off);                                                // grey: says why
  if (item.to) { open(world, p, item.to[0], item.to[1], true); return; }
  if (!item.run) return;                                                           // help: it's there to be read
  const before = p.win;                                                            // opened something itself?
  if (typeof item.run === 'function') item.run(); else world.run(p, item.run);
  win.many = 1;
  if (p.win !== before) return;                                                    // yes: leave it
  if (item.stay && !item.once) return;                                             // for more of the same
  p.win = item.stay ? p.win.filter((w) => w !== win) : auto(world, p) === (p.win[0] && p.win[0].id) ? p.win.slice(0, 1) : []; // a question goes, the rest too
}
/** A number, or a click: the n-th thing. */
function pick(world, p, n) {
  const t = top(world, p); if (!t) world.no('Too late, something changed. Look at the menu again.');
  const cells = t[1].items.map((item, i) => (item ? i : -1)).filter((i) => i >= 0); // without the empty ones
  if (cells[n - 1] === undefined) world.no('That isn\'t a choice here.');
  if (t[0].row !== cells[n - 1]) t[0].many = 1; t[0].row = cells[n - 1]; use(world, p);
}
/** Esc: one window back. */
function back(world, p) {
  const t = top(world, p); if (!t) return;
  if (p.win.length > 1) p.win = p.win.slice(0, -1);
  else if (t[0].id === 'lock') world.run(p, 'back');                               // away from the door
  else if (t[0].id !== 'fight') p.win = [];                                        // a fight can't be closed
}
/** The names of the things in the top window, in the order of their numbers. */
const labels = (world, p) => { const t = top(world, p); return t ? t[1].items.filter(Boolean).map((i) => text.ascii(i.label, 40)) : null; };

// ---------------------------------------------------------------------------------- drawing

/** The size of the top window in a space of w x h, and what goes where: { w, h, cell, rows, list, about, ... }. */
function box(world, p, { w, h: all }) {
  const [win, shows] = top(world, p); const h = shows.dock && w < WIDE ? Math.max(5, all - 4) : all; // under the map: some of it stays in sight
  const { items, cols = 1 } = shows; const real = items.filter(Boolean);
  const length = (withValue) => Math.max(...real.map((i) => text.ascii(i.label).length + (withValue && i.value ? i.value.length + 2 : 0))) + 2; // a cell, with room for the cursor
  const values = length(true) * cols + 2 <= w; const least = shows.about ? (shows.dock ? 34 : 40) : 0; // does everything fit? an explanation wants some width
  const wide = Math.min(w, Math.max(length(values) * cols + 2, text.ascii(shows.title).length + 6, least)); // with its frame
  const cell = Math.floor((wide - 2) / cols); const lines = Math.ceil(items.length / cols);
  const wraps = Math.min(shows.about || 0, Math.max(0, ...real.map((i) => (i.about ? book.wrap(text.ascii(i.about), wide - 4).length : 0)))); // for the longest explanation, so that nothing jumps
  const about = Math.max(0, Math.min(wraps, h - 3 - Math.min(lines, 3)));          // the list comes first
  const rows = Math.min(lines, h - 2 - (about ? about + 1 : 0));                   // the rest moves along
  return { win, shows, items, cols, values, wide, cell, lines, about, rows, high: rows + 2 + (about ? about + 1 : 0) };
}
/** What is left for the map when the window stands beside or under it: { w, h }, or null when it lies on the map. */
function beside(world, p, size) {
  const t = top(world, p); if (!t || !t[1].dock) return null;
  const b = box(world, p, size);
  return size.w >= WIDE ? { w: size.w - b.wide - 1, h: size.h } : { w: size.w, h: Math.max(1, size.h - b.high) };
}
/**
 * Draws the top window over a picture: { t: 'view', rows, ink, spots, ... }. ink = a colour for each character of the window
 * (book.js has the letters), ' ' where the map still shows. spots = where a click chooses what: [x, y, length, number].
 */
function draw(world, p, v, size) {
  const b = box(world, p, size); const { win, shows, items, cols, wide, cell } = b;
  const rows = Array.from({ length: size.h }, (_, y) => [...(v.rows[y] || '').padEnd(size.w)]); const inks = Array.from({ length: size.h }, (_, y) => [...((v.ink && v.ink[y]) || '').padEnd(size.w)]); // the picture below
  const x0 = shows.dock ? (size.w >= WIDE ? size.w - wide : Math.floor((size.w - wide) / 2)) : Math.floor((size.w - wide) / 2); const y0 = shows.dock ? (size.w >= WIDE ? 0 : size.h - b.high) : Math.floor((size.h - b.high) / 2);
  const put = (x, y, words, ink) => { [...words].forEach((c, i) => { if (x + i < x0 + wide) { rows[y][x + i] = c; inks[y][x + i] = ink; } }); }; // never outside
  const line = (y, left, right) => put(x0, y, left + '-'.repeat(wide - 2) + right, 'l');
  for (let y = y0; y < y0 + b.high; y += 1) { put(x0, y, `|${' '.repeat(wide - 2)}|`, ' '); inks[y][x0] = 'l'; inks[y][x0 + wide - 1] = 'l'; } // empty
  line(y0, '7', '9'); line(y0 + b.high - 1, '1', '3'); put(x0 + 2, y0, ` ${text.ascii(shows.title, wide - 6)} `, 't');
  const at = Math.floor(win.row / cols); const from = Math.max(0, Math.min(b.lines - b.rows, at - Math.floor(b.rows / 2))); // a long list moves along
  const spots = []; let n = 0;
  items.forEach((item, i) => {
    if (!item) return; n += 1; const y = Math.floor(i / cols) - from; if (y < 0 || y >= b.rows) return;
    const on = i === win.row; const x = x0 + 1 + (i % cols) * cell; const value = b.values && item.value ? item.value : ''; const room = cell - 2 - (value ? value.length + 1 : 0);
    const words = `${on ? '>' : ' '}${text.ascii(item.label, room).padEnd(room)}${value ? ` ${value}` : ''} `; // its cell
    put(x, y0 + 1 + y, words, on ? 's' : item.off ? 'k' : item.lit ? 'g' : 'n'); spots.push([x, y0 + 1 + y, words.length, n]);
  });
  if (from > 0) put(x0 + wide - 1, y0 + 1, '^', 't'); if (from + b.rows < b.lines) put(x0 + wide - 1, y0 + b.rows, 'v', 't'); // more above, more below
  if (b.about) { line(y0 + b.rows + 1, '4', '6'); book.wrap(text.ascii(items[win.row].about || ''), wide - 4).slice(0, b.about).forEach((l, i) => put(x0 + 2, y0 + b.rows + 2 + i, l, 'd')); } // what it does
  const cut = (all) => all.map((l) => l.join('').trimEnd()); const [mx, my] = v.me;
  return { ...v, rows: cut(rows), ink: cut(inks), spots, me: mx >= x0 && mx < x0 + wide && my >= y0 && my < y0 + b.high ? [-1, -1] : v.me }; // is she under the window?
}

/** The line at the very bottom: which keys do what right now. Words after a key can be clicked. */
function keys(world, p) {
  const wide = p.view.w >= 66; const t = top(world, p); const say = (...parts) => parts.filter(Boolean).join(wide ? '   ' : '  ');
  if (t) { const { cols = 1, items } = t[1]; const it = items[t[0].row]; const many = cols === 1 && it.most > 1; return say(wide ? 'Arrows move' : !many && 'Arrows', many && (wide ? 'Left and right: how many' : '< >: how many'), it.run || it.to || it.back ? 'Enter: choose' : '', t[0].id !== 'fight' && 'Esc: back'); }
  if (p.book) return p.book.top ? say(wide ? 'Left and right turn the page' : 'Arrows: page', 'Enter: read', 'Esc: close') : say(wide && 'Arrows move', 'Enter: choose', wide ? 'Tab: next page' : 'Tab: page', 'Esc: close');
  const lock = p.facing && p.floor.rooms[p.facing].lock.kind;
  if (lock) return say(lock === 'sokoban' ? 'Arrows push' : 'Arrows', lock === 'lights' && 'Enter: press', 'Esc: menu');
  const kind = p.floor && world.onSpot(p) ? world.roomOf(p).kind : ''; const does = { stairs: 'go down', start: 'go home', game: world.left && p.floor && world.left(p, p.at) ? 'play' : 'menu' }[kind] || 'menu';
  if (p.view.scene) return say('Arrows walk', does !== 'menu' && `Space: ${does}`, 'Enter: talk', 'Tab or Esc: menu', 'B: Lumi book'); // the browser has a key for talking (public/lumi/dungeon-world/game.js)
  return say(wide ? 'Arrows walk' : does === 'menu' && 'Arrows', does !== 'menu' && `Enter: ${does}`, 'Esc: menu', wide ? 'Tab: Lumi book' : 'Tab: book');
}

module.exports = { has, top, open, ask, steps, use, pick, back, labels, beside, draw, keys };
