// Lumi City's touch controls (public/lumi/lumi-pet/thumbs.js): where a thumb on the D-pad points, that gamepad.js reads it like a real pad, and the
// pages that carry it. How it looks and feels in a browser: scripts/look/city-thumbs.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), { way } = require("../../public/lumi/lumi-pet/thumbs.js"), MPad = require("../../public/lumi/gamepad.js"), { APPS } = require("../../src/lumi/views/lumi-pet.js");

test("a thumb on the D-pad: eight ways for walking, four in a list, nothing in the middle", () => {
  const at = (deg, four, far = 60) => { const r = (deg * Math.PI) / 180, w = way(Math.cos(r) * far, Math.sin(r) * far, 75, four); return [w.x + 0, w.y + 0]; };
  assert.deepEqual([0, 45, 90, 135, 180, 225, 270, 315].map((d) => at(d)), [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]);
  assert.deepEqual([at(20), at(25)], [[1, 0], [1, 1]]);                   // eight equal slices: the border is at 22.5 degrees
  for (let d = 0; d < 360; d += 7) { const [x, y] = at(d, true); assert.equal(Math.abs(x) + Math.abs(y), 1, `${d}: one way only`); } // a slanted press never counts twice
  assert.deepEqual([at(30, false, 10), at(30, true, 10)], [[0, 0], [0, 0]]); assert.deepEqual(way(NaN, 3, 75), { x: 0, y: 0 });
});

test("the gamepad reader takes it: a press, held walking, repeats, and letting go", () => {
  const pad = { index: "thumbs", connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }, did = [], held = [];
  const r = MPad.create(() => [pad], (a, who, meta) => did.push([a, Boolean(meta && meta.held)]), (who, x, y) => held.push([who, x, y]));
  pad.buttons[15].pressed = true; r.poll(0); pad.buttons[15].pressed = false; r.poll(1); assert.deepEqual(did, [["right", true]]); assert.deepEqual(held, [["pad:thumbs", 1, 0], ["pad:thumbs", 0, 0]]);
  pad.buttons[0].pressed = true; r.poll(2); r.poll(5000); pad.buttons[0].pressed = false; r.poll(5001); assert.deepEqual(did.slice(1), [["enter", false]]); // A never repeats: nothing is bought twice
});

test("the city and her flat have it, after the gamepad; the others don't", () => {
  for (const app of APPS) assert.deepEqual(app.extras, ["lumi-town", "lumi-pet"].includes(app.slug) ? ["gamepad.js", "lumi-pet/thumbs.js"] : [], app.slug);
});
// Completes the touch controls' tests.
