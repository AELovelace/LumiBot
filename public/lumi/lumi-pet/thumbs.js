/* Lumi City (and her flat) held sideways on a phone: a D-pad under the left thumb, action buttons under the right one
   (Doll, 2027-01-01). To the game this is one more gamepad: gamepad.js reads it like an Xbox pad, so walking, lists,
   repeats and the jobs' minigames all work the way they already do with a real one. Nothing here knows the game's rules.

   A = use what's in reach / choose (its label says what) · B = back · X = say something · Y = go to…
   The look is thumbs.css, switched on by data-thumbs="true" on #gm: a touch screen held sideways. Held upright the page
   stays as it was, and a small card offers to turn it. Node tests the directions through LumiThumbs.way. */
(function (root) {
  "use strict";

  const QUIET = 0.22;                                       // the middle of the D-pad, where a resting thumb means nothing (share of its radius)
  const WAYS = { 12: [0, -1], 13: [0, 1], 14: [-1, 0], 15: [1, 0] }; // the standard gamepad's button numbers: up, down, left, right

  /** Where a thumb at (x, y) from the D-pad's middle points, as {x, y} of -1, 0, 1. size: the pad's radius.
      four: only up, down, left or right (lists and minigames, where a slanted press would count twice). */
  function way(x, y, size, four) {
    const far = Math.hypot(x, y);
    if (!(far > size * QUIET)) return { x: 0, y: 0 };       // (also catches NaN)
    if (four) return Math.abs(x) >= Math.abs(y) ? { x: Math.sign(x), y: 0 } : { x: 0, y: Math.sign(y) };
    const slant = Math.sin(Math.PI / 8);                    // eight equal slices, like a real D-pad's rocker
    return { x: Math.abs(x) / far > slant ? Math.sign(x) : 0, y: Math.abs(y) / far > slant ? Math.sign(y) : 0 };
  }

  /** Put the controls on the page. onAction and onHold are what MPad gets; o.talk() opens the typing box. */
  function start(onAction, onHold, o) {
    const gm = document.getElementById("gm"), bar = document.getElementById("lp-things"), work = document.getElementById("lp-work");
    const touch = /\bSadGirlCommApp\b/.test(navigator.userAgent) ? "" : "(pointer: coarse) and ";       // our phone app says so itself: some phones claim to have a mouse
    const sideways = window.matchMedia(touch + "(orientation: landscape)");                           // a touch screen held sideways: the controls
    const upright = window.matchMedia(touch + "(orientation: portrait) and (max-width: 700px)"); // a phone held upright: the offer to turn it
    const pad = { index: "thumbs", connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, function () { return { pressed: false, value: 0 }; }) }; // what gamepad.js reads
    const reader = root.MPad.create(function () { return [pad]; }, onAction, onHold);
    const remember = {                                      // for this visit only; a blocked store simply forgets
      get: function (k) { try { return sessionStorage.getItem("lumi-thumbs:" + k); } catch (e) { return null; } },
      set: function (k, v) { try { if (v) sessionStorage.setItem("lumi-thumbs:" + k, v); else sessionStorage.removeItem("lumi-thumbs:" + k); } catch (e) { /* storage blocked */ } },
    };
    let on = false, frame = 0;

    const box = document.createElement("div");              // all fixed words: nothing from the game is read as markup
    box.id = "lp-thumbs"; box.className = "lt"; box.hidden = true;
    box.innerHTML = '<div class="lt-cross" role="group" aria-label="Walk"><i data-n="12">▲</i><i data-n="14">◀</i><i data-n="15">▶</i><i data-n="13">▼</i><u></u></div>'
      + '<div class="lt-acts" role="group" aria-label="Actions"><button type="button" class="lt-y" data-row="goto" aria-label="Go to"><b>Y</b><small>Go to</small></button>'
      + '<button type="button" class="lt-x" data-row="say" aria-label="Say something"><b>X</b><small>Say</small></button>'
      + '<button type="button" class="lt-b" data-n="1" aria-label="Back"><b>B</b><small>Back</small></button>'
      + '<button type="button" class="lt-a" data-n="0"><b>A</b><small></small></button></div>'
      + '<button type="button" class="lt-full" aria-label="Full screen">⛶</button>';
    const turn = document.createElement("div");
    turn.className = "lt-turn"; turn.hidden = true; turn.setAttribute("role", "dialog"); turn.setAttribute("aria-label", "Turn your phone");
    turn.innerHTML = '<p><b>📱↻ Turn your phone sideways</b><span>There’s a D-pad for your left thumb and buttons for your right.</span></p><button type="button" class="gm-primary" data-turn="go">Play sideways</button><button type="button" data-turn="stay">Stay like this</button>';
    gm.append(box, turn);
    const cross = box.querySelector(".lt-cross"), a = box.querySelector(".lt-a"), b = box.querySelector(".lt-b"), full = box.querySelector(".lt-full");

    // ---- What's held. Every change is read at once, so a tap shorter than a frame still counts.
    const read = function () { reader.poll(performance.now()); };
    const hold = function (n, down) { pad.buttons[n].pressed = down; pad.buttons[n].value = down ? 1 : 0; };
    const point = function (x, y) {                         // the D-pad's four buttons, from where the thumb points
      Object.keys(WAYS).forEach(function (n) {
        const w = WAYS[n], down = Boolean((w[0] && w[0] === x) || (w[1] && w[1] === y));
        hold(n, down); cross.querySelector('[data-n="' + n + '"]').classList.toggle("on", down);
      });
      read();
    };
    const letGo = function () { [0, 1].forEach(function (n) { hold(n, false); }); a.classList.remove("on"); b.classList.remove("on"); thumb = null; point(0, 0); };
    const loop = function () { frame = 0; if (!on) return; read(); frame = requestAnimationFrame(loop); }; // repeats while held

    // ---- The D-pad: one thumb, which may slide from one way to the next without lifting.
    let thumb = null;
    const follow = function (event) {
      const r = cross.getBoundingClientRect(), to = way(event.clientX - r.left - r.width / 2, event.clientY - r.top - r.height / 2, r.width / 2, menu());
      point(to.x, to.y);
    };
    cross.addEventListener("pointerdown", function (event) {
      if (thumb !== null) return;                           // (a second finger on it changes nothing)
      event.preventDefault(); thumb = event.pointerId; try { cross.setPointerCapture(thumb); } catch (e) { /* already lifted */ } follow(event);
    });
    cross.addEventListener("pointermove", function (event) { if (event.pointerId === thumb) follow(event); });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (kind) { cross.addEventListener(kind, function (event) { if (event.pointerId === thumb) { thumb = null; point(0, 0); } }); });

    // ---- A and B, on the way down. X and Y press a row of the lower bar, as a click: a phone only opens its keyboard for one.
    [a, b].forEach(function (button) {
      const n = Number(button.dataset.n), up = function () { hold(n, false); button.classList.remove("on"); read(); };
      button.addEventListener("pointerdown", function (event) { event.preventDefault(); hold(n, true); button.classList.add("on"); read(); });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (kind) { button.addEventListener(kind, up); });
      button.addEventListener("click", function (event) { if (event.detail === 0) { hold(n, true); read(); up(); } }); // a screen reader's press has no finger
    });
    const row = function (key) { return bar.querySelector('[data-thing="' + key + '"]'); };
    box.querySelectorAll("[data-row]").forEach(function (button) {
      button.addEventListener("click", function () { const there = row(button.dataset.row); if (there) there.click(); else if (button.dataset.row === "say") o.talk(); });
    });
    box.addEventListener("contextmenu", function (event) { event.preventDefault(); }); // a long press is a long press

    // ---- What the buttons say. The page's own marks tell it: a list is open, a shift is on, what's in reach.
    const working = function () { return Boolean(work) && !work.hidden; };
    const menu = function () { return working() || gm.dataset.card === "true" || gm.dataset.rooms !== "true"; }; // the arrows move through something, instead of walking
    const words = function () {
      const near = bar.hidden ? null : bar.querySelector('[aria-pressed="true"] b'), inMenu = menu(), said = inMenu ? "OK" : near ? near.textContent : "";
      const label = a.querySelector("small"); if (label.textContent !== said) label.textContent = said;
      a.setAttribute("aria-label", said || "Nothing in reach"); a.classList.toggle("dim", !said); b.classList.toggle("dim", !inMenu);
      box.querySelector(".lt-x").hidden = inMenu; box.querySelector(".lt-y").hidden = inMenu || !row("goto");
    };
    const seen = new MutationObserver(words);
    seen.observe(gm, { attributes: true, attributeFilter: ["data-card", "data-rooms"] });
    seen.observe(bar, { attributes: true, attributeFilter: ["aria-pressed", "hidden"], childList: true, subtree: true });
    if (work) seen.observe(work, { attributes: true, attributeFilter: ["hidden"] });

    // ---- Full screen, where the phone has it (an iPhone's browser doesn't). Going through a door to another page ends it, so the next press asks again.
    const can = Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);
    const fill = function () {
      if (!can || document.fullscreenElement) return;
      document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(function () {
        remember.set("full", "1");
        if (screen.orientation && screen.orientation.lock) return screen.orientation.lock("landscape"); // only works in full screen, and not everywhere
      }).catch(function () { /* the phone said no: it plays fine without */ });
    };
    full.hidden = !can;
    full.addEventListener("click", function () { if (document.fullscreenElement) { remember.set("full", ""); document.exitFullscreen(); } else fill(); });
    box.addEventListener("pointerup", function (event) { if (remember.get("full") && !full.contains(event.target)) fill(); });
    document.addEventListener("fullscreenchange", function () { if (!document.fullscreenElement) setTimeout(function () { if (!document.hidden && !document.fullscreenElement) remember.set("full", ""); }, 1500); }); // she left it herself (a page on its way out never gets this far)
    turn.addEventListener("click", function (event) {
      const what = event.target.closest("[data-turn]"); if (!what) return;
      if (what.dataset.turn === "go" && can) fill(); else { remember.set("upright", "1"); fit(); }
    });
    if (!can) turn.querySelector('[data-turn="go"]').hidden = true; // turning it by hand is all there is

    // ---- On or off, as the phone is turned.
    const fit = function () {
      const was = on; on = sideways.matches;
      turn.hidden = !upright.matches || Boolean(remember.get("upright"));
      if (was === on) return;
      box.hidden = !on; gm.dataset.thumbs = String(on);
      if (on) { words(); if (!frame) frame = requestAnimationFrame(loop); } else letGo();
      window.dispatchEvent(new Event("resize"));            // the picture has another shape now: the game sets its camera anew
    };
    sideways.addEventListener("change", fit); upright.addEventListener("change", fit);
    window.addEventListener("blur", letGo); window.addEventListener("pagehide", letGo);
    document.addEventListener("visibilitychange", function () { if (document.hidden) letGo(); }); // never walks on by herself
    fit();
    return { letGo: letGo };
  }

  const API = { way: way, start: start };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.LumiThumbs = API;
})(typeof window === "undefined" ? this : window);
// Completes the touch controls: thumbs in, gamepad presses out.
