/* Lumi-Dungeons together, in pictures: draws the shared dungeon (src/lumi/mud) from above on a canvas. The game says
   where everything is ('floor' and 'scene' events, src/lumi/mud/scene.js); this file only draws it, with Lumi-Town's
   own art: the tavern's furniture (tavern-art.js), each place's backdrop on its walls, chests, stairs, keys and doors
   (dungeon-art.js), the creatures (enemies.js) and everybody's own Lumi (lumi-sprite.js).

   One tile is T x T units. Walls show their front where the floor begins below them, as in an old console adventure,
   so art that is drawn from the front stands on a floor that is seen from above. */
(function (root) {
  "use strict";
  const Dungeon = root.LumiPetDungeonArt, Tavern = root.LumiPetTavernArt, Enemies = root.LumiPetEnemies, Lumi = root.LumiSprite;
  const T = 48, INK = "#0d0a1a", FACE = 1.9;                 // a tile; how many tiles high the front of a wall is
  const TAVERN = { wall: "#24150d", floor: "#4a2c1a", accent: "#d8b24a", glow: "#ffcf7a" }; // the tavern's wood and brass

  // ---- Pictures from the art files' markup: one image each, made once.
  const images = new Map();
  let fresh = 0;                                             // grows when an image is ready, so that the ground is painted again
  function picture(name, markup, box, sharp) { // box = [x, y, w, h] of the part to show; null while it loads
    let it = images.get(name);
    if (!it) {
      it = { img: new Image(), ready: false };
      it.img.onload = function () { it.ready = true; fresh += 1; };
      it.img.onerror = function () { console.warn("dungeon-world: the picture " + name + " can't be drawn"); };
      it.img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box.join(" ") + '" width="' + box[2] * (sharp || 2) + '" height="' + box[3] * (sharp || 2) + '">' + (typeof markup === "function" ? markup() : markup) + "</svg>");
      images.set(name, it);
    }
    return it.ready ? it.img : null;
  }
  // Where each thing stands in its own drawing, and how wide it is here (tiles). Its bottom edge is its feet.
  const room = function (kind, game) { return function () { return Dungeon.feature({ room: { kind: kind, done: false }, game: game }); }; };
  const THINGS = {
    treasure: { art: room("treasure"), box: [570, 392, 72, 44], wide: 0.95 }, vault: { art: room("vault"), box: [566, 366, 88, 70], wide: 1.15 },
    key: { art: room("key"), box: [576, 404, 60, 28], wide: 0.9 }, cups: { art: room("game", { kind: "cups" }), box: [546, 384, 120, 46], wide: 1.7 },
    stairs: { art: room("stairs"), box: [552, 390, 108, 68], wide: 1.6 }, start: { art: room("start"), box: [550, 398, 112, 76], wide: 1.5 },
    match: { art: '<rect x="4" y="8" width="26" height="38" rx="4" fill="#3d2450" stroke="#6a648a" stroke-width="2" transform="rotate(-8 17 27)"/><rect x="30" y="6" width="26" height="38" rx="4" fill="#f0deff" stroke="#6a648a" stroke-width="2" transform="rotate(7 43 25)"/><text x="43" y="33" font-size="20" text-anchor="middle" fill="#3d2450">★</text>', box: [0, 0, 60, 52], wide: 1.1 },
    door: { art: function () { return Dungeon.keyDoor(false); }, box: [436, 166, 128, 228], wide: 1 },
    // The little things (src/lumi/mud/extras.js), drawn here.
    coins: { art: '<g stroke="#8a5a12" stroke-width="1.6"><ellipse cx="14" cy="27" rx="9" ry="5.5" fill="#e0a83c"/><ellipse cx="29" cy="29" rx="9" ry="5.5" fill="#ffcf5a"/><ellipse cx="22" cy="21" rx="9" ry="5.5" fill="#ffe08a"/></g><path d="M31 8l1.6 4.4L37 14l-4.4 1.6L31 20l-1.6-4.4L25 14l4.4-1.6z" fill="#fff6d8"/>', box: [0, 4, 44, 34], wide: .62 },
    pouch: { art: '<path d="M14 16Q4 30 9 39Q22 46 36 39Q41 30 31 16Z" fill="#7a4a8e" stroke="#2a1440" stroke-width="2"/><path d="M13 9Q22 14 32 9L30 17H15Z" fill="#9a66b0" stroke="#2a1440" stroke-width="2"/><path d="M13 17H32" stroke="#ffdc83" stroke-width="3"/><path d="M22.5 24c5-6 11 2 0 10c-11-8-5-16 0-10z" fill="#ff8ecb"/>', box: [0, 4, 44, 42], wide: .62 },
    pot: { art: '<path d="M14 8H34L32 15Q44 25 39 40Q36 47 24 47Q12 47 9 40Q4 25 16 15Z" fill="#b5673a" stroke="#3d1c10" stroke-width="2.4"/><path d="M8 27Q24 34 40 27" fill="none" stroke="#ffd29a" stroke-width="3" stroke-dasharray="5 4"/><path d="M15 20Q11 28 14 37" fill="none" stroke="#e39a68" stroke-width="3" stroke-linecap="round"/><ellipse cx="24" cy="9" rx="10" ry="3" fill="#3d1c10"/>', box: [0, 4, 48, 46], wide: .74 },
    trap: { art: '<ellipse cx="28" cy="22" rx="25" ry="12" fill="#1c1626" stroke="#6a6480" stroke-width="2.5"/><path d="M8 20l5-11 4 12 6-14 5 14 6-14 5 13 5-12 4 13" fill="#c9c6d8" stroke="#3a3550" stroke-width="1.6" stroke-linejoin="round"/>', box: [0, 2, 56, 34], wide: .85 },
    spring: { art: '<ellipse cx="40" cy="50" rx="37" ry="17" fill="#6a6a86" stroke="#2a2840" stroke-width="2.5"/><ellipse cx="40" cy="47" rx="30" ry="12" fill="#2f9fc4"/><ellipse cx="40" cy="45" rx="20" ry="7" fill="#8feaff" opacity=".7"/><path d="M40 46V20M40 24Q30 12 24 30M40 24Q50 12 56 30" fill="none" stroke="#c9f8ff" stroke-width="3.5" stroke-linecap="round"/><circle cx="40" cy="16" r="4" fill="#fff"/>', box: [0, 8, 80, 62], wide: 1.25 },
    moth: { art: '<g stroke="#a8741a" stroke-width="1.6"><path d="M24 22Q6 2 4 18Q4 30 24 26Z" fill="#ffd86a"/><path d="M24 22Q42 2 44 18Q44 30 24 26Z" fill="#ffd86a"/><path d="M24 26Q10 28 14 38Q20 40 24 28Z" fill="#ffb84a"/><path d="M24 26Q38 28 34 38Q28 40 24 28Z" fill="#ffb84a"/></g><ellipse cx="24" cy="26" rx="3" ry="9" fill="#fff1c0"/><path d="M23 17Q19 10 15 11M25 17Q29 10 33 11" stroke="#fff1c0" stroke-width="1.6" fill="none"/>', box: [0, 6, 48, 36], wide: .7 },
    riddle: { art: '<path d="M52 62Q70 60 64 42" fill="none" stroke="#3a3350" stroke-width="7" stroke-linecap="round"/><path d="M16 64Q12 36 26 30H42Q56 38 54 64Z" fill="#4a4266" stroke="#171226" stroke-width="2.4"/><path d="M16 12L20 24Q12 42 34 42Q56 42 48 24L52 12L41 18H27Z" fill="#4a4266" stroke="#171226" stroke-width="2.4" stroke-linejoin="round"/><path d="M23 29Q27 25 31 29M37 29Q41 25 45 29" stroke="#8dff9a" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M30 35l4 3 4-3" stroke="#e6defa" stroke-width="2" fill="none"/><path d="M28 50Q34 72 40 50" fill="#d8d2ea"/>', box: [4, 8, 66, 58], wide: 1.05 },
    shrine: { art: '<path d="M6 20Q40 8 74 20L70 28H10Z" fill="#c43a44" stroke="#3a0d16" stroke-width="2.4"/><path d="M17 28h7v40h-7zM56 28h7v40h-7z" fill="#d8505a" stroke="#3a0d16" stroke-width="2"/><rect x="14" y="35" width="52" height="5" fill="#a32a36"/><rect x="26" y="54" width="28" height="15" rx="2" fill="#8a5a34" stroke="#2e1a0e" stroke-width="2"/><path d="M31 58H49M31 63H49" stroke="#2e1a0e" stroke-width="2"/><circle cx="40" cy="44" r="5" fill="#ffd45a" stroke="#8a5a12" stroke-width="1.6"/>', box: [2, 10, 76, 62], wide: 1.35 },
    chest: { art: room("treasure"), box: [570, 392, 72, 44], wide: 1.05 },
  };
  // A creature's picture (200 x 200). The mimic is ours: a chest with teeth and a tongue. All others are Lumi-Town's.
  const MIMIC = '<path d="M30 104Q32 40 100 38Q168 40 170 104Z" fill="#a8702f" stroke="#3a220c" stroke-width="5"/><path d="M52 101Q54 58 74 44M148 101Q146 58 126 44" stroke="#ffd45a" stroke-width="7" fill="none"/><path d="M32 102H168V134H32Z" fill="#2a0a1c"/><path d="M34 102l11 19 11-19 11 19 11-19 11 19 11-19 11 19 11-19 11 19 11-19 11 19 11-19z" fill="#fff8ea"/><path d="M76 122Q100 112 122 124Q140 150 128 172Q112 182 106 164Q102 140 76 138Z" fill="#ff6f9f" stroke="#8a2450" stroke-width="4"/><path d="M28 130H172V180H28Z" fill="#8a5a24" stroke="#3a220c" stroke-width="5"/><path d="M34 131l11-16 11 16 11-16 11 16M122 131l11-16 11 16 11-16 11 16" fill="#fff8ea"/><path d="M50 132V178M150 132V178" stroke="#ffd45a" stroke-width="7"/><path d="M88 126Q106 122 116 130Q128 152 120 166Q112 172 108 158Q104 140 88 138Z" fill="#ff6f9f"/><circle cx="78" cy="78" r="13" fill="#fff6d8"/><circle cx="122" cy="78" r="13" fill="#fff6d8"/><ellipse cx="80" cy="79" rx="4" ry="10" fill="#c4163a"/><ellipse cx="120" cy="79" rx="4" ry="10" fill="#c4163a"/>';
  function foeArt(body, colour) { return body === "mimic" ? MIMIC : Enemies.draw(body, colour); }
  // People with a choice who are Lumis themselves: what they wear, how they look and what stands above them.
  const FOLK = {
    sleepy: { look: { glow: "lagoon", outfit: { neck: "acc-scarf" } }, eyes: "closed", name: "a sleepy Lumi" }, twitchy: { look: { glow: "zephyr", outfit: {} }, eyes: "open", name: "a twitchy Lumi", jumpy: true },
    peddler: { look: { glow: "starlight", outfit: { back: "acc-backpack", neck: "acc-scarf" } }, eyes: "open", name: "the travelling rabbit", ears: true }, dice: { look: { glow: "wisp", outfit: {} }, eyes: "open", name: "the ghost with two dice", ghost: true },
  };
  const SIGNS = { riddle: "the very old cat", shrine: "a small shrine", chest: "an odd chest" };
  // The tavern's furniture: x (middle) and y (feet) in tiles, size (units of the drawing -> units here).
  const PARTS = Tavern.parts, FURNITURE = [
    { name: "window", art: function () { return PARTS.window(true); }, box: [766, 100, 134, 140], x: 10.6, y: -0.4, size: 0.9 },
    { name: "window", art: function () { return PARTS.window(true); }, box: [766, 100, 134, 140], x: 28.4, y: -0.4, size: 0.9 },
    { name: "bar", art: PARTS.bar, box: [48, 46, 288, 342], x: 3.9, y: 3, size: 0.86 }, { name: "hearth", art: PARTS.hearth, box: [544, 28, 184, 328], x: 19.5, y: 3, size: 0.9 },
    { name: "quests", art: PARTS.questBoard, box: [342, 140, 120, 120], x: 34, y: 2.4, size: 1.5 }, { name: "sign", art: PARTS.sign, box: [436, 24, 128, 100], x: 15.2, y: -1.4, size: 1 },
    { name: "lantern", art: function () { return PARTS.lantern(30, 52); }, box: [-20, 24, 100, 96], x: 7.6, y: -1, size: 1 }, { name: "lantern", art: function () { return PARTS.lantern(30, 52); }, box: [-20, 24, 100, 96], x: 22.2, y: -1, size: 1 }, { name: "lantern", art: function () { return PARTS.lantern(30, 52); }, box: [-20, 24, 100, 96], x: 31, y: -1, size: 1 },
    { name: "barrels", art: PARTS.barrels, box: [-4, 336, 56, 140], x: 0.95, y: 7.9, size: 0.6 }, { name: "barrels", art: PARTS.barrels, box: [-4, 336, 56, 140], x: 38, y: 7.9, size: 0.6 },
  ];
  // The cash machine and the locker stand at the back wall (tiles.js: ATM and LOCKER).
  FURNITURE.push(
    { name: "atm", art: '<rect x="4" y="18" width="72" height="104" rx="6" fill="#2a2440" stroke="#8dff7a" stroke-width="3"/><rect x="12" y="2" width="56" height="20" rx="5" fill="#0b0618" stroke="#8dff7a" stroke-width="2"/><text x="40" y="17" font-size="14" font-family="monospace" font-weight="bold" text-anchor="middle" fill="#8dff7a">ATM</text><rect x="13" y="30" width="54" height="30" rx="3" fill="#0b1a12"/><text x="40" y="51" font-size="17" font-family="monospace" font-weight="bold" text-anchor="middle" fill="#8dff7a">SGC</text><g fill="#8d7bd6"><path d="M15 68h9v7h-9zM27 68h9v7h-9zM39 68h9v7h-9zM15 78h9v7h-9zM27 78h9v7h-9zM39 78h9v7h-9z"/></g><rect x="54" y="68" width="12" height="4" fill="#0b0618"/><rect x="16" y="95" width="48" height="6" fill="#0b0618"/><path d="M24 98H56V110H24Z" fill="#c9f3ff"/>', box: [0, 0, 80, 124], x: 14.5, y: 3, size: 1.05 },
    { name: "locker", art: '<rect x="3" y="3" width="174" height="112" rx="5" fill="#3a2a58" stroke="#c9a8ff" stroke-width="3"/><g fill="#54407c" stroke="#1c1230" stroke-width="2"><rect x="10" y="11" width="48" height="96" rx="3"/><rect x="66" y="11" width="48" height="96" rx="3"/><rect x="122" y="11" width="48" height="96" rx="3"/></g><path d="M18 20h32M18 26h32M74 20h32M74 26h32M130 20h32M130 26h32" stroke="#1c1230" stroke-width="2.5"/><g fill="#ffdc83"><circle cx="50" cy="62" r="4"/><circle cx="106" cy="62" r="4"/><circle cx="162" cy="62" r="4"/></g><path d="M34 76c6-7 13 2 0 12c-13-10-6-19 0-12z" fill="#ff8ecb"/><path d="M90 70l3 8h8l-6 5 2 8-7-5-7 5 2-8-6-5h8z" fill="#70ebea"/><path d="M150 72a9 9 0 1 0 6 14a10 10 0 0 1-6-14z" fill="#ffe9a8"/>', box: [0, 0, 180, 118], x: 26, y: 3, size: .95 });
  const TABLE = { name: "table", art: PARTS.table, box: [770, 318, 202, 154], size: 0.62 };

  // ---- The ground: painted once for each floor, and again when more of it is seen.
  function noise(x, y) { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); } // the same speckles every time
  function block(floor, x, y) { return (floor.rows[y] || "").charAt(x) || " "; }
  function open(floor, x, y) { const c = block(floor, x, y); return c !== "#" && c !== " "; }
  function ornament(g, c, x, y, p) { // what lies about on the floor (tiles.js ORNAMENTS)
    const X = (x + .5) * T, Y = (y + .55) * T, r = noise(x, y), light = r > .5 ? p.accent : p.glow;
    g.save(); g.translate(X + (r - .5) * 10, Y); g.fillStyle = light; g.strokeStyle = light; g.lineWidth = 2.5; g.lineCap = "round"; g.globalAlpha = .6;
    if (c === '"') { g.strokeStyle = "#5fae86"; g.beginPath(); [-8, -3, 3, 8].forEach(function (d) { g.moveTo(d * .5, 6); g.quadraticCurveTo(d * .6, -2, d, -8); }); g.stroke(); }                 // grass
    else if (c === "t") { g.fillStyle = "#fff1e0"; g.fillRect(-2.5, -2, 5, 9); g.fillStyle = light; g.beginPath(); g.arc(0, -1, 9, Math.PI, 0); g.fill(); }                                             // a mushroom, a sprout
    else if (c === "*") { g.beginPath(); g.moveTo(-8, 7); g.lineTo(-4, -6); g.lineTo(0, 7); g.moveTo(-1, 7); g.lineTo(4, -12); g.lineTo(9, 7); g.fill(); }                                                 // crystals
    else if (c === "~") { g.globalAlpha = .4; g.beginPath(); [-5, 3].forEach(function (d) { g.moveTo(-14, d); g.quadraticCurveTo(-7, d - 5, 0, d); g.quadraticCurveTo(7, d + 5, 14, d); }); g.stroke(); }  // water
    else if (c === "o") { g.lineWidth = 4; g.setLineDash([4, 3]); g.beginPath(); g.arc(0, 0, 9, 0, 7); g.stroke(); g.setLineDash([]); g.beginPath(); g.arc(0, 0, 3.5, 0, 7); g.fill(); }                    // a cog, a sweet
    else if (c === "=") { g.rotate((r - .5) * .8); g.fillRect(-11, -3, 22, 4); g.fillStyle = r > .4 ? "#c85a8e" : "#7fc49a"; g.fillRect(-9, 2, 19, 4); }                                                  // books, planks
    else if (c === "0" || c === "1") { g.font = "700 18px monospace"; g.textAlign = "center"; g.fillText(c, 0, 6); }                                                                                        // data
    else { g.globalAlpha = .35; [[-7, 3, 3], [3, -2, 2.2], [8, 5, 2.6]].forEach(function (s) { g.beginPath(); g.arc(s[0], s[1], s[2], 0, 7); g.fill(); }); }                                                // pebbles, sparks
    g.restore();
  }
  function shade(colour, k) { // lighter (k > 0) or darker (k < 0)
    const n = parseInt(colour.slice(1), 16), to = k > 0 ? 255 : 0, m = Math.abs(k);
    return "rgb(" + [n >> 16, n >> 8 & 255, n & 255].map(function (v) { return Math.round(v + (to - v) * m); }).join(",") + ")";
  }
  function ground(floor, canvas) {
    const up = floor.land === "tavern" ? 6 : 1, g = canvas.getContext("2d"), p = floor.palette || TAVERN; // the tavern's back wall is high
    canvas.width = floor.w * T; canvas.height = (floor.h + up) * T; g.translate(0, up * T);
    if (floor.land === "tavern") tavern(g, floor); else dungeon(g, floor, p);
    return up;
  }
  function dungeon(g, floor, p) {
    let x, y;
    const wall = picture("wall " + floor.land, function () { return '<rect x="-100" width="1300" height="352" fill="' + shade(p.wall, .06) + '"/>' + (Dungeon.MOTIF[floor.land] ? Dungeon.MOTIF[floor.land](p) : ""); }, [0, 62, 1000, 290], 1);
    for (y = 0; y < floor.h; y++) for (x = 0; x < floor.w; x++) {
      const c = block(floor, x, y);
      if (c === " ") continue;
      if (c === "#") { // the top of a wall, with a bright edge towards the room
        g.fillStyle = shade(p.wall, -.45); g.fillRect(x * T, y * T, T + 1, T + 1); g.fillStyle = shade(p.wall, -.3 - noise(x, y) * .1); g.fillRect(x * T + 3, y * T + 3, T - 6, T - 6);
        continue;
      }
      g.fillStyle = shade(p.floor, (noise(x, y) - .5) * .12 + ((x + y) % 2 ? .02 : -.02)); g.fillRect(x * T, y * T, T + 1, T + 1);
      g.strokeStyle = shade(p.floor, -.22); g.lineWidth = 1.2; g.strokeRect(x * T + .5, y * T + .5, T, T);
      if (noise(x + 9, y) > .82) { g.strokeStyle = shade(p.floor, -.3); g.beginPath(); g.moveTo((x + .2) * T, (y + .3) * T); g.lineTo((x + .5) * T, (y + .45) * T); g.lineTo((x + .6) * T, (y + .8) * T); g.stroke(); } // a crack
      if (c !== ".") ornament(g, c, x, y, p);
    }
    for (y = 0; y < floor.h; y++) for (x = 0; x < floor.w; x++) { // the fronts, over the tops of the walls behind
      if (block(floor, x, y) !== "#" || !open(floor, x, y + 1)) continue;
      const high = open(floor, x, y - 1) ? 1 : FACE, Y = (y + 1 - high) * T, tall = high * T;
      g.fillStyle = p.wall; g.fillRect(x * T, Y, T + 1, tall);
      if (wall) { const k = wall.height / (FACE * T), sw = T * k, sx = (x * sw) % (wall.width - sw); g.drawImage(wall, sx, wall.height * (1 - high / FACE), sw, wall.height * high / FACE, x * T, Y, T + .6, tall); }
      const deep = g.createLinearGradient(0, Y, 0, Y + tall); deep.addColorStop(.35, "rgba(5,2,14,0)"); deep.addColorStop(1, "rgba(5,2,14,.42)"); g.fillStyle = deep; g.fillRect(x * T, Y, T + 1, tall); // darker towards the floor, so that wall and floor differ
      g.fillStyle = p.accent; g.globalAlpha = .55; g.fillRect(x * T, Y, T + 1, 3); g.globalAlpha = 1;
      const dark = g.createLinearGradient(0, (y + 1) * T, 0, (y + 1.5) * T); dark.addColorStop(0, "rgba(5,2,14,.5)"); dark.addColorStop(1, "rgba(5,2,14,0)"); g.fillStyle = dark; g.fillRect(x * T, (y + 1) * T, T + 1, T / 2); // its shadow
    }
    g.strokeStyle = p.accent; g.globalAlpha = .28; g.lineWidth = 2; g.beginPath(); // a thin light along the other edges
    for (y = 0; y < floor.h; y++) for (x = 0; x < floor.w; x++) if (open(floor, x, y)) {
      if (!open(floor, x - 1, y)) { g.moveTo(x * T, y * T); g.lineTo(x * T, (y + 1) * T); }
      if (!open(floor, x + 1, y)) { g.moveTo((x + 1) * T, y * T); g.lineTo((x + 1) * T, (y + 1) * T); }
      if (!open(floor, x, y + 1)) { g.moveTo(x * T, (y + 1) * T); g.lineTo((x + 1) * T, (y + 1) * T); }
    }
    g.stroke(); g.globalAlpha = 1;
  }
  function tavern(g, floor) { // The Lantern & Paw, from above: its own walls and furniture, on a floor of boards
    let x, y; const W = floor.w * T, wall = picture("tavern wall", PARTS.walls, [0, 0, 1000, 352], 1.5), low = 1.05 * T;
    g.fillStyle = TAVERN.wall; g.fillRect(0, -6 * T, W, (floor.h + 6) * T);
    for (y = 1; y < floor.h - 1; y++) { // boards, with staggered ends
      g.fillStyle = shade(TAVERN.floor, (noise(3, y) - .5) * .12); g.fillRect(T, y * T, W - 2 * T, T); g.fillStyle = "#2e1b10"; g.fillRect(T, y * T, W - 2 * T, 1.5); g.fillRect(T, (y + .5) * T, W - 2 * T, 1.2);
      for (x = 1 + noise(y, 1) * 3; x < floor.w - 1; x += 2.5 + noise(x, y) * 2) { g.fillRect(x * T, y * T, 1.4, T / 2); g.fillRect((x + 1.2) * T, (y + .5) * T, 1.4, T / 2); }
    }
    if (wall) for (x = 0; x < W; x += 960) g.drawImage(wall, x, low - 338, 960, 338);
    [[19.5, 5.6, 5.4, 1.5]].forEach(function (r) { // the rug, as in the tavern's own floor
      const oval = function (k, c, a) { g.globalAlpha = a || 1; g.fillStyle = c; g.beginPath(); g.ellipse(r[0] * T, r[1] * T, r[2] * T * k, r[3] * T * k, 0, 0, 7); g.fill(); g.globalAlpha = 1; };
      oval(1, "#5a2440"); oval(.93, "#7a2f4a"); oval(.42, "#ff8ecb", .18); g.strokeStyle = "#c9a8ff"; g.globalAlpha = .7; g.setLineDash([9, 7]); g.lineWidth = 2.5; g.beginPath(); g.ellipse(r[0] * T, r[1] * T, r[2] * T * .8, r[3] * T * .8, 0, 0, 7); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    });
    g.fillStyle = TAVERN.wall; g.fillRect(0, 0, T, floor.h * T); g.fillRect(W - T, 0, T, floor.h * T); g.fillRect(0, (floor.h - 1) * T, W, T); // the other three walls, from above
    g.fillStyle = "#3a2416"; g.fillRect(0, (floor.h - 1) * T, W, 5); g.fillRect(T - 5, T, 5, (floor.h - 2) * T); g.fillRect(W - T, T, 5, (floor.h - 2) * T);
    exit(g, 15, (floor.h - 1) * T, "ADVENTURE", ["rgba(255,142,203,.55)", "rgba(112,235,234,.12)"]); // the two doors out, side by side (tiles.js: DOOR and CITY)
    exit(g, 20, (floor.h - 1) * T, "BACK TO CITY", ["rgba(112,235,234,.5)", "rgba(201,168,255,.3)"], true);
  }

  function exit(g, at, Y, words, light, town) { // One door in the bottom wall, four tiles wide from tile `at`: the light behind it, a skyline when it leads to town, its posts and its words
    const X = at * T, sky = g.createLinearGradient(0, Y, 0, Y + T); sky.addColorStop(0, light[0]); sky.addColorStop(1, light[1]); g.fillStyle = INK; g.fillRect(X, Y, 4 * T, T); g.fillStyle = sky; g.fillRect(X, Y, 4 * T, T);
    if (town) [[4, 26, 20], [28, 36, 18], [50, 22, 24], [118, 24, 22], [144, 38, 20], [168, 28, 20]].forEach(function (r) { // x, height, width of each house, with two lit windows
      g.fillStyle = "#24124a"; g.fillRect(X + r[0], Y + T - r[1], r[2], r[1]); g.fillStyle = "#ffdc83"; g.fillRect(X + r[0] + 4, Y + T - r[1] + 5, 3, 4); g.fillRect(X + r[0] + r[2] - 8, Y + T - r[1] + 12, 3, 4);
    });
    g.fillStyle = TAVERN.accent; g.fillRect(X - 6, Y - 3, 6, T); g.fillRect(X + 4 * T, Y - 3, 6, T); g.font = "700 17px serif"; g.textAlign = "center"; g.lineWidth = 4; g.strokeStyle = "rgba(11,6,24,.75)"; g.fillStyle = "#ffe9c8";
    words = "▾  " + words + "  ▾"; g.strokeText(words, X + 2 * T, Y + 30); g.fillText(words, X + 2 * T, Y + 30);
  }

  // ---- Everybody and everything that moves glides from tile to tile.
  const SPEED = 8.4;                                         // tiles a second; faster when somebody is further behind (the BBS walks several steps at once)
  function glide(it, to, dt) {
    const dx = to.x - it.x, dy = to.y - it.y, gap = Math.hypot(dx, dy);
    if (gap < .001) { it.x = to.x; it.y = to.y; it.moving = Math.max(0, it.moving - dt * 9); return; }
    if (gap > 7) { it.x = to.x; it.y = to.y; it.moving = 0; return; }                                                                        // another room altogether
    const step = Math.min(gap, SPEED * (1 + Math.max(0, gap - 1) * .8) * dt); it.x += dx / gap * step; it.y += dy / gap * step; it.moving = 1; it.walked = (it.walked || 0) + step;
    if (Math.abs(dx) > .05) it.flip = dx < 0;
  }

  /** A painter for one canvas: .floor(event), .scene(event), .frame(now) each picture, .tileAt(px, py) for clicks. */
  function painter(canvas, calm) {
    const g = canvas.getContext("2d"), base = document.createElement("canvas"), live = new Map(); // "l3" or "foe" -> where it is drawn right now
    let floor = null, scene = null, up = 0, painted = -1, stale = true, cam = null, before = 0, zoom = 1, view = { x: 0, y: 0 };

    function put(name, art, box, x, y, wide, alpha) { // its feet at (x, y) tiles, so many tiles wide
      const img = picture(name, art, box, 3); if (!img) return; const w = wide * T, h = w * box[3] / box[2];
      if (alpha !== undefined) g.globalAlpha = alpha; g.drawImage(img, x * T - w / 2, y * T - h, w, h); g.globalAlpha = 1;
    }
    function shadow(x, y, r) { g.fillStyle = "rgba(5,2,14,.4)"; g.beginPath(); g.ellipse(x * T, y * T, r * T, r * T * .36, 0, 0, 7); g.fill(); }
    function halo(x, y, r, colour, a) { const l = g.createRadialGradient(x * T, y * T, 0, x * T, y * T, r * T); l.addColorStop(0, colour); l.addColorStop(1, "rgba(0,0,0,0)"); g.globalAlpha = a; g.globalCompositeOperation = "lighter"; g.fillStyle = l; g.fillRect((x - r) * T, (y - r) * T, 2 * r * T, 2 * r * T); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; }
    function tag(words, x, y, colour) { g.font = "600 13px system-ui, sans-serif"; g.textAlign = "center"; g.lineWidth = 4; g.strokeStyle = "rgba(7,2,13,.85)"; g.strokeText(words, x * T, y * T); g.fillStyle = colour; g.fillText(words, x * T, y * T); }

    function guest(t, now) { // a Lumi who isn't a player: lost, selling or haunting
      const f = FOLK[t.kind === "lost" ? t.mood : t.kind], x = t.x + .5 + (f.jumpy && !calm ? Math.sin(now / 45) * .025 : 0), up = f.ghost ? .22 + (calm ? 0 : Math.sin(now / 420) * .08) : 0;
      shadow(t.x + .5, t.y + .9, .36); if (f.ghost) halo(x, t.y + .3, 1.3, "#9ad8ff", .3);
      if (f.ears) { g.fillStyle = "#f3e4ee"; g.strokeStyle = "#8a6a86"; g.lineWidth = 2; [-6, 6].forEach(function (d) { g.beginPath(); g.ellipse(x * T + d, (t.y - .28) * T, 4.5, 14, d * .03, 0, 7); g.fill(); g.stroke(); }); }
      Lumi.draw(g, f.look, x * T, (t.y + .92 - up) * T, 56, { flip: t.x % 2 === 0, tilt: f.eyes === "closed" ? Math.sin(now / 900) * .06 : 0, squash: 1 + (calm ? 0 : Math.sin(now / 620 + t.x) * .018), eyes: f.eyes, alpha: f.ghost ? .6 : 1, glow: .5 });
      tag(f.name, t.x + .5, t.y - (f.ears ? .7 : .5) - up, "#ffdc83");
    }
    function thing(t, now) {
      if (FOLK[t.kind === "lost" ? t.mood : t.kind]) { guest(t, now); return; }
      if (t.kind === "moth") { const m = live.get("t" + t.id) || t, y = m.y + .5 + (calm ? 0 : Math.sin(now / 210) * .16); shadow(m.x + .5, t.y + .85, .2); halo(m.x + .5, y, 1.5, "#ffdc83", .5); put("moth", THINGS.moth.art, THINGS.moth.box, m.x + .5, y + .2, THINGS.moth.wide * (calm ? 1 : .82 + Math.abs(Math.sin(now / 70)) * .18)); return; }
      const s = THINGS[t.kind]; if (!s) return; if (SIGNS[t.kind]) tag(SIGNS[t.kind], t.x + .5, t.y - (t.kind === "chest" ? .15 : .45), "#ffdc83"); const flat = t.kind === "stairs" || t.kind === "start", bob = t.kind === "key" && !calm ? Math.sin(now / 380) * .07 : 0;
      if (t.kind === "door") { put("door", s.art, s.box, t.x + .5, t.y + 1, 1); return; }
      if (t.kind === "chest" && !calm && now % 3400 < 260) { put("chest", s.art, s.box, t.x + .5, t.y + .86 - Math.sin(now % 260 / 260 * Math.PI) * .06, s.wide * 1.03); return; } // did it just breathe?
      if (!flat && t.kind !== "trap") shadow(t.x + .5, t.y + .82, s.wide * .42);
      if (t.kind === "spring") halo(t.x + .5, t.y + .4, 1.4, "#70ebea", .3);
      if (t.kind === "key" || t.kind === "vault" || flat) halo(t.x + .5, t.y + .5, 1.3, { key: "#ffdc83", vault: "#c9a8ff", stairs: "#ff9d6b", start: "#8be9a8" }[t.kind], .28 + (calm ? 0 : Math.sin(now / 500) * .06));
      put(t.kind, s.art, s.box, t.x + .5, t.y + (flat ? 1.05 : .9) + bob, s.wide);
    }
    function creature(f, now) {
      const at = live.get("foe"), y = at.y + .92, hop = calm ? 0 : Math.abs(Math.sin(now / 330)) * .08; shadow(at.x + .5, y, .42); halo(at.x + .5, at.y + .4, 1.4, "#ff3a6a", f.fighting ? .35 : .18);
      put("foe " + f.body + f.colour, function () { return foeArt(f.body, f.colour); }, [0, 0, 200, 200], at.x + .5, y + .1 - hop, 1.35);
      tag((f.fighting ? "⚔ " : "") + f.name, at.x + .5, at.y - .45, "#ff9aaa");
    }
    function lumi(o, mine, now) {
      const at = live.get("l" + o.id), run = at.moving, wave = calm ? 0 : Math.sin((at.walked || 0) * Math.PI * 1.6), rest = calm || run ? 0 : Math.sin(now / 620 + o.id) * .018;
      shadow(at.x + .5, at.y + .9, .36); if (mine) halo(at.x + .5, at.y + .5, 1.5, Lumi.palette(o.look).glow, .3);
      Lumi.draw(g, o.look, (at.x + .5) * T, (at.y + .92) * T - Math.abs(wave) * 7 * run, 60, { flip: Boolean(at.flip), tilt: wave * .07 * run, squash: 1 + rest, eyes: o.away ? "closed" : "open", alpha: o.away ? .55 : 1, glow: mine ? 1 : .5 });
      if (o.busy || o.away) tag(o.away ? "z z z" : "…", at.x + 1.05, at.y - .35, "#f0deff");
      if (!mine) tag(o.name, at.x + .5, at.y - .5, "#bff7ff");
    }

    function frame(now) {
      const dt = Math.min(.1, (now - before) / 1000 || 0), ratio = Math.min(2, root.devicePixelRatio || 1), W = canvas.clientWidth, H = canvas.clientHeight; before = now;
      if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) { canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); }
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#07020d"; g.fillRect(0, 0, canvas.width, canvas.height);
      if (!floor || !scene || floor.no !== scene.no) return;                                              // the two belong together
      if (stale || painted !== fresh) { up = ground(floor, base); painted = fresh; stale = false; }
      const want = new Set(); scene.folk.forEach(function (o) { const k = "l" + o.id; want.add(k); if (!live.has(k)) live.set(k, { x: o.x, y: o.y, moving: 0 }); glide(live.get(k), o, dt); });
      if (scene.foe) { want.add("foe"); if (!live.has("foe")) live.set("foe", { x: scene.foe.x, y: scene.foe.y, moving: 0 }); glide(live.get("foe"), scene.foe, dt); }
      scene.things.forEach(function (t) { if (t.kind !== "moth") return; const k = "t" + t.id; want.add(k); if (!live.has(k)) live.set(k, { x: t.x, y: t.y, moving: 0 }); const m = live.get(k); m.x += (t.x - m.x) * Math.min(1, dt * 3); m.y += (t.y - m.y) * Math.min(1, dt * 3); }); // it flutters slowly
      live.forEach(function (_, k) { if (!want.has(k)) live.delete(k); });
      const me = live.get("l" + scene.me); if (!me) return;
      const inn = floor.land === "tavern", tile = Math.max(36, Math.min(84, Math.min(W / 13, H / 12))); zoom = tile / T;
      const ww = W / tile, hh = H / tile, top = inn ? -5 : -1, fit = function (at, size, from, to) { return to - from <= size ? (from + to - size) / 2 : Math.max(from, Math.min(to - size, at - size / 2)); };  // never past the edge of the place
      const to = { x: fit(me.x + .5, ww, 0, floor.w), y: fit(me.y + .5 - (inn ? .8 : 0), hh, top, floor.h + (inn ? 1 : 0)) };                    // (the tavern: a strip below its doors, for the buttons)
      if (!cam || Math.hypot(to.x - cam.x, to.y - cam.y) > 9) cam = { x: to.x, y: to.y }; else { const k = 1 - Math.pow(.0009, dt); cam.x += (to.x - cam.x) * k; cam.y += (to.y - cam.y) * k; }
      view = { x: cam.x, y: cam.y }; g.setTransform(ratio * zoom, 0, 0, ratio * zoom, -cam.x * tile * ratio, -cam.y * tile * ratio);
      if (inn) { g.fillStyle = TAVERN.wall; g.fillRect(0, floor.h * T - 1, floor.w * T, 3 * T); }
      g.drawImage(base, 0, -up * T);

      const all = []; const add = function (y, draw) { all.push([y, draw]); };                               // from the back to the front
      if (inn) {
        FURNITURE.forEach(function (f, i) { add(i / 100 + (f.y < 1 ? -9 : f.y - 1.2), function () { put("inn " + f.name, f.art, f.box, f.x, f.y, f.box[2] * f.size / T); }); });
        floor.rows.forEach(function (row, y) { for (let x = 0; x < row.length; x++) if (row.substr(x - 1, 3) === "oTo") add(y + .1, function () { put("inn table", TABLE.art, TABLE.box, x + .75, y + 1.05, TABLE.box[2] * TABLE.size / T); }); });
      }
      scene.things.forEach(function (t) { add(t.kind === "stairs" || t.kind === "start" || t.kind === "trap" ? -5 : t.y, function () { thing(t, now); }); });
      if (scene.foe) add(live.get("foe").y, function () { creature(scene.foe, now); });
      scene.folk.forEach(function (o) { add(live.get("l" + o.id).y + (o.id === scene.me ? .02 : 0), function () { lumi(o, o.id === scene.me, now); }); });
      all.sort(function (a, b) { return a[0] - b[0]; }).forEach(function (a) { a[1](); });
      if (inn) { const flicker = calm ? 0 : Math.sin(now / 90) * .03 + Math.sin(now / 237) * .04; halo(19.5, 2.4, 6, "#ff9a4a", .32 + flicker); [7.6, 24, 31].forEach(function (x) { halo(x, -1.6, 3.4, "#ffcf7a", .28); }); halo(17, 8.4, 3, "#ff8ecb", .2); halo(22, 8.4, 3, "#70ebea", .2); }

      g.setTransform(ratio, 0, 0, ratio, 0, 0); const cx = (me.x + .5 - cam.x) * tile, cy = (me.y + .5 - cam.y) * tile, far = Math.max(W, H) * .75, dark = g.createRadialGradient(cx, cy, tile * 2.4, cx, cy, far); // it is dark away from her
      dark.addColorStop(0, "rgba(7,2,18,0)"); dark.addColorStop(.55, inn ? "rgba(10,4,16,.18)" : "rgba(7,2,18,.5)"); dark.addColorStop(1, inn ? "rgba(10,4,16,.45)" : "rgba(7,2,18,.88)"); g.fillStyle = dark; g.fillRect(0, 0, W, H);
    }

    return {
      floor: function (e) { if (!floor || floor.no !== e.no) { live.clear(); cam = null; } floor = e; stale = true; },
      scene: function (e) { scene = e; }, frame: frame,
      tileAt: function (px, py) { return { x: Math.floor(px / (T * zoom) + view.x), y: Math.floor(py / (T * zoom) + view.y) }; },                                     // which tile was clicked
      where: function () { const m = scene && live.get("l" + scene.me); return m ? { x: m.x, y: m.y, moving: m.moving } : null; },                                    // for the tests: where she is drawn right now
    };
  }
  root.DungeonWorldPaint = { painter: painter, open: open, block: block, foe: foeArt };
})(window);
