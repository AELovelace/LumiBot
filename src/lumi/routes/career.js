'use strict';

/**
 * Work in Lumi City (SLB-18).
 *   GET  /api/lumi-pet/career   her stats, rank, shifts left, and the jobs where she stands (career.view)
 *   POST /api/lumi-pet/career   {action: 'start', job} | {action: 'finish', id, log} | {action: 'promote' | 'chair' | 'resign' | 'salary'} (career.act)
 * The log is what she pressed in the minigame; job-rules.js plays it again, and only that decides the pay.
 */

const { tx } = require('../db');
const career = require('../city/career');
const { form, invalid } = require('../town/forms');

const FORM = {
  action: { type: 'str', choices: career.ACTS },                                    // what
  job: { type: 'str', choices: Object.keys(career.RULES.jobs), nullable: true, default: null }, // which job (start)
  id: { type: 'str', max: 32, nullable: true, default: null },                      // which shift (finish)
  log: { nullable: true, default: null },                                           // text or a list; job-rules.js run() checks every part of it
};

/** Add the routes (index.js calls this once). */
function register(router) {
  router.get('/api/lumi-pet/career', (ctx) => tx(() => career.view(ctx.user.id))); // looking costs nothing
  router.post('/api/lumi-pet/career', (ctx) => {
    const { action, ...opts } = form(ctx.body, FORM);
    if (opts.log !== null && typeof opts.log !== 'string' && !Array.isArray(opts.log)) throw invalid('log must be text or a list.');
    return tx(() => career.act(ctx.user.id, action, opts, ctx.user.name));
  }, { money: true });                                                              // one money action at a time
}

module.exports = { register, FORM };
