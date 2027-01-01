'use strict';

/**
 * Lumi Dungeons: the shared world of the BBS (src/lumi/mud) with real graphics, at /lumipet/lumi-dungeons.
 * The first Lumi Dungeons is Dungeon Classic (views/lumi-pet.js). LUMI_DUNGEON_WEB=0 (read at the start) switches
 * this one off; the address then leads to Classic. Its door: routes/mud.js.
 */

const SCRIPTS = ['lumi-pet/closet.js', 'arcade/lumi-sprite.js', 'lumi-pet/enemies.js', 'lumi-pet/dungeon-art.js', 'lumi-pet/tavern-art.js', 'lumi-pet/thumbs.js', 'dungeon-world/paint.js', 'dungeon-world/game.js']; // the art first; thumbs.js only says where a thumb points

function body(h) {
  return `<canvas id="dw-field" role="img" aria-label="The dungeon from above, with your Lumi in the middle"></canvas>
<header class="dw-hud">
  <p><strong id="dw-place">Lumi-Dungeons</strong> <span id="dw-level"></span></p>
  <div class="dw-bar dw-hp" id="dw-hp" aria-label="Health"><span></span></div>
  <div class="dw-bar dw-mp" id="dw-mp" aria-label="Magic"><span></span></div>
  <p class="dw-small"><span id="dw-coins"></span> <span id="dw-potions"></span></p>
  <p class="dw-small" id="dw-bag" hidden></p>
</header>
<nav class="dw-doors" id="dw-doors" aria-label="Other places" hidden><a id="dw-city" href="${h.esc(h.base)}/lumi-town?at=tavern">🏙 Out to Lumi City</a><a href="${h.esc(h.base)}/dungeon-classic">Dungeon Classic</a></nav>
<svg class="dw-little" id="dw-little" viewBox="560 38 87 72" aria-hidden="true" hidden></svg>
<section class="dw-fight" id="dw-fight" aria-label="The fight" hidden>
  <svg id="dw-backdrop" viewBox="0 50 1000 440" preserveAspectRatio="xMidYMax slice" aria-hidden="true"></svg>
  <div class="dw-side" id="dw-lumis"></div><div class="dw-side" id="dw-foes"></div>
  <p class="dw-turn" id="dw-turn" role="status"></p>
</section>
<svg class="dw-board" id="dw-board" viewBox="336 92 328 324" role="img" aria-label="A locked door" hidden></svg>
<section class="dw-window" id="dw-window" aria-label="Menu" hidden>
  <h2 id="dw-title"></h2><div class="dw-items" id="dw-items"></div><p id="dw-about"></p>
</section>
<section class="dw-window dw-book" id="dw-book" aria-label="Lumi book" hidden><div id="dw-page"></div></section>
<div class="dw-log" id="dw-log" role="log" aria-live="polite" title="Click: more or less of the story"></div>
<form class="dw-chat" id="dw-chat" hidden><label for="dw-text" id="dw-to">say</label><input id="dw-text" maxlength="200" autocomplete="off" placeholder="Enter sends it, Esc doesn't"></form>
<nav class="dw-tools" aria-label="Buttons">
  <button type="button" data-send="use">Use</button><button type="button" data-send="esc">Menu / back</button><button type="button" data-send="book">Lumi book</button><button type="button" data-send="talk">Talk</button>
</nav>
<div class="dw-pad" aria-label="Walk"><button type="button" data-way="n" aria-label="Up">▲</button><button type="button" data-way="w" aria-label="Left">◀</button><button type="button" data-way="e" aria-label="Right">▶</button><button type="button" data-way="s" aria-label="Down">▼</button></div>
<p class="dw-keys" id="dw-keys"></p>
<div class="dw-veil" id="dw-veil"><p id="dw-veil-words">Down the stairs to the dungeon …</p><button type="button" class="gm-primary" id="dw-back" hidden>Come back in</button><a href="${h.esc(h.base)}/lumi-town?at=tavern">To Lumi City</a><a href="${h.esc(h.base)}/dungeon-classic">Dungeon Classic</a></div>`;
}

/** Register the page, or send its address to Dungeon Classic while it is switched off. */
function register(pages) {
  const on = String(process.env.LUMI_DUNGEON_WEB || '1') !== '0';                  // the same switch as its door in routes/mud.js
  if (!on) { for (const old of ['lumi-dungeons', 'dungeons']) pages.addAlias(old, 'dungeon-classic'); return; }       // off: the first Lumi Dungeons takes over
  pages.registerPage({
    slug: 'lumi-dungeons', title: 'Lumi Dungeons', kit: 'dungeon-world', aliases: ['dungeons', 'dungeon-world'], // short names
    css: ['common.css', 'dungeon-world/game.css'], scripts: SCRIPTS, icon: 'icons/lumi-dungeons.svg', touchIcon: 'icons/lumi-dungeons-180.png', body,
  });
}

module.exports = { register };
