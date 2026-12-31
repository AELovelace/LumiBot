/* Work in Lumi City (Doll, 2026-12-31, SLB-18): the menus at a workplace, and the drawings of the workplaces.
   Pure, like street-ui.js: the menus are made from the server's answer (GET/POST career: src/lumi/city/career.js view()).
   ctx for the menus: act(send) does something, back() is the row that goes back. */
(function (root, make) {
  const node = typeof module === "object" && module.exports;
  const ui = make(node ? require("./town-art.js") : root.LumiPetTownArt);
  if (node) module.exports = ui; else root.LumiCareerUi = ui;
})(typeof self !== "undefined" ? self : this, function (TwA) {
  "use strict";
  const K = TwA.KIT, rect = K.rect, circle = K.circle, oval = K.oval, path = K.path, tube = K.tube, box = K.box, neon = K.neon, glow = K.glow;

  const WORD = { holdings: { icon: "🏙", hint: "Work, and a career to the very top" }, coffee: { icon: "☕", hint: "Work: remember the order, mind the line" } }; // each workplace's first row
  const JOB = { janitor: ["🧹", "Mop every tile without stepping on the wet floor"], barista: ["☕", "Remember the order, stop the pour at the line"], switchboard: ["☎", "Plug every caller into the right line"] };
  const STAT = { smarts: ["🧠", "Smarts"], charm: ["💗", "Charm"], hustle: ["👟", "Hustle"], shifts: ["🗓", "Shifts"] };
  const money = function (n) { return Number(n || 0).toLocaleString() + " SGC"; };
  const stat = function (k) { return STAT[k] ? STAT[k][1] : k; };

  function word(spot) { return WORD[spot.place] || { icon: "💼", hint: "Honest work" }; } // spot: from city.json
  function note(key, icon, name, hint) { return { key: key, icon: icon, name: name, hint: hint, note: hint || name }; } // a row that only says something

  function wants(n) { // What's still missing for the next rank, in words.
    return n.needs.filter(function (w) { return !w.ok; }).map(function (w) { return w.what === "clean" ? "a clean record (" + w.have + (w.have === 1 ? " day" : " days") + " to go)" : stat(w.what) + " " + w.have + "/" + w.need; }).join(" · ");
  }

  function rows(d, ctx) { // The list at a workplace.
    if (!d) return [note("work-wait", "⏳", "One moment…", "Looking for my name tag"), ctx.back()];
    if (!d.place) return [note("work-none", "🌙", "Nobody's hiring here", "Step up to the door again"), ctx.back()];
    const out = [];
    if (d.next && d.next.here && d.next.ok) out.push({ key: "work-promote", icon: "🎉", name: "Ask for a promotion", hint: d.next.name + ": every shift pays " + d.next.times + " times", local: function () { ctx.act({ action: "promote" }); } });
    d.jobs.forEach(function (j) {
      if (!j.open) out.push(note("work-" + j.id, "🔒", j.name, "From " + j.from + " up"));
      else if (!d.left) out.push(note("work-" + j.id, JOB[j.id][0], j.name, "No more shifts today. Back tomorrow!"));
      else out.push({ key: "work-" + j.id, icon: JOB[j.id][0], name: "Work: " + j.name, hint: JOB[j.id][1] + " · up to " + money(j.most) + " · " + j.trains.map(stat).join(" and "), local: function () { ctx.act({ action: "start", job: j.id }); } });
    });
    out.push(note("work-left", "🗓", d.left + (d.left === 1 ? " shift" : " shifts") + " left today", "A shift counts from the moment I clock in"));
    out.push(note("work-me", "📛", d.rank.name, Object.keys(d.stats).map(function (k) { return STAT[k][0] + " " + stat(k) + " " + d.stats[k]; }).join(" · ")));
    if (d.next && !d.next.ok) out.push(note("work-next", "📈", "Next: " + d.next.name, "Still needs " + wants(d.next)));
    else if (d.next && !d.next.here) out.push(note("work-next", "📈", d.next.name + " is waiting for me!", "Ask at the Lumi Holdings tower"));
    return out.concat([ctx.back()]);
  }

  // ---- The drawings (cx: the middle, base: where the ground is; no wider than a tile, like street-ui.js) ------------
  function sign(cx, y, words, colour) { const w = words.length * 6.4 + 12; return rect(cx - w / 2, y, w, 15, "#0b0618", 'rx="4"') + tube(box(cx - w / 2, y, w, 15), colour, 1.1) + neon(cx, y + 11, words, 8.5, colour, 'font-family="monospace" font-weight="bold" letter-spacing=".5"'); }

  function tower(cx, base) { // Lumi Holdings Inc.: a slim skyscraper between two shops, a star on its tip.
    let out = rect(cx - 24, base - 190, 48, 190, "#1b1740") + rect(cx - 18, base - 214, 36, 26, "#241e52") + rect(cx - 2, base - 236, 4, 24, "#8d7bd6"); // the shaft, its crown, the mast
    for (let r = 0; r < 11; r++) for (let c = 0; c < 4; c++) out += rect(cx - 20 + c * 11, base - 182 + r * 13, 7, 8, (r * 5 + c * 3) % 7 < 4 ? "#ffdc83" : "#3b3470", 'opacity=".85"'); // lit offices
    return out + tube(box(cx - 24, base - 190, 48, 190), "#c9a8ff", 1.2) + rect(cx - 9, base - 24, 18, 24, "#0b0618") + tube(box(cx - 9, base - 24, 18, 24), "#70ebea", 1.1) +
      glow(path("M" + cx + " " + (base - 250) + " l3 9 l9 3 l-9 3 l-3 9 l-3 -9 l-9 -3 l9 -3 Z", "#ffdc83")) + sign(cx, base - 42, "HOLDINGS", "#ffdc83");
  }

  function cart(cx, base) { // Moonbeam Coffee: a little cart under a striped roof.
    let out = oval(cx, base, 27, 5, "#000", 'opacity=".35"') + rect(cx - 24, base - 32, 48, 26, "#4a2d3f", 'rx="4"') + rect(cx - 21, base - 66, 3, 36, "#c9a8ff") + rect(cx + 18, base - 66, 3, 36, "#c9a8ff");
    for (let i = 0; i < 6; i++) out += rect(cx - 27 + i * 9, base - 74, 9, 12, i % 2 ? "#fff1f8" : "#ff8ecb"); // the roof's stripes
    return out + circle(cx - 14, base - 4, 5, "#0b0618") + circle(cx + 14, base - 4, 5, "#0b0618") + rect(cx - 7, base - 45, 13, 13, "#fff1f8", 'rx="2"') + path("M" + (cx + 6) + " " + (base - 42) + " q7 3 0 7", "none", 'stroke="#fff1f8" stroke-width="2"') +
      glow(path("M" + (cx - 3) + " " + (base - 48) + " q-4 -5 0 -9 M" + (cx + 2) + " " + (base - 48) + " q4 -5 0 -9", "none", 'stroke="#ffdc83" stroke-width="1.6"')) + sign(cx, base - 24, "COFFEE", "#70ebea");
  }

  function spot(s, cx, base) { return s.place === "holdings" ? tower(cx, base) : cart(cx, base); } // one workplace's picture
  function height(s) { return s.place === "holdings" ? 256 : 86; }          // how far up the picture (and its press) reaches

  return { word: word, rows: rows, spot: spot, height: height };
});
