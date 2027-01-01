/* Lumi-Dungeons together, in a browser: the same world as on the BBS (src/lumi/mud), drawn by paint.js. The game runs
   on the server. This page opens its stream, shows what comes, and sends what is pressed: "walk e", "use", "esc", a
   number for a choice. It never decides anything, so rules, prices and finds are the same as everywhere.

   Everything a person typed (names, talk) goes into the page as text, never as markup. */
(function () {
  "use strict";
  const $ = function (id) { return document.getElementById(id); }, API = window.LUMI_API + "mud/web/";
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const Art = window.LumiPetDungeonArt, Lumi = window.LumiSprite, paint = window.DungeonWorldPaint.painter($("dw-field"), calm);
  let floor = null, scene = null, state = null, ends = 0;    // the last of each event; when her turn is over

  // ---------------- talking to the game
  let stream = null, ticket = "", tries = 0, gone = false, queue = [], busy = false;
  function post(what, body) {
    return fetch(API + what, { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(10000), headers: Object.assign({ "Content-Type": "application/json" }, ticket ? { "X-Mud-Ticket": ticket } : {}), body: JSON.stringify(body) });
  }
  async function dial() { // a ticket, then the stream
    let words = "The dungeon doesn't answer right now.";
    veil(tries ? "The line dropped. Coming back …" : "Down the stairs to the dungeon …"); queue = []; ticket = "";
    try {
      const r = await post("door", { narrow: innerWidth < 700 }), data = await r.json().catch(function () { return {}; });
      if (r.status === 401) { location.href = window.LUMI_PAGES + "login?next=" + encodeURIComponent(location.pathname); return; }
      if (!r.ok) { words = data.detail || words; throw new Error(words); }
      ticket = data.ticket; stream = new EventSource(API + "stream?ticket=" + encodeURIComponent(ticket));
      stream.addEventListener("mud", function (e) { tries = 0; take(JSON.parse(e.data)); });
      stream.onerror = function () { hang(); again(words); };                         // a ticket works once: get a new one instead of EventSource's own retry
    } catch (e) { again(words); }
  }
  function hang() { if (stream) stream.close(); stream = null; }
  function again(words) { if (gone) return; tries += 1; if (tries > 6) veil(words, true); else setTimeout(dial, 600 * tries); }
  function send(line, pick) { // one after the other, so that nothing overtakes; steps that wait go together
    if (!stream || gone) return; const last = queue[queue.length - 1];
    if (line.slice(0, 5) === "walk " && last && last.line.slice(0, 5) === "walk " && last.line.length < 12) last.line += line.slice(5);
    else if (queue.length < 20) queue.push(pick === undefined ? { line: line } : { line: line, pick: pick });
    pump();
  }
  async function pump() {
    if (busy) return; busy = true;
    while (queue.length) { try { const r = await post("send", queue.shift()); if (r.status === 429) note("Not so fast, please."); else if (!r.ok && r.status !== 403) note("That didn't get through."); } catch (e) { note("That didn't get through."); } }
    busy = false;
  }
  function take(e) { // what the game says
    if (e.t === "floor") { floor = e; paint.floor(e); little(); }
    else if (e.t === "scene") { scene = e; paint.scene(e); veil(""); windows(); }
    else if (e.t === "state") { state = e; ends = e.turn ? performance.now() + e.turn * 1000 : 0; hud(); windows(); }
    else if (e.t === "line") say(e.k, e.x);
    else if (e.t === "type") talk(e.x);
    else if (e.t === "bye" && e.to === "city") { gone = true; hang(); veil("Out into the lights of Lumi City …", false); location.href = $("dw-city").href; } // through the tavern's street door
    else if (e.t === "bye") { gone = true; hang(); veil("Your Lumi waves goodbye.", true); }
  }

  // ---------------- what stands around the picture
  function el(tag, cls, words) { const n = document.createElement(tag); if (cls) n.className = cls; if (words !== undefined) n.textContent = words; return n; }
  function veil(words, button) { $("dw-veil").hidden = !words; $("dw-veil-words").textContent = words || ""; $("dw-back").hidden = !button; if (button) $("dw-back").focus(); }
  function say(kind, words) { // the story: the newest lines, and all of them when it is opened
    const box = $("dw-log"), line = el("p", "dw-k-" + String(kind).replace(/[^a-z]/g, ""), words); box.appendChild(line); while (box.children.length > 200) box.firstChild.remove();
    box.scrollTop = box.scrollHeight; setTimeout(function () { line.classList.add("dw-old"); }, 12000);
  }
  function note(words) { say("bad", words); }
  function meter(id, n, max) { const b = $(id); b.style.setProperty("--fill", (max > 0 ? Math.max(0, Math.min(100, 100 * n / max)) : 0) + "%"); b.dataset.low = max > 0 && n * 4 <= max ? "1" : ""; b.firstElementChild.textContent = n + " / " + max; }
  function hud() {
    $("dw-place").textContent = state.place; $("dw-level").textContent = state.trial ? "trial Lumi" : "level " + state.level;
    $("dw-coins").textContent = Number(state.sgc).toLocaleString("en-US") + " SGC"; $("dw-potions").textContent = "🧪 " + state.potions; $("dw-bag").textContent = state.bag ? "Satchel: " + state.bag : ""; $("dw-bag").hidden = !state.bag;
    meter("dw-hp", state.hp, state.hpMax); meter("dw-mp", state.mp, state.mpMax);
    $("dw-keys").textContent = state.keys || "Arrows walk";
  }
  function little() { // the small map of the rooms she has seen, as in Lumi Dungeons
    const on = Boolean(floor.at); $("dw-doors").hidden = on; $("dw-little").toggleAttribute("hidden", !on); if (on) $("dw-little").innerHTML = Art.map({ rooms: floor.rooms, at: floor.at }); // numbers and authored colours only
  }

  // ---------------- windows, fights, puzzles and the book
  let shown = "";
  function windows() { // drawn again only when something in it changed
    if (!scene) return; const now = JSON.stringify([scene.win, scene.book, scene.board, scene.fight, floor && floor.land, state && state.choices]); if (now === shown) return; shown = now;
    menu(scene.win); book(scene.book); board(scene.board); fight(scene.fight);
    document.body.classList.toggle("dw-fighting", Boolean(scene.fight));
  }
  function choose(n) { if (state && state.choices[n - 1] !== undefined) send(String(n), state.choices[n - 1]); } // the words go along: a late click never does something else
  function menu(w) {
    const box = $("dw-window"); box.hidden = !w; if (!w) return;
    $("dw-title").textContent = w.title; $("dw-about").textContent = w.about; $("dw-about").hidden = !w.about; box.dataset.id = w.id;
    const list = $("dw-items"); list.textContent = ""; list.style.setProperty("--cols", w.cols); let on = null;
    w.items.forEach(function (it) {
      if (!it) { list.appendChild(el("span")); return; }
      const b = el("button", (it.on ? "dw-on" : "") + (it.off ? " dw-off" : "") + (it.lit ? " dw-lit" : "")); b.type = "button"; b.tabIndex = -1; b.appendChild(el("span", "", it.label)); if (it.value) b.appendChild(el("span", "dw-value", String(it.value).replace("< ", "◂ ").replace(" >", " ▸")));
      b.setAttribute("aria-current", it.on ? "true" : "false"); b.addEventListener("click", function () { choose(it.n); }); list.appendChild(b); if (it.on) on = b;
    });
    if (on) on.scrollIntoView({ block: "nearest" });
  }
  // The book is still drawn in characters: a letter of ink for the colour of each, and signs for lines and bars (as sgc_dungeon.js on the BBS).
  const LINES = { "|": "│", "-": "─", 7: "┌", 8: "┬", 9: "┐", 4: "├", 5: "┼", 6: "┤", 1: "└", 2: "┴", 3: "┘" };
  function book(b) {
    const box = $("dw-book"); box.hidden = !b; if (!b) return; box.classList.toggle("dw-narrow", Math.max.apply(null, b.rows.map(function (r) { return r.length; })) <= 42); const page = $("dw-page"); page.textContent = "";
    b.rows.forEach(function (row, y) {
      const line = el("div"); let run = null, was = null;
      Array.from(row).forEach(function (c, x) { const k = (b.ink[y] || "").charAt(x) || "n"; if (k !== was) { run = el("span", "dw-ink-" + (/[A-Z]/.test(k) ? "u" : "") + (k.trim() ? k.toLowerCase() : "n")); line.appendChild(run); was = k; } run.textContent += k === "l" || k === "L" ? LINES[c] || c : k === "B" || k === "P" ? "█" : k === "b" ? "░" : c; });
      if (!row) line.textContent = " "; page.appendChild(line);
    });
  }
  function board(b) { // a locked door's puzzle, on Lumi Dungeons' own panel
    const box = $("dw-board"); box.toggleAttribute("hidden", !b); if (!b) return; let art = "";
    if (b.kind === "key") art = Art.keyDoor(b.has);
    else if (b.kind === "lights") art = Art.lights(b, true);
    else if (b.kind === "runes") art = Art.runes({ slots: b.slots, tries: b.tries.map(function (t) { const many = function (m) { return t.marks.filter(function (x) { return x === m; }).length; }; return { guess: t.guess, marks: t.marks, exact: many("right"), near: many("near") }; }) }, b.guess);
    else { const o = { width: Math.max.apply(null, b.rows.map(function (r) { return r.length; })), height: b.rows.length, walls: {}, goals: {}, crates: {}, at: [0, 0] }; b.rows.forEach(function (r, y) { Array.from(r).forEach(function (c, x) { const k = x + "," + y; if (c === "#") o.walls[k] = 1; if (c === "x" || c === "O") o.goals[k] = 1; if (c === "o" || c === "O") o.crates[k] = 1; if (c === "@") o.at = [x, y]; }); }); art = Art.sokoban(o, true); }
    box.innerHTML = art;                                                                // authored shapes, numbers and the five runes only
    const mine = scene.folk.find(function (o) { return o.id === scene.me; }), p = Lumi.palette(mine && mine.look); box.style.setProperty("--pet-body", p.body); box.style.setProperty("--pet-shadow", p.shadow);
  }
  function fight(f) { // both sides, in front of the place's own backdrop
    const box = $("dw-fight"); box.hidden = !f; if (!f) { box.dataset.land = ""; return; }
    if (box.dataset.land !== floor.land) { box.dataset.land = floor.land; $("dw-backdrop").innerHTML = Art.backdrop({ id: floor.land, palette: floor.palette }); }
    const side = function (id, list, draw) {
      const row = $(id); while (row.children.length > list.length) row.lastChild.remove();
      list.forEach(function (o, i) {
        let c = row.children[i]; if (!c) { c = el("div", "dw-fighter"); c.appendChild(el("p", "dw-name")); const b = el("div", "dw-bar"); b.appendChild(el("span")); c.appendChild(b); c.appendChild(el("div", "dw-art")); row.appendChild(c); }
        const kind = draw(o), old = Number(c.dataset.hp); if (c.dataset.kind !== kind.key) { c.dataset.kind = kind.key; c.lastChild.innerHTML = kind.svg(); }
        c.children[0].textContent = o.name; c.children[1].style.setProperty("--fill", 100 * o.hp / o.max + "%"); c.children[1].firstChild.textContent = o.hp + " / " + o.max;
        c.classList.toggle("dw-down", o.hp <= 0); c.classList.toggle("dw-turn", Boolean(o.turn)); c.classList.toggle("dw-aim", list === f.foes && f.foes.length > 1 && f.aim === i);
        if (c.dataset.hp && o.hp < old && !calm) { c.classList.remove("dw-hit"); void c.offsetWidth; c.classList.add("dw-hit"); } c.dataset.hp = o.hp;   // ouch
      });
    };
    side("dw-foes", f.foes, function (o) { return { key: o.body + o.colour, svg: function () { return '<svg viewBox="0 0 200 200">' + window.DungeonWorldPaint.foe(o.body, o.colour) + "</svg>"; } }; });
    side("dw-lumis", f.lumis, function (o) { return { key: JSON.stringify(o.look), svg: function () { return Lumi.svg(o.look); } }; });
  }

  // ---------------- typing: talk, or any command of the MUD after a /
  let before = "say ";
  function talk(words) { before = words || "say "; $("dw-to").textContent = before.trim(); $("dw-chat").hidden = false; $("dw-text").value = ""; $("dw-text").focus(); held.length = 0; }
  function hush() { $("dw-chat").hidden = true; $("dw-text").blur(); }
  $("dw-chat").addEventListener("submit", function (e) { e.preventDefault(); const t = $("dw-text").value.trim(); hush(); if (t) send((t.charAt(0) === "/" ? t.slice(1) : before + t).slice(0, 300)); });

  // ---------------- keys: a held arrow walks on, a step at a time
  const WAY = { ArrowUp: "n", ArrowDown: "s", ArrowLeft: "w", ArrowRight: "e", KeyW: "n", KeyS: "s", KeyA: "w", KeyD: "e" }, held = [], PACE = 122, REPEAT = 300; // ms between two steps; a held key in a menu waits a moment before it runs
  let next = 0;
  const still = function () { return Boolean(scene && (scene.win || scene.book || scene.board || scene.fight)); };       // the arrows choose instead of walking
  function press(way) { if (held.indexOf(way) < 0) { held.push(way); send("walk " + way); next = performance.now() + (still() ? REPEAT : PACE); } }
  function release(way) { const i = held.indexOf(way); if (i >= 0) held.splice(i, 1); }
  function walk(now) { if (held.length && now >= next && stream) { if (queue.length < 2) send("walk " + held[held.length - 1]); next = Math.max(next + PACE, now + PACE * .6); } }
  document.addEventListener("keydown", function (e) {
    if (e.target === $("dw-text")) { if (e.key === "Escape") { e.preventDefault(); hush(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey || !$("dw-veil").hidden) return;
    const way = WAY[e.code]; if (way) { e.preventDefault(); if (!e.repeat) press(way); return; }
    if (e.repeat) return;
    if (e.key === "Enter" && !still()) { e.preventDefault(); talk("say "); }             // out walking: Enter talks. In a window, a fight or a puzzle it chooses
    else if (e.key === "Enter" || e.key === " " || (e.code === "KeyE" && !still())) { e.preventDefault(); send("use"); } // Space (or E) uses what is there: stairs, the way home, a game
    else if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); send("esc"); }
    else if (e.key === "Tab") { e.preventDefault(); if (scene && scene.book) send("book next"); else if (!still() || scene.board) send("esc"); } // Tab opens the menu like Esc; in the book it turns the page
    else if (e.key === "b" || e.key === "B") { if (!still()) send("book"); }
    else if (/^[1-9]$/.test(e.key)) choose(Number(e.key));
    else if (e.key === "t" || e.key === "T" || e.key === "/") { e.preventDefault(); talk("say "); }
  });
  document.addEventListener("keyup", function (e) { if (WAY[e.code]) release(WAY[e.code]); });
  window.addEventListener("blur", function () { held.length = 0; });

  const pad = document.querySelector(".dw-pad"); let thumb = null, going = "";                        // the pad for fingers: one thumb, which may slide from one way to the next
  function point(e) { const r = pad.getBoundingClientRect(), to = window.LumiThumbs.way(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2, r.width / 2, true), way = to.x ? (to.x > 0 ? "e" : "w") : to.y ? (to.y > 0 ? "s" : "n") : ""; turn(way); }
  function turn(way) { if (way === going) return; if (going) release(going); going = way; pad.querySelectorAll("[data-way]").forEach(function (b) { b.classList.toggle("on", b.dataset.way === way); }); if (way && $("dw-veil").hidden) press(way); }
  pad.addEventListener("pointerdown", function (e) { e.preventDefault(); if (thumb !== null) return; thumb = e.pointerId; try { pad.setPointerCapture(thumb); } catch (x) { /* already lifted */ } point(e); });
  pad.addEventListener("pointermove", function (e) { if (e.pointerId === thumb) point(e); });
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (k) { pad.addEventListener(k, function (e) { if (e.pointerId === thumb) { thumb = null; turn(""); } }); });
  pad.addEventListener("click", function (e) { const b = e.target.closest("[data-way]"); if (b && e.detail === 0) send("walk " + b.dataset.way); }); // a screen reader's press has no finger
  const sideways = window.matchMedia((/\bSadGirlCommApp\b/.test(navigator.userAgent) ? "" : "(pointer: coarse) and ") + "(orientation: landscape) and (max-height: 620px)"); // a phone held sideways (our app says so itself, see lumi-pet/thumbs.js)
  const fit = function () { document.body.classList.toggle("dw-sideways", sideways.matches); turn(""); window.dispatchEvent(new Event("resize")); };
  sideways.addEventListener("change", fit); if (sideways.matches) fit();
  window.LumiBack = function () { if (!$("dw-chat").hidden) hush(); else if (still()) send("esc"); else return false; return true; }; // the phone app's "back": closes what is open (false: nothing is)
  document.querySelectorAll("[data-send]").forEach(function (b) { b.addEventListener("click", function () { b.blur(); const w = b.dataset.send; if (w === "talk") talk("say "); else send(w === "book" && scene && scene.book ? "book next" : w); }); });
  $("dw-log").addEventListener("click", function () { this.classList.toggle("dw-all"); this.scrollTop = this.scrollHeight; });
  $("dw-back").addEventListener("click", function () { gone = false; tries = 0; dial(); });

  $("dw-field").addEventListener("pointerdown", function (e) { // a click on the ground: walk there, round the walls she can see
    if (!scene || !floor || still()) return; const box = this.getBoundingClientRect(), to = paint.tileAt(e.clientX - box.left, e.clientY - box.top), me = scene.folk.find(function (o) { return o.id === scene.me; }); if (!me) return;
    const shy = {}; scene.things.forEach(function (t) { if (t.id && ["coins", "pouch", "moth"].indexOf(t.kind) < 0) shy[t.x + "," + t.y] = true; }); // round traps and pots and people, unless they are what was clicked
    const goal = to.x + "," + to.y, from = me.x + "," + me.y, came = {}, line = [[me.x, me.y]], STEP = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] }; came[from] = "";
    for (let i = 0; i < line.length && came[goal] === undefined; i++) Object.keys(STEP).forEach(function (w) {
      const x = line[i][0] + STEP[w][0], y = line[i][1] + STEP[w][1], k = x + "," + y, c = window.DungeonWorldPaint.block(floor, x, y), free = floor.land === "tavern" ? c === "." : c !== "#" && c !== " ";
      if (came[k] !== undefined || !(free || k === goal) || (shy[k] && k !== goal)) return; came[k] = came[line[i][0] + "," + line[i][1]] + w; if (free) line.push([x, y]);
    });
    let way = came[goal]; if (!way) return; way = way.slice(0, 40); const go = function () { if (!way || still() || held.length) return; send("walk " + way.charAt(0)); way = way.slice(1); clearTimeout(trip); trip = setTimeout(go, PACE); }; clearTimeout(trip); go();
  });
  let trip = 0;

  function frame(now) { // the picture, about 60 times a second
    walk(now); paint.frame(now);
    const left = ends ? Math.max(0, Math.ceil((ends - now) / 1000)) : 0, words = left ? "Your turn: " + left + " s" : scene && scene.fight ? "Wait for the others …" : ""; if ($("dw-turn").textContent !== words) $("dw-turn").textContent = words;
    requestAnimationFrame(frame);
  }
  window.DungeonWorld = { where: paint.where, scene: function () { return scene; }, state: function () { return state; }, floor: function () { return floor; } }; // to look at from the console and the tests
  requestAnimationFrame(frame); dial();
})();
