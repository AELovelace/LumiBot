/* Shifts at work in Lumi City, on the screen (Doll, 2026-12-31, SLB-18): the janitor's mop, the barista's cups and the
   switchboard. The rules are job-rules.js (the server plays the same file again); this one draws them and writes the log.

   LumiJobPlay.open({box, shift, sound, done}) fills `box` with the shift ({id, job, seed}) and calls done(log) once at the end:
   when all is finished, the clock ran out, or she left early (what she did until then still counts). It returns
   {key(action), back(), close()}: key takes the actions of common.js and gamepad.js (up, down, left, right, enter, prev,
   next), so arrows, a TV remote, a gamepad, a mouse and fingers all work. */
(function (root, make) {
  const node = typeof module === "object" && module.exports;                // Node (the tests read it) or a page
  if (node) module.exports = make(require("./job-rules.js")); else root.LumiJobPlay = make(root.LumiJobs);
})(typeof self !== "undefined" ? self : this, function (J) {
  "use strict";

  const ARROW = { up: "u", down: "d", left: "l", right: "r" };              // an action as a step of the mop
  const COLS = 3;                                                           // the switchboard's lines stand three in a row
  const ICONS = { Clinic: "🩹", Casino: "🎰", Shrine: "⛩", Library: "📚", Kitchen: "🍜", Garden: "🌷" };
  const esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  const button = function (act, words, on, extra) { return '<button type="button" data-do="' + act + '"' + (on ? ' class="on"' : "") + (extra || "") + ">" + words + "</button>"; }; // tabindex stays: Tab works too

  const TITLE = { janitor: ["🧹", "Mop every tile", "Don't step on the wet floor!"], barista: ["☕", "Remember the order", "Then stop the pour at the line"], switchboard: ["☎", "Who do they need?", "Plug each caller into the right line"], books: ["🧾", "Find the mistake", "One line on each receipt is added up wrong"] };

  // ---- The three games: each has html(now), key(action), press(what), tick(now) and log(). `over` ends the shift. ---------
  function janitor(plan, ding) {
    const g = J.mop(plan); let log = "";
    const go = function (key) {
      const was = g.floor; if (!g.step(key)) { ding("no"); return; }
      log += key; ding(g.floor !== was || g.over ? "good" : "tick");
    };
    return {
      get over() { return g.over; }, log: function () { return log; }, tick: function () {},
      html: function () {
        const f = plan.floors[Math.min(g.floor, plan.floors.length - 1)]; let out = "";
        for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
          const k = x + "," + y, here = g.at[0] === x && g.at[1] === y;
          out += '<i data-do="to:' + k + '" class="' + (here ? "me" : g.wet[k] ? "wet" : f.free[k] ? "dry" : "stuff") + '">' + (here ? "🧹" : f.free[k] ? "" : ["🌵", "🧺", "📦", "🗄"][(x * 7 + y * 3) % 4]) + "</i>";
        }
        return '<p class="lj-line">Floor ' + (g.floor + 1) + " of " + plan.floors.length + " · " + g.count + " of " + f.tiles + ' tiles</p><div class="lj-floor" style="--w:' + f.w + '">' + out + '</div><div class="lj-row">' + button("dry", "↺ Dry it, start again") + button("on", g.floor + 1 < plan.floors.length ? "Next floor ›" : "Done ›") + "</div>";
      },
      key: function (a) { if (ARROW[a]) go(ARROW[a]); else if (a === "enter" || a === "prev") go("x"); else if (a === "next") go("n"); }, // Enter: start this floor again
      press: function (what) {
        if (what === "dry") go("x"); else if (what === "on") go("n");
        else if (what.indexOf("to:") === 0) { // a press on a tile: a step that way, or a straight walk to it
          const to = what.slice(3).split(",").map(Number), dx = to[0] - g.at[0], dy = to[1] - g.at[1];
          if (!dx === !dy) return;                                          // not in a straight line (or her own tile)
          const way = dx ? (dx < 0 ? "l" : "r") : dy < 0 ? "u" : "d", floor = g.floor;
          for (let n = Math.abs(dx || dy); n > 0 && g.floor === floor && !g.over; n--) { const had = log.length; go(way); if (log.length === had) break; }
        }
      },
    };
  }

  function barista(plan, ding) {
    const menu = [J.DRINKS, J.MILKS, J.TOPS], asks = ["Which drink?", "Which milk?", "What on top?"], log = [];
    let i = 0, step = "show", since = null, pick = 0, made = [], poured = 0, last = null; // step: show | 0 | 1 | 2 | ready | pour | served
    const c = function () { return plan.customers[i]; };
    const to = function (next, now) { step = next; since = now; pick = 0; };
    const choose = function (n) { made.push(n); ding("tick"); to(step === 2 ? "ready" : step + 1, null); };
    const stop = function (now) { // the pour ends: serve it
      poured = Math.max(0, Math.round(now - since)); const cup = made.concat([poured]); log.push(cup); last = J.served(c(), cup); ding(last > 0.85 ? "good" : last > 0.5 ? "tick" : "no"); to("served", now);
    };
    const cupHtml = function (full) { return '<div class="lj-cup"><u style="height:' + Math.min(100, full * 100).toFixed(1) + '%"></u><b style="bottom:' + (c().line * 100).toFixed(1) + '%"></b>' + (full > 1 ? "<em>💦</em>" : "") + "</div>"; };
    return {
      get over() { return i >= plan.customers.length; }, log: function () { return log; },
      tick: function (now) {
        if (this.over) return;
        if (since === null) since = now;
        if (step === "show" && now - since > c().show) to(0, now);
        else if (step === "pour" && J.level(c(), now - since) >= 1.1) stop(now);   // over the rim
        else if (step === "served" && now - since > 1100) { i += 1; made = []; if (!this.over) to("show", now); }
      },
      html: function (now) {
        const who = '<p class="lj-line">Customer ' + (i + 1) + " of " + plan.customers.length + "</p>", o = c().order;
        if (step === "show") return who + '<p class="lj-says">“' + esc(J.DRINKS[o[0]] + ", " + J.MILKS[o[1]] + ", " + J.TOPS[o[2]]) + ', please!”</p><p class="lj-face">🐱</p>';
        if (step === "ready" || step === "pour") return who + cupHtml(step === "pour" ? J.level(c(), now - since) : 0) + '<div class="lj-row">' + button("pour", step === "pour" ? "✋ Stop!" : "Start pouring", true) + "</div>";
        if (step === "served") return who + cupHtml(J.level(c(), poured)) + '<p class="lj-says">' + (last > 0.95 ? "Perfect! 💕" : last > 0.75 ? "Yum, thank you!" : last > 0.5 ? "Hm. It's fine." : "That's not what I ordered...") + "</p>";
        return who + '<p class="lj-says">' + asks[step] + '</p><div class="lj-grid">' + menu[step].map(function (name, n) { return button("pick:" + n, esc(name), n === pick); }).join("") + "</div>";
      },
      key: function (a, now) {
        if (typeof step === "number") { const n = menu[step].length; if (a === "enter") choose(pick); else if (a === "left" || a === "up" || a === "prev") pick = (pick + n - 1) % n; else if (ARROW[a] || a === "next") pick = (pick + 1) % n; }
        else if (a === "enter") this.press("pour", now);
      },
      press: function (what, now) {
        if (what === "pour" && step === "ready") { to("pour", now); ding("tick"); } else if (what === "pour" && step === "pour") stop(now);
        else if (what.indexOf("pick:") === 0 && typeof step === "number") choose(Number(what.slice(5)));
      },
    };
  }

  function switchboard(plan, ding, t0) {
    const log = [], state = plan.calls.map(function () { return "wait"; }); // wait | right | wrong | gone
    let now = t0, chosen = null, line = 0, words = "";
    const ms = function () { return Math.floor(now - t0); };                // since the start of the shift
    const ringing = function () { return plan.calls.map(function (_, i) { return i; }).filter(function (i) { return state[i] === "wait" && ms() >= plan.calls[i].at; }); };
    const plug = function (n) {
      if (chosen === null) return;
      const call = plan.calls[chosen], ok = call.line === n; line = n;
      log.push([ms(), chosen, n]); state[chosen] = ok ? "right" : "wrong"; words = ok ? "✔ " + J.LINES[n] + ", putting you through!" : "✖ Oh no, they wanted the " + J.LINES[call.line] + "."; ding(ok ? "good" : "no"); chosen = null;
    };
    return {
      get over() { return state.every(function (s) { return s !== "wait"; }); }, log: function () { return log; },
      tick: function (t) {
        now = t;
        ringing().forEach(function (i) { if (ms() > plan.calls[i].at + plan.calls[i].patience - 40) { state[i] = "gone"; words = "✖ They hung up."; ding("no"); } }); // a hair early, so what she plugs in always counts
        const r = ringing(); if (chosen === null || r.indexOf(chosen) < 0) { const next = r.length ? r[0] : null; if (next !== null && chosen === null) ding("ring"); chosen = next; } // the one who has waited longest
      },
      html: function () {
        const r = ringing(), right = state.filter(function (s) { return s === "right"; }).length;
        return '<p class="lj-line">' + right + " put through · " + state.filter(function (s) { return s === "wait"; }).length + ' to come</p><div class="lj-calls">' + (r.length ? r.map(function (i) {
          const c = plan.calls[i], left = 1 - (ms() - c.at) / c.patience; return button("call:" + i, "☎ “" + esc(c.says) + '”<s style="width:' + Math.max(0, left * 100).toFixed(0) + '%"></s>', i === chosen, left < 0.35 ? ' data-hot="1"' : ""); }).join("") : '<p class="lj-says">' + (words || "Quiet so far...") + "</p>") +
          '</div><div class="lj-grid lj-lines">' + J.LINES.map(function (name, n) { return button("line:" + n, ICONS[name] + " " + name, n === line); }).join("") + "</div>" + (r.length ? '<p class="lj-line">' + words + "</p>" : "");
      },
      key: function (a) {
        const n = J.LINES.length, r = ringing();
        if (a === "enter") plug(line); else if (a === "left") line = (line + n - 1) % n; else if (a === "right") line = (line + 1) % n; else if (a === "up" || a === "down") line = (line + COLS) % n; // two rows
        else if (r.length) chosen = r[(r.indexOf(chosen) + (a === "prev" ? r.length - 1 : 1)) % r.length]; // ⏮ ⏭: another caller
      },
      press: function (what) { if (what.indexOf("line:") === 0) plug(Number(what.slice(5))); else if (what.indexOf("call:") === 0 && ringing().indexOf(Number(what.slice(5))) >= 0) chosen = Number(what.slice(5)); },
    };
  }

  function books(plan, ding) {
    const log = []; let line = 0, words = "";
    const choose = function (n) { const page = plan.pages[log.length], ok = page.wrong === n, w = page.lines[page.wrong]; log.push(n); line = 0; words = ok ? "✔ Found it!" : "✖ It was " + w.what.toLowerCase() + ": " + w.many + " × " + w.each + " is " + w.many * w.each + "."; ding(ok ? "good" : "no"); };
    return {
      get over() { return log.length >= plan.pages.length; }, log: function () { return log; }, tick: function () {},
      html: function () {
        return '<p class="lj-line">Receipt ' + (log.length + 1) + " of " + plan.pages.length + '</p><div class="lj-calls lj-bill">' + plan.pages[log.length].lines.map(function (l, n) {
          return button("line:" + n, esc(l.what) + "<span>" + l.many + " × " + l.each + " = <b>" + l.sum + "</b></span>", n === line); }).join("") + '</div><p class="lj-line">' + words + "</p>";
      },
      key: function (a) { const n = plan.pages[log.length].lines.length; if (a === "enter") choose(line); else if (a === "up" || a === "left" || a === "prev") line = (line + n - 1) % n; else if (ARROW[a] || a === "next") line = (line + 1) % n; },
      press: function (what) { if (what.indexOf("line:") === 0) choose(Number(what.slice(5))); },
    };
  }

  const GAMES = { janitor: janitor, barista: barista, switchboard: switchboard, books: books };

  function open(o) { // Start a shift in o.box. done(log) is called once.
    const plan = J.plan(o.shift.job, o.shift.seed), t0 = performance.now(), end = t0 + plan.seconds * 1000, title = TITLE[o.shift.job], box = o.box;
    const ding = function (kind) { if (!o.sound) return; const t = { tick: [660, .05], good: [988, .16], no: [196, .16], ring: [784, .1] }[kind]; o.sound(t[0], t[1]); };
    const game = GAMES[o.shift.job](plan, ding, t0); let frame = 0, over = false, shown = "", leaving = 0;
    box.innerHTML = '<div class="lj-top"><b>' + title[0] + " " + title[1] + "</b><span>" + title[2] + '</span><i class="lj-time"><u></u></i></div><div class="lj-game"></div><div class="lj-row lj-foot">' + button("leave", "Leave early") + "</div>";
    box.hidden = false; box.dataset.job = o.shift.job;
    const inside = box.querySelector(".lj-game"), bar = box.querySelector(".lj-time u"), leave = box.querySelector(".lj-foot button");
    const close = function () { over = true; cancelAnimationFrame(frame); box.hidden = true; box.innerHTML = ""; box.removeEventListener("pointerdown", down); box.removeEventListener("click", click); };
    const finish = function () { if (over) return; const log = game.log(); close(); o.done(log); };
    const draw = function (now) { // only what changed: a press must never lose its button between two frames
      const html = game.over ? "" : game.html(now); if (html !== shown) { shown = html; paint(inside, html); }
      bar.style.width = Math.max(0, (end - now) / plan.seconds / 10) + "%"; bar.dataset.hot = String(end - now < 10000);
    };
    const tick = function () { if (over) return; const now = performance.now(); game.tick(now); if (game.over || now >= end) { finish(); return; } draw(now); frame = requestAnimationFrame(tick); };
    const press = function (what) {
      const now = performance.now();
      if (over) return; if (now >= end) { finish(); return; }
      if (what === "leave") { back(); return; }
      game.tick(now); if (game.over) { finish(); return; } game.press(what, now); if (game.over) finish(); else draw(now);
    };
    const back = function () { // Escape, B or the button: twice, so nobody leaves by accident
      if (over) return; if (performance.now() < leaving) { finish(); return; } leaving = performance.now() + 2500; leave.textContent = "Sure? Press again"; setTimeout(function () { if (!over) leave.textContent = "Leave early"; }, 2500);
    };
    function down(event) { const b = event.target.closest("[data-do]"); if (!b || !box.contains(b) || event.button) return; event.preventDefault(); press(b.dataset.do); } // on the way down: a pour can't wait for the finger to lift
    function click(event) { const b = event.target.closest("[data-do]"); if (b && event.detail === 0) press(b.dataset.do); } // a screen reader's or the keyboard's own click has no pointer
    box.addEventListener("pointerdown", down); box.addEventListener("click", click);
    tick();                                                                 // drawn at once, then every frame
    return {
      close: close, back: back,
      key: function (a) { const now = performance.now(); if (over) return; if (now >= end) { finish(); return; } game.tick(now); if (!game.over) game.key(a === "play" ? "enter" : a, now); if (game.over) finish(); else draw(now); },
    };
  }

  function paint(at, html) { // Put new html in place, keeping every element that stayed the same kind: no flicker, and nothing is torn from under a finger.
    const made = document.createElement("div"); made.innerHTML = html; same(at, made);
  }
  function same(was, is) { // make `was` look like `is`
    const a = Array.from(was.childNodes), b = Array.from(is.childNodes);
    b.forEach(function (n, i) {
      const o = a[i]; if (!o) { was.appendChild(n); return; }
      if (o.nodeName !== n.nodeName) { was.replaceChild(n, o); return; }
      if (n.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
      Array.from(o.attributes).forEach(function (x) { if (!n.hasAttribute(x.name)) o.removeAttribute(x.name); });
      Array.from(n.attributes).forEach(function (x) { if (o.getAttribute(x.name) !== x.value) o.setAttribute(x.name, x.value); });
      same(o, n);
    });
    a.slice(b.length).forEach(function (o) { was.removeChild(o); });
  }

  return { open: open, GAMES: GAMES };
});
