// Lumi-Dungeons MUD (src/lumi/mud): the shared world. Real saves, real coins and the website's own rules, on a throwaway
// database, a fake clock and seeded dice. The door (routes/mud.js) is tested in mud_door.test.mjs.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { env, player, setPet, petOf, coins, Seeded, solveSokoban, B, D, P, save, tx, T0 } from "./dungeon_helpers.mjs";

const require = createRequire(import.meta.url);
const W = require("../../src/lumi/mud/world.js");                              // the game
const trips = require("../../src/lumi/mud/trips.js");                          // saved trips
const party = require("../../src/lumi/party/lumiparty.js");                    // the website's parties
const PLACE = "moonlit-shrine";                                                // open from level 1

let clock; let world; let seed = 1;
beforeEach(() => { clock = T0; env.db.setClock(() => clock); seed += 1; world = W.createWorld({ now: () => clock, rng: Seeded(seed) }); });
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
  tx(() => P.dungeonStart(uid, PLACE, clock, Seeded(3))); assert.match(a.do("go 1"), /exploring on the website/);
  tx(() => P.dungeonAct(uid, "abandon", { now: clock })); a.do("go 1"); assert.ok(trips.onTrip(uid));
  assert.throws(() => tx(() => P.dungeonStart(uid, PLACE, clock)), /BBS dungeon/);
  assert.throws(() => tx(() => P.fightStart(uid, "common", clock)), /out exploring/);
  assert.throws(() => tx(() => party.create(uid, "Anna", clock)), /BBS dungeon/);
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
  const purse = coins(ua); const said = a.do("home"); assert.match(said, /She brought \d+ SGC/); assert.ok(coins(ua) > purse); assert.equal(a.p.trip, null); assert.ok(!trips.onTrip(ua)); const after1 = coins(ua); a.do("home"); assert.equal(coins(ua), after1);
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
    const words = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "north", "east", "south", "west", "take", "down", "home", "map", "look", "go 1", "go 3", "go 5", "hit 1", "hit 2 b", "defend", "run", "potion", "aim", "unlock", "cup 2", "turn 3", "turn 6", "press 1 2", "runes 1 2 3 4", "push ud", "back", "say hi", "give up", "me", "drink", "buy potion", "xattack", "", "", "walk nnnnnn", "walk eeeeeeee", "walk ssssss", "walk wwwwwwww", "walk nwse", "walk eeennn", "use", "rune sun", "rune star", "close", "skills", "shop", "go", "book", "stats", "skills mage", "moves", "mods", "book next", "book tree", "book yes", "book place", "book respec", "book reset", "use"];
    for (let i = 0; i < 6000; i += 1) {
      const v = many[rng.randrange(many.length)]; clock += rng.randrange(900);
      if (rng.randrange(150) === 0) { world.disconnect(v.p, v.send); v.open(); } else v.do(words[rng.randrange(words.length)]);
      if (i % 5 === 0) world.tick();
      assert.ok(!/undefined|NaN|\[object/.test(v.lines.join("\n") + JSON.stringify(v.state) + JSON.stringify(v.view || {})), v.lines.join("\n"));
      if (v.view) { assert.ok(v.view.rows.length === (v.view.land === "book" ? v.p.view.book : v.p.view.h) && v.view.rows.every((l) => l.length <= v.p.view.w)); if (v.view.me[0] >= 0) assert.equal(v.view.rows[v.view.me[1]][v.view.me[0]], "@", v.view.rows.join("\n")); }
      if (v.uid) assert.equal(trips.onTrip(v.uid, clock), Boolean(v.p.trip), "saved and played trip agree");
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
  for (const [x, y] of queue) { if (x === tx && y === ty) break; for (const [way, [dx, dy]] of Object.entries(tiles.STEP)) { const k = `${x + dx},${y + dy}`; const room = rooms[tiles.cellOf(x + dx, y + dy)]; if (!came.has(k) && tiles.walkable(map, x + dx, y + dy) && !(room.lock && !room.open)) { came.set(k, came.get(`${x},${y}`) + way); queue.push([x + dx, y + dy]); } } }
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
  world.stand(a.p, [19, 7]); assert.match(a.do("walk s"), /Where to/); assert.equal(a.state.choices[0], "Moonlit Shrine"); a.do("1"); assert.equal(a.view.land, PLACE); assert.equal(a.view.rows[a.view.me[1]][a.view.me[0]], "@");
});

test("walking: a new room appears, treasure is picked up, stairs and the way home wait for Enter", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: VIEW }); a.do("go 1"); const { floor } = a.p; const { rooms, map } = floor; for (const r of Object.values(rooms)) if (r.kind === "enemy") { r.done = true; r.again = Infinity; }
  const before = a.view.rows.join("").replace(/ /g, "").length; a.do(`walk ${route(a, tiles.middle(D._step(a.p.at, rooms[a.p.at].exits.find((w) => rooms[D._step(a.p.at, w)].kind !== "vault"))))}`); assert.ok(a.view.rows.join("").replace(/ /g, "").length > before + 20, "more to see");
  const go = (kind) => { const k = Object.keys(rooms).find((x) => rooms[x].kind === kind); const way = route(a, map.spot[k]); for (let i = 0; i < way.length; i += 50) a.do(`walk ${way.slice(i, i + 50)}`); assert.equal(a.p.at, k); return k; };
  if (Object.values(rooms).some((r) => r.kind === "treasure")) { const k = go("treasure"); assert.ok(a.p.trip.satchel.coins > 0); assert.ok(floor.mine.get(a.p.key).taken.has(k)); }
  go("start"); assert.ok(a.state.choices.includes("Go home"));
  const [sx, sy] = map.spot[floor.start]; const [way, dx] = [["e", 1], ["w", -1]].find(([, d]) => [sx - d, sx + d].every((x) => tiles.walkable(map, x, sy) && tiles.cellOf(x, sy) === floor.start)) || [null, 0]; // floor on both sides?
  if (way) { world.stand(a.p, [sx - dx, sy]); a.do(`walk ${way}${way}`); assert.equal(a.p.x, sx + dx, "running over the way home doesn't stop her"); }
  go("stairs"); assert.ok(a.state.choices.includes("Go down")); assert.equal(a.p.trip.depth, 1); a.do(""); assert.equal(a.p.trip.depth, 2); a.p.trip.satchel.coins = 50; const purse = coins(uid); a.do("use"); assert.ok(coins(uid) > purse, "she arrives on the way home, Enter takes it"); assert.equal(a.view.land, "tavern");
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
const BOOK = { w: 78, h: 12, book: 16 }; const PHONE = { w: 42, h: 9, book: 16 };
const page = (v) => v.view.rows.join("\n"); const inked = (v, k) => v.view.rows.map((l, y) => [...l].filter((_, x) => v.view.ink[y][x] === k).join("")).join("\n").trim();

test("the book: every skill of every tree is drawn whole, on big and small screens, and the arrows reach all of them", () => {
  for (const view of [BOOK, PHONE, { w: 78, h: 10, book: 14 }, { w: 42, h: 8, book: 14 }]) {
    const a = visitor("Anna", { uid: player(), view }); strong(a.uid); a.do("skills"); assert.equal(a.view.land, "book");
    for (const t of Book.TREES) {
      a.do(`skills ${t.id}`); const start = a.p.book.at; const drawn = page(a);
      for (const n of t.nodes) assert.ok(drawn.includes(`${n.needs.length ? "." : "o"} ${n.name}`), `${n.name} at ${view.w} x ${view.book}\n${drawn}`);
      const seen = new Set([start]); const queue = [start];                        // every way of moving, from every skill
      for (const at of queue) for (const way of "nesw") { a.p.book.tree = t.id; a.p.book.at = at; a.do(`walk ${way}`); if (a.p.book.tree === t.id && !seen.has(a.p.book.at)) { seen.add(a.p.book.at); queue.push(a.p.book.at); } }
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
      if (!known.includes(n.id) && !gap.length && a.state.choices.includes("Learn")) { a.do("use"); assert.match(page(a), /Enter: yes/, n.name); }
    }
  }
});

test("the book: learning asks first, needs the skill above and the points", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: BOOK }); a.do("skills fighter"); const left = B.points(petOf(uid));
  a.do("use"); assert.match(page(a), /Learn it for 1 point\?/); assert.deepEqual(a.state.choices, ["Yes", "No"]); a.do("2"); assert.equal(petOf(uid).skills.length, 0); a.do("use"); a.do("walk s"); assert.doesNotMatch(page(a), /Learn it for/, "moving on means no"); assert.match(a.do("use"), /needs Heavy Paw first/);
  a.do("walk n"); a.do("use"); assert.match(a.do("use"), /learned Heavy Paw/); assert.deepEqual(petOf(uid).skills, ["heavy-paw"]); assert.equal(B.points(petOf(uid)), left - 1); assert.equal(a.view.land, "book", "the book stays open"); assert.match(page(a), /\* Heavy Paw/); assert.match(a.do("use"), /knows Heavy Paw already/);
  setPet(uid, { level: 2 }); a.do("walk s"); assert.match(a.do("use"), /costs 1 skill points?, she has 0|costs 1/); assert.equal(petOf(uid).skills.length, 1);
});

test("the book: stat points are tried out, kept with Enter, forgotten otherwise, never too many", () => {
  const uid = player(); setPet(uid, { level: 3, stat_points: Object.fromEntries(B.STAT_KEYS.map((k) => [k, 0])) }); const a = visitor("Anna", { uid, view: BOOK }); a.do("stats"); const free = B.statPointsLeft(petOf(uid)); const cap = B.statCap(petOf(uid)); assert.ok(free > cap);
  a.do(`walk s${"e".repeat(50)}`); const n = Math.min(free, cap); assert.equal(a.p.book.add.attack, n); assert.equal(petOf(uid).stat_points?.attack || 0, 0, "only tried out"); assert.match(page(a), /Attack +\d+ .*->/); a.do("walk w"); assert.equal(a.p.book.add.attack, n - 1);
  a.do("close"); a.do("stats"); assert.equal(petOf(uid).stat_points?.attack || 0, 0); assert.deepEqual(a.p.book.add, {}); a.do("walk see"); a.do("use"); assert.equal(petOf(uid).stat_points.attack, 2); assert.equal(B.statPointsLeft(petOf(uid)), free - 2); a.do("walk wwww"); assert.equal(petOf(uid).stat_points.attack, 2, "what is placed stays");
  a.do(String(a.state.choices.indexOf("Place for me") + 1)); assert.equal(B.statPointsLeft(petOf(uid)), 0); assert.ok(!petOf(uid).auto_stats, "once, not from now on"); const purse = coins(uid); a.do(String(a.state.choices.indexOf("Take all back") + 1)); assert.match(page(a), /Take back every point/); a.do("2"); assert.equal(B.statPointsLeft(petOf(uid)), 0); assert.equal(coins(uid), purse);
  a.do(String(a.state.choices.indexOf("Take all back") + 1)); a.do("1"); assert.equal(B.statPointsLeft(petOf(uid)), free);
});

test("the book: moves and mods", () => {
  const uid = player(); strong(uid); setPet(uid, { mods_owned: ["aether-coil"], mods: [null, null, null, null, null] }); const a = visitor("Anna", { uid, view: PHONE }); a.do("moves"); assert.match(page(a), /\[x\] Pounce/); a.do("use"); assert.match(page(a), /\[ \] Pounce/); a.do("use"); assert.match(page(a), /\[x\] Pounce/);
  a.do("book next"); assert.match(page(a), /1 cybertek/); assert.match(a.do("use"), /Empty/); a.do("walk sssssss"); a.do("use"); assert.ok(petOf(uid).mods.includes("aether-coil")); a.do("walk nnnnnnn"); a.do(`walk ${"s".repeat(petOf(uid).mods.indexOf("aether-coil"))}`); a.do("use"); assert.ok(!petOf(uid).mods.includes("aether-coil"));
});

test("the book: not in a fight, creatures wait outside, typing something else closes it, talking doesn't", () => {
  const uid = player(); strong(uid); const a = visitor("Anna", { uid, view: BOOK }); a.do("book"); assert.equal(a.view.land, "book"); a.do("say hello"); assert.equal(a.view.land, "book"); a.do("who"); assert.equal(a.view.land, "tavern"); a.do("go 1"); assert.equal(a.p.book, null);
  const k = den(a); a.do(nextTo(a, k)); assert.equal(a.p.at, k); const room = a.p.floor.rooms[k]; a.do("book"); assert.equal(a.view.land, "book"); for (let i = 0; i < 60; i += 1) { clock += 1000; world.tick(); } assert.equal(room.fight, null, "it leaves a reader alone"); assert.ok(!a.state.choices.some((c) => /back/.test(c)), "handing back only at home");
  a.do("close"); for (let i = 0; i < 60 && !room.fight; i += 1) { clock += 1000; world.tick(); } assert.ok(room.fight); assert.match(a.do("book"), /middle of a fight/); assert.equal(a.view.land, PLACE); a.do("skills"); assert.equal(a.view.land, PLACE);
  const b = visitor("Bea", { view: VIEW }); assert.match(b.do("skills"), /Fighter 0\/8/, "without room for the book: in words"); assert.equal(b.view.land, "tavern");
});
