'use strict';

/**
 * Lumi City on the BBS (SLB-17): the six cities of Sad Girl Streets from above, in plain characters. It is the SAME world as
 * the website's: the same Lumi, coins, debt, goods, market, police and people. Rules: city/streets.js; maps: city-map.js;
 * menus: the page's own (public/lumi/lumi-pet/street-ui.js), drawn as windows by menu.js. This file is only another way to look
 * and walk. It speaks the dungeon's language (events line, view, state, bye), so the BBS needs the same small program for both.
 *
 *   const city = createCity();  p = city.connect({ key, uid, name, silent, view }, send);  city.input(p, 'walk nne');
 *   city.disconnect(p, send);  city.tick() about 16 times a second (it walks people and sends what changed);  city.stop();
 *
 * Only for a linked Discord account (Doll, 2026-12-31): the coins are real SadGirlCoins. Each tile takes her PACE, as on the
 * website, however fast the keys come: else a held key would outrun every officer.
 */

const { tx, nowMs } = require('../db');
const { LumiError } = require('../errors');
const { logger } = require('../../logger');
const events = require('../events');
const save = require('../pet/save');
const users = require('../users');
const { HOUSES } = require('../pet/lumihouse');
const { TOWN, CHANNEL, cityNews } = require('../town/lumitown');
const lumipet = require('../pet/lumipet');
const lumicity = require('../city/lumicity');
const streets = require('../city/streets');
const cities = require('../city/cities');
const { STATIONS } = require('../city/police');
const menu = require('./menu');
const text = require('./text');
const C = require('../../../public/lumi/lumi-pet/city-map.js');
const St = require('../../../public/lumi/lumi-pet/street-ui.js');

const WAY = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };
const AHEAD = 2;                                                                   // steps that may wait: more would walk on after the key is up
const PING_MS = 4000;                                                              // the town forgets who is quiet
const FRAME_MS = 100;                                                              // at most ten pictures a second for each caller
// How each city looks. Letters of ink: sgc_dungeon.js on the BBS (INK). [sign for a tree, its ink, water's ink, walls, names]
const LOOK = { lumi: ['^^', 'e', 'U', 'm', 't'], bamboo: ['||', 'e', 'U', 'e', 'g'], scarlet: ['^^', 'R', 'R', 'R', 'r'], docks: ['##', 'o', 'U', 'C', 'c'], forest: ['Oo', 'm', 'U', 'm', 't'], hell: ['::', 'o', 'R', 'o', 'y'] };
const GROUND = { '=': ['  ', 'k'], '.': ['. ', 'k'], '|': ['. ', 'k'], _: ['. ', 'k'], ':': ['. ', 'k'], '~': ['" ', 'e'], w: ['~~', 'U'] };
const SPOT = { dealer: ['$$', 'y'], atm: ['At', 'g'], shark: ['Tw', 't'], jobs: ['??', 'g'], train: ['==', 'c'], work: ['Wk', 'c'] }; // who or what stands there
const LEGEND = '$$ hat Lumi   !! zz buyers   At ATM   Tw Tewi   ?? jobs   == train   [] door   P police';

const petOf = (uid) => save.peek(uid) || {};                                        // her save, if she has one already
const money = (n) => `${Number(n || 0).toLocaleString('en-US')} SGC`;

function createCity({ now = nowMs } = {}) {
  const players = new Map();                                                       // key -> player

  function tell(p, kind, line) { const x = text.ascii(line, 600); if (p.send && x) p.send({ t: 'line', k: kind, x }); }
  const no = (message) => { throw new LumiError(400, 'mud_refused', message); };
  const mapOf = (p) => cities.map(p.city);
  const nameOf = (p) => { const n = users.displayName(p.uid); return n && n !== 'Someone' ? n : p.name; }; // the account's name

  // ------------------------------------------------------------------------------ where she is

  /** Tell the town and the streets where she stands; everybody on the website sees her walk. */
  function ping(p) {
    p.pinged = now();
    if (p.home) { streets.upstairs(p.uid); HOUSES.visit(p.uid, p.uid, 'bedroom', 600, 400, 1, p.home); return; } // at her safe
    const map = mapOf(p), at = C.nearestDoor(map, p.at).replace(/^plot-/u, ''), district = p.city === cities.HOME ? C.district(map, p.at.x) : `${p.city}/down`;
    require('../routes/town').stand(p.uid, { city: p.city, at, inside: p.hiding, district, x: p.at.x, y: p.at.y, face: p.face }); // (late: the routes load us)
  }

  /** Look at everything anew: her coins and goods, what she stands at, and whether an officer holds her. */
  function refresh(p) {
    p.looked = now(); p.d = tx(() => streets.view(p.uid));
    if (p.d.city !== p.city) arrive(p, p.d.city);                                  // the train (or she took it on the website)
    const held = p.win[0] && p.win[0].cop;
    if (p.d.cop && !held) { p.queue = []; p.then = null; p.home = null; menu.open(world, p, 'street', { kind: 'street-cop' }); p.win[0].cop = true; p.hunted = false; tell(p, 'bad', `Caught! ${p.d.cop.name} has her by the coat. Fight, run, or pay!`); }
    if (!p.d.cop && held) p.win = [];
    p.near = p.home ? null : reachOf(p); p.dirty = true;
  }

  /** She gets off in a city: on the platform, or at her own front door in Lumi City when she has just come in. */
  function arrive(p, city, door = null) {
    p.city = city; p.at = C.arrive(mapOf(p), door || mapOf(p).spots.find((s) => s.kind === 'train').id, 'left');
    Object.assign(p, { queue: [], then: null, hiding: false, home: null, hunted: false, win: [] });
    ping(p); p.d = tx(() => streets.view(p.uid));
  }

  // ------------------------------------------------------------------------------ doing things

  /** Something on the street, by the website's rules. */
  function act(p, send) {
    ping(p);                                                                       // the rules ask where she stands
    const { said } = tx(() => streets.act(p.uid, send.action, { ...send, username: nameOf(p) }));
    if (send.action === 'house') { cityNews(); p.asked = 0; }                      // her new house stands there for everybody
    refresh(p); tell(p, 'good', said);
  }

  const buyerThing = (b) => ({ kind: 'customer', id: b.id, x: b.x, y: b.y, who: b }); // a Lumi who buys (city/customers.js), as something to walk up to
  /** What she stands at: a doorstep, a spot, or a customer on the next tile. */
  function reachOf(p) {
    const t = C.reach(mapOf(p), p.at), b = t ? null : C.beside(mapOf(p), p.at, streets.people(p.city));
    return b ? buyerThing(b) : t;
  }

  /** Enter: whatever is in reach. */
  function use(p) {
    const t = p.near, job = p.d.job;
    if (!t) { menu.open(world, p, 'main'); return; }
    if (t.kind === 'customer') { p.hiding = false; ping(p); refresh(p); tell(p, 'story', `${t.who.name}: "${t.who.says}"`); if (!p.d.cop) menu.open(world, p, 'street', { kind: 'street' }); return; }
    if (t.kind === 'spot') {
      if (t.spot.kind === 'work') { tell(p, 'info', `${t.spot.name}: shifts are little games with pictures. They are on the website, in Lumi City.`); return; }
      p.hiding = false; ping(p); refresh(p); if (!p.d.cop) menu.open(world, p, 'street', { kind: 'street' }); return; // out of hiding to deal
    }
    if (t.kind === 'sign') { tell(p, 'info', `This is ${t.sign.words}.`); return; }
    if (t.kind === 'gate') { tell(p, 'info', 'The way out of the city. "Leave" is in the menu (Esc).'); return; }
    if (job && job.door === t.id && job.city === p.city) { p.hiding = false; act(p, { action: 'deliver' }); return; } // the parcel first
    const own = t.kind === 'lot' && lumicity.plotsOf(p.uid).includes(t.id);
    if (t.kind === 'lot' && !own && !lumicity.deed(t.id).owner) { p.hiding = false; ping(p); refresh(p); if (!p.d.cop) menu.open(world, p, 'street', { kind: 'street' }); return; } // a plot for sale
    if (own) { p.hiding = false; ping(p); refresh(p); if (p.d.cop) return; }       // at this door: the rules remember which of her houses it is
    if (t.id === lobby(p) || own) {                                                // home: the safe in her bedroom
      p.hiding = true; ping(p); p.home = t.kind === 'lot' ? 'house' : 'flat'; ping(p); p.hunted = false; refresh(p);
      tell(p, 'story', p.home === 'flat' ? 'Up the stairs, into the bedroom. The safe hums softly.' : 'Home, into the bedroom. This house has a safe of its own.');
      menu.open(world, p, 'street', { kind: 'street' }); return;
    }
    p.hiding = true; p.hunted = false; ping(p); p.dirty = true;                    // any other door: out of sight
    if (t.id === 'tavern') menu.open(world, p, 'tavern');                          // and this one leads on, to the dungeons
    tell(p, 'story', t.kind === 'place' ? t.place.say || `${t.place.name}: she slips inside. Nobody on the street sees her in there.` : 'She crouches behind the garden fence. Nobody sees her.');
  }
  const lobby = (p) => (p.city !== cities.HOME ? null : petOf(p.uid).home_town === 'right' ? 'lobby-r' : 'lobby-l'); // her apartment building
  /** Out of her bedroom, back on the doorstep. */
  function outside(p) { if (!p.home) return; p.home = null; HOUSES.leave(p.uid); p.hiding = true; ping(p); refresh(p); }

  /** Walk to a thing and use it. */
  function goTo(p, t) {
    outside(p); p.win = []; p.queue = C.path(mapOf(p), p.at, { x: t.x, y: t.y }); if (t.kind === 'customer') p.queue.pop(); p.then = () => { refresh(p); if (p.near && p.near.id === t.id) use(p); else if (t.kind === 'customer') tell(p, 'info', `${t.who.name} has wandered off. Somebody else will want some.`); };
    if (!p.queue.length) { const f = p.then; p.then = null; f(); }
  }

  function step(p) { // One tile, if it's time. Waiting steps are ways ("n") from the keys, or tiles of a walk.
    if (!p.queue.length || p.d.cop || now() - p.stepped < C.PACE) return;
    const next = p.queue.shift(), to = typeof next === 'string' ? C.stride(mapOf(p), p.at, [WAY[next]]) : next;
    if (!to) return;                                                               // a wall
    p.stepped = now(); if (to.x !== p.at.x) p.face = to.x < p.at.x ? -1 : 1;
    p.at = to; p.hiding = false; p.sure = null; ping(p);
    const was = p.near; p.near = reachOf(p); p.dirty = true;
    if (p.near && (!was || was.id !== p.near.id) && !p.then) p.hint = true;
    if (!p.queue.length && p.then) { const f = p.then; p.then = null; f(); }
  }

  /** What she says is heard by everybody near her, on the website too. */
  function say(p, words) {
    if (p.silent) no('Guests can listen, but not talk.');
    const line = require('../routes/town').speak(p.uid, nameOf(p), { text: words }); // the website's own rules and limits
    tell(p, 'chat', `You: ${line.text}`);
  }

  // ------------------------------------------------------------------------------ windows (menu.js draws and moves them)

  const things = (p) => C.things(mapOf(p));
  const windows = {
    /** The page's own menus: every row, price and word comes from street-ui.js. */
    street(w, p, win) {
      const ctx = {
        act: (send) => act(p, send), open: (next) => menu.open(world, p, 'street', next, true), back: () => ({ name: 'Back', back: true }), home: Boolean(p.home),
        sure: (key, ask, send) => () => { if (p.sure !== key) { p.sure = key; tell(p, 'help', ask.replace('Press again!', 'Enter again: yes.')); return; } p.sure = null; act(p, send); }, // coins: asked twice
      };
      const rows = St.rows(p.d, win.arg, ctx);
      return { title: p.d.cop ? `${p.d.cop.name} - level ${p.d.cop.fight.enemy.level}` : p.d.store ? p.d.store.name : p.d.customer ? `${p.d.customer.name} (${p.d.customer.kind === 'tweak' ? 'twitchy' : 'half asleep'})` : p.d.spot.name || 'Lumi City', about: 3, items: rows.map((r) => ({ label: r.name, about: r.hint || '', back: r.back, run: r.local || null, stay: true })) };
    },
    main: (w, p) => ({ title: p.d.city_name, about: 2, items: [
      { label: 'Go to ...', about: 'She walks there by herself.', to: ['places'] },
      { label: 'My coat', about: 'What she carries, and what waits in her safes.', to: ['coat'] },
      { label: 'Say something', about: 'Everybody near you hears it, on the website too.', run: () => p.send && p.send({ t: 'type', x: 'say ' }) },
      { label: 'How it works', about: 'Debt, dealers, police, trains.', to: ['help'] },
      { label: 'Leave', about: `Back to the BBS. She waits for you in ${p.d.city_name}.`, run: 'quit' }] }),
    places(w, p) {
      const job = p.d.job, rows = [];
      const go = (label, about, t) => { if (t) rows.push({ label, about, run: () => goTo(p, t) }); };
      if (job && job.city === p.city) go('Deliver the parcel', job.address, things(p).find((t) => t.id === job.door));
      go('Home', 'Her apartment, with the safe in the bedroom.', things(p).find((t) => t.id === lobby(p)));
      for (const plot of lumicity.plotsOf(p.uid)) go(`My house, ${lumicity.address(plot).split(',')[0]}`, 'With a safe of its own.', things(p).find((t) => t.id === plot)); // only the ones in this city
      if (!lumicity.plotsOf(p.uid).some((plot) => lumicity.cityOf(plot) === p.city)) go('A plot for sale', 'A house here, with a safe of its own.', things(p).find((t) => t.kind === 'lot' && !lumicity.deed(t.id).owner));
      for (const t of things(p)) if (t.kind === 'spot' && t.spot.kind !== 'work') go(t.spot.name, St.word(t.spot.kind).hint, t);
      for (const t of things(p)) if (t.kind === 'place' && t.id !== lobby(p)) go(t.place.name, t.place.hint || '', t);
      for (const b of streets.people(p.city)) if (!b.done) go(b.name, St.wants(b).replace('·', '-'), buyerThing(b)); // last: they come and go, and the rest of the list stays put
      return { title: 'Go to ...', about: 1, items: rows };
    },
    coat(w, p) {
      const rows = p.d.bag.map((g) => ({ label: g.name, value: `${g.n}, paid ${Math.round(g.cost / g.n)} each` }));
      for (const s of p.d.stores) rows.push({ label: s.name.replace('The safe in my apartment', 'My apartment').replace('My safe at ', ''), value: `${s.used} of ${s.room}` });
      return { title: `Coat ${p.d.carrying}/${p.d.coat}`, items: rows.length ? rows : [{ label: 'Nothing at all' }] };
    },
    tavern: () => ({ title: 'The tavern', about: 2, items: [
      { label: 'Into the tavern', about: 'The fire, the shop, and the stairs to Lumi-Dungeons.', run: 'dungeon' }, { label: 'Just hide in here', about: 'Nobody on the street sees her.', back: true }] }),
    help: () => ({ title: 'How it works', items: ['Your Lumi owes Tewi 2,000 SGC. No hurry.', 'Goods wait in the safe in her bedroom.', 'Buy a plot in any city: every house', 'has a safe of its own.', 'The hat Lumi ($$) sells, in bulk only.', 'Twitchy Lumis (!!) and sleepy ones (zz)', 'buy. Each has a favourite she pays more', 'for. Other cities, other prices: trains', '(==) go everywhere.', 'She pays from her satchel. The rest is', 'in the bank: an ATM (At) moves it.', 'Police (P) only chase who carries goods.', 'Any door hides her from them. Caught?', 'Then she fights, with her own moves.', 'Honest work: parcels from the board (??).', 'It is the same city as on the website.'].map((label) => ({ label })) }),
  };
  const world = { windows, no, run: (p, line) => command(p, line) };               // what menu.js needs of a world

  // ------------------------------------------------------------------------------ the picture

  /** The city around her: two characters for each tile. */
  function picture(p) {
    const map = mapOf(p), { w, h } = p.view, W = Math.floor(w / 2), wide = map.x1 - map.x0, me = C.tileOf(map, p.at.x, p.at.y), look = LOOK[p.city];
    const c0 = wide <= W ? map.x0 - Math.floor((W - wide) / 2) : Math.max(map.x0, Math.min(map.x1 - W, me.c - Math.floor(W / 2)));
    const r0 = map.rows <= h ? -Math.floor((h - map.rows) / 2) : Math.max(0, Math.min(map.rows - h, me.r - Math.floor(h / 2)));
    const rows = Array.from({ length: h }, () => Array(w).fill(' ')), ink = Array.from({ length: h }, () => Array(w).fill(' '));
    const put = (c, r, words, colour, shift = 0) => [...words].forEach((ch, i) => { const x = 2 * (c - c0) + shift + i, y = r - r0; if (y >= 0 && y < h && x >= 0 && x < w) { rows[y][x] = ch; ink[y][x] = colour; } }); // never outside
    for (let r = Math.max(0, r0); r < Math.min(map.rows, r0 + h); r += 1) for (let c = Math.max(map.x0, c0); c < Math.min(map.x1, c0 + W); c += 1) {
      const s = map.grid[r][c - map.x0];
      if (s === 'T') { if ((c + r) % 2 === 0 || r === 0) put(c, r, look[0], look[1]); } else if (s === 'w') put(c, r, (c * 7 + r * 3) % 4 ? '~ ' : ' ~', look[2]);
      else if (s === '=' && r === map.layout.avenue[1] && c % 2 === 0) put(c, r, '--', 'k'); else if (GROUND[s]) put(c, r, ...GROUND[s]);
    }
    const house = ([c, r, cw, ch], words, wall, name, door) => {                   // walls around, its name inside, its door
      for (let y = r; y < r + ch; y += 1) put(c, y, y === r || y === r + ch - 1 ? '#'.repeat(cw * 2) : `#${' '.repeat(cw * 2 - 2)}#`, wall);
      const label = text.ascii(words, cw * 2 - 2); put(c, r + Math.floor((ch - 1) / 2), label, name, Math.floor((cw * 2 - label.length) / 2));
      const d = C.tileOf(map, door.x, door.y); put(Math.max(c, Math.min(c + cw - 1, d.c)), d.r < r ? r : r + ch - 1, '[]', 'n');
    };
    for (const b of map.places) house(b.rect, b.name, look[3], look[4], b.door);
    { const owners = p.owners; for (const l of map.lots) house(l.rect, owners.get(l.id) || 'for sale', owners.has(l.id) ? 'o' : 'e', owners.has(l.id) ? 'n' : 'k', l.door); } // plots
    for (const s of map.spots) { const t = C.tileOf(map, s.x, s.y); put(t.c, t.r - 1, ...SPOT[s.kind]); }
    for (const b of streets.people(p.city)) { const t = C.tileOf(map, b.x, b.y); put(t.c, t.r, b.kind === 'tweak' ? '!!' : 'zz', b.done ? 'k' : b.kind === 'tweak' ? 'y' : 'm'); } // who buys
    const people = p.home || p.hiding ? [] : TOWN.here(p.uid, TOWN.where(p.uid)).filter((o) => !o.inside && Number.isFinite(o.x) && Number.isFinite(o.y));
    for (const o of people) { const t = C.tileOf(map, o.x, o.y); put(t.c, t.r, '@', 'c'); }
    for (const o of STATIONS[p.city].list()) { const t = C.tileOf(map, o.x, o.y); put(t.c, t.r, o.chasing === p.uid ? 'P!' : 'P', o.chasing ? 'r' : 'u'); }
    put(me.c, me.r, '@', p.hiding ? 'k' : 't'); p.others = people;
    return { t: 'view', land: 'city', rows: rows.map((l) => l.join('')), ink: ink.map((l) => l.join('')), me: [2 * (me.c - c0), me.r - r0], spots: [] };
  }

  const fighter = (f, short) => `${'#'.repeat(Math.ceil(8 * f.hp / f.hpMax)).padEnd(8, '-')} ${f.hp}${short ? '' : `/${f.hpMax}`}`; // a little health bar

  /** The words around the picture. */
  function state(p) {
    const { d } = p, t = p.near, job = d.job, wide = p.view.w >= 66, open = menu.top(world, p);
    const here = !t ? '' : t.kind === 'customer' ? t.who.name : t.kind === 'spot' ? t.spot.name : t.kind === 'place' ? t.place.name : t.kind === 'lot' ? t.lot.address : t.kind === 'sign' ? 'the sign' : 'the gate';
    const does = !t ? 'menu' : job && job.door === t.id && job.city === p.city ? 'deliver the parcel' : t.id === lobby(p) || (t.kind === 'lot' && lumicity.plotsOf(p.uid).includes(t.id)) ? 'home, to the safe' : here;
    return {
      t: 'state', place: text.ascii(p.home ? 'Her bedroom' : C.streetAt(mapOf(p), p.at.x, p.at.y), 40), level: petOf(p.uid).level || 1, trial: false, sgc: d.coins, here: p.others.length, foes: [], turn: d.cop ? Math.max(0, Math.ceil(d.cop.until / 1000)) : 0,
      hp: 1, hpMax: 1, mp: 0, mpMax: 0, bag: '',                                   // (an older BBS program wants them)
      line: d.cop ? (wide ? `She ${fighter(d.cop.fight.player)} MP ${d.cop.fight.player.mp}/${d.cop.fight.player.mpMax}   Police ${fighter(d.cop.fight.enemy)}` : `She ${fighter(d.cop.fight.player, true)} MP ${d.cop.fight.player.mp} Cop ${fighter(d.cop.fight.enemy, true)}`) : `${d.debt ? (wide ? `Tewi: ${money(d.debt)}` : `Tewi ${d.debt}`) : 'No debt!'}${wide ? `   Satchel ${money(d.satchel)}   ` : `  Bag ${d.satchel}  `}Coat ${d.carrying}/${d.coat}${p.hunted ? '   POLICE! RUN!' : p.hiding && !p.home ? '   hidden' : job ? `   Parcel: ${text.ascii(job.address, wide ? 18 : 14)}` : ''}`,
      choices: open ? menu.labels(world, p) : [],
      keys: d.cop ? 'Arrows move   Enter: choose' : open ? `Arrows move   Enter: choose   Esc: ${p.win.length > 1 ? 'back' : 'close'}` : wide ? `Arrows walk   Enter: ${does}   Esc: menu   Tab: go to` : `Enter: ${text.ascii(does, 18)}  Esc: menu`,
    };
  }

  function flush(p) { // Sends her what changed.
    if (!p.send || p.quit || now() - p.sent < FRAME_MS) return;                   // (nothing more after goodbye)
    if (now() - p.asked > 5000) { p.asked = now(); p.owners = new Map(lumicity.view(p.uid).lots.filter((l) => l.owner).map((l) => [l.id, l.owner.name])); } // who lives where: seldom changes
    const base = picture(p), v = menu.top(world, p) ? menu.draw(world, p, base, p.view) : base, sign = JSON.stringify(v);
    if (sign !== p.drawn) { p.drawn = sign; p.sent = now(); p.send(v); p.dirty = true; }
    if (p.dirty) { const s = state(p), said = JSON.stringify(s); p.dirty = false; if (said !== p.told) { p.told = said; p.send(s); } }
  }

  // ------------------------------------------------------------------------------ coming, typing, going

  function command(p, line) {
    const words = String(line).replace(/[^\P{C}]/gu, '').trim(), [first, ...more] = words.split(/\s+/u), rest = more.join(' ');
    if (first === 'quit') { p.quit = true; tell(p, 'info', `See you soon! She waits in ${p.d.city_name}.`); if (p.send) p.send({ t: 'bye' }); return; }
    if (first === 'dungeon') { p.quit = true; if (p.send) p.send({ t: 'bye', to: 'dungeon' }); return; } // the BBS opens Lumi-Dungeons next
    if (first === 'esc') { if (p.d.cop && p.win.length < 2) no('I have to answer first!'); /* out of Attack or Magic is fine */ if (!menu.top(world, p)) menu.open(world, p, 'main'); else menu.back(world, p); if (!p.win.length) outside(p); return; }
    if (first === 'walk' && /^[nesw]{1,40}$/u.test(rest)) {
      if (menu.top(world, p)) { menu.steps(world, p, [...rest]); p.sure = null; return; }
      if (p.then || p.queue.some((q) => typeof q !== 'string')) { p.queue = []; p.then = null; } // the arrows take over from a walk
      p.queue = [...p.queue, ...rest].slice(0, AHEAD); step(p); return;
    }
    if (first === 'use') { if (menu.top(world, p)) menu.use(world, p); else use(p); if (!p.win.length) outside(p); return; }
    if (/^\d{1,2}$/u.test(first) && !rest) { menu.pick(world, p, Number(first)); if (!p.win.length) outside(p); return; }
    if (first === 'book') { if (!p.d.cop) menu.open(world, p, 'places'); return; } // Tab
    if (first === 'say' && rest) { say(p, rest); return; }
    if (['help', '?'].includes(first)) { if (!p.d.cop) menu.open(world, p, 'help'); tell(p, 'help', LEGEND); return; }
    if (words) no('The arrows walk, Enter uses what is near, Esc opens the menu. To talk: say hello');
  }

  function input(p, line, pick = null) {
    if (players.get(p.key) !== p) return;
    try {
      if (pick !== null && /^\d+$/u.test(line)) { const l = menu.labels(world, p); if (!l || l[Number(line) - 1] !== pick) no('Too late, something changed. Look at the menu again.'); } // a late key never buys something else
      command(p, line);
    } catch (error) {
      if (!(error instanceof LumiError)) { logger.error(`Lumi City on the BBS: ${error.stack || error.message}`); tell(p, 'bad', 'Something went wrong there. Please try again.'); } else tell(p, 'bad', error.message);
      p.sure = null; try { refresh(p); } catch { /* the next look will do */ }
    }
    p.dirty = true; flush(p);
  }

  function connect({ key, uid = null, name, silent = false, view = null }, send) {
    const old = players.get(key);
    if (old && old.send) { tell(old, 'bad', 'You opened Lumi City somewhere else. This window closes.'); old.send({ t: 'bye' }); } // one at a time
    const p = { key, uid, name: text.ascii(name, 25) || 'Somebody', silent, send, view: view && { ...view, book: view.book || view.h }, win: [], queue: [], then: null, stepped: 0, face: 1, home: null, hiding: false, hunted: false, sure: null, near: null, others: [], owners: new Map(), asked: 0, drawn: '', told: '', sent: 0, dirty: true, looked: 0, pinged: 0 };
    if (!uid || !p.view) { tell(p, 'bad', uid ? 'Lumi City needs a screen that can draw.' : 'Lumi City needs your own Lumi: link Discord first (You > Discord).'); send({ t: 'bye' }); return p; }
    players.set(key, p);
    const was = streets.whereIs(uid), { city } = tx(() => streets.view(uid));
    arrive(p, city, city === cities.HOME ? (petOf(uid).home_town === 'right' ? 'lobby-r' : 'lobby-l') : null);
    if (was && !was.inside && was.city === city && was.x !== null) { p.at = C.snap(mapOf(p), was); ping(p); } // she was just out there on the website: on she goes
    refresh(p); if (p.d.job || p.d.debt < streets.RULES.debt || p.d.carrying) tell(p, 'title', `Welcome back to ${p.d.city_name}, ${p.name}!`);
    else { tell(p, 'title', `Welcome to ${p.d.city_name}, ${p.name}!`); tell(p, 'story', 'A bad deal, and now your Lumi owes Tewi 2,000 SGC. No hurry. The first goods wait in the safe at home: press Enter at her door.'); }
    tell(p, 'help', LEGEND); flush(p);
    return p;
  }

  function disconnect(p, send = p.send) {
    if (players.get(p.key) !== p || p.send !== send) return;                       // replaced meanwhile
    players.delete(p.key); p.send = null;
    if (!p.home && p.quit) { p.hiding = true; ping(p); }                           // left on purpose: off the street. A dropped line leaves her standing there for a moment, as a closed page does
    HOUSES.leave(p.uid); if (TOWN.leave(p.uid)) events.publish(CHANNEL, 'moved', { kind: 'moved' });
  }

  function tick() {
    for (const p of players.values()) {
      try {
        step(p);
        if (now() - p.pinged > PING_MS) ping(p);
        if (now() - p.looked > (p.d.cop ? 1000 : 3000)) refresh(p);
        if (p.hint) { p.hint = false; p.dirty = true; }
        flush(p);
      } catch (error) { logger.error(`Lumi City on the BBS: ${error.stack || error.message}`); p.looked = p.pinged = now(); p.queue = []; if ((p.broken = (p.broken || 0) + 1) > 20 && p.send) { tell(p, 'bad', 'Something is wrong here. Please come back in a moment.'); p.send({ t: 'bye' }); players.delete(p.key); } } // one player's trouble never stops the others, and never fills the log
    }
  }

  const off = events.subscribe(CHANNEL, ({ event, data }) => {                     // what happens in town
    for (const p of players.values()) {
      if (event === 'said' && data.line && data.line.uid !== p.uid && data.line.place === (p.home ? null : TOWN.where(p.uid))) tell(p, 'chat', `${data.line.name}: ${data.line.text}`);
      if (event !== 'street' || data.uid !== p.uid) continue;
      if (data.what === 'chase') { p.hunted = true; tell(p, 'bad', 'The police! Run, or slip through a door!'); }
      if (data.what === 'lost') { p.hunted = false; tell(p, 'good', 'Phew... she lost them.'); }
      if (data.what === 'caught') p.looked = 0;                                    // the next tick asks what now
      p.dirty = true;
    }
  });

  return { players, connect, disconnect, input, tick, refresh, stop: off };
}

module.exports = { createCity };
