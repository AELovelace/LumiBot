'use strict';

/**
 * Sad Girl Streets in Lumi City (SLB-17).
 *   GET  /api/lumi-pet/streets   her debt, coat, goods, job, and what the spot she stands at offers (streets.view)
 *   GET  /api/lumi-pet/cities    the five small cities' maps and colours (Lumi City's own comes with GET city)
 *   POST /api/lumi-pet/streets   one thing done there (streets.act): {action, good?, n?, how?, to?}
 * Where she stands: POST /api/lumi-pet/town (routes/town.js) tells streets.here(). The police walk on the town's stream.
 */

const { tx } = require('../db');
const tuning = require('../tuning');
const streets = require('../city/streets');
const { KIT } = require('../dungeon/lumibattle');                                   // the fight items
const cities = require('../city/cities');
const lumitown = require('../town/lumitown');
const { form } = require('../town/forms');

tuning.define(streets.GAME, { label: 'Sad Girl Streets (Lumi City)', priceKeys: { fare: null, goods: null, debt: null, coat: null, bribe: null, fine: null }, payoutKeys: { sale: null } }); // exact SGC; its limits are in streets.json
tuning.define('jobs', { label: 'Lumi City jobs', payoutKeys: { delivery: null, shift: null, salary: null }, defaults: { dailyCap: streets.RULES.job.day } }); // honest work: no daily limit (Doll, 2026-12-31), unless an admin sets one

const FORM = {
  action: { type: 'str', choices: streets.ACTS },                                   // what
  good: { type: 'str', choices: streets.GOODS.map((g) => g.id), nullable: true, default: null }, // which goods
  n: { type: 'int', min: 1, max: 100_000_000, nullable: true, default: null },          // how many, or how many coins
  how: { type: 'str', choices: ['bribe', 'drop', 'run', 'move0', 'move1', 'move2', 'move3', 'defend', 'potion', ...Object.keys(KIT)], nullable: true, default: null }, // the answer to an officer: a turn of the fight, or a way out of it
  to: { type: 'str', choices: cities.IDS, nullable: true, default: null },          // a train's city
};

/** Add the routes (index.js calls this once). */
function register(router) {
  router.get('/api/lumi-pet/streets', (ctx) => tx(() => streets.view(ctx.user.id)), { money: true }); // (makes her row the first time)
  router.get('/api/lumi-pet/cities', () => ({ cities: cities.SMALL }));             // never changes while the bot runs
  router.post('/api/lumi-pet/streets', (ctx) => {
    const body = form(ctx.body, FORM);
    if (body.action === 'face' && !body.how) body.how = 'run';                      // no answer is an answer
    const done = tx(() => streets.act(ctx.user.id, body.action, { good: body.good, n: body.n, how: body.how, to: body.to, username: ctx.user.name }));
    if (body.action === 'house') { lumitown.cityNews(); lumitown.forgetLook(ctx.user.id); } // a new house: every page fetches the city again
    return done;
  }, { money: true });                                                              // one money action at a time
}

module.exports = { register, FORM };
