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
    dealer: { icon: "🎩", hint: "The hat Lumi: goods for sale, no questions" }, shark: { icon: "🐇", hint: "Pay Tewi back, or buy a bigger coat" },
    jobs: { icon: "📦", hint: "Honest work: carry a parcel to somebody's door" },
    train: { icon: "🚆", hint: "Off to another city" },
    atm: { icon: "🏧", hint: "Coins between my satchel and the bank" },
  };
  const money = function (n) { return Number(n || 0).toLocaleString() + " SGC"; };
  const steps = function (most) { return [1, 5, 10, 25].filter(function (n) { return n < most; }).concat(most > 0 ? [most] : []); }; // 1, 5, 10, 25 and everything there is

  function word(kind) { return SPOT[kind] || { icon: "❔", hint: "" }; }

  function status(d) { // The line over the picture: what she owes, what she carries, her parcel.
    return (d.debt ? "TEWI " + money(d.debt) : "NO DEBT ✨") + "  ·  SATCHEL " + money(d.satchel) + "  ·  COAT " + d.carrying + "/" + d.coat + (d.job ? "  ·  📦 " + d.job.address : "");
  }

  function note(key, icon, name, hint) { return { key: key, icon: icon, name: name, hint: hint, note: hint || name }; } // a row that only says something

  /* The rows of the open list. list: {kind: "street"} (what the spot she stands at offers), {kind: "street-good", id},
     {kind: "street-move", way: "stash" | "fetch", id} or {kind: "street-cop", menu: "attack" | "magic" | none}. */
  function rows(d, list, ctx) {
    if (!d) return [note("street-wait", "⏳", "One moment…", "Looking around"), ctx.back()];
    if (d.cop) return cop(d, list, ctx);                                         // nothing else until she has answered
    if (list.kind === "street-good") return d.customer ? sellTo(d, list, ctx) : good(d, list, ctx);
    if (list.kind === "street-move") return move(d, list, ctx);
    if (d.store) return store(d, ctx);
    if (d.customer) return customer(d, ctx);
    if (d.spot.kind === "dealer") return dealer(d, ctx);
    if (d.spot.kind === "shark") return shark(d, ctx);
    if (d.spot.kind === "atm") return atm(d, ctx);
    if (d.spot.kind === "jobs") return jobs(d, ctx);
    if (d.spot.kind === "train") return trains(d, ctx);
    if (d.land) return land(d, ctx);
    if (ctx.home && d.city !== "lumi") return [note("street-away", "🚆", "My safe is in Lumi City", "I was last in " + d.city_name + ". The train brings me home: walk out of the door"), ctx.back()];
    return [note("street-none", "🌙", "Nothing here just now", "Step up to the spot again"), ctx.back()];
  }

  function trains(d, ctx) { // The station: every other city, and what is worth carrying there.
    return d.trains.map(function (t) {
      return { key: "train-" + t.id, icon: t.id === "lumi" ? "🏠" : "🚆", name: t.name, hint: money(t.fare) + " · cheap: " + t.cheap.join(", ") + " · dear: " + t.dear.join(", ") + (t.houses ? " · 🏡 " + t.houses : ""), local: function () { ctx.act({ action: "train", to: t.id }); } };
    }).concat([ctx.back()]);
  }

  function cop(d, list, ctx) { // An officer has her by the coat: her moves against theirs (src/lumi/city/arrest.js), or another way out.
    const f = d.cop.fight, does = function (how) { return function () { ctx.act({ action: "face", how: how }); }; };
    const moves = Bt.strikes(f.player.moves, list.menu, function (m, i) {
      const strong = f.enemy.weak.indexOf(m.element) >= 0;
      return { key: "move" + i, icon: Bt.ICON[m.element] || Bt.ICON.none, name: m.name, hint: (strong ? "Super effective! · " : "") + Bt.describeMove(m) + (m.mp > f.player.mp ? " · not enough MP" : ""), local: does("move" + i) };
    }, function (to) { return function () { ctx.open({ kind: "street-cop", menu: to }); }; });
    if (moves[0].key.indexOf("move") === 0) return moves.concat([ctx.back()]); // one menu is open
    return moves.concat([{ key: "cop-defend", icon: "🛡", name: "Defend", hint: "Halve the next hit · gather 6 MP", local: does("defend") }], f.items.map(function (it) {
      return { key: "cop-" + it.id, icon: it.icon || "✨", name: it.name + " (" + it.n + ")", hint: it.about, local: does(it.id) };
    }), [
      { key: "cop-run", icon: "🏃", name: "Run!", hint: f.run + " in 100 that I get away: speed helps", local: does("run") },
      { key: "cop-bribe", icon: "💴", name: "Bribe " + d.cop.name, hint: money(d.cop.bribe) + " and they look away" + (d.cop.bribe > d.satchel ? " · my satchel only has " + d.satchel : ""), local: does("bribe") },
      { key: "cop-drop", icon: "🕳", name: "Drop it all", hint: d.carrying + " things down the drain", local: ctx.sure("cop-drop", "All " + d.carrying + " things down the drain? Press again!", { action: "face", how: "drop" }) },
    ]);
  }

  function dealer(d, ctx) { // The dealer's goods, each opening its own list.
    const out = d.stall.map(function (g) {
      if (!g.traded) return note("good-" + g.id, ICON[g.id], g.name, "Not traded here right now" + (g.have ? " · I have " + g.have : ""));
      return { key: "good-" + g.id, icon: ICON[g.id], name: g.name, hint: d.bulk + " cost " + money(g.lot) + (g.have ? " · I have " + g.have + " (paid " + g.paid + " each)" : ""), local: function () { ctx.open({ kind: "street-good", id: g.id }); } };
    });
    out.push(note("dealer-only", "⚡", "Bulk only: " + d.bulk + " or more", "The hat Lumi doesn't buy. The twitchy Lumis and the sleepy ones on the street buy"));
    if (d.news) out.push(note("street-news", "📰", "Heard on the street", d.news));
    return out.concat([ctx.back()]);
  }

  function wants(w) { return w.done ? "Happy for now" : (w.kind === "tweak" ? "All twitchy" : "Half asleep") + " · wants " + w.wants_name; } // a customer in a few words (GET town's people)

  function customer(d, ctx) { // A Lumi who buys: what she wants, the favourite first, and what each brings.
    const w = d.customer, out = [];
    if (w.done) return [note("cust-done", w.kind === "tweak" ? "⚡" : "💤", w.name + " has had enough", w.kind === "tweak" ? "Off she bounces. Somebody else will want some" : "Fast asleep, standing up. Somebody else will want some"), ctx.back()];
    w.goods.forEach(function (g) {
      const pays = (g.favourite ? "Her favourite! " : "") + "Pays " + money(g.each) + (g.most > 1 ? " each, up to " + g.most : "");
      if (g.have && g.most) out.push({ key: "good-" + g.id, icon: ICON[g.id], name: g.name, hint: pays + " · I have " + g.have + " (paid " + g.paid + " each)", local: function () { ctx.open({ kind: "street-good", id: g.id }); } });
      else out.push(note("good-" + g.id, ICON[g.id], g.name, g.most ? pays + " · I have none" : "Not enough coins left for that"));
    });
    return out.sort(function (a, b) { return (b.local ? 1 : 0) - (a.local ? 1 : 0); }).concat([ctx.back()]); // what she can sell now comes first
  }

  function sellTo(d, list, ctx) { // One good to a customer: how many, with the exact price of each choice.
    const w = d.customer, g = w.goods.find(function (x) { return x.id === list.id; });
    if (w.done || !g || !g.sell.length) return customer(d, ctx);          // that was all of it: back to what else she wants
    return g.sell.slice().reverse().map(function (o) {
      return { key: "sell-" + o[0], icon: "💰", name: "Sell " + o[0] + (o[0] === g.have ? " (all)" : ""), hint: "Brings " + money(o[1]) + (o[2] > 0 ? " · " + o[2] + " profit" + (d.debt ? ", a quarter to Tewi" : "") : o[2] < 0 ? " · a loss of " + -o[2] : ""),
        local: function () { ctx.act({ action: "sell", good: g.id, n: o[0] }); } };
    }).concat([ctx.back()]);
  }

  function good(d, list, ctx) { // One good at the dealer: how many to buy, with the exact price of each choice.
    const g = d.stall && d.stall.find(function (x) { return x.id === list.id; });
    if (!g || !g.traded) return [note("good-gone", "🌙", "Not traded here right now", "Prices and goods change all the time"), ctx.back()];
    const out = [];
    g.buy.forEach(function (o) { out.push({ key: "buy-" + o[0], icon: ICON[g.id], name: "Buy " + o[0], hint: "Costs " + money(o[1]), local: function () { ctx.act({ action: "buy", good: g.id, n: o[0] }); } }); });
    if (!g.buy.length) out.push(note("buy-none", "💴", "I can't buy any", d.coat - d.carrying < d.bulk ? "Bulk only: my coat has no room for " + d.bulk + " more" : "Bulk only: " + d.bulk + " cost " + money(g.lot) + ", my satchel has " + d.satchel + (d.coins + d.satchel >= g.lot ? " (an ATM has the rest)" : "")));
    return out.concat([ctx.back()]);
  }

  function shark(d, ctx) { // Tewi: pay her back, and her coats.
    const most = Math.min(d.debt, d.satchel), out = [];
    if (d.debt) out.push(note("tewi-debt", "🐇", "I owe Tewi " + money(d.debt), "A bad deal. No hurry and no interest: jobs, minigames, the dungeon or the streets"));
    else out.push(note("tewi-free", "✨", "I owe Tewi nothing!", "All my profit is mine"));
    [10, 50, 100, 500].filter(function (n) { return n < most; }).concat(most > 0 ? [most] : []).forEach(function (n) {
      out.push({ key: "repay-" + n, icon: "💴", name: "Pay " + money(n) + (n === d.debt ? ": all of it!" : ""), hint: "Then I owe " + money(d.debt - n), local: ctx.sure("repay-" + n, "Give Tewi " + money(n) + "? Press again!", { action: "repay", n: n }) });
    });
    if (d.satchel < Math.max(d.debt, d.coat_price || 0)) out.push(note("tewi-cash", "🏧", "Tewi only takes coins", "In my satchel: " + money(d.satchel) + ". An ATM has the rest"));
    if (d.coat_price) out.push({ key: "coat", icon: "🧥", name: "A bigger coat", hint: money(d.coat_price) + " · 20 more than the " + d.coat + " it holds now", local: ctx.sure("coat", "A bigger coat for " + money(d.coat_price) + "? Press again!", { action: "coat" }) });
    return out.concat([ctx.back()]);
  }

  function atm(d, ctx) { // The cash machine: into the bank, out of the bank. Only what is in the satchel can be lost to the police.
    const bank = Math.floor(d.coins), out = [note("atm-sum", "🏧", "Bank " + money(bank) + " · satchel " + money(d.satchel), "The police can only take what I carry")];
    const some = function (most) { return [100, 500, 1000, 5000].filter(function (n) { return n < most; }).concat(most > 0 ? [most] : []); };
    some(d.satchel).reverse().forEach(function (n) { out.push({ key: "deposit-" + n, icon: "📥", name: "Put in " + money(n) + (n === d.satchel ? " (all)" : ""), hint: "Safe in the bank", local: function () { ctx.act({ action: "deposit", n: n }); } }); });
    some(bank).forEach(function (n) { out.push({ key: "withdraw-" + n, icon: "💴", name: "Take out " + money(n) + (n === bank ? " (all)" : ""), hint: "Into my satchel", local: n === bank && n > 5000 ? ctx.sure("withdraw-" + n, "All " + money(n) + " onto the street? Press again!", { action: "withdraw", n: n }) : function () { ctx.act({ action: "withdraw", n: n }); } }); });
    return out.concat([ctx.back()]);
  }

  function jobs(d, ctx) { // The job board.
    return [d.job ? note("job-on", "📦", "Parcel for " + d.job.address, money(d.job.pay) + " at the door · " + Math.ceil(d.job.left / 60000) + " minutes left")
      : { key: "job", icon: "📦", name: "Take a parcel", hint: d.job_wait ? "The next one is ready in " + Math.ceil(d.job_wait / 1000) + " seconds" : "Paid at the door, more for a longer walk. The police don't mind parcels", local: function () { ctx.act({ action: "job" }); } }, ctx.back()];
  }

  function land(d, ctx) { // A plot for sale: a home, and a safe of its own in this city.
    const L = d.land, words = d.spot.name;
    return [{ key: "house-buy", icon: "🏡", name: "Buy this plot", hint: money(L.price) + " · a starter cottage, and a safe with room for " + L.room, local: ctx.sure("house-buy", words + " for " + money(L.price) + "? Press again!", { action: "house" }) },
      note("house-why", "🔒", "Every house has its own safe", L.more ? "More houses, more storage, in more places" : "Goods in a safe are safe from the police"), ctx.back()];
  }

  function store(d, ctx) { // A safe: what lies in it, and what she could put in.
    const used = d.store.goods.reduce(function (sum, g) { return sum + g.n; }, 0), out = [];
    d.bag.forEach(function (g) { out.push({ key: "stash-" + g.id, icon: "📥", name: "Put away " + g.name, hint: "I carry " + g.n, local: function () { ctx.open({ kind: "street-move", way: "stash", id: g.id }); } }); });
    d.store.goods.forEach(function (g) { out.push({ key: "fetch-" + g.id, icon: ICON[g.id], name: g.name + " × " + g.n, hint: "Take some along", local: function () { ctx.open({ kind: "street-move", way: "fetch", id: g.id }); } }); });
    out.push(note("store-room", "🔒", d.store.name, used + " of " + d.store.room + " used · my coat " + d.carrying + " of " + d.coat));
    if (d.spot.door && ctx.enter) out.unshift({ key: "house-in", icon: "🚪", name: "Go inside", hint: "My own front door", local: ctx.enter }); // on her doorstep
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
    if (s.kind === "dealer") return "";                                   // the hat Lumi is a real Lumi: game.js draws her there, in hat()
    if (s.kind === "atm") return oval(cx, base, 23, 5, "#000", 'opacity=".35"') + rect(cx - 21, base - 58, 42, 58, "#2a2440", 'rx="4"') + tube(box(cx - 21, base - 58, 42, 58), "#8dff7a", 1.4) + // a cash machine: a green screen, keys, and a slot with a note in it
      rect(cx - 15, base - 51, 30, 17, "#0b1a12", 'rx="2"') + neon(cx, base - 39, "SGC", 10, "#8dff7a", 'font-family="monospace" font-weight="bold"') +
      [0, 1, 2, 3, 4, 5].map(function (i) { return rect(cx - 14 + (i % 3) * 6, base - 30 + Math.floor(i / 3) * 6, 4, 4, "#8d7bd6"); }).join("") + rect(cx + 6, base - 28, 9, 3, "#0b0618") + rect(cx - 13, base - 14, 26, 4, "#0b0618") + rect(cx - 9, base - 12, 18, 7, "#c9f3ff") + board(cx, base, "ATM", "#8dff7a", 80);
    if (s.kind === "jobs") return rect(cx - 20, base - 58, 40, 40, "#3a2a1a", 'rx="3"') + rect(cx - 17, base - 18, 4, 18, "#5a4630") + rect(cx + 13, base - 18, 4, 18, "#5a4630") +
      rect(cx - 15, base - 53, 13, 15, "#f6efe0") + rect(cx + 2, base - 51, 13, 17, "#ffdc83") + rect(cx - 12, base - 34, 15, 12, "#c9f3ff") + board(cx, base, "JOBS", "#ffdc83", 82); // notes pinned on a board
    if (s.kind === "train") return rect(cx - 27, base - 62, 54, 5, "#3f3762") + rect(cx - 24, base - 57, 4, 57, "#5a5280") + rect(cx + 20, base - 57, 4, 57, "#5a5280") + rect(cx - 16, base - 14, 32, 4, "#5a4630") + rect(cx - 13, base - 10, 3, 10, "#5a4630") + rect(cx + 10, base - 10, 3, 10, "#5a4630") +
      circle(cx, base - 38, 11, "#0b0618") + glow(circle(cx, base - 38, 9, "#fff6e0", 'opacity=".85"')) + path("M" + cx + " " + (base - 44) + " V" + (base - 38) + " H" + (cx + 5), "none", 'stroke="#2a1f3a" stroke-width="2"') + board(cx, base, "TRAIN", "#8be9a8", 84); // a platform shelter with a clock
    return "";
  }

  function hat() { // Over a Lumi's drawing (0, 0 is her feet): the dealer's hat pulled down low, two eyes glowing under it, and a long coat with its collar up.
    return '<g transform="translate(0 4)"><path d="M-17 0 L-13 -20 Q0 -27 13 -20 L17 0 Q0 5 -17 0 Z" fill="#16121f"/><path d="M0 -21 V1" stroke="#70ebea" stroke-width="1" opacity=".6"/>' +
      '<path d="M-15 -17 L-19 -31 L-6 -20 Z M15 -17 L19 -31 L6 -20 Z" fill="#221b30"/><path d="M-19 -33 Q0 -25 19 -33 L16 -46 H-16 Z" fill="#0b0714" opacity=".82"/>' + // her face, in the shade of the brim
      '<g class="lp-hat-eyes" fill="#70ebea"><ellipse cx="-7" cy="-35" rx="3.2" ry="1.9"/><ellipse cx="7" cy="-35" rx="3.2" ry="1.9"/></g>' +
      '<path d="M-29 -42 Q0 -54 29 -42 Q0 -34 -29 -42 Z" fill="#1d1729"/><path d="M-15 -45 Q-16 -66 -5 -63 Q0 -59 5 -63 Q16 -66 15 -45 Q0 -40 -15 -45 Z" fill="#282038"/><path d="M-15.5 -49 Q0 -44 15.5 -49 L15 -45 Q0 -40 -15 -45 Z" fill="#70ebea" opacity=".75"/></g>';
  }

  function mood(w) { // Over a customer (0, 0 is her feet): what she wants in a little bubble, and lines of shaking or a few z's.
    const extra = w.kind === "tweak" ? '<g class="lp-buy-jit" stroke="#ffdc83" stroke-width="2.2" stroke-linecap="round"><path d="M-31 -44 l-7 -4 M-32 -32 h-8 M31 -44 l7 -4 M32 -32 h8"/></g>'
      : '<g class="lp-buy-zzz" fill="#c9d8ff" font-family="monospace" font-weight="bold"><text x="18" y="-50" font-size="13">z</text><text x="27" y="-62" font-size="17">z</text></g>';
    return extra + (w.done ? "" : '<g class="lp-buy-want"><circle cx="0" cy="-80" r="13" fill="#fff5fb" opacity=".95"/><path d="M-4 -69 l4 7 l4 -7 Z" fill="#fff5fb" opacity=".95"/><text x="0" y="-74.5" font-size="16" text-anchor="middle">' + (ICON[w.wants] || "?") + "</text></g>");
  }

  function officer() { // Over a Lumi's drawing (0, 0 is her feet): a police cap and a lamp, red and blue in a chase (game.css).
    return '<g transform="translate(0 9)"><path d="M-15 -50 q15 -14 30 0 l2 7 h-34 Z" fill="#1d2f6f"/><rect x="-18" y="-44" width="36" height="4" rx="2" fill="#0b1030"/><circle cx="0" cy="-51" r="3" fill="#ffdc83"/><circle class="lp-cop-lamp" cx="0" cy="-60" r="5" fill="#70ebea"/></g>';
  }

  function safe() { // The safe in her bedroom wall, in room units.
    return '<g transform="translate(576 268)"><rect width="66" height="60" rx="5" fill="#2c2644"/><rect x="5" y="5" width="56" height="50" rx="3" fill="#3f3762" stroke="#8d7bd6" stroke-width="2"/><circle cx="33" cy="30" r="13" fill="#1a1430" stroke="#ffdc83" stroke-width="2.5"/><path d="M33 20 V30 L40 34" fill="none" stroke="#ffdc83" stroke-width="2.5" stroke-linecap="round"/><rect x="52" y="22" width="4" height="16" rx="2" fill="#ff8ecb"/></g>';
  }

  return { ICON: ICON, word: word, status: status, rows: rows, steps: steps, spot: spot, officer: officer, hat: hat, mood: mood, wants: wants, safe: safe };
});
