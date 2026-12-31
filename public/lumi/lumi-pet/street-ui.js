/* Sad Girl Streets in Lumi City (Doll, 2026-12-31, SLB-17): the menus, and the drawings of who stands on the street.
   Pure: the menus are made from the server's answer (GET/POST streets: src/lumi/city/streets.js view()), the pictures are
   strings for city-art.js. All prices and limits come from the server; this file works nothing out about coins.

   ctx for the menus: act(send) does something, open(list) goes one list deeper, back() is the row that goes back. */
(function (root, make) {
  const node = typeof module === "object" && module.exports;
  const ui = make(node ? require("./town-art.js") : root.LumiPetTownArt, node ? require("./battle-ui.js") : root.LumiPetBattle);
  if (node) module.exports = ui; else root.LumiStreetUi = ui;
})(typeof self !== "undefined" ? self : this, function (TwA, Bt) {
  "use strict";
  const K = TwA.KIT, rect = K.rect, circle = K.circle, oval = K.oval, path = K.path, tube = K.tube, box = K.box, neon = K.neon, glow = K.glow;

  const ICON = { dust: "🌙", ash: "🔥", shroom: "🍄", brew: "🍶", kush: "🌿", juice: "🧃", fizz: "🥤", tea: "🍵" }; // each good's little picture
  const SPOT = { // each kind of spot: its icon and what the first row says
    dealer: { icon: "🧥", hint: "Buy low, sell high" }, shark: { icon: "🐇", hint: "Pay Tewi back, or buy a bigger coat" },
    jobs: { icon: "📦", hint: "Honest work: carry a parcel to somebody's door" }, drop: { icon: "🏚", hint: "A quiet place to keep things" },
    train: { icon: "🚆", hint: "Off to another city" },
  };
  const money = function (n) { return Number(n || 0).toLocaleString() + " SGC"; };
  const steps = function (most) { return [1, 5, 10, 25].filter(function (n) { return n < most; }).concat(most > 0 ? [most] : []); }; // 1, 5, 10, 25 and everything there is

  function word(kind) { return SPOT[kind] || { icon: "❔", hint: "" }; }

  function status(d) { // The line over the picture: what she owes, what she carries, her parcel.
    return (d.debt ? "TEWI " + money(d.debt) : "NO DEBT ✨") + "  ·  COAT " + d.carrying + "/" + d.coat + (d.job ? "  ·  📦 " + d.job.address : "");
  }

  function note(key, icon, name, hint) { return { key: key, icon: icon, name: name, hint: hint, note: hint || name }; } // a row that only says something

  /* The rows of the open list. list: {kind: "street"} (what the spot she stands at offers), {kind: "street-good", id},
     {kind: "street-move", way: "stash" | "fetch", id} or {kind: "street-cop"}. */
  function rows(d, list, ctx) {
    if (!d) return [note("street-wait", "⏳", "One moment…", "Looking around"), ctx.back()];
    if (d.cop) return cop(d, ctx);                                         // nothing else until she has answered
    if (list.kind === "street-good") return good(d, list, ctx);
    if (list.kind === "street-move") return move(d, list, ctx);
    if (d.store) return store(d, ctx);
    if (d.spot.kind === "dealer") return dealer(d, ctx);
    if (d.spot.kind === "shark") return shark(d, ctx);
    if (d.spot.kind === "jobs") return jobs(d, ctx);
    if (d.spot.kind === "train") return trains(d, ctx);
    if (d.spot.kind === "drop" && d.drop) return [
      { key: "drop-buy", icon: "🗝", name: "Buy this drophouse", hint: money(d.drop.price) + " · room for " + d.drop.room + " · mine for good", local: ctx.sure("drop-buy", "A drophouse for " + money(d.drop.price) + "? Press again!", { action: "drop" }) }, ctx.back()];
    if (ctx.home && d.city !== "lumi") return [note("street-away", "🚆", "My safe is in Lumi City", "I was last in " + d.city_name + ". The train brings me home: walk out of the door"), ctx.back()];
    return [note("street-none", "🌙", "Nothing here just now", "Step up to the spot again"), ctx.back()];
  }

  function trains(d, ctx) { // The station: every other city, and what is worth carrying there.
    return d.trains.map(function (t) {
      return { key: "train-" + t.id, icon: t.id === "lumi" ? "🏠" : "🚆", name: t.name, hint: money(t.fare) + " · cheap: " + t.cheap.join(", ") + " · dear: " + t.dear.join(", ") + (t.drops ? " · 🗝 " + t.drops : ""), local: function () { ctx.act({ action: "train", to: t.id }); } };
    }).concat([ctx.back()]);
  }

  function cop(d, ctx) { // An officer has her by the coat: her moves against theirs (src/lumi/city/arrest.js), or another way out.
    const f = d.cop.fight, does = function (how) { return function () { ctx.act({ action: "face", how: how }); }; };
    return f.player.moves.map(function (m, i) {
      const strong = f.enemy.weak.indexOf(m.element) >= 0;
      return { key: "move" + i, icon: Bt.ICON[m.element] || Bt.ICON.none, name: m.name, hint: (strong ? "Super effective! · " : "") + Bt.describeMove(m) + (m.mp > f.player.mp ? " · not enough MP" : ""), local: does("move" + i) };
    }).concat([{ key: "cop-defend", icon: "🛡", name: "Defend", hint: "Halve the next hit · gather 6 MP", local: does("defend") }], f.items.map(function (it) {
      return { key: "cop-" + it.id, icon: it.icon || "✨", name: it.name + " (" + it.n + ")", hint: it.about, local: does(it.id) };
    }), [
      { key: "cop-run", icon: "🏃", name: "Run!", hint: f.run + " in 100 that I get away: speed helps", local: does("run") },
      { key: "cop-bribe", icon: "💴", name: "Bribe " + d.cop.name, hint: money(d.cop.bribe) + " and they look away", local: does("bribe") },
      { key: "cop-drop", icon: "🕳", name: "Drop it all", hint: d.carrying + " things down the drain", local: ctx.sure("cop-drop", "All " + d.carrying + " things down the drain? Press again!", { action: "face", how: "drop" }) },
    ]);
  }

  function dealer(d, ctx) { // The dealer's goods, each opening its own list.
    const out = d.stall.map(function (g) {
      if (!g.traded) return note("good-" + g.id, ICON[g.id], g.name, "Not traded here right now" + (g.have ? " · I have " + g.have : ""));
      return { key: "good-" + g.id, icon: ICON[g.id], name: g.name, hint: "Costs " + g.buys + " · brings " + g.sells + (g.have ? " · I have " + g.have + " (paid " + g.paid + " each)" : ""), local: function () { ctx.open({ kind: "street-good", id: g.id }); } };
    });
    if (d.news) out.push(note("street-news", "📰", "Heard on the street", d.news));
    out.push(note("street-left", "📈", "Profit left today", d.left ? money(d.left) : "None. The streets are out of coins until tomorrow"));
    return out.concat([ctx.back()]);
  }

  function good(d, list, ctx) { // One good at the dealer: how many to sell or buy, with the exact price of each choice.
    const g = d.stall && d.stall.find(function (x) { return x.id === list.id; });
    if (!g || !g.traded) return [note("good-gone", "🌙", "Not traded here right now", "Prices and goods change all the time"), ctx.back()];
    const out = [];
    g.sell.slice().reverse().forEach(function (o) { out.push({ key: "sell-" + o[0], icon: "💰", name: "Sell " + o[0] + (o[0] === g.have ? " (all)" : ""), hint: "Brings " + money(o[1]) + (o[2] > 0 ? " · " + o[2] + " profit" + (d.debt ? ", a quarter to Tewi" : "") : o[2] < 0 ? " · a loss of " + -o[2] : ""), local: function () { ctx.act({ action: "sell", good: g.id, n: o[0] }); } }); });
    if (g.have && !g.sell.length) out.push(note("sell-none", "📈", "No more profit today", "The streets are out of coins for me until tomorrow"));
    g.buy.forEach(function (o) { out.push({ key: "buy-" + o[0], icon: ICON[g.id], name: "Buy " + o[0], hint: "Costs " + money(o[1]), local: function () { ctx.act({ action: "buy", good: g.id, n: o[0] }); } }); });
    if (!g.buy.length) out.push(note("buy-none", "💴", "I can't buy any", d.carrying >= d.coat ? "My coat is full" : "Not enough SGC: one costs " + g.buys));
    return out.concat([ctx.back()]);
  }

  function shark(d, ctx) { // Tewi: pay her back, and her coats.
    const most = Math.min(d.debt, d.coins), out = [];
    if (d.debt) out.push(note("tewi-debt", "🐇", "I owe Tewi " + money(d.debt), "A bad deal. No hurry and no interest: jobs, minigames, the dungeon or the streets"));
    else out.push(note("tewi-free", "✨", "I owe Tewi nothing!", "All my profit is mine"));
    [10, 50, 100, 500].filter(function (n) { return n < most; }).concat(most > 0 ? [most] : []).forEach(function (n) {
      out.push({ key: "repay-" + n, icon: "💴", name: "Pay " + money(n) + (n === d.debt ? ": all of it!" : ""), hint: "Then I owe " + money(d.debt - n), local: ctx.sure("repay-" + n, "Give Tewi " + money(n) + "? Press again!", { action: "repay", n: n }) });
    });
    if (d.coat_price) out.push({ key: "coat", icon: "🧥", name: "A bigger coat", hint: money(d.coat_price) + " · 20 more than the " + d.coat + " it holds now", local: ctx.sure("coat", "A bigger coat for " + money(d.coat_price) + "? Press again!", { action: "coat" }) });
    return out.concat([ctx.back()]);
  }

  function jobs(d, ctx) { // The job board.
    return [d.job ? note("job-on", "📦", "Parcel for " + d.job.address, money(d.job.pay) + " at the door · " + Math.ceil(d.job.left / 60000) + " minutes left")
      : { key: "job", icon: "📦", name: "Take a parcel", hint: "Paid at the door, more for a longer walk. The police don't mind parcels", local: function () { ctx.act({ action: "job" }); } }, ctx.back()];
  }

  function store(d, ctx) { // A safe or a drophouse: what lies in it, and what she could put in.
    const used = d.store.goods.reduce(function (sum, g) { return sum + g.n; }, 0), out = [];
    d.bag.forEach(function (g) { out.push({ key: "stash-" + g.id, icon: "📥", name: "Put away " + g.name, hint: "I carry " + g.n, local: function () { ctx.open({ kind: "street-move", way: "stash", id: g.id }); } }); });
    d.store.goods.forEach(function (g) { out.push({ key: "fetch-" + g.id, icon: ICON[g.id], name: g.name + " × " + g.n, hint: "Take some along", local: function () { ctx.open({ kind: "street-move", way: "fetch", id: g.id }); } }); });
    out.push(note("store-room", "🔒", d.store.name, used + " of " + d.store.room + " used · my coat " + d.carrying + " of " + d.coat));
    return out.concat([ctx.back()]);
  }

  function move(d, list, ctx) { // How many to put away or take along.
    if (!d.store) return [note("store-gone", "🌙", "The safe isn't here", "Step up to it again"), ctx.back()];
    const from = list.way === "stash" ? d.bag : d.store.goods, g = from.find(function (x) { return x.id === list.id; });
    const used = d.store.goods.reduce(function (sum, x) { return sum + x.n; }, 0), room = list.way === "stash" ? d.store.room - used : d.coat - d.carrying;
    const out = steps(g ? Math.min(g.n, room) : 0).reverse().map(function (n) {
      return { key: list.way + "-n-" + n, icon: list.way === "stash" ? "📥" : ICON[g.id], name: (list.way === "stash" ? "Put away " : "Take ") + n + (n === g.n ? " (all)" : ""), hint: g.name, local: function () { ctx.act({ action: list.way, good: g.id, n: n }); } };
    });
    if (!out.length) out.push(note("move-none", "🌙", g ? "No room" : "None left", g ? "Full to the brim" : "That was all of it"));
    return out.concat([ctx.back()]);
  }

  // ---- The drawings: who stands behind each spot (cx: the middle, base: where the ground is) -----------------------
  function cat(cx, base, coat, glowC, extra) { // A little cat person in a long coat: big ears, bright eyes.
    return oval(cx, base, 20, 5, "#000", 'opacity=".35"') + path("M" + (cx - 17) + " " + base + " L" + (cx - 12) + " " + (base - 34) + " H" + (cx + 12) + " L" + (cx + 17) + " " + base + " Z", coat) +
      path("M" + (cx - 14) + " " + (base - 48) + " l-2 -17 l11 8 h10 l11 -8 l-2 17 Z", "#2a1f3a") + oval(cx, base - 44, 15, 12, "#2a1f3a") +
      glow(circle(cx - 5.5, base - 45, 2.2, glowC) + circle(cx + 5.5, base - 45, 2.2, glowC)) + tube("M" + cx + " " + (base - 32) + " V" + (base - 3), glowC, 1.2) + (extra || "");
  }

  function board(cx, base, words, colour, y) { // A small neon board with a word.
    const w = words.length * 8 + 16;
    return rect(cx - w / 2, base - y, w, 18, "#0b0618", 'rx="4"') + tube(box(cx - w / 2, base - y, w, 18), colour, 1.2) + neon(cx, base - y + 13, words, 10, colour, 'font-family="monospace" font-weight="bold" letter-spacing="1"');
  }

  function spot(s, cx, base) { // One spot's picture.
    if (s.kind === "shark") return cat(cx, base, "#5a2a4e", "#ff8ecb", path("M" + (cx - 9) + " " + (base - 56) + " q-5 -26 3 -26 q7 0 5 26 Z M" + (cx + 1) + " " + (base - 56) + " q-2 -26 5 -26 q8 0 3 26 Z", "#f3e4ee")) + board(cx, base, "TEWI", "#ff8ecb", 106); // Tewi and her rabbit ears
    if (s.kind === "dealer") return cat(cx, base, "#1f4a4e", "#70ebea", rect(cx - 16, base - 57, 32, 5, "#0b0618", 'rx="2"') + rect(cx - 10, base - 67, 20, 11, "#0b0618", 'rx="3"')); // a hat pulled low
    if (s.kind === "jobs") return rect(cx - 20, base - 58, 40, 40, "#3a2a1a", 'rx="3"') + rect(cx - 17, base - 18, 4, 18, "#5a4630") + rect(cx + 13, base - 18, 4, 18, "#5a4630") +
      rect(cx - 15, base - 53, 13, 15, "#f6efe0") + rect(cx + 2, base - 51, 13, 17, "#ffdc83") + rect(cx - 12, base - 34, 15, 12, "#c9f3ff") + board(cx, base, "JOBS", "#ffdc83", 82); // notes pinned on a board
    if (s.kind === "train") return rect(cx - 27, base - 62, 54, 5, "#3f3762") + rect(cx - 24, base - 57, 4, 57, "#5a5280") + rect(cx + 20, base - 57, 4, 57, "#5a5280") + rect(cx - 16, base - 14, 32, 4, "#5a4630") + rect(cx - 13, base - 10, 3, 10, "#5a4630") + rect(cx + 10, base - 10, 3, 10, "#5a4630") +
      circle(cx, base - 38, 11, "#0b0618") + glow(circle(cx, base - 38, 9, "#fff6e0", 'opacity=".85"')) + path("M" + cx + " " + (base - 44) + " V" + (base - 38) + " H" + (cx + 5), "none", 'stroke="#2a1f3a" stroke-width="2"') + board(cx, base, "TRAIN", "#8be9a8", 84); // a platform shelter with a clock
    return rect(cx - 24, base - 66, 48, 66, "#1a1424") + path("M" + (cx - 29) + " " + (base - 66) + " L" + cx + " " + (base - 86) + " L" + (cx + 29) + " " + (base - 66) + " Z", "#120c1c") + rect(cx - 10, base - 36, 20, 36, "#3a1a2e") +
      tube(box(cx - 10, base - 36, 20, 36), "#c9a8ff", 1.2) + circle(cx + 6, base - 18, 1.6, "#ffdc83") + rect(cx - 20, base - 56, 12, 10, "#0b0618") + rect(cx + 8, base - 56, 12, 10, "#ffb86a", 'opacity=".5"'); // a drophouse: one window lit
  }

  function officer() { // Over a Lumi's drawing (0, 0 is her feet): a police cap and a lamp, red and blue in a chase (game.css).
    return '<g transform="translate(0 9)"><path d="M-15 -50 q15 -14 30 0 l2 7 h-34 Z" fill="#1d2f6f"/><rect x="-18" y="-44" width="36" height="4" rx="2" fill="#0b1030"/><circle cx="0" cy="-51" r="3" fill="#ffdc83"/><circle class="lp-cop-lamp" cx="0" cy="-60" r="5" fill="#70ebea"/></g>';
  }

  function safe() { // The safe in her bedroom wall, in room units.
    return '<g transform="translate(576 268)"><rect width="66" height="60" rx="5" fill="#2c2644"/><rect x="5" y="5" width="56" height="50" rx="3" fill="#3f3762" stroke="#8d7bd6" stroke-width="2"/><circle cx="33" cy="30" r="13" fill="#1a1430" stroke="#ffdc83" stroke-width="2.5"/><path d="M33 20 V30 L40 34" fill="none" stroke="#ffdc83" stroke-width="2.5" stroke-linecap="round"/><rect x="52" y="22" width="4" height="16" rx="2" fill="#ff8ecb"/></g>';
  }

  return { ICON: ICON, word: word, status: status, rows: rows, steps: steps, spot: spot, officer: officer, safe: safe };
});
