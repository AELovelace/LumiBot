'use strict';

/**
 * Lumi-Dungeons, the shared world: everything that lies, stands or flies about in the rooms besides their one big thing
 * (Doll, 2026-12-31: "we also need more things and events, since the rooms are bigger").
 *
 *   kind     sign  what it does                                                              solid
 *   coins     c    a few coins, picked up in passing
 *   pouch     &    street goods somebody lost (city/streets.js decides which, and how often)
 *   pot       u    walked against, it breaks: coins, a potion, goods, dust or something with teeth   yes
 *   trap      ^    pinches: a little health. It never knocks her out. Walk around it
 *   spring    f    mends a good part of her health and MP, once                               yes
 *   moth      m    flies about for a while; whoever catches it gets coins or goods (an event)
 *   lost, peddler, dice, riddle, shrine, chest   !   somebody or something with a choice       yes
 *
 * The layout belongs to the floor and everybody sees the same; what is taken, broken or used is each Lumi's own
 * (floor.mine.taken, by the extra's id), so nobody can snatch anything. Nothing lies on the straight ways between doors.
 * Coins are the dungeon's own NATIVE coins, in the trip's satchel, like the coins of a chest.
 * EVENTS: every minute or two something happens on a floor where somebody walks (EVENTS below).
 *
 *   const E = createExtras(world);  world = world.js' api
 *   E.furnish(floor)  E.at(p, x, y)  E.here(p)  E.touch(p, x)  E.offer(p, x)  E.deal(p, x, i)  E.tick(floor)
 */

const B = require('../dungeon/lumibattle');                                          // potions, stats
const D = require('../dungeon/lumidungeon');                                         // coins, creatures
const T = require('../dungeon/lumitales');                                           // coins in words
const tiles = require('./tiles');                                                    // the ground

const KINDS = {                                                                      // sign on the BBS, words, solid: she stops in front of it, talks: it has a window
  coins: { sign: 'c', name: 'a few coins' }, pouch: { sign: '&', name: 'a lost pouch' }, pot: { sign: 'u', name: 'a clay pot', solid: true }, trap: { sign: '^', name: 'a trap' },
  spring: { sign: 'f', name: 'a little spring', solid: true }, moth: { sign: 'm', name: 'a golden moth' },
  lost: { sign: '!', name: 'a lost Lumi', solid: true, talks: true }, peddler: { sign: '!', name: 'a rabbit with a big backpack', solid: true, talks: true }, dice: { sign: '!', name: 'a ghost with two dice', solid: true, talks: true },
  riddle: { sign: '!', name: 'a very old cat', solid: true, talks: true }, shrine: { sign: '!', name: 'a small shrine', solid: true, talks: true }, chest: { sign: '!', name: 'an odd chest', solid: true, talks: true },
};
const PEOPLE = ['lost', 'peddler', 'dice', 'riddle', 'shrine', 'chest'];             // the ones with a window
const MOST = 6;                                                                      // things in one room
const EVENT_MS = [70_000, 60_000];                                                   // from one event to the next: at least, and up to so much more
const MOTH_MS = 45_000; const VISIT_MS = 120_000;                                    // how long a moth flies, and a visitor stays
const PINCH = 0.06;                                                                  // of her whole health, for a trap
const WANTS = { sleepy: ['tea', 'kush', 'brew'], twitchy: ['fizz', 'juice'] };       // what the two kinds of lost Lumis ask for: only the cheap goods
const RIDDLES = [                                                                    // [question, right answer, two wrong ones]
  ['The more you take, the more you leave behind. What are they?', 'Footsteps', 'Coins', 'Naps'],
  ['It has a neck but no head, and it loves honey milk. What is it?', 'A bottle', 'A swan', 'A scarf'],
  ['What gets wetter the more it dries?', 'A towel', 'A river', 'A cloud'],
  ['It goes through every town and over every hill, and never takes a step.', 'A road', 'A cat', 'The moon'],
  ['It has teeth and never bites.', 'A comb', 'A mimic', 'A fox'],
  ['Say its name and it is gone.', 'Silence', 'A ghost', 'Debt'],
  ['It is always coming and never here.', 'Tomorrow', 'The train', 'Tewi'],
  ['It has cities without houses and rivers without water.', 'A map', 'A dream', 'A dungeon'],
];
const capital = (words) => words[0].toUpperCase() + words.slice(1);

function createExtras(world) {
  const { mine, tell, withPet, touch, crowd, near, rng, now, no } = world;           // the world's own tools
  const pick = (list) => list[rng.randrange(list.length)];                           // one of them
  const chance = (percent) => rng.randrange(100) < percent;                          // so many times in a hundred

  // ------------------------------------------------------------------------------ where things are

  /** Puts one thing on a free tile of a room. Returns it, or null when the room is full. */
  function place(floor, k, kind, more = {}) {
    const there = Object.values(floor.extras).filter((x) => x.k === k); const taken = new Set(there.map((x) => `${x.x},${x.y}`)); // what lies there
    const people = new Set(crowd(floor).map((p) => `${p.x},${p.y}`));                // never under somebody's feet
    const [sx, sy] = floor.map.spot[k]; const close = (x, y) => KINDS[kind].solid && Math.abs(x - sx) + Math.abs(y - sy) === 1; // nobody stands right before the room's big thing: it can always be reached
    const free = floor.map.free[k].filter(([x, y]) => !taken.has(`${x},${y}`) && !people.has(`${x},${y}`) && !close(x, y));
    if (there.length >= MOST || !free.length) return null;
    const [x, y] = pick(free); floor.things += 1; const id = `x${floor.things}`;     // its number on this floor
    floor.extras[id] = { id, k, kind, x, y, ...more };
    return floor.extras[id];
  }
  /** Somebody with a window, with what makes them different from the others. */
  function person(floor, k, kind, more = {}) {
    return place(floor, k, kind, { ...more, ...(kind === 'lost' ? { mood: pick(Object.keys(WANTS)) } : kind === 'riddle' ? { riddle: rng.randrange(RIDDLES.length), turn: rng.randrange(3) } : kind === 'chest' ? { mimic: chance(45) } : {}) });
  }

  /** A new floor gets its things. */
  function furnish(floor) {
    floor.extras = {}; floor.things = 0; floor.next = now() + EVENT_MS[0] + rng.randrange(EVENT_MS[1]); // the first event
    const rooms = Object.entries(floor.rooms);
    for (const [k, room] of rooms) {
      if (room.kind === 'start') continue;                                           // she only just came in
      if (chance(45)) place(floor, k, 'coins'); if (chance(room.kind === 'empty' ? 70 : 20)) place(floor, k, 'coins');
      for (let i = rng.randrange(3); i > 0; i -= 1) place(floor, k, 'pot');
      if (chance(room.kind === 'empty' ? 30 : 12)) place(floor, k, 'pouch');
      if (room.kind !== 'vault') for (let i = chance(30) ? 1 + rng.randrange(2) : 0; i > 0; i -= 1) place(floor, k, 'trap');
    }
    const quiet = rooms.filter(([, r]) => !['start', 'vault', 'enemy'].includes(r.kind)).map(([k]) => k); // nobody stands beside a creature
    const guests = D._shuffle(PEOPLE, rng);                                          // two or three different ones on a floor
    D._shuffle(quiet, rng).slice(0, 2 + rng.randrange(2)).forEach((k, i) => person(floor, k, guests[i]));
    if (chance(70)) place(floor, pick(quiet), 'spring');
  }

  const left = (p, x) => !mine(p).taken.has(x.id);                                   // still there for her?
  /** Everything in a room that is still there for p. */
  const things = (p, k = p.at) => Object.values(p.floor.extras).filter((x) => x.k === k && left(p, x));
  /** What is on this tile for p, or null. */
  const at = (p, x, y) => things(p, p.at).find((o) => o.x === x && o.y === y) || null;
  const solid = (x) => Boolean(KINDS[x.kind].solid);

  // ------------------------------------------------------------------------------ what she finds

  const coinWords = (n) => { const words = T._item({ coins: n }, null, null); return words.startsWith('0 ') ? 'a few coins' : words; }; // what they will be worth at home
  /** Coins for the trip's satchel, in words. Inside withPet. */
  function coins(p, scale) { const n = Math.max(1, D._coins(p.floor.depth, rng, scale)); p.trip.satchel.coins += n; return coinWords(n); }
  /** Has she been here with this one? Once for each Lumi. */
  const done = (p, x) => { mine(p).taken.add(x.id); };

  /** She bumps against something solid, or steps on something. true = she stops there. */
  function touchIt(p, x) {
    if (KINDS[x.kind].talks) { meet(p, x); return true; }
    return DOES[x.kind](p, x);
  }
  const DOES = {
    coins(p, x) { let got; withPet(p, () => { got = coins(p, 0.4); }); done(p, x); tell(p, 'good', `She picks up ${got}.`); touch(p); return false; }, // in passing
    pouch(p, x) {
      let said; let full = false;
      withPet(p, () => { const f = world.stuff(p); full = Boolean(f && f.full); said = f && f.n ? `A lost pouch! In it: ${f.words}.` : `A lost pouch. Only crumbs in it, and ${coins(p, 0.6)}.`; });
      if (full) { tell(p, 'bad', 'A lost pouch, but her coat is full to the last pocket. She leaves it.'); return true; }
      done(p, x); tell(p, 'good', said); touch(p); return true;
    },
    pot(p, x) {
      const roll = rng.randrange(100); let line = ['info', pick(['Crash! Nothing but dust.', 'Crash! A very surprised spider walks away.', 'Crash! Somebody kept buttons in it.'])]; done(p, x);
      withPet(p, (pet) => {
        if (roll < 40) line = ['good', `Crash! ${capital(coins(p, 0.5))} in the shards.`];
        else if (roll < 52) { p.trip.satchel.potions += 1; line = ['good', 'Crash! A potion rolls out, still whole.']; }
        else if (roll < 70) { const f = world.stuff(p); if (f && f.n) line = ['good', `Crash! Somebody hid ${f.words} in it.`]; }
        else if (roll < 76) line = ['bad', `Crash! Something in it bites and runs. ${hurt(p, pet)}`];
      });
      tell(p, ...line); world.all(near(p), 'info', `${world.label(p)} breaks a pot.`); touch(p); return true;
    },
    trap(p, x) { let n; withPet(p, (pet) => { n = hurt(p, pet); }); done(p, x); tell(p, 'bad', `Snap! A trap pinches her paw. ${n}`); touch(p); return true; },
    spring(p, x) {
      let line;
      withPet(p, (pet) => {
        const full = B.stats(pet); if (p.trip.hp >= full.hp && p.trip.mp >= full.mp) return; // not now
        const was = p.trip.hp; p.trip.hp = Math.min(full.hp, p.trip.hp + Math.ceil(full.hp * 0.4)); p.trip.mp = Math.min(full.mp, p.trip.mp + Math.ceil(full.mp * 0.4)); done(p, x);
        line = `She drinks from the little spring. It tastes of moonlight: ${p.trip.hp - was} health back, and some MP.`;
      });
      tell(p, line ? 'good' : 'help', line || 'A little spring, clear and cold. She is not thirsty now: it will wait for her.'); touch(p); return true;
    },
    moth(p, x) {
      let said; withPet(p, () => { const f = chance(35) ? world.stuff(p) : null; said = f && f.n ? `, and it drops ${f.words}` : `: ${coins(p, 2.2)} in golden dust`; });
      done(p, x); tell(p, 'good', `Got it! The golden moth sits on her nose for a moment${said}.`); touch(p); return true;
    },
  };
  /** A pinch: it never knocks her out. Inside withPet. Returns words. */
  function hurt(p, pet) { const n = Math.min(p.trip.hp - 1, Math.max(1, Math.round(B.stats(pet).hp * PINCH))); p.trip.hp -= n; return n > 0 ? `${n} health gone.` : 'She is too tired to even notice.'; }

  // ------------------------------------------------------------------------------ somebody with a choice

  const need = (p, n) => (p.trip.satchel.coins >= n ? '' : `She hasn't found that much on this trip yet.`); // only what the trip brought
  const pays = (p, n) => { p.trip.satchel.coins -= n; };                             // inside withPet
  /** Works on her Lumi and tells the words it returns: [kind, line]. The thing is over for her, unless `again`. */
  const deed = (p, x, fn, again = false) => () => { let line; withPet(p, (pet) => { line = fn(pet); }); if (!again) done(p, x); tell(p, ...line); touch(p); };

  const OFFERS = {
    /** A Lumi who took a wrong turn. She is out of what she likes. */
    lost(p, x) {
      const sleepy = x.mood === 'sleepy'; const id = WANTS[x.mood].find((g) => world.goods(p, g) > 0); const name = world.goodName(id || WANTS[x.mood][0]);
      return { title: sleepy ? 'A sleepy Lumi' : 'A twitchy Lumi', about: sleepy ? '"This isn\'t my bed ... You wouldn\'t have some tea with you? Or anything that hums?"' : '"Which way is OUT? I had a fizz, and then I ran, and now it\'s all corridors!"', items: [
        { label: `Give her one ${name}`, value: id ? `she has ${world.goods(p, id)}` : '', off: id ? '' : `She has none. ${sleepy ? 'Tea, Kush or Brew' : 'Fizz or Juice'} would do.`, about: 'She won\'t forget it.', run: deed(p, x, (pet) => { world.give(p, id); p.trip.hp = B.stats(pet).hp; p.trip.mp = B.stats(pet).mp; const f = rng.randrange(3) ? null : 'potion'; if (f) p.trip.satchel.potions += 1; return ['good', `She hugs her with all four paws: every bruise is gone! And ${coins(p, 1.8)}${f ? ' and a potion' : ''} for her trouble.`]; }) },
        { label: 'Show her the way', about: 'It is only two corridors.', run: deed(p, x, () => ['good', `Off she goes, waving. She leaves ${coins(p, 0.7)}.`]) }] };
    },
    /** Pays with what the trip brought. */
    peddler(p, x) {
      const k = 1 + 0.5 * (p.floor.depth - 1); const [potion, bag] = [Math.round(45 * k), Math.round(35 * k)];
      return { title: 'The travelling rabbit', about: '"Best prices underground! Also the only prices underground."', items: [
        { label: 'A potion', value: coinWords(potion), off: need(p, potion), about: 'Half her health back.', stay: true, run: deed(p, x, () => { pays(p, potion); p.trip.satchel.potions += 1; return ['good', 'A potion, still warm from the backpack.']; }, true) },
        { label: 'A surprise bag', value: coinWords(bag), off: need(p, bag), about: 'No looking, no shaking, no giving it back.', run: deed(p, x, () => { pays(p, bag); const f = world.stuff(p); if (f && f.n) return ['good', `In the bag: ${f.words}!`]; return chance(50) ? ['good', `In the bag: ${coins(p, 3.4)}! The rabbit looks a little pale.`] : ['story', 'In the bag: another bag. The rabbit is already gone.']; }) }] };
    },
    /** Double or nothing, honestly. Three rounds, then dawn comes. */
    dice(p, x) {
      const have = p.trip.satchel.coins; const own = mine(p); const round = own.dice || 0;
      const throwing = (n) => () => { let line; withPet(p, () => { pays(p, n); const won = rng.randrange(2) === 1; if (won) p.trip.satchel.coins += 2 * n; line = won ? ['good', `Seven! The ghost sighs and pays: ${coinWords(n)} won.`] : ['bad', `Two and one. ${capital(coinWords(n))} float away.`]; }); own.dice = round + 1; if (own.dice >= 3) { done(p, x); tell(p, 'story', 'Somewhere a cock crows. The ghost folds itself up and is gone.'); } tell(p, ...line); touch(p); };
      return { title: 'The ghost with two dice', about: `"Double or nothing. I have all night, three times." She has found ${have ? coinWords(have) : 'nothing'} so far.`, items: [['A few', 10], ['Half of it', Math.floor(have / 2)], ['Everything!', have]].filter(([, n], i) => !i || n > 10).map(([label, n]) => ({ label, value: coinWords(n), off: need(p, n), about: 'Double or nothing.', stay: true, run: throwing(n) })) };
    },
    /** Three answers, one try. */
    riddle(p, x) {
      const [question, right, ...wrong] = RIDDLES[x.riddle]; const answers = [right, ...wrong]; const list = answers.map((_, i) => answers[(i + x.turn) % 3]); // the right one isn't always first
      return { title: 'The very old cat', about: `"${question}"`, items: list.map((label) => ({ label, about: `"${question}"`, run: deed(p, x, () => { if (label !== right) return ['story', `"${right}," says the cat, and closes its eyes. "They never get that one."`]; const f = world.stuff(p); return ['good', `"${right}. Hm! You may pass." She could pass anyway, but now with ${coins(p, 2)}${f && f.n ? ` and ${f.words}` : ''}.`]; }) })) };
    },
    /** A prayer is free. Coins help. */
    shrine(p, x) {
      const gift = Math.round(25 * (1 + 0.5 * (p.floor.depth - 1)));
      return { title: 'A small shrine', about: 'Moss, a bell, and a donation box that looks hopeful.', items: [
        { label: 'Ring the bell', about: 'Free. Somebody may be listening.', run: deed(p, x, (pet) => { if (chance(45)) return ['story', 'The bell rings. Far away a shrine maiden turns over in her sleep.']; const full = B.stats(pet).hp; p.trip.hp = Math.min(full, p.trip.hp + Math.ceil(full * 0.25)); return ['good', 'The bell rings, and something warm goes through her: her bruises hurt less.']; }) },
        { label: 'Put coins in the box', value: coinWords(gift), off: need(p, gift), about: 'Shrine maidens notice these things.', run: deed(p, x, (pet) => { pays(p, gift); const full = B.stats(pet); const roll = rng.randrange(100); p.trip.hp = full.hp; p.trip.mp = full.mp; if (roll < 30) { p.trip.satchel.potions += 1; return ['good', 'Light everywhere! She is as good as new, and a potion stands on the step.']; } if (roll < 60) { const f = world.stuff(p); if (f && f.n) return ['good', `Light everywhere! She is as good as new, and the wind blows ${f.words} to her feet.`]; } return ['good', 'Light everywhere! She is as good as new.']; }) }] };
    },
    /** It may have teeth. */
    chest(p, x) {
      const own = mine(p); const heard = own.knocked && own.knocked.has(x.id);
      return { title: 'An odd chest', about: heard ? (x.mimic ? 'It growled. Chests don\'t growl.' : 'It sounded like wood. Good, honest wood.') : 'It stands a little crooked. Did it just breathe?', items: [
        { label: 'Open it', about: heard && x.mimic ? 'It is hungry, and full of other people\'s coins.' : 'Coins, or teeth.', run: () => {
          if (x.mimic) { if (world.roomOf(p).fight) no('Not while they are fighting in here.'); done(p, x); p.win = []; world.ambush(p, x, 'Mimic'); return; }
          deed(p, x, () => { const f = world.stuff(p); return ['good', `Only an old lock! In it: ${coins(p, 2)}${f && f.n ? ` and ${f.words}` : ''}.`]; })(); } },
        ...(heard ? [] : [{ label: 'Knock first', about: 'Politeness costs nothing.', stay: true, run: () => { if (chance(25)) { done(p, x); tell(p, 'story', 'Knock, knock. The chest grows two little legs, says "No thank you" and runs away.'); touch(p); return; } own.knocked = own.knocked || new Set(); own.knocked.add(x.id); tell(p, 'info', x.mimic ? 'Knock, knock. "Grrr."' : 'Knock, knock. Nothing but wood.'); touch(p); } }])] };
    },
  };

  /** What somebody offers p: { title, about, items: [{ label, value, about, off, stay, run }] }. */
  const offer = (p, x) => OFFERS[x.kind](p, x);
  /** She walks up to them: their words, and their window (or the numbers at the bottom). */
  function meet(p, x) {
    const o = offer(p, x); p.talks = x.id; tell(p, 'story', o.about); world.show(p, x); touch(p);
  }
  /** The one p is talking to, if both are still there. */
  function partner(p) { const x = p.floor && p.talks ? p.floor.extras[p.talks] : null; return x && x.k === p.at && left(p, x) ? x : null; }
  /** Somebody without windows chooses the i-th thing. */
  function deal(p, i) {
    const x = partner(p); if (!x) no('Nobody here has anything to choose. "search" looks around.');
    const item = offer(p, x).items[i - 1]; if (!item) no("That isn't a choice here.");
    if (item.off) no(item.off);
    item.run(); if (item.stay && partner(p)) world.show(p, x);                       // for more of the same
  }
  /** "search": the next thing in this room, for those who walk in words. Traps don't call out. */
  function search(p) {
    const x = things(p).filter((o) => o.kind !== 'trap')[0]; if (!x) no('She looks into every corner. Nothing more here.');
    touchIt(p, x);
  }
  /** "a clay pot, a lost pouch and a very old cat", or '' */
  function words(p) { const n = {}; for (const x of things(p)) if (x.kind !== 'trap') n[x.kind] = (n[x.kind] || 0) + 1; return world.list(Object.entries(n).map(([kind, many]) => (many === 1 ? KINDS[kind].name : kind === 'coins' ? 'coins here and there' : `${many} ${KINDS[kind].name.replace(/^an? /u, '')}${kind === 'pouch' ? 'es' : 's'}`))); }

  // ------------------------------------------------------------------------------ events

  const awake = (floor) => crowd(floor).filter((p) => p.send && !p.floor.rooms[p.at].fight); // who would notice
  const EVENTS = {
    moth(floor, p) { const x = place(floor, p.at, 'moth', { until: now() + MOTH_MS }); return x && 'A golden moth flutters in! Catch it before it is gone.'; },
    crumble(floor, p) { const x = place(floor, p.at, pick(['pot', 'pouch', 'pouch', 'coins'])); return x && 'The ceiling rumbles. Dust, a pebble ... and something falls down with it.'; },
    visitor(floor, p) { const x = floor.rooms[p.at].kind === 'enemy' && !floor.rooms[p.at].done ? null : person(floor, p.at, pick(PEOPLE.slice(0, 4)), { until: now() + VISIT_MS }); return x && `Footsteps! ${capital(KINDS[x.kind].name)} comes round the corner.`; },
    breeze(floor, p) {
      for (const o of awake(floor).filter((q) => q.at === p.at)) withPet(o, (pet) => { const full = B.stats(pet).hp; o.trip.hp = Math.min(full, o.trip.hp + Math.ceil(full * 0.1)); });
      return 'A warm breeze comes through the walls. It smells of honey milk, and everybody feels a little better.';
    },
  };
  /** Once a second for a floor with somebody on it. true = something moved. */
  function tick(floor) {
    let moved = false; const t = now();
    for (const x of Object.values(floor.extras)) {
      if (x.until && t >= x.until && !crowd(floor).some((p) => p.talks === x.id && p.win.length)) { // its time is over (not in the middle of a talk)
        delete floor.extras[x.id]; moved = true; for (const p of crowd(floor)) if (p.at === x.k && left(p, x)) tell(p, 'info', x.kind === 'moth' ? 'The golden moth finds a crack in the wall and is gone.' : `${capital(KINDS[x.kind].name)} walks on.`);
      } else if (x.kind === 'moth') {                                                // it flutters to a tile beside it
        const [dx, dy] = pick(Object.values(tiles.STEP)); const to = [x.x + dx, x.y + dy];
        if (tiles.walkable(floor.map, ...to) && tiles.cellOf(...to) === x.k && !Object.values(floor.extras).some((o) => o.x === to[0] && o.y === to[1])) { [x.x, x.y] = to; moved = true; }
      }
    }
    if (t < floor.next) return moved;
    floor.next = t + EVENT_MS[0] + rng.randrange(EVENT_MS[1]);                       // the next one
    const people = awake(floor); if (!people.length) return moved;
    const p = pick(people); const said = EVENTS[pick(Object.keys(EVENTS))](floor, p);
    if (!said) return moved;                                                         // no room for it
    world.all(crowd(floor).filter((o) => o.at === p.at), 'title', said); touch(...crowd(floor).filter((o) => o.at === p.at)); return true;
  }

  return { furnish, place, person, things, at, solid, touch: touchIt, offer, partner, deal, search, words, tick, EVENTS };
}

module.exports = { createExtras, KINDS, PEOPLE, WANTS, RIDDLES, EVENT_MS, MOST };
