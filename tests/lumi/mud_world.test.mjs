// Lumi-Dungeons MUD (src/lumi/mud): the shared world. Real saves, real coins and the website's own rules, on a throwaway
// database, a fake clock and seeded dice. The door (routes/mud.js) is tested in mud_door.test.mjs.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { env, player, setPet, petOf, coins, Seeded, solveSokoban, B, D, P, save, tx, T0 } from "./dungeon_helpers.mjs";

import { setBalance } from "./lumi_env.mjs";

const require = createRequire(import.meta.url);
const W = require("../../src/lumi/mud/world.js");                              // the game
const trips = require("../../src/lumi/mud/trips.js");                          // saved trips
const streets = require("../../src/lumi/city/streets.js"); const { KINDS } = require("../../src/lumi/mud/extras.js"); // one satchel with the streets; the little things
const party = require("../../src/lumi/party/lumiparty.js");                    // the website's parties
const PLACE = "moonlit-shrine";                                                // open from level 1

let clock; let world; let seed = 1;
beforeEach(() => { clock = T0; env.db.setClock(() => clock); seed += 1; world = W.createWorld({ now: () => clock, rng: Seeded(seed) }); });
const satchel = (uid) => streets.pocket(uid).satchel;                            // SGC she carries
after(() => { env.db.setClock(null); env.lumi.stopLumiGames(); });

/** Somebody at a screen: remembers what they were told. */
function visitor(name, { uid = null, ...rest } = {}) {
  const me = { name, uid, lines: [], state: null, ended: false };
  me.send = (e) => { if (e.t === "line") me.lines.push(e.x); else if (e.t === "state") me.state = e; else if (e.t === "view") me.view = e; else me.ended = true; };
  me.open = () => { me.p = world.connect({ key: uid ? `u${uid}` : `t-${name.toLowerCase()}`, uid, name, ...rest }, me.send); return me; };
  me.do = (line) => { me.lines.length = 0; world.input(me.p, line); return me.lines.join("\n"); };
  return me.open();
}
const strong = (uid, fields = {}) => setPet(uid, { level: 20, ...fields });    // a Lumi who wins her fights
/** Puts somebody in the first room of a kind (as if they had walked there). */
function put(v, kind) {
  const k = Object.keys(v.p.floor.rooms).find((x) => v.p.floor.rooms[x].kind === kind);
  v.p.prev = v.p.floor.start; v.p.at = k; v.p.facing = null; v.p.floor.mine.get(v.p.key).seen.add(k); return k;
}
/** Stands next to a room, so that one step leads into it: [way]. */
function nextTo(v, k) {
  const way = D.BACK[v.p.floor.rooms[k].exits[0]]; const from = D._step(k, v.p.floor.rooms[k].exits[0]);
  v.p.at = from; v.p.floor.mine.get(v.p.key).seen.add(from); return { n: "north", e: "east", s: "south", w: "west" }[way];
}
const den = (v) => Object.keys(v.p.floor.rooms).find((x) => v.p.floor.rooms[x].kind === "enemy" && !v.p.floor.rooms[x].done);
const fightOut = (...all) => { for (let i = 0; i < 400; i += 1) { const v = all.find((x) => x.state.turn > 0); if (!v) return; v.do(v.state.mp >= 6 ? "hit 1" : "hit 1"); } throw new Error("a fight without an end"); };

test("the tavern: look, places, help, and two people see and hear each other", () => {
  const a = visitor("Anna", { uid: player() }); const b = visitor("Bea");
  assert.match(a.lines.join("\n"), /Bea comes in/); assert.equal(a.state.place, "Tavern");
  assert.match(a.do("go"), /1\. Moonlit Shrine/); assert.match(a.do("help"), /north east south west/);
  b.lines.length = 0; a.do("say h\u00e9llo \u{1F600} <b>"); assert.deepEqual(b.lines, ["Anna says: hello <b>"]); // plain ASCII
  b.do("tell anna psst"); assert.match(a.lines.at(-1), /Bea tells you: psst/);
  a.do("ignore bea"); a.lines.length = 0; b.do("shout hey"); assert.deepEqual(a.lines, []);
  assert.match(a.do("dance"), /"help" shows/); assert.match(a.do("me"), /level 1/); assert.match(a.do("who"), /Bea: level 1.*trial Lumi/);
});

test("guests listen but can't talk; a flood is stopped", () => {
  const g = visitor("Guest", { guest: true, silent: true }); const a = visitor("Anna");
  for (const c of ["say hi", "shout hi", "tell anna hi", "emote waves"]) assert.match(g.do(c), /Guests can listen/);
  for (let i = 0; i < 8; i += 1) assert.match(a.do(`say ${i}`), /You say/);
  assert.match(a.do("say 9"), /Slow down/); clock += 11_000; assert.match(a.do("say 10"), /You say/);
});

test("nobody can be in two places: website and BBS shut each other out", () => {
  const uid = player(); const a = visitor("Anna", { uid });
  tx(() => P.dungeonStart(uid, PLACE, clock, Seeded(3))); assert.match(a.do("go 1"), /exploring in Dungeon Classic/);
  tx(() => P.dungeonAct(uid, "abandon", { now: clock })); a.do("go 1"); assert.ok(trips.onTrip(uid));
  assert.throws(() => tx(() => P.dungeonStart(uid, PLACE, clock)), /out in Lumi Dungeons/);
  assert.throws(() => tx(() => P.fightStart(uid, "common", clock)), /out exploring/);
  assert.throws(() => tx(() => party.create(uid, "Anna", clock)), /out in Lumi Dungeons/);
  a.do("give up"); assert.ok(trips.onTrip(uid), "it asks first"); a.do("give up"); assert.ok(!trips.onTrip(uid));
  tx(() => party.create(uid, "Anna", clock)); assert.match(a.do("go 1"), /in a party/);
});

test("places open by level, and two people walk the same floor", () => {
  const a = visitor("Anna", { uid: player() }); const b = visitor("Bea", { uid: player() });
  const late = D.CATALOG.environments.findIndex((e) => e.opens > 1); assert.match(a.do(`go ${late + 1}`), /opens at level/);
  a.do("go shrine"); b.do("go 1"); assert.equal(a.p.floor, b.p.floor); assert.match(a.lines.join("\n"), /Bea's Lumi arrives/); assert.equal(a.state.here, 1);
  assert.match(a.do("map"), /@/); b.lines.length = 0; const way = a.p.floor.rooms[a.p.at].exits[0];
  if (a.p.floor.rooms[D._step(a.p.at, way)].kind !== "vault") { a.do(way); assert.match(b.lines.join("\n"), /Anna's Lumi goes/); }
});

test("a won fight alone: the website's EXP, coins only in the satchel, the creature comes back", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid }); const purse = coins(uid); a.do("go 1");
  const k = den(a); const exp = petOf(uid).exp; a.do(nextTo(a, k)); assert.ok(a.state.turn > 0); assert.equal(a.state.foes.length, 1);
  assert.match(a.do("north"), /middle of a fight/); assert.match(a.do("home"), /middle of a fight/);
  fightOut(a); assert.equal(a.state.foes.length, 0);
  const room = a.p.floor.rooms[k]; assert.ok(room.done); assert.ok(petOf(uid).exp > exp || petOf(uid).level > 20); assert.ok(a.p.trip.satchel.coins > 0); assert.equal(coins(uid), purse);
  assert.equal(petOf(uid).wins, 1); clock += W.RESPAWN_MS + 1000; world.tick(); assert.ok(room.done, "not while somebody stands there");
  a.p.at = a.p.floor.start; world.tick(); assert.ok(!room.done);
});

test("fighting side by side: turns, both rewarded, a watcher who does nothing gets nothing", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1");
  const k = den(a); a.do(nextTo(a, k)); const step = nextTo(b, k); b.do(step);
  const { fight } = a.p.floor.rooms[k]; assert.equal(fight.lumis.length, 2); assert.equal([a, b].filter((v) => v.state.turn > 0).length, 1);
  const waits = a.state.turn > 0 ? b : a; assert.match(waits.do("hit 1"), /turn/);
  for (const f of fight.foes) { f.hp = f.hpMax = 100_000; } for (const l of fight.lumis) l.dodge = 1000;   // long enough to look around
  const idle = b; for (let i = 0; i < 6 && !fight.outcome; i += 1) { if (a.state.turn > 0) a.do("defend"); else { clock += W.TURN_MS + 1; world.tick(); } }
  assert.match(idle.lines.join("\n") + a.lines.join("\n"), /defends|braces/); const [ea, eb] = [petOf(ua).exp, petOf(ub).exp];
  for (const f of fight.foes) f.hp = 1; for (const f of fight.foes) f.dodge = 0;
  for (let i = 0; i < 60 && a.p.floor.rooms[k].fight; i += 1) { if (a.state.turn > 0) a.do("hit 1"); else { clock += W.TURN_MS + 1; world.tick(); } }
  assert.ok(petOf(ua).exp > ea, "she fought"); assert.equal(petOf(ub).exp, eb, "she slept");
});

test("a strong friend can't carry a beginner: creatures count as at most a little above her level", () => {
  const [ua, ub] = [player(), player()]; strong(ua, { level: 45 }); const a = visitor("Anna", { uid: ua }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1");
  const k = den(a); a.do(nextTo(a, k)); b.do(nextTo(b, k)); const { fight } = a.p.floor.rooms[k]; const most = fight.foes.length * (15 + 3 * 3 + 40);
  for (const l of fight.lumis) { l.hp = l.hpMax = 1e6; } for (const f of fight.foes) f.hp = 1;
  for (let i = 0; i < 60 && a.p.floor.rooms[k].fight; i += 1) (a.state.turn > 0 ? a : b).do(b.state.turn > 0 ? "defend" : i > 3 ? "hit 1" : "defend");
  const pet = petOf(ub); let total = pet.exp; for (let l = 1; l < pet.level; l += 1) total += B.levelThreshold(l); assert.ok(total <= most, `${total} EXP, at most ${most}`);
});

test("too slow: she defends when the time is up, and an unreachable player is only waited for briefly", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid }); a.do("go 1"); const k = den(a); a.do(nextTo(a, k)); const { fight } = a.p.floor.rooms[k];
  fight.foes[0].hp = fight.foes[0].hpMax = 1e6; fight.lumis[0].hp = fight.lumis[0].hpMax = 1e6;
  const t = fight.turn; clock += W.TURN_MS - 1000; world.tick(); assert.equal(fight.turn, t); clock += 2000; world.tick(); assert.equal(fight.turn, t + 1); assert.match(a.lines.join("\n"), /Time is up/);
  world.disconnect(a.p); clock += W.GONE_TURN_MS + 1; world.tick(); assert.equal(fight.turn, t + 2);
});

test("beaten: satchel gone, home hurt, back in the tavern", () => {
  const uid = player(); const a = visitor("Anna", { uid }); a.do("go 1"); a.p.trip.satchel.coins = 500; const purse = coins(uid); const k = den(a); a.do(nextTo(a, k));
  const { fight } = a.p.floor.rooms[k]; fight.lumis[0].hp = 1; fight.lumis[0].dodge = 0; fight.foes[0].hp = fight.foes[0].hpMax = 1e6;
  for (let i = 0; i < 80 && a.p.trip; i += 1) { if (a.p.floor.rooms[k].fight) fight.lumis[0].hp = Math.min(1, fight.lumis[0].hp); a.do("hit 1"); }
  assert.equal(a.p.trip, null); assert.equal(a.state.place, "Tavern"); assert.ok(!trips.onTrip(uid)); assert.equal(petOf(uid).wound, 1); assert.equal(petOf(uid).losses, 1); assert.equal(coins(uid), purse);
  assert.match(a.do("drink"), /No potions|better/); assert.match(a.do("go 1"), /still very tired: 1 health/);
});

test("running: alone it ends the fight; with friends only she leaves", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1");
  const k = den(a); a.do(nextTo(a, k)); const from = a.p.prev; b.do(nextTo(b, k)); const { fight } = a.p.floor.rooms[k]; for (const x of [...fight.foes, ...fight.lumis]) x.hp = x.hpMax = 1e6;
  for (let i = 0; i < 80 && a.p.at === k; i += 1) (a.state.turn > 0 ? a.do("run") : b.do("defend"));
  assert.equal(a.p.at, from); assert.equal(b.p.at, k); assert.ok(b.p.floor.rooms[k].fight, "the other fights on");
  for (let i = 0; i < 80 && b.p.at === k; i += 1) b.do("run"); assert.notEqual(b.p.at, k); assert.equal(a.p.floor.rooms[k].fight, null); assert.ok(!a.p.floor.rooms[k].done);
});

test("chests, keys, vaults and games are everybody's own; home pays once", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1");
  put(a, "treasure"); put(b, "treasure"); a.do("take"); b.do("take"); assert.ok(a.p.trip.satchel.coins > 0 && b.p.trip.satchel.coins > 0); assert.match(a.do("take"), /nothing here for you/);
  put(a, "game"); const before = a.p.trip.satchel.coins; if (a.p.floor.rooms[a.p.at].game.kind === "cups") a.do("cup 1"); else for (let i = 0; i < 40 && a.p.trip.satchel.coins === before; i += 1) a.do(`turn ${(i % 8) + 1}`);
  assert.ok(a.p.trip.satchel.coins > before); assert.match(a.do("home"), /where your Lumi came in/); a.p.at = a.p.floor.start;
  const purse = coins(ua); const said = a.do("home"); assert.match(said, /She brought \d+ SGC/); assert.ok(satchel(ua) > 0); assert.equal(coins(ua), purse, "in the satchel, not in the bank yet"); assert.equal(a.p.trip, null); assert.ok(!trips.onTrip(ua)); const after1 = satchel(ua); a.do("home"); assert.equal(satchel(ua), after1);
});

for (const kind of ["key", "sokoban", "lights", "runes"]) {
  test(`the vault's lock: ${kind}`, () => {
    const uid = player(); strong(uid); const a = visitor("Anna", { uid }); a.do("go 1"); const { rooms } = a.p.floor; const k = Object.keys(rooms).find((x) => rooms[x].kind === "vault"); const { lock } = rooms[k];
    if (kind === "key") Object.assign(lock, { kind });                                                      // the lock we want
    else { let made = D._lock(1, Seeded(1)); for (let i = 2; made.kind !== kind; i += 1) made = D._lock(1, Seeded(i)); rooms[k].lock = made; }
    const way = nextTo(a, k); a.do(way); assert.equal(a.p.facing, k); assert.notEqual(a.p.at, k); a.do("take"); assert.ok(!a.p.floor.mine.get(a.p.key).taken.has(k), "the vault stays shut");
    if (kind === "key") { assert.match(a.do("unlock"), /need a key/); a.p.floor.mine.get(a.p.key).keys = 1; a.do("1"); }
    if (kind === "sokoban") { const answer = solveSokoban(D.SOKOBAN.find((l) => l.id === rooms[k].lock.level).rows); assert.match(a.do("push xyz"), /u, d, l and r/); a.do(`push ${answer.slice(0, 2)}`); a.do("restart"); a.do(`push ${answer.slice(0, 3)}`); a.do(`push ${answer.slice(3)}`); }
    if (kind === "lights") { const { board, size } = rooms[k].lock; let found = null; for (let m = 1; m < 2 ** (size * size) && !found; m += 1) { const p = [...Array(size * size).keys()].filter((i) => m & (1 << i)); if (D.lightsSolved(board, size, p)) found = p; } a.do("press 99"); a.do(`press ${found.map((i) => i + 1).join(" ")}`); }
    if (kind === "runes") { const { code } = rooms[k].lock; const wrong = D.RUNES.find((r) => r !== code[0]); assert.match(a.do(`runes ${[wrong, ...code.slice(1)].join(" ")}`), /7 tries left/); a.do(`runes ${code.join(" ")}`); }
    assert.equal(a.p.at, k, a.lines.join("\n")); assert.match(a.do("take"), /./); assert.ok(a.p.trip.satchel.coins >= 30); assert.ok(rooms[k].open);
  });
}

test("the stairs lead deeper, and a dropped line or a restart loses nothing", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid }); a.do("go 1"); a.p.trip.satchel.coins = 77; put(a, "stairs"); a.do("down"); assert.equal(a.p.floor.depth, 2);
  put(a, "stairs"); const { at } = a.p; const old = a.p; world.disconnect(a.p); a.open(); assert.equal(a.p, old); assert.equal(a.p.at, at, "the same place"); // a short break
  world.disconnect(a.p); clock += W.GONE_MS + 1; world.tick(); assert.equal(world.players.size, 0);                                                   // a long one
  world = W.createWorld({ now: () => clock, rng: Seeded(99) }); trips.allAway(clock); a.open(); assert.equal(a.p.floor.depth, 2); assert.equal(a.p.trip.satchel.coins, 77); assert.equal(trips.get(uid, clock).away, 0);
});

test("a trip nobody comes back to is over after two hours, and the website works again", () => {
  const uid = player(); const a = visitor("Anna", { uid }); a.do("go 1"); a.p.trip.satchel.coins = 77; const purse = coins(uid); a.do("quit"); assert.ok(a.ended); world.disconnect(a.p); assert.equal(world.players.size, 0);
  clock += trips.AWAY_MS - 1000; world.tick(); assert.ok(trips.onTrip(uid, clock)); clock += 62_000; world.tick(); assert.ok(!trips.onTrip(uid, clock)); assert.equal(coins(uid), purse); tx(() => P.dungeonStart(uid, PLACE, clock));
});

test("a second window takes over; the old one can't throw her out", () => {
  const uid = player(); const a = visitor("Anna", { uid }); const b = visitor("Anna", { uid }); assert.ok(a.ended); assert.equal(a.p, b.p); world.disconnect(a.p, a.send); assert.equal(world.players.size, 1); assert.ok(b.p.send);
});

test("the shop charges the website's prices, a trial Lumi can't buy, and nothing is sold on a trip", () => {
  const uid = player(); const a = visitor("Anna", { uid }); const t = visitor("Trial"); const purse = coins(uid); const cost = env.tuning.scalePrice("battle", "potion", B.POTION_PRICE);
  a.do("buy potion 2"); assert.equal(petOf(uid).potions, 2); assert.equal(coins(uid), purse - 2 * cost); assert.match(t.do("buy potion"), /no purse/); assert.match(a.do("buy moon"), /Buy what/); assert.match(a.do("shop"), /X-Attack/); assert.match(a.do("shop mods"), /SGC/);
  a.do("go 1"); assert.match(a.do("buy potion"), /in the tavern/);
});

test("skills, moves, mods and stats like on the website", () => {
  const uid = player(); strong(uid, { stat_points: Object.fromEntries(B.STAT_KEYS.map((k) => [k, 0])), auto_stats: false }); const a = visitor("Anna", { uid }); const node = B.CATALOG.trees[0].nodes[0];
  assert.match(a.do("skills"), /0\/8/); assert.match(a.do(`skills ${B.CATALOG.trees[0].name}`), new RegExp(node.name.slice(0, 5))); a.do(`learn ${node.name}`); assert.deepEqual(petOf(uid).skills, [node.id]); assert.match(a.do(`learn ${node.name}`), /already knows/);
  a.do("raise attack 3"); assert.equal(petOf(uid).stat_points.attack, 3); a.do("auto"); assert.equal(B.statPointsLeft(petOf(uid)), 0); assert.match(a.do("moves"), /\[x\]/); assert.match(a.do("mods"), /cybertek/); assert.match(a.do("stats"), /Attack/);
});

test("a trial Lumi: plays everything, is stored nowhere", () => {
  const rows = () => env.db.getDb().prepare("SELECT (SELECT COUNT(*) FROM lumi_pets) + (SELECT COUNT(*) FROM lumi_mud_trips) AS n").get().n; const n = rows();
  const g = visitor("Guest", { guest: true, silent: true }); g.do("go 1"); put(g, "treasure"); g.do("take"); g.p.at = g.p.floor.start; assert.match(g.do("home"), /trial Lumi has no purse/); assert.equal(rows(), n);
});

test("choices: a number does what it says", () => {
  const a = visitor("Anna"); assert.equal(a.state.choices[0], "Explore"); assert.match(a.do("1"), /Where to/); a.do("go 1"); const way = a.state.choices.findIndex((c) => /North|East|South|West/.test(c)) + 1; assert.ok(way > 0); assert.ok(a.state.choices.length <= 9); assert.match(a.do("9 9"), /help/);
  world.input(a.p, "1", "Something else"); assert.match(a.lines.at(-1), /Too late/); a.lines.length = 0; world.input(a.p, "1", a.state.choices[0]); assert.ok(!/Too late/.test(a.lines.join()));
});

test("play by machine: 40 random players, 6000 steps, no bug, no lost or invented coin", () => {
  const rng = Seeded(4242); const errors = []; const { logger } = require("../../src/logger.js"); const real = logger.error; logger.error = (m) => errors.push(m);
  try {
    const many = Array.from({ length: 40 }, (_, i) => { const uid = i % 4 ? player() : null; if (uid && i % 3) setPet(uid, { level: 1 + (i % 45) }); return visitor(`P${i}`, { uid, view: i % 3 ? { w: 42 + 36 * (i % 2), h: 9, book: i % 4 ? 14 + (i % 5) : 0 } : null }); });      // two of three on the map
    const money = () => env.db.getDb().prepare("SELECT ROUND(SUM(balance), 2) AS n FROM accounts").get().n; const all = money();   // every purse, shop and bank together
    const words = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "north", "east", "south", "west", "take", "down", "home", "map", "look", "go 1", "go 3", "go 5", "hit 1", "hit 2 b", "defend", "run", "potion", "aim", "unlock", "cup 2", "turn 3", "turn 6", "press 1 2", "runes 1 2 3 4", "push ud", "back", "say hi", "give up", "me", "drink", "buy potion", "xattack", "", "", "walk nnnnnn", "walk eeeeeeee", "walk ssssss", "walk wwwwwwww", "walk nwse", "walk eeennn", "use", "rune sun", "rune star", "close", "skills", "shop", "go", "book", "stats", "skills mage", "moves", "mods", "book next", "book tree", "book place", "book reset", "use", "use", "use", "use", "esc", "esc", "walk s", "walk n", "walk e", "walk w", "walk ss", "item 2", "item 6", "item 40", "who", "help"];
    for (let i = 0; i < 6000; i += 1) {
      const v = many[rng.randrange(many.length)]; clock += rng.randrange(900);
      if (rng.randrange(150) === 0) { world.disconnect(v.p, v.send); v.open(); } else v.do(words[rng.randrange(words.length)]);
      if (i % 5 === 0) world.tick();
      assert.ok(!/undefined|NaN|\[object/.test(v.lines.join("\n") + JSON.stringify(v.state) + JSON.stringify(v.view || {})), v.lines.join("\n"));
      if (v.view) { assert.ok(v.view.rows.length === (v.view.land === "book" ? v.p.view.book : v.p.view.h) && v.view.rows.every((l) => l.length <= v.p.view.w)); if (v.view.me[0] >= 0) assert.equal(v.view.rows[v.view.me[1]][v.view.me[0]], "@", v.view.rows.join("\n")); }
      if (v.uid) assert.equal(trips.onTrip(v.uid, clock), Boolean(v.p.trip), "saved and played trip agree");
      if (v.state.keys) assert.ok(v.state.keys.length <= v.p.view.w, v.state.keys);
      for (const f of [...world.floors.values()]) for (const r of Object.values(f.rooms)) if (r.fight) assert.ok(r.fight.lumis.some((l) => l.hp > 0 && !l.gone) && !r.fight.outcome, "no dead fight stays behind");
    }
    assert.equal(money(), all, "coins only moved between accounts");
  } finally { logger.error = real; }
  assert.deepEqual(errors, []);
});

// ---------------------------------------------------------------- seen from above (tiles.js)

const tiles = require("../../src/lumi/mud/tiles.js"); const VIEW = { w: 78, h: 12 };
const BACKWARDS = { north: "s", south: "n", east: "w", west: "e" };
/** The steps from where v stands to a tile, the shortest way over open floor. */
function route(v, [tx, ty]) {
  const { map, rooms } = v.p.floor; const from = `${v.p.x},${v.p.y}`; const came = new Map([[from, ""]]); const queue = [[v.p.x, v.p.y]];
  for (const [x, y] of queue) { if (x === tx && y === ty) break; for (const [way, [dx, dy]] of Object.entries(tiles.STEP)) { const k = `${x + dx},${y + dy}`; const room = rooms[tiles.cellOf(x + dx, y + dy)]; const thing = Object.values(v.p.floor.extras).find((o) => o.x === x + dx && o.y === y + dy); if (!came.has(k) && !(thing && KINDS[thing.kind].solid && k !== `${tx},${ty}`) && !(thing && ['trap', 'pouch', 'moth'].includes(thing.kind) && k !== `${tx},${ty}`) && tiles.walkable(map, x + dx, y + dy) && !(room.lock && !room.open)) { came.set(k, came.get(`${x},${y}`) + way); queue.push([x + dx, y + dy]); } } }
  return came.get(`${tx},${ty}`);
}

test("every floor on the map: all rooms can be reached, things lie off the straight ways, places differ", () => {
  for (let i = 0; i < 300; i += 1) {
    const env = D.CATALOG.environments[i % 12].id; const rng = Seeded(i); const f = D.generate(env, 1 + (i % 6), rng, { decor: [], mods_owned: [] }); const m = tiles.build(f.rooms, env, rng);
    const seen = new Set([m.spot[f.start].join()]); const queue = [m.spot[f.start]]; for (const [x, y] of queue) for (const [dx, dy] of Object.values(tiles.STEP)) { const k = `${x + dx},${y + dy}`; if (!seen.has(k) && tiles.walkable(m, x + dx, y + dy)) { seen.add(k); queue.push([x + dx, y + dy]); assert.ok(f.rooms[tiles.cellOf(x + dx, y + dy)], "every tile belongs to a room"); } }
    for (const [k, [x, y]] of Object.entries(m.spot)) { assert.ok(seen.has(`${x},${y}`), `${k} of floor ${i}`); assert.equal(tiles.cellOf(x, y), k); const [mx, my] = tiles.middle(k); assert.ok(x !== mx && y !== my); }
    for (const row of m.grid) assert.ok(!/[@$%?><+A-Z]/.test(row.join("")), "ornaments aren't signs");
  }
});

test("the tavern from above: walls hold, two see each other, the counter is the shop, the door leads out", () => {
  const a = visitor("Anna", { uid: player(), view: VIEW }); const b = visitor("Bea", { view: { w: 42, h: 9 } }); assert.equal(a.view.land, "tavern"); assert.ok(b.view.rows.every((l) => l.length <= 42)); assert.match(a.view.rows.join("\n"), /SHOP.*SKILLS/);
  world.stand(b.p, [10, 5]); a.do("walk w"); assert.equal(a.view.rows.join("").split("@").length - 1, 2); world.stand(a.p, [19, 5]); a.do(`walk ${"w".repeat(50)}`); assert.equal(a.p.x, 1); const [x, y] = a.p.y ? [a.p.x, a.p.y] : []; b.view = null; a.do("walk n"); assert.ok(b.view, "the others see the step"); b.view = null; world.stand(a.p, [x, y]); a.do("walk w"); assert.equal(a.p.x, 1);
  world.stand(a.p, [4, 3]); assert.match(a.do("walk nn"), /Outfitters/); assert.deepEqual(a.state.choices.slice(0, 2), ["Potion", "Mana potion"]); const purse = coins(a.uid); assert.match(a.do("1"), /Thank you/); assert.ok(coins(a.uid) < purse); assert.equal(a.state.choices[0], "Potion", "the shop stays open"); a.do(String(a.state.choices.length)); assert.equal(a.state.choices[0], "Explore");
  world.stand(a.p, [16, 7]); assert.match(a.do("walk s"), /Where to/); assert.equal(a.state.choices[0], "Moonlit Shrine"); a.do("1"); assert.equal(a.view.land, PLACE); assert.equal(a.view.rows[a.view.me[1]][a.view.me[0]], "@");
});

test("walking: a new room appears, treasure is picked up, stairs and the way home wait for Enter", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: VIEW }); a.do("go 1"); const { floor } = a.p; const { rooms, map } = floor; for (const r of Object.values(rooms)) if (r.kind === "enemy") { r.done = true; r.again = Infinity; }
  const before = a.view.rows.join("").replace(/ /g, "").length; a.do(`walk ${route(a, tiles.middle(D._step(a.p.at, rooms[a.p.at].exits.find((w) => rooms[D._step(a.p.at, w)].kind !== "vault"))))}`); assert.ok(a.view.rows.join("").replace(/ /g, "").length > before + 20, "more to see");
  const go = (kind) => { const k = Object.keys(rooms).find((x) => rooms[x].kind === kind); const way = route(a, map.spot[k]); for (let i = 0; i < way.length; i += 50) a.do(`walk ${way.slice(i, i + 50)}`); assert.equal(a.p.at, k); return k; };
  if (Object.values(rooms).some((r) => r.kind === "treasure")) { const k = go("treasure"); assert.ok(a.p.trip.satchel.coins > 0); assert.ok(floor.mine.get(a.p.key).taken.has(k)); }
  go("start"); assert.ok(a.state.choices.includes("Go home"));
  const [sx, sy] = map.spot[floor.start]; const [way, dx] = [["e", 1], ["w", -1]].find(([, d]) => [sx - d, sx + d].every((x) => tiles.walkable(map, x, sy) && tiles.cellOf(x, sy) === floor.start)) || [null, 0]; // floor on both sides?
  if (way) { world.stand(a.p, [sx - dx, sy]); a.do(`walk ${way}${way}`); assert.equal(a.p.x, sx + dx, "running over the way home doesn't stop her"); }
  go("stairs"); assert.ok(a.state.choices.includes("Go down")); assert.equal(a.p.trip.depth, 1); a.do(""); assert.equal(a.p.trip.depth, 2); a.p.trip.satchel.coins = 50; a.do("use"); assert.ok(satchel(uid) > 0, "she arrives on the way home, Enter takes it"); assert.equal(a.view.land, "tavern");
});

test("creatures: no fight at the door, it comes nearer, running into it fights too, friends join", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua, view: VIEW }); const b = visitor("Bea", { uid: ub, view: VIEW }); a.do("go 1"); b.do("go 1"); const { rooms } = a.p.floor; const k = den(a); const way = nextTo(a, k); world.stand(a.p, tiles.middle(a.p.at));
  a.do(way); assert.equal(a.p.at, k); assert.equal(rooms[k].fight, null, "not at the door"); assert.match(a.view.rows.join("\n"), /[A-Z]/); world.stand(a.p, tiles.doorstep(k, rooms[k].exits[0]));
  for (let i = 0; i < 40 && !rooms[k].fight; i += 1) { clock += 1000; world.tick(); } assert.ok(rooms[k].fight, "it caught her"); assert.ok(Math.abs(a.p.x - rooms[k].mob[0]) + Math.abs(a.p.y - rooms[k].mob[1]) <= 1); const { x, y } = a.p; a.do("walk nnss"); assert.deepEqual([a.p.x, a.p.y], [x, y], "no walking in a fight");
  const s = nextTo(b, k); world.stand(b.p, tiles.middle(b.p.at)); b.do(s); assert.equal(rooms[k].fight.lumis.length, 1); const [mx, my] = rooms[k].mob; const [w, [dx, dy]] = Object.entries(tiles.STEP).find(([, [ex, ey]]) => tiles.walkable(a.p.floor.map, mx - ex, my - ey) && tiles.cellOf(mx - ex, my - ey) === k); world.stand(b.p, [mx - dx, my - dy]); b.do(`walk ${w}`); assert.equal(rooms[k].fight.lumis.length, 2, "Bea helps");
  for (const l of rooms[k].fight.lumis) l.hp = l.hpMax = 1e6; for (const f of rooms[k].fight.foes) f.hp = 1; fightOut(a, b); assert.ok(rooms[k].done); a.do("look"); assert.ok(!/[A-Z]/.test(a.view.rows.join("")), "the creature is gone");
});

for (const kind of ["key", "sokoban", "lights", "runes"]) {
  test(`a locked door on the map: ${kind}`, () => {
    const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: VIEW }); a.do("go 1"); const { rooms } = a.p.floor; const k = Object.keys(rooms).find((x) => rooms[x].kind === "vault"); if (kind === "key") rooms[k].lock.kind = kind; else { let made = D._lock(1, Seeded(1)); for (let i = 2; made.kind !== kind; i += 1) made = D._lock(1, Seeded(i)); rooms[k].lock = made; }
    const way = nextTo(a, k); const w = way[0]; world.stand(a.p, tiles.middle(a.p.at)); for (const r of Object.values(rooms)) if (r.kind === "enemy") r.done = true; a.do("walk"); assert.match(a.view.rows.join("\n"), /\+/); a.do(`walk ${w.repeat(15)}`); assert.equal(a.p.facing, k); assert.notEqual(a.p.at, k);
    if (kind === "key") { assert.match(a.do(""), /need a key/); a.do(`walk ${BACKWARDS[way]}`); assert.equal(a.p.facing, null); a.p.floor.mine.get(a.p.key).keys = 1; a.do(`walk ${w.repeat(3)}`); a.do(""); }
    if (kind === "sokoban") { assert.equal(a.view.land, "board"); a.do(`walk ${solveSokoban(D.SOKOBAN.find((l) => l.id === rooms[k].lock.level).rows).replace(/[udlr]/g, (c) => ({ u: "n", d: "s", l: "w", r: "e" }[c]))}`); }
    if (kind === "lights") { const { board, size } = rooms[k].lock; let found = null; for (let m = 1; m < 2 ** (size * size) && !found; m += 1) { const p = [...Array(size * size).keys()].filter((i) => m & (1 << i)); if (D.lightsSolved(board, size, p)) found = p; } for (const n of found) { a.do("walk nnnnwwww"); a.do(`walk ${"e".repeat(n % size)}${"s".repeat(Math.floor(n / size))}`); a.do("use"); } }
    if (kind === "runes") { const { code } = rooms[k].lock; const wrong = D.RUNES.find((r) => r !== code[0]); for (const r of [wrong, ...code.slice(1)]) a.do(String(a.state.choices.indexOf(r) + 1)); assert.match(a.view.rows.join("\n"), /!/); for (const r of code) a.do(`rune ${r}`); }
    assert.equal(a.p.at, k, a.lines.join("\n")); assert.equal(a.view.land, PLACE); a.do(`walk ${route(a, a.p.floor.map.spot[k])}`); assert.ok(a.p.floor.mine.get(a.p.key).taken.has(k)); assert.ok(a.p.trip.satchel.coins >= 30);
  });
}

test("skills by numbers, and a standing player isn't sent the same picture twice", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: VIEW }); a.do("skills"); a.do("1"); const n = a.state.choices[0]; assert.match(n, /^Learn /); a.do("1"); assert.equal(petOf(uid).skills.length, 1); assert.notEqual(a.state.choices[0], n); a.view = null; a.do("me"); world.tick(); assert.equal(a.view, null);
});

// ---------------------------------------------------------------- the Lumi book (book.js)

const Book = require("../../src/lumi/mud/book.js");
const BOOK = { w: 78, h: 12, book: 16 }; const PHONE = { w: 42, h: 12, book: 16 };
const page = (v) => v.view.rows.join("\n"); const inked = (v, k) => v.view.rows.map((l, y) => [...l].filter((_, x) => v.view.ink[y][x] === k).join("")).join("\n").trim();

test("the book: every skill of every tree is drawn whole, on big and small screens, and the arrows reach all of them", () => {
  for (const view of [BOOK, PHONE, { w: 78, h: 10, book: 14 }, { w: 42, h: 8, book: 14 }]) {
    const a = visitor("Anna", { uid: player(), view }); strong(a.uid); a.do("skills"); assert.equal(a.view.land, "book");
    for (const t of Book.TREES) {
      a.do(`skills ${t.id}`); const start = a.p.book.at; const drawn = page(a);
      for (const n of t.nodes) assert.ok(drawn.includes(`${n.needs.length ? "." : "o"} ${n.name}`), `${n.name} at ${view.w} x ${view.book}\n${drawn}`);
      const seen = new Set([start]); const queue = [start];                        // every way of moving, from every skill
      for (const at of queue) for (const way of "nesw") { a.p.book.tree = t.id; a.p.book.at = at; a.p.book.top = false; a.do(`walk ${way}`); if (a.p.book.tree === t.id && !seen.has(a.p.book.at)) { seen.add(a.p.book.at); queue.push(a.p.book.at); } }
      assert.equal(seen.size, t.nodes.length, `${t.name}: ${[...seen]}`);
      assert.ok(a.view.rows.length <= view.book && a.view.rows.every((l, y) => l.length <= view.w && l.length <= a.view.ink[y].length && a.view.ink[y].length <= view.w), "rows and ink fit each other");
    }
    a.do("close"); assert.equal(a.view.land, "tavern");
  }
});

test("the book on a phone: what she can do is never cut off", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: PHONE });
  for (const known of [[], Object.values(B._NODES).filter((n) => n.at[1] < 2).map((n) => n.id)]) {
    setPet(uid, { level: 40, skills: known }); a.do("skills");
    for (const t of Book.TREES) for (const n of t.nodes) {
      Object.assign(a.p.book, { tree: t.id, at: n.id }); a.do("walk"); const gap = n.needs.filter((id) => !known.includes(id));
      assert.match(page(a), known.includes(n.id) ? /Learned/ : gap.length ? new RegExp(`First: .*${B._NODES[gap.at(-1)].name}`) : /Enter: learn it \(\d points?\)|she has \d+/, n.name);
      if (!known.includes(n.id) && !gap.length && B.points(petOf(uid)) >= 2) { a.do("use"); assert.match(page(a), new RegExp(`Learn ${n.name}\\?`), n.name); assert.match(page(a), />Learn +Not yet/); a.do("esc"); assert.equal(a.p.win.length, 0); assert.ok(a.p.book); }
    }
  }
});

test("the book: learning asks first, needs the skill above and the points", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: BOOK }); a.do("skills fighter"); const left = B.points(petOf(uid));
  a.do("use"); assert.match(page(a), /Learn Heavy Paw\?/); assert.deepEqual(a.state.choices, ["Learn", "Not yet"]); a.do("walk e"); a.do("use"); assert.equal(petOf(uid).skills.length, 0); assert.equal(a.p.win.length, 0, "\"Not yet\" closes the question"); a.do("walk s"); assert.match(a.do("use"), /needs Heavy Paw first/);
  a.do("walk n"); a.do("use"); assert.match(a.do("use"), /learned Heavy Paw/); assert.deepEqual(petOf(uid).skills, ["heavy-paw"]); assert.equal(B.points(petOf(uid)), left - 1); assert.equal(a.view.land, "book", "the book stays open"); assert.match(page(a), /\* Heavy Paw/);
  const purse = coins(uid); a.do("use"); assert.deepEqual(a.state.choices, ["Close", "Hand all skills back"]); a.do("walk s"); a.do("use"); assert.match(page(a), />No/, "the cursor starts at no"); a.do("walk w"); assert.match(a.do("use"), /Every skill point is back/); assert.equal(petOf(uid).skills.length, 0); assert.ok(coins(uid) < purse); assert.equal(a.view.land, "book");
  setPet(uid, { level: 2, skills: ["heavy-paw"] }); a.do("walk s"); assert.match(a.do("use"), /costs 1 skill points?, she has 0|costs 1/); assert.equal(petOf(uid).skills.length, 1);
});

test("the book: stat points are tried out, kept with Enter, forgotten otherwise, never too many; its buttons", () => {
  const uid = player(); setPet(uid, { level: 3, stat_points: Object.fromEntries(B.STAT_KEYS.map((k) => [k, 0])) }); const a = visitor("Anna", { uid, view: BOOK }); a.do("stats"); const free = B.statPointsLeft(petOf(uid)); const cap = B.statCap(petOf(uid)); assert.ok(free > cap);
  a.do(`walk s${"e".repeat(50)}`); const n = Math.min(free, cap); assert.equal(a.p.book.add.attack, n); assert.equal(petOf(uid).stat_points?.attack || 0, 0, "only tried out"); assert.match(page(a), /Attack +\d+ .*->/); a.do("walk w"); assert.equal(a.p.book.add.attack, n - 1);
  a.do("close"); a.do("stats"); assert.equal(petOf(uid).stat_points?.attack || 0, 0); assert.deepEqual(a.p.book.add, {}); a.do("walk see"); a.do("use"); assert.equal(petOf(uid).stat_points.attack, 2); assert.equal(B.statPointsLeft(petOf(uid)), free - 2); a.do("walk wwww"); assert.equal(petOf(uid).stat_points.attack, 2, "what is placed stays");
  a.do(`walk ${"s".repeat(9)}`); assert.match(page(a), /> Place for me/); a.do("use"); assert.equal(B.statPointsLeft(petOf(uid)), 0); assert.ok(!petOf(uid).auto_stats, "once, not from now on"); a.do("walk www"); a.do("use"); assert.ok(petOf(uid).auto_stats); assert.match(page(a), /> Auto: on/); a.do("use"); assert.ok(!petOf(uid).auto_stats);
  const purse = coins(uid); a.do("walk eee"); a.do("use"); assert.match(page(a), /Take back every point\?/); a.do("use"); assert.equal(B.statPointsLeft(petOf(uid)), 0, "Enter twice is no"); assert.equal(coins(uid), purse); a.do("use"); a.do("walk w"); a.do("use"); assert.equal(B.statPointsLeft(petOf(uid)), free);
});

test("the book: a full stat says why it takes no more points", () => {
  for (const view of [BOOK, PHONE, { w: 42, h: 8, book: 14 }]) for (const level of [2, 10, B.MAX_LEVEL]) {
    const uid = player(); setPet(uid, { level, stat_points: {}, auto_stats: false }); const a = visitor("Anna", { uid, view }); const cap = B.statCap(petOf(uid)); const top = level === B.MAX_LEVEL;
    const why = top ? "Full: that is the most" : view.w > 60 ? `Full for level ${level}. Each level makes room for 3 more` : `Full for level ${level}. 3 more each level`;
    a.do("stats"); assert.doesNotMatch(page(a), /Full/); for (let i = 1; i < cap; i += 1) a.do("walk e"); assert.doesNotMatch(page(a), /Full/, "room for one more"); a.do("walk e");
    assert.ok(page(a).includes(`${top || view.w > 60 ? why : "Full (3 a level)"}. Enter: keep them`), page(a)); // tried out: why, and how to keep them
    a.do("walk e"); assert.equal(Object.values(a.p.book.add)[0], cap, "never more"); a.do("walk s"); assert.doesNotMatch(page(a), /Full/, "the next stat has room"); a.do("walk n"); a.do("use"); assert.ok(page(a).includes(why) && !/keep them/.test(page(a)), page(a)); // placed: why
  }
});

test("the book: up from the first line are the names of the pages, left and right turn them", () => {
  const a = visitor("Anna", { uid: player(), view: PHONE }); a.do("skills"); a.do("walk nnnn"); assert.ok(a.p.book.top); const seen = []; for (let i = 0; i < 4; i += 1) { a.do("walk e"); seen.push(a.p.book.page); } assert.deepEqual(seen, ["stats", "moves", "mods", "skills"]); a.do("walk www"); assert.equal(a.p.book.page, "stats"); a.do("use"); assert.ok(!a.p.book.top); a.do("walk e"); assert.equal(a.p.book.page, "stats");
});

test("the book: moves and mods", () => {
  const uid = player(); strong(uid); setPet(uid, { mods_owned: ["aether-coil"], mods: [null, null, null, null, null] }); const a = visitor("Anna", { uid, view: PHONE }); a.do("moves"); assert.match(page(a), /\[x\] Pounce/); assert.match(page(a), /Move points: 1 of 11 used/); assert.match(a.do("use"), /always with her/); a.do("walk s"); a.do("use"); assert.match(page(a), /\[ \] Glow Spark \(1\)/); a.do("use"); assert.match(page(a), /\[x\] Glow Spark/);
  a.do("book next"); assert.match(page(a), /1 cybertek/); assert.match(a.do("use"), /Empty/); a.do("walk sssssss"); a.do("use"); assert.ok(petOf(uid).mods.includes("aether-coil")); a.do("walk nnnnnnn"); a.do(`walk s${"s".repeat(petOf(uid).mods.indexOf("aether-coil"))}`); a.do("use"); assert.ok(!petOf(uid).mods.includes("aether-coil"));
});

test("the book: not in a fight, creatures wait outside, typing something else closes it, talking doesn't", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: BOOK }); a.do("book"); assert.equal(a.view.land, "book"); a.do("say hello"); assert.equal(a.view.land, "book"); a.do("who"); assert.equal(a.view.land, "tavern"); a.do("book"); a.do("go 1"); assert.equal(a.p.book, null);
  const k = den(a); a.do(nextTo(a, k)); assert.equal(a.p.at, k); const room = a.p.floor.rooms[k]; a.do("book"); assert.equal(a.view.land, "book"); for (let i = 0; i < 60; i += 1) { clock += 1000; world.tick(); } assert.equal(room.fight, null, "it leaves a reader alone");
  a.do("close"); for (let i = 0; i < 60 && !room.fight; i += 1) { clock += 1000; world.tick(); } assert.ok(room.fight); assert.match(a.do("book"), /middle of a fight/); assert.equal(a.view.land, PLACE); a.do("skills"); assert.equal(a.view.land, PLACE);
  const b = visitor("Bea", { view: VIEW }); assert.match(b.do("skills"), /Fighter 0\/8/, "without room for the book: in words"); assert.equal(b.view.land, "tavern");
});

// ---------------------------------------------------------------- windows, worked with the arrows alone (menu.js)

const Menu = require("../../src/lumi/mud/menu.js"); const SMALL = { w: 42, h: 8, book: 14 }; const SIZES = [BOOK, PHONE, SMALL, { w: 78, h: 8, book: 14 }, { w: 100, h: 24, book: 30 }];
const shot = (v) => { const y = v.view.ink.findIndex((l) => l.includes("s")); const x = v.view.ink[y].indexOf("s"); return v.view.rows[y].slice(x, v.view.ink[y].lastIndexOf("s") + 1).trim(); }; // the marked line
/** Moves the cursor of a list to this thing, by the arrows. */
const to = (v, label) => { for (let i = 0; i < 40; i += 1) { if (shot(v).startsWith(`>${label}`)) return; v.do("walk s"); } throw new Error(`${label} isn't there:\n${page(v)}`); };
const choose = (v, ...labels) => { for (const l of labels) { to(v, l); v.lines.length = 0; v.do("use"); } return v.lines.join("\n"); };
/** The window is whole, inside the screen, and what can be clicked is what is written there. */
function whole(v, why) {
  const { rows, ink, spots } = v.view; const size = v.p.view; const text = `${why}\n${rows.join("\n")}`; assert.ok(rows.length === (v.p.book ? size.book : size.h) && rows.every((l) => l.length <= size.w), text); assert.ok(ink.every((l, y) => [...l].every((k, x) => k === " " || x < size.w && y < rows.length)));
  const top = ink.findIndex((l, y) => l.includes("t") && /7- .* -+9/.test(rows[y])); assert.ok(top >= 0, `a title\n${text}`); assert.ok(rows.some((l, y) => y > top && /1-+3/.test(l)), `closed below\n${text}`); assert.match(shot(v), /^>/, text);
  assert.ok(spots.length > 0); for (const [x, y, n, i] of spots) { const words = rows[y].padEnd(size.w).slice(x + 1, x + n).trim(); const label = v.state.choices[i - 1]; assert.ok(words.startsWith(label) || label.startsWith(words.split("  ")[0].trim()) && words.length > 3, `${label} at ${x},${y}: ${words}\n${text}`); }
  assert.ok(v.state.keys.length <= size.w, v.state.keys);
}

test("every window fits every screen, and the arrows reach everything in it", () => {
  for (const view of SIZES) {
    const uid = player(); strong(uid, { potions: 3, kit: { ether: 1 } }); const a = visitor("Anna", { uid, view }); const b = visitor("Bea", { view }); a.do("go 1"); const { rooms } = a.p.floor; const ids = [["main"], ["who"], ["person", b.p.key], ["talk"], ["emotes"], ["help"], ["ask", { title: "Give up?", about: "Everything she found on this trip stays behind.", run: "look" }]];
    const all = (list) => { for (const [id, arg] of list) { Menu.open(world, a.p, id, arg); a.do("walk"); whole(a, `${id} at ${view.w} x ${view.h}`); sweepWindow(a, id); } };
    all(ids); const at = (kind) => { const k = Object.keys(rooms).find((x) => rooms[x].kind === kind); a.p.at = k; a.p.floor.mine.get(a.p.key).seen.add(k); world.stand(a.p, a.p.floor.map.spot[k]); a.p.win = []; return rooms[k]; };
    const g = at("start"); g.kind = "game"; for (const game of [{ kind: "cups" }, { kind: "match", deck: ["sun", "sun", "moon", "moon", "star", "star", "leaf", "leaf"] }]) { g.game = game; delete a.p.floor.mine.get(a.p.key).games[a.p.at]; all([["game"]]); } g.kind = "start"; a.p.win = [];
    const k = Object.keys(rooms).find((x) => rooms[x].kind === "vault"); a.p.at = D._step(k, rooms[k].exits[0]); a.p.floor.mine.get(a.p.key).seen.add(a.p.at); world.stand(a.p, tiles.middle(a.p.at)); a.p.facing = k; for (const lock of [{ kind: "key" }, { kind: "runes", code: ["sun", "sun", "sun", "sun"], tries: [] }]) { rooms[k].lock = lock; a.do("walk"); whole(a, `${lock.kind} at ${view.w} x ${view.h}`); sweepWindow(a, lock.kind); } a.do("esc"); assert.equal(a.p.facing, null, "Esc steps back");
    const e = at("enemy"); e.done = false; e.mob = [a.p.x + 1, a.p.y]; if (!tiles.walkable(a.p.floor.map, ...e.mob)) { a.p.x += 1; e.mob = [a.p.x - 1, a.p.y]; } a.do(`walk ${e.mob[0] > a.p.x ? "e" : "w"}`); assert.ok(e.fight); whole(a, `fight at ${view.w} x ${view.h}`); sweepWindow(a, "fight"); assert.equal(a.view.rows[a.view.me[1]][a.view.me[0]], "@", "she stays in sight"); e.fight.foes.push({ ...e.fight.foes[0], name: `${e.fight.foes[0].name} B` });
    for (const id of ["items", "target", "strikes"]) { a.p.win = [{ id: "fight", arg: null, row: 0, many: 1 }, { id, arg: id === "target" ? 0 : id === "strikes" ? "attack" : null, row: null, many: 1 }]; a.do("walk"); whole(a, `${id} at ${view.w} x ${view.h}`); sweepWindow(a, id); }
    a.p.sure = Infinity; const c = visitor("Cleo", { uid: player(), view }); for (const id of ["main", "places", "shop", "mods"]) { Menu.open(world, c.p, id); c.do("walk"); whole(c, `${id} at ${view.w} x ${view.h}`); sweepWindow(c, id); }
    for (const v of [a, b, c]) { world.disconnect(v.p, v.send); world.players.delete(v.p.key); }
    world.floors.clear();                                                      // the next size gets a floor of its own
  }
});
/** Tries every arrow from every place of the open window. */
function sweepWindow(v, id) {
  const [win, shows] = Menu.top(world, v.p); const seen = new Set([win.row]); const queue = [win.row]; const cells = shows.items.filter(Boolean).length;
  for (const at of queue) for (const way of "nesw") { win.row = at; v.do(`walk ${way}`); assert.ok(shows.items[win.row], "never on an empty cell"); assert.match(shot(v), /^>/); if (!seen.has(win.row)) { seen.add(win.row); queue.push(win.row); } }
  assert.equal(seen.size, cells, id);
}

test("arrows and Enter alone: shopping, three at once, a mod with a question, no coins for a no", () => {
  const uid = player(); strong(uid, { potions: 0, kit: {}, mods_owned: [], mods: [null, null, null, null, null] }); setBalance(env.eco, uid, 5000); const a = visitor("Anna", { uid, view: PHONE }); a.do("esc"); assert.equal(shot(a), ">Explore"); choose(a, "Shop"); to(a, "Potion"); const purse = coins(uid); a.do("walk ee"); assert.match(page(a), /< 3 >/); assert.equal(coins(uid), purse); a.do("use"); assert.equal(petOf(uid).potions, 3); const paid = purse - coins(uid); a.do("use"); assert.equal(petOf(uid).potions, 4, "one again afterwards"); assert.ok(Math.abs(coins(uid) - (purse - paid - paid / 3)) < 0.01);
  a.do(`walk ${"e".repeat(30)}`); a.do("use"); assert.equal(petOf(uid).potions, 10, "never more than she can carry"); assert.match(a.do("use"), /can't carry more/); const now = coins(uid); choose(a, "Mods", "Aether Coil"); assert.deepEqual(a.state.choices, ["Buy", "No"]); a.do("walk e"); a.do("use"); assert.equal(coins(uid), now); choose(a, "Aether Coil"); a.do("use"); assert.ok(petOf(uid).mods.includes("aether-coil")); assert.ok(coins(uid) < now); assert.match(page(a), /Mods/); assert.match(a.do("use"), /yours already/);
  for (let i = 0; i < 3; i += 1) a.do("esc"); assert.equal(a.p.win.length, 0); const t = visitor("Tom", { view: PHONE }); t.do("shop"); assert.match(t.do("use"), /no purse/);
});

test("a fight without a map: Attack and Magic are lists behind numbers, and spells go by name", () => {
  const uid = player(); strong(uid); setPet(uid, { skills: B.CATALOG.trees.find((t) => t.id === "mage").nodes.map((n) => n.id), moves: ["ember", "starfall"] }); const a = visitor("Anna", { uid }); a.do("go 1"); const k = den(a); a.do(nextTo(a, k)); const { fight } = a.p.floor.rooms[k]; for (const f of [...fight.foes, ...fight.lumis]) { f.hp = f.hpMax = 1e6; f.dodge = 0; }
  assert.deepEqual(a.state.choices.slice(0, 4), ["Attack", "Magic", "Defend", "Run"]); const t = fight.turn; a.do("1"); assert.deepEqual(a.state.choices, ["Pounce", "Back"]); a.do("2"); assert.equal(a.state.choices[0], "Attack"); assert.equal(fight.turn, t, "looking costs no turn");
  a.do("2"); assert.deepEqual(a.state.choices, ["Ember (4 MP)", "Starfall (14 MP)", "Back"]); const mp = fight.lumis[0].mp; a.do("1"); assert.equal(fight.lumis[0].mp, mp - 4); assert.equal(a.state.choices[1], "Starfall (14 MP)", "the list stays for the next turn");
  a.do("cast starfall a"); assert.equal(fight.lumis[0].mp, mp - 18); fight.lumis[0].mp = 0; assert.match(a.do("cast ember"), /Not enough MP/); assert.match(a.do("cast sunshine"), /goes by name/); const n = fight.turn; a.do("hit"); assert.ok(fight.turn > n, "Pounce always works"); assert.match(a.do("moves"), /Move points: 7 of 11 used/);
});

test("arrows and Enter alone: off to a place, a fight with a target, giving up asks and starts at no, leaving", () => {
  const uid = player(); setPet(uid, { level: 5 }); const a = visitor("Anna", { uid, view: BOOK }); a.do("esc"); a.do("use"); assert.match(page(a), /Where to\?/); to(a, "Sunken Temple"); assert.match(a.do("use"), /opens at level 9/); choose(a, "Crystal Cavern"); assert.equal(a.p.trip.env, "crystal-cavern"); assert.equal(a.p.win.length, 0); assert.match(a.state.keys, /Enter: go home/);
  strong(uid); const room = a.p.floor.rooms[den(a)]; const k = den(a); a.p.at = k; a.p.floor.mine.get(a.p.key).seen.add(k); world.stand(a.p, tiles.middle(k)); room.mob = [a.p.x + 1, a.p.y]; a.do("walk e"); assert.equal(a.p.win[0].id, "fight"); room.fight.foes.push({ ...room.fight.foes[0], name: "Second", hp: 500, hpMax: 500 }); room.fight.foes[0].hp = 500; for (const l of room.fight.lumis) l.hp = l.hpMax = 1e6;
  a.do("esc"); assert.equal(a.p.win.length, 1, "Esc doesn't end a fight"); assert.equal(shot(a), ">Attack"); a.do("use"); assert.match(shot(a), /^>Pounce/); a.do("use"); assert.match(page(a), /at whom\?/); a.do("walk s"); a.do("use"); assert.equal(a.p.aim, 1); assert.equal(room.fight.foes[0].hp, 500); assert.deepEqual(a.p.win.map((w) => w.id), ["fight", "strikes"], "Attack stays open"); a.do("use"); assert.match(shot(a), /^>Second/, "the same one again"); a.do("esc"); a.do("esc"); a.do("walk e"); assert.equal(shot(a), ">Magic"); a.do("use"); assert.match(shot(a), /^>Glow Spark/); a.do("esc"); a.do("walk s"); assert.equal(shot(a), ">Items"); a.do("use"); assert.match(page(a), /Items/); assert.match(choose(a, "X-Speed"), /has no X-Speed/); a.do("esc");
  for (const f of room.fight.foes) f.hp = 1; for (let i = 0; i < 60 && room.fight; i += 1) { clock += 1000; if (a.state.turn) { if (a.p.win.length < 2) { a.do("walk w"); a.do("walk n"); } a.do("use"); if (a.state.turn && a.p.win.length > 2) a.do("use"); } } assert.equal(room.fight, null); assert.equal(a.p.win.length, 0, "the window goes with the fight");
  a.do("esc"); choose(a, "Give up"); assert.match(shot(a), /^>Keep going/); a.do("use"); assert.ok(a.p.trip); a.p.win = []; a.do("esc"); choose(a, "Give up"); a.do("walk w"); a.do("use"); assert.equal(a.p.trip, null); assert.equal(a.view.land, "tavern"); a.do("esc"); choose(a, "Leave"); assert.ok(!a.ended); a.do("walk e"); a.do("use"); assert.ok(!a.ended); a.p.win = []; a.do("esc"); choose(a, "Leave"); a.do("use"); assert.ok(a.ended);
});

test("windows: talking, guests, numbers and clicks, a late key, no window for the others", () => {
  const a = visitor("Anna", { uid: player(), view: BOOK }); const b = visitor("Bea", { view: PHONE }); const typed = []; const { send } = a; a.p.send = (e) => { if (e.t === "type") typed.push(e.x); else send(e); };
  a.do("esc"); choose(a, "Who is here", "Bea", "Tell something"); assert.deepEqual(typed, ["tell Bea "]); assert.equal(a.p.win.length, 0); a.do("esc"); choose(a, "Talk", "Do something"); a.do("use"); assert.match(b.lines.at(-1), /\* Anna waves/); a.do("who"); a.do("use"); choose(a, "Ignore"); assert.ok(a.p.ignore.has(b.p.key)); choose(a, "Listen again"); assert.ok(!a.p.ignore.has(b.p.key));
  a.do("esc"); a.do("esc"); a.do("esc"); const g = visitor("Guest", { guest: true, silent: true, view: PHONE }); g.do("esc"); assert.match(choose(g, "Talk"), /Guests can listen/); assert.equal(g.p.win.length, 1);
  b.do("esc"); b.do(String(b.state.choices.indexOf("Shop") + 1)); assert.match(page(b), /Outfitters/); world.input(b.p, "1", "Explore"); assert.match(b.lines.at(-1), /Too late/); assert.match(b.do("item 77"), /isn't a choice/); b.do("say hey"); assert.match(page(b), /Outfitters/, "talking leaves it open"); b.do("look"); assert.equal(b.p.win.length, 0);
  const w = visitor("Will"); assert.ok(!w.state.keys); w.do("esc"); assert.equal(w.p.win.length, 0); assert.match(w.do("item 1"), /isn't a choice/); assert.ok(w.state.choices.includes("Skills")); const v = visitor("Vera", { view: VIEW }); assert.match(v.do("go"), /Where to/); assert.ok(!v.state.keys); assert.ok(!v.view.ink);
});

test("windows: creatures leave a reader of the menu alone; cards and runes by arrows", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: BOOK }); a.do("go 1"); const k = den(a); a.do(nextTo(a, k)); const room = a.p.floor.rooms[k]; a.do("esc"); for (let i = 0; i < 40; i += 1) { clock += 1000; world.tick(); } assert.equal(room.fight, null); room.done = true;
  const s = a.p.floor.rooms[a.p.at]; Object.assign(s, { kind: "game", game: { kind: "match", deck: ["sun", "sun", "moon", "moon", "star", "star", "leaf", "leaf"] } }); world.stand(a.p, a.p.floor.map.spot[a.p.at]); a.do("esc"); assert.match(a.state.keys, /Enter: play/); a.do("use"); const g = a.p.floor.mine.get(a.p.key).games[a.p.at]; assert.ok(a.p.win.length === 1 && g.deck.length === 8); assert.doesNotMatch(page(a), /sun|moon|star|leaf/, "face down");
  for (const c of new Set(g.deck)) for (const i of g.deck.map((x, n) => (x === c ? n : -1)).filter((n) => n >= 0)) { a.do("walk nwww"); a.do(`walk ${"s".repeat(Math.floor(i / 4))}${"e".repeat(i % 4)}`); assert.equal(a.p.win[0].row, i); a.do("use"); } assert.equal(a.p.win.length, 0, "won: the window closes"); assert.ok(a.p.trip.satchel.coins > 0);
  const v = Object.keys(a.p.floor.rooms).find((x) => a.p.floor.rooms[x].kind === "vault"); a.p.floor.rooms[v].lock = { kind: "runes", code: ["wave", "sun", "leaf", "sun"], tries: [] }; a.p.at = D._step(v, a.p.floor.rooms[v].exits[0]); a.p.floor.mine.get(a.p.key).seen.add(a.p.at); world.stand(a.p, tiles.middle(a.p.at)); a.p.facing = v; a.do("walk"); a.do("use"); assert.equal(a.p.floor.mine.get(a.p.key).runes.length, 1); a.do("esc"); assert.equal(a.p.facing, null); assert.equal(a.p.floor.mine.get(a.p.key).runes.length, 0, "half a guess is forgotten"); a.p.facing = v; a.do("walk"); for (const r of ["wave", "sun", "leaf", "sun"]) { const i = D.RUNES.indexOf(r); a.do("walk nww"); a.do(`walk ${"s".repeat(Math.floor(i / 3))}${"e".repeat(i % 3)}`); a.do("use"); } assert.equal(a.p.at, v, a.lines.join("\n")); assert.equal(a.p.win.length, 0);
});

// ---------------------------------------------------------------- one satchel with Lumi City, and the little things in the rooms (extras.js)

/** What all accounts hold together: coins only ever move. */
const everything = () => env.db.getDb().prepare("SELECT SUM(balance) AS n FROM accounts").get().n;
/** Every satchel counted in the rows is in the satchels' account. */
const agrees = () => { const rows = env.db.getDb().prepare("SELECT state FROM lumi_streets").all().reduce((n, r) => n + (JSON.parse(r.state).satchel || 0), 0); assert.equal(rows, env.sgc.balance(env.sgc.SATCHELS)); };
/** One thing of a kind in the room where v stands, alone. */
function lay(v, kind, more = {}) { const { floor } = v.p; for (const [id, x] of Object.entries(floor.extras)) if (x.k === v.p.at) delete floor.extras[id]; const x = world.extras.place(floor, v.p.at, kind, more); assert.ok(x, kind); return x; }
const richly = (v) => { v.p.trip.satchel.coins = 1000; };                          // for whoever wants coins

test("the tavern's ATM: satchel and bank, in words and as a window; a trial Lumi has no purse", () => {
  const uid = player(); setBalance(env.eco, uid, 1000); const all = everything(); const a = visitor("Anna", { uid });
  assert.match(a.do("atm"), /bank holds 1000 SGC, her satchel 0/); assert.match(a.do("withdraw 300"), /300 SGC in my satchel/); assert.equal(coins(uid), 700); assert.equal(satchel(uid), 300); agrees(); assert.match(a.state.bag, /^300 SGC$/);
  assert.match(a.do("deposit 301"), /only 300/); for (const junk of ["deposit", "deposit -5", "deposit 1.5", "withdraw x", "withdraw 99999"]) { a.do(junk); assert.equal(satchel(uid), 300, junk); } assert.match(a.do("deposit 1,00"), /100 SGC safe/); assert.match(a.do("deposit all"), /satchel is empty/); assert.equal(coins(uid), 1000);
  const b = visitor("Bea", { uid: player(), view: { w: 78, h: 12, book: 16 } }); setBalance(env.eco, b.uid, 1000); world.stand(b.p, [14, 3]); b.do("walk n"); assert.match(b.view.rows.join("\n"), /ATM - bank 1000 SGC, satchel 0/);
  const n = b.state.choices.indexOf("Take out 500") + 1; b.do(String(n)); assert.equal(satchel(b.uid), 500); assert.match(b.view.rows.join("\n"), /satchel 500/, "it stays open"); b.do(String(b.state.choices.indexOf("Put everything in the bank") + 1)); assert.equal(satchel(b.uid), 0); agrees();
  const t = visitor("Trial"); assert.match(t.do("atm"), /trial Lumi/); assert.match(t.do("locker"), /trial Lumi/); a.do("go 1"); assert.match(a.do("deposit 5"), /in the tavern/); assert.ok(everything() >= all);
});

test("the satchel comes along: lost when she faints, kept when she gives up or walks home; the bank is never touched", () => {
  const uid = player(); setBalance(env.eco, uid, 1000); const a = visitor("Anna", { uid }); a.do("withdraw 200"); assert.match(a.do("go 1"), /holds 200 SGC of her own/); const all = everything();
  assert.throws(() => tx(() => streets.act(uid, "deposit", { n: 200 })), /out in the dungeons/, "not from a second window in the city");
  a.do("give up"); a.do("give up"); assert.equal(a.p.trip, null); assert.equal(satchel(uid), 200);
  a.do("go 1"); a.p.trip.satchel.goods = { tea: 3 }; const k = den(a); a.do(nextTo(a, k)); const { fight } = a.p.floor.rooms[k]; for (const l of fight.lumis) { l.hp = 1; l.dodge = 0; } for (const f of fight.foes) f.hp = f.hpMax = 1e6;
  for (let i = 0; i < 300 && a.p.trip; i += 1) a.do("defend"); assert.equal(a.p.trip, null); assert.match(a.lines.join("\n"), /200 SGC from her satchel/); assert.equal(satchel(uid), 0); assert.equal(coins(uid), 800); assert.deepEqual(streets.pocket(uid).bag, {}, "found goods are lost, too"); assert.equal(everything(), all); agrees();
});

test("found goods go into her coat, the locker keeps them, and finds have a pace", () => {
  const uid = player(); const a = visitor("Anna", { uid }); a.do("go 1"); a.p.trip.satchel.goods = { tea: 3, juice: 2 }; a.p.at = a.p.floor.start; assert.match(a.do("home"), /3 Sad Girl Tea(,| and) 2 Gap Juice/); assert.deepEqual(streets.pocket(uid).bag, { tea: 3, juice: 2 });
  assert.match(a.do("store 2 tea"), /Hid 2/); assert.deepEqual(streets.pocket(uid).locker, { tea: 2 }); assert.match(a.do("locker"), /In her locker: 2 Sad Girl Tea/); assert.match(a.do("fetch tea"), /Took 2/); a.do("store 99 tea"); assert.deepEqual(streets.pocket(uid).bag, { tea: 3, juice: 2 }); assert.match(a.do("store moon"), /In her coat/);
  a.do("go 1"); let found = 0; let worth = 0; const t0 = clock; const mid = Object.fromEntries(streets.GOODS.map((g) => [g.id, (g.low + g.high) / 2]));
  for (; clock < t0 + 4 * 3_600_000; clock += 5000) { const f = tx(() => streets.find(uid, 6, 0, Seeded(clock % 99991))); if (f.n) { found += 1; worth += f.n * mid[f.good]; } }
  assert.ok(found > 20, String(found)); assert.ok(worth <= 4 * streets.RULES.finds.hour + 290, `${worth} SGC in four hours`); tx(() => { const me = streets.load(uid); me.coat = 5; me.finds = 0; streets.save(me); }); assert.deepEqual(tx(() => streets.find(uid, 1, 0, Seeded(1))), { n: 0, full: true });
});

test("every floor has its things: never on the straight ways or before the big thing, all kinds turn up", () => {
  const kinds = {}; const a = visitor("Anna", { uid: player(), view: VIEW });
  for (let i = 0; i < 120; i += 1) {
    a.do("go 1"); const { floor } = a.p; const spots = new Set();
    for (const x of Object.values(floor.extras)) { kinds[x.kind] = (kinds[x.kind] || 0) + 1; const [mx, my] = tiles.middle(x.k); const [sx, sy] = floor.map.spot[x.k]; assert.ok(x.x !== mx && x.y !== my && tiles.walkable(floor.map, x.x, x.y)); assert.equal(tiles.cellOf(x.x, x.y), x.k); assert.ok(!spots.has(`${x.x},${x.y}`) && !(x.x === sx && x.y === sy)); spots.add(`${x.x},${x.y}`); if (KINDS[x.kind].solid) assert.ok(Math.abs(x.x - sx) + Math.abs(x.y - sy) > 1); assert.notEqual(x.k, floor.start); }
    assert.ok(Object.keys(floor.extras).length >= 8); a.do("give up"); a.do("give up"); clock += W.EMPTY_MS + 1000; world.tick();
  }
  for (const k of Object.keys(KINDS)) if (k !== "moth") assert.ok(kinds[k] > 10, `${k}: ${kinds[k]}`);
});

test("pots break, coins are picked up in passing, traps pinch but never knock her out, a spring mends; everybody has their own", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua, view: VIEW }); const b = visitor("Bea", { uid: ub, view: VIEW }); a.do("go 1"); b.do("go 1"); put(a, "stairs"); put(b, "stairs");
  const on = (v, x) => { const [way, [dx, dy]] = Object.entries(tiles.STEP).find(([, [ex, ey]]) => tiles.walkable(v.p.floor.map, x.x - ex, x.y - ey) && tiles.cellOf(x.x - ex, x.y - ey) === x.k); world.stand(v.p, [x.x - dx, x.y - dy]); return v.do(`walk ${way}`); }; // one step against it
  let x = lay(a, "coins"); const had = a.p.trip.satchel.coins; assert.match(on(a, x), /picks up/); assert.ok(a.p.trip.satchel.coins > had); assert.deepEqual([a.p.x, a.p.y], [x.x, x.y]); assert.match(on(b, x), /picks up/, "Bea finds her own"); assert.doesNotMatch(on(a, x), /picks up/);
  x = lay(a, "pot"); assert.match(on(a, x), /Crash/); assert.notDeepEqual([a.p.x, a.p.y], [x.x, x.y], "she stood before it"); on(a, x); assert.deepEqual([a.p.x, a.p.y], [x.x, x.y], "now the tile is free");
  x = lay(a, "trap"); const hp = a.p.trip.hp; assert.match(on(a, x), /Snap/); assert.ok(a.p.trip.hp < hp); x = lay(a, "trap"); a.p.trip.hp = 1; on(a, x); assert.equal(a.p.trip.hp, 1); assert.ok(a.p.trip);
  x = lay(a, "spring"); assert.match(on(a, x), /health back/); assert.ok(a.p.trip.hp > 1); x = lay(b, "spring"); b.p.trip.hp = B.stats(petOf(ub)).hp; b.p.trip.mp = B.stats(petOf(ub)).mp; assert.match(on(b, x), /not thirsty/); b.p.trip.hp = 1; assert.match(on(b, x), /health back/, "it waited");
  x = lay(a, "pouch"); assert.match(on(a, x), /pouch/);
});

test("somebody with a choice: a window on the map, numbers in words; every offer works, and never makes a coin below zero", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua, view: { w: 78, h: 12, book: 16 } }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1"); put(a, "stairs"); put(b, "stairs");
  for (const kind of ["lost", "peddler", "dice", "riddle", "shrine", "chest"]) for (let choice = 1; choice <= 3; choice += 1) for (const v of [a, b]) {
    const x = lay(v, kind, { mood: "sleepy", riddle: choice, turn: 1, mimic: false }); richly(v); v.p.trip.satchel.goods = { tea: 1 }; v.p.floor.mine.get(v.p.key).dice = 0;
    if (v === a) { world.extras.touch(v.p, x); world.touch(v.p); v.do("walk"); assert.equal(v.p.win[0].id, "meet"); } else assert.match(v.do("search"), /1\. /);
    const many = world.extras.offer(v.p, x).items.length; const said = v.do(String(Math.min(choice, many))); assert.ok(said, `${kind} ${choice}`); assert.doesNotMatch(said, /wrong|undefined|NaN/); assert.ok(v.p.trip.satchel.coins >= 0 && Number.isInteger(v.p.trip.satchel.coins)); v.p.win = []; v.p.menu = null;
  }
  const x = lay(a, "peddler"); a.p.trip.satchel.coins = 0; world.extras.touch(a.p, x); assert.match(a.do("1"), /hasn't found that much/); a.do("esc"); assert.equal(a.p.win.length, 0); lay(a, "lost", { mood: "twitchy" }); a.p.trip.satchel.goods = {}; world.extras.touch(a.p, world.extras.things(a.p)[0]); a.do("walk"); assert.match(a.do("1"), /She has none/);
});

test("a mimic: a real fight in a room that had none, others can help, and it pays", () => {
  const [ua, ub] = [player(), player()]; strong(ua); strong(ub); const a = visitor("Anna", { uid: ua, view: VIEW }); const b = visitor("Bea", { uid: ub }); a.do("go 1"); b.do("go 1"); const k = put(a, "stairs"); world.stand(a.p, tiles.middle(k)); const x = lay(a, "chest", { mimic: true });
  world.extras.touch(a.p, x); world.extras.offer(a.p, x).items[0].run(); const room = a.p.floor.rooms[k]; assert.ok(room.fight); assert.equal(room.fight.foes[0].name, "Mimic"); a.do("look"); assert.match(a.view.rows.join("\n"), /M/);
  b.do(nextTo(b, k)); assert.equal(room.fight.lumis.length, 2); for (const l of room.fight.lumis) l.hp = l.hpMax = 1e6; for (const f of room.fight.foes) f.hp = 1; fightOut(a, b); assert.equal(room.fight, null); assert.match(a.lines.join("\n") + b.lines.join("\n"), /spits out/); assert.equal(room.kind, "stairs"); clock += W.RESPAWN_MS * 2; world.tick(); assert.equal(room.fight, null); b.p.at = b.p.floor.start; assert.match(b.do("look"), /./); assert.equal(room.fight, null);
});

test("events: a moth that flies away, something from the ceiling, a visitor, a breeze; only where somebody walks", () => {
  const a = visitor("Anna", { uid: player(), view: VIEW }); a.do("go 1"); put(a, "stairs"); const { floor } = a.p; const E = world.extras; const seen = new Set();
  for (const [name, go] of Object.entries(E.EVENTS)) { for (const [id, x] of Object.entries(floor.extras)) if (x.k === a.p.at) delete floor.extras[id]; a.p.trip.hp = 5; const said = go(floor, a.p); assert.ok(said, name); if (name === "breeze") assert.ok(a.p.trip.hp > 5); else assert.equal(E.things(a.p).length, 1, name); if (name === "moth") { const x = E.things(a.p)[0]; const from = [x.x, x.y]; let moved = false; for (let i = 0; i < 30; i += 1) { clock += 1000; world.tick(); moved = moved || x.x !== from[0] || x.y !== from[1]; assert.equal(tiles.cellOf(x.x, x.y), a.p.at); } assert.ok(moved); clock += 20_000; world.tick(); assert.ok(!floor.extras[x.id], "gone"); } }
  for (let i = 0; i < 1500; i += 1) { clock += 1000; a.lines.length = 0; world.tick(); for (const l of a.lines) for (const [n, rx] of [["moth", /moth flutters/], ["crumble", /ceiling/], ["visitor", /Footsteps/], ["breeze", /breeze/]]) if (rx.test(l)) seen.add(n); if (i % 60 === 0) for (const [id, x] of Object.entries(floor.extras)) if (x.k === a.p.at) delete floor.extras[id]; } assert.deepEqual([...seen].sort(), ["breeze", "crumble", "moth", "visitor"]);
});
