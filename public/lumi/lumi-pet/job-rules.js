/* Shifts at work in Lumi City (Doll, 2026-12-31, SLB-18): the RULES of the job minigames, shared by the page that plays
   them (job-play.js) and the server that pays for them (src/lumi/city/career.js).

   A shift is a seed. plan(job, seed) makes the same shift from the same seed on both sides, the page plays it and sends its
   `log` (what was pressed, not what it was worth), and run(job, seed, log) plays the log again: that score is what pays.
     janitor      three floors to mop. She can't cross a wet tile, so every floor is one way through all its tiles.
                  log: a string of steps "udlr", "x" (dry the floor and start it again), "n" (leave it like this, next floor)
     barista      five customers. Each order is shown for a moment, then it has to be made from memory, and the pour stopped at the line.
                  log: [[drink, milk, topping, pour in ms], ...], one per customer served
     switchboard  callers say what they need; each has to be plugged into the right line before they hang up.
                  log: [[ms since the start, call, line], ...]
     books        six receipts, each with one line that was added up wrong. log: [line picked, ...]
   Pure: no page, no clock, no coins. */
(function (root, make) {
  const node = typeof module === "object" && module.exports;                // Node (server, tests) or a page
  if (node) module.exports = make(); else root.LumiJobs = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const SECONDS = { janitor: 80, barista: 90, switchboard: 75, books: 90 };            // how long a shift lasts at most
  const DIRS = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] };            // the mop's steps
  const FLOORS = [[5, 4, 0.8], [6, 5, 0.8], [7, 5, 0.82]];                  // each floor: width, height, how much of it is free floor
  const STEP_MS = 45;                                                       // nobody mops faster than this
  const DRINKS = ["Coffee", "Matcha", "Cocoa", "Rose tea"], MILKS = ["no milk", "moon milk", "oat milk"], TOPS = ["plain", "stardust", "whipped cream", "cinnamon"]; // the menu
  const CUSTOMERS = 5, POUR_OK = 0.03, POUR_OFF = 0.16;                     // a pour this close to the line is perfect; this far off is worth nothing
  const LINES = ["Clinic", "Casino", "Shrine", "Library", "Kitchen", "Garden"]; // the switchboard's lines
  const SAYS = [                                                            // what callers say, for each line
    ["My wing hurts when I flap it.", "I ate a glowing mushroom. Is that bad?", "Do you have anything for hiccups?", "My ears are ringing. Not the phone, my EARS!"],
    ["I left my lucky dice on a table.", "What time does the roulette open?", "I'd like to lose some money, please.", "Is the poker table full tonight?"],
    ["I need a blessing before my exam.", "Something spooky lives in my closet.", "Where can I leave an offering?", "How much is a paper charm?"],
    ["My book is three years late...", "Do you have the second volume?", "Is it quiet there? I need to study.", "I'm looking for a map from the old days."],
    ["Is the soup still hot?", "I'd like to order forty dumplings.", "Which chef made that cake? Marry me!", "There's a hair in my noodles."],
    ["My sunflowers won't look at me.", "When do the moon lilies bloom?", "I need two bags of soil.", "Something ate all my tulips!"],
  ];
  const CALLS = 14;                                                         // calls in one shift

  const GOODS = ["Paper clips", "Star stickers", "Coffee beans", "Light bulbs", "Tea bags", "Desk plants", "Pink pens", "Stamps", "Cat treats", "Envelopes"]; // what a company buys
  const PAGES = 6, ROWS = 5, READ_MS = 400;                                 // receipts in a shift, lines on each, and nobody reads one faster than this

  function dice(seed) { // Chance from a seed (mulberry32): the same numbers on both sides.
    let a = seed >>> 0;
    return function () { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function pick(rand, n) { return Math.floor(rand() * n); }                 // 0 .. n-1
  function shuffle(rand, list) { for (let i = list.length - 1; i > 0; i--) { const j = pick(rand, i + 1), t = list[i]; list[i] = list[j]; list[j] = t; } return list; }

  // ---- Janitor ------------------------------------------------------------------------------------------------------
  function floor(rand, w, h, share) { // One floor that can surely be done: a walk that never crosses itself; what it didn't touch is furniture.
    const want = Math.round(w * h * share); let best = [];
    for (let tries = 0; tries < 80 && best.length < want; tries++) {
      const seen = {}, way = []; let x = pick(rand, w), y = pick(rand, h);
      for (;;) {
        seen[x + "," + y] = true; way.push([x, y]);
        if (way.length >= want) break;                                      // long enough
        const open = Object.keys(DIRS).map(function (d) { return [x + DIRS[d][0], y + DIRS[d][1]]; }).filter(function (p) { return p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h && !seen[p[0] + "," + p[1]]; });
        if (!open.length) break;                                            // stuck
        const ways = open.map(function (p) { return Object.keys(DIRS).filter(function (d) { const a = p[0] + DIRS[d][0], b = p[1] + DIRS[d][1]; return a >= 0 && b >= 0 && a < w && b < h && !seen[a + "," + b]; }).length; });
        const least = Math.min.apply(null, ways), near = open.filter(function (p, i) { return ways[i] === least || rand() < 0.25; }); // mostly into the tight corners first, so it gets far
        const go = near[pick(rand, near.length)]; x = go[0]; y = go[1];
      }
      if (way.length > best.length) best = way;
    }
    const free = {}; best.forEach(function (p) { free[p[0] + "," + p[1]] = true; });
    return { w: w, h: h, start: best[0], free: free, tiles: best.length, way: best }; // way: one answer (tests; a page could peek, as in every game)
  }

  function mop(plan) { // A shift with the mop: step(key) does one thing, and says whether it could.
    const g = { floor: 0, at: null, wet: {}, count: 0, done: [], over: false };
    const start = function () { const f = plan.floors[g.floor]; g.at = f.start.slice(); g.wet = {}; g.wet[g.at.join(",")] = true; g.count = 1; };
    const next = function () { g.done.push(g.count); if (g.floor + 1 < plan.floors.length) { g.floor += 1; start(); } else g.over = true; };
    g.step = function (key) {
      if (g.over) return false;
      if (key === "x") { start(); return true; }
      if (key === "n") { next(); return true; }
      const d = DIRS[key], f = plan.floors[g.floor]; if (!d) return false;
      const to = [g.at[0] + d[0], g.at[1] + d[1]], k = to.join(",");
      if (!f.free[k] || g.wet[k]) return false;                             // furniture, a wall, or wet floor
      g.at = to; g.wet[k] = true; g.count += 1;
      if (g.count === f.tiles) next();                                      // spotless
      return true;
    };
    g.score = function () { const all = plan.floors.reduce(function (n, f) { return n + f.tiles; }, 0); return (g.done.reduce(function (a, b) { return a + b; }, 0) + (g.over ? 0 : g.count)) / all; };
    start(); return g;
  }

  // ---- Barista ------------------------------------------------------------------------------------------------------
  function customer(rand, i) { // An order, how long it is shown (ms), and the cup: where its line is, and how fast it fills (ms).
    return { order: [pick(rand, DRINKS.length), pick(rand, MILKS.length), pick(rand, TOPS.length)], show: 2600 - i * 300, line: 0.55 + rand() * 0.35, fill: 2600 - i * 220 + pick(rand, 300) };
  }
  function level(c, ms) { return Math.min(1.1, ms / c.fill); }              // how full the cup is after pouring for ms (over 1: over the rim)
  function served(c, made) { // What one drink is worth, 0 to 1: a fifth for each right part, the rest for the pour.
    const right = c.order.filter(function (part, i) { return part === made[i]; }).length, off = Math.abs(level(c, made[3]) - c.line);
    return right * 0.2 + 0.4 * (off <= POUR_OK ? 1 : Math.max(0, 1 - (off - POUR_OK) / (POUR_OFF - POUR_OK)));
  }

  // ---- Bookkeeper ---------------------------------------------------------------------------------------------------
  function receipt(rand, i) { // Lines of "how many × what one costs = together"; exactly one is wrong. Later pages have bigger numbers.
    const names = shuffle(rand, GOODS.slice()), wrong = pick(rand, ROWS);
    return { wrong: wrong, lines: Array.from({ length: ROWS }, function (_, n) {
      const many = 2 + pick(rand, 5 + i), each = 2 + pick(rand, 8 + i * 2), sum = many * each, off = [1, 2, 10, each][pick(rand, 4)]; // a slip of the pen, or one too many
      return { what: names[n], many: many, each: each, sum: n !== wrong ? sum : sum > off && rand() < 0.5 ? sum - off : sum + off }; }) };
  }

  // ---- Any shift ---------------------------------------------------------------------------------------------------
  function plan(job, seed) { // The shift that belongs to a seed.
    const rand = dice(seed);
    if (job === "janitor") return { job: job, seconds: SECONDS.janitor, floors: FLOORS.map(function (f) { return floor(rand, f[0], f[1], f[2]); }) };
    if (job === "barista") return { job: job, seconds: SECONDS.barista, customers: Array.from({ length: CUSTOMERS }, function (_, i) { return customer(rand, i); }) };
    if (job === "books") return { job: job, seconds: SECONDS.books, pages: Array.from({ length: PAGES }, function (_, i) { return receipt(rand, i); }) };
    if (job !== "switchboard") return null;
    const all = []; SAYS.forEach(function (list, line) { list.forEach(function (says) { all.push({ line: line, says: says }); }); });
    let at = 800;                                                           // the first call rings almost at once
    return { job: job, seconds: SECONDS.switchboard, calls: shuffle(rand, all).slice(0, CALLS).map(function (c, i) {
      const call = { line: c.line, says: c.says, at: at, patience: 11500 - i * 250 }; at += 4700 - i * 110 + pick(rand, 600); return call; }) }; // they come faster and wait shorter
  }

  const whole = function (n, most) { return Number.isSafeInteger(n) && n >= 0 && n <= most; }; // a whole number from 0 to most

  /* Play a log again. Returns {score: 0..1, least: the ms it must have taken at the very least}, or null when it can't have happened. */
  function run(job, seed, log) {
    const p = plan(job, seed); if (!p) return null;
    if (job === "janitor") {
      if (typeof log !== "string" || log.length > 1500) return null;
      const g = mop(p); for (let i = 0; i < log.length; i++) if (!g.step(log[i])) return null;
      return { score: g.score(), least: log.length * STEP_MS };
    }
    if (!Array.isArray(log)) return null;
    if (job === "barista") {
      if (log.length > p.customers.length) return null;
      let sum = 0, least = 0;
      for (let i = 0; i < log.length; i++) {
        const made = log[i], c = p.customers[i];
        if (!Array.isArray(made) || made.length !== 4 || !whole(made[0], DRINKS.length - 1) || !whole(made[1], MILKS.length - 1) || !whole(made[2], TOPS.length - 1) || !whole(made[3], 60000)) return null;
        sum += served(c, made); least += made[3];                           // a pour takes as long as it takes
      }
      return { score: sum / p.customers.length, least: least };
    }
    if (job === "books") {
      if (log.length > p.pages.length || !log.every(function (n) { return whole(n, ROWS - 1); })) return null;
      return { score: log.filter(function (n, i) { return n === p.pages[i].wrong; }).length / p.pages.length, least: log.length * READ_MS };
    }
    let last = 0, right = 0; const gone = {};
    if (log.length > p.calls.length) return null;
    for (let i = 0; i < log.length; i++) {
      const e = log[i]; if (!Array.isArray(e) || e.length !== 3 || !whole(e[0], p.seconds * 1000) || !whole(e[1], p.calls.length - 1) || !whole(e[2], LINES.length - 1)) return null;
      const call = p.calls[e[1]];
      if (e[0] < last || gone[e[1]] || e[0] < call.at || e[0] > call.at + call.patience) return null; // not ringing then
      last = e[0]; gone[e[1]] = true; if (call.line === e[2]) right += 1;
    }
    return { score: right / p.calls.length, least: last };
  }

  function stars(score) { return score >= 0.95 ? 3 : score >= 0.7 ? 2 : score >= 0.4 ? 1 : 0; } // how the shift went

  return { SECONDS: SECONDS, DIRS: DIRS, DRINKS: DRINKS, MILKS: MILKS, TOPS: TOPS, LINES: LINES, plan: plan, run: run, mop: mop, level: level, served: served, stars: stars };
});
