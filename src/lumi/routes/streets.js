'use strict';

/**
 * Sad Girl Streets in Lumi City (SLB-17).
 *   GET  /api/lumi-pet/streets   her debt, coat, goods, job, and what the spot she stands at offers (streets.view)
 *   POST /api/lumi-pet/streets   one thing done there (streets.act): {action, good?, n?, how?}
 * Where she stands: POST /api/lumi-pet/town (routes/town.js) tells streets.here(). The police walk on the town's stream.
 */

const { tx } = require('../db');
const tuning = require('../tuning');
const streets = require('../city/streets');
const { form } = require('../town/forms');

tuning.define(streets.GAME, { label: 'Sad Girl Streets (Lumi City)', priceKeys: { goods: null, debt: null, coat: null, drop: null, bribe: null }, payoutKeys: { sale: null } }); // exact SGC; its limits are in streets.json
tuning.define('jobs', { label: 'Lumi City jobs', payoutKeys: { delivery: null }, defaults: { dailyCap: streets.RULES.job.day } }); // honest work, capped a day

const FORM = {
  action: { type: 'str', choices: streets.ACTS },                                   // what
  good: { type: 'str', choices: streets.GOODS.map((g) => g.id), nullable: true, default: null }, // which goods
  n: { type: 'int', min: 1, max: 100_000, nullable: true, default: null },          // how many, or how much for Tewi
  how: { type: 'str', choices: ['bribe', 'drop', 'run'], nullable: true, default: null }, // the answer to an officer
};

/** Add the routes (index.js calls this once). */
function register(router) {
  router.get('/api/lumi-pet/streets', (ctx) => tx(() => streets.view(ctx.user.id)), { money: true }); // (makes her row the first time)
  router.post('/api/lumi-pet/streets', (ctx) => {
    const body = form(ctx.body, FORM);
    if (body.action === 'face' && !body.how) body.how = 'run';                      // no answer is an answer
    return tx(() => streets.act(ctx.user.id, body.action, { good: body.good, n: body.n, how: body.how, username: ctx.user.name }));
  }, { money: true });                                                              // one money action at a time
}

module.exports = { register, FORM };
