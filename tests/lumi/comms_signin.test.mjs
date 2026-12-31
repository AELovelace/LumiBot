// Signed in at the phone page = signed in at Lumi's games (src/lumi/commsSignin.js), and every way to cheat it.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { serve } from "./minis_http.mjs";

const KEY = "ab".repeat(32), DOLL = "444444444444444111";
Object.assign(process.env, { LUMI_COMMS_URL: "https://comms.example", LUMI_COMMS_KEY: KEY, LUMI_PUBLIC_URL: "https://club.example/lumipet" });
const s = await serve("444444444444444112"), port = s.port;
const get = (path, headers = {}) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path: "/lumipet" + path, headers }, (res) => { let body = ""; res.on("data", (c) => { body += c; }); res.on("end", () => ok({ status: res.statusCode, to: res.headers.location, set: res.headers["set-cookie"] || [], body })); }).on("error", no));
const pair = (r, name) => (r.set.find((c) => c.startsWith(name + "=")) || "").split(";")[0];
const start = async (next = "/lumipet/lumi-pet?a=1") => { const r = await get("/auth/comms/start?next=" + encodeURIComponent(next)); return { r, trip: pair(r, "lumi_trip"), s: new URL(r.to).searchParams.get("s") }; };
const give = async (sum, h = {}) => { const r = await get("/auth/comms/give?s=" + sum, { "x-sgc-key": KEY, "x-sgc-id": DOLL, "x-sgc-name": "x.doll", ...h }); return { r, c: r.to && new URL(r.to).searchParams.get("c") }; };
const failed = (r) => { assert.equal(r.status, 302); assert.match(r.to, /^\/lumipet\/login\?stay=1&next=/); assert.equal(pair(r, "lumi_sess"), ""); };

test("the whole way: a trip, a code, and she is in where she wanted to go", async () => {
  const a = await start(); assert.match(a.r.to, /^https:\/\/comms\.example\/games\/pass\?s=[0-9a-f]{64}$/); assert.match(a.r.set[0], /HttpOnly; Secure/); assert.match(a.r.set[0], /Path=\/lumipet\/auth\/comms/);
  assert.ok(!a.r.to.includes(decodeURIComponent(a.trip).split("=")[1].split(".")[0])); // the secret half never travels in an address
  const g = await give(a.s); assert.match(g.r.to, /^https:\/\/club\.example\/lumipet\/auth\/comms\/back\?c=[0-9a-f]{64}$/); assert.deepEqual(g.r.set, []);
  const b = await get("/auth/comms/back?c=" + g.c, { cookie: a.trip }); assert.equal(b.status, 302); assert.equal(b.to, "/lumipet/lumi-pet?a=1"); assert.match(b.set.join(), /lumi_trip=;.*Max-Age=0/);
  const page = await get("/lumi-pet", { cookie: pair(b, "lumi_sess") }); assert.equal(page.status, 200); assert.equal(s.env.eco.getAccount?.(DOLL)?.username ?? "x.doll", "x.doll");
  failed(await get("/auth/comms/back?c=" + g.c, { cookie: a.trip }));                 // a second time: no
});

test("somebody else's code does nothing in my browser, and is used up", async () => {
  const mine = await start(), theirs = await start(), g = await give(theirs.s); failed(await get("/auth/comms/back?c=" + g.c, { cookie: mine.trip })); failed(await get("/auth/comms/back?c=" + g.c, { cookie: theirs.trip }));
  const h = await give(mine.s); failed(await get("/auth/comms/back?c=" + h.c));       // and without the trip cookie: no
});

test("only nginx, with the key, can say who somebody is", async () => {
  const a = await start(); for (const h of [{ "x-sgc-key": "" }, { "x-sgc-key": "cd".repeat(32) }, { "x-sgc-key": KEY + "0" }]) { const g = await give(a.s, h); assert.equal(g.r.status, 404); assert.equal(g.r.to, undefined); }
  for (const id of ["", "12", "__MOMIJI_CASINO__", DOLL + "' OR 1"]) { const g = await give(a.s, { "x-sgc-id": id }); assert.equal(g.c, "no"); } assert.equal((await give("zz")).c, "no");
});

test("a code lasts one minute", async () => { const a = await start(), g = await give(a.s), real = Date.now; Date.now = () => real() + 61_000; try { failed(await get("/auth/comms/back?c=" + g.c, { cookie: a.trip })); } finally { Date.now = real; } });

test("not signed in there: the ordinary page, which keeps where she wanted to go and stays open", async () => {
  const a = await start("/lumipet/snake"), b = await get("/auth/comms/back?c=no", { cookie: a.trip }); assert.equal(b.to, "/lumipet/login?stay=1&next=%2Flumipet%2Fsnake");
  assert.doesNotMatch((await get("/login?stay=1&next=%2Flumipet%2Fsnake")).body, /data-comms/); assert.match((await get("/login?next=%2Flumipet%2Fsnake")).body, /data-comms="\/lumipet\/auth\/comms\/start\?next=%2Flumipet%2Fsnake" data-home="https:\/\/club\.example"/); assert.doesNotMatch((await get("/login")).body, /data-comms/); // after logging out she stays out
});

test("it never sends anybody to another website", async () => { for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example", "/games/"]) { const a = await start(bad), g = await give(a.s); assert.equal((await get("/auth/comms/back?c=" + g.c, { cookie: a.trip })).to, "/lumipet/"); } });

test("a player who comes in this way is never a panel admin", async () => { const a = await start(), g = await give(a.s), b = await get("/auth/comms/back?c=" + g.c, { cookie: a.trip }), W = (await import("../../src/webPanelAuth.js")).default; const token = pair(b, "lumi_sess").split("=")[1]; assert.equal(W.requireAuth({ headers: { cookie: "sgc_panel_session=" + token + "; sgc_session=" + token } }), null); assert.equal(W.requireUserAuth({ headers: { cookie: "lumi_sess=" + token } }, { cookieName: "lumi_sess" }).isPanelAdmin, false); });

test("switched off: the login page is as it was, and nobody gets a code", async () => { delete process.env.LUMI_COMMS_KEY; try { assert.doesNotMatch((await get("/login?next=/lumipet/snake")).body, /data-comms|data-both/); assert.equal((await give("a".repeat(64))).r.status, 404); assert.match((await get("/auth/comms/start?next=/lumipet/snake")).to, /^\/lumipet\/login\?stay=1/); } finally { process.env.LUMI_COMMS_KEY = KEY; } });
