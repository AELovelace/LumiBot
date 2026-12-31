'use strict';

/**
 * An officer has her by the coat: a real fight, with Lumi's own skills (Doll, 2026-12-31, SLB-17).
 *
 * It is a co-op fight of one (dungeon/lumibattle.js team*): her level, stats, moves, MP, mods, glow and fight items against
 * one officer. The officer is of her own level, and tougher the more she carries. Each city's police has its own element,
 * so the right move counts. streets.js decides what winning and losing means for her goods; here it is only the battle, and what
 * stays with her Lumi afterwards: bruises, EXP and a win or a loss, as after any other fight. No coins: none are made here.
 *
 * The fight lives in her streets row (cop.fight). Everything here runs inside db.tx().
 */

const B = require('../dungeon/lumibattle');
const lumipet = require('../pet/lumipet');
const saves = require('../pet/save');
const { nowMs } = require('../db');
const { conflict } = require('../errors');

const { ranks, squads } = require('../data/streets.json').police;                   // how tough, and each city's element and moves

/** Change her pet and store it. */
function withPet(uid, fn) { const pet = lumipet.load(uid, nowMs(), { seen: false }); const out = fn(pet); saves.save(uid, pet); return out; }

/** The fight begins: she as she is right now, bruises and all. */
function begin(uid, officer, city, carrying) {
  return withPet(uid, (pet) => {
    const her = B.teamFighter(pet, uid, { hp: B.health(pet), mp: B.stats(pet).mp }), squad = squads[city], [weak, resist] = B._defences(squad.element);
    const tier = ranks.filter(([n]) => carrying >= n).at(-1)[1];                    // much to lose: a serious officer
    const foe = B.teamFoe({ id: 'officer', name: officer, tier, body: 'cat', colour: '#1d2f6f', element: squad.element, magic: squad.magic, weak, resist, immune: [], shape: { hp: 1, atk: 1, def: 1, res: 1, spd: 1 }, moves: squad.moves }, pet.level, pet.level, her.element);
    const fight = B.teamStart([her], [foe]); fight.log = [`${officer}: "What's in the coat, little one?"`];
    return fight;
  });
}

/** How likely she gets away, 0 to 1: a quick Lumi slips off more easily. */
function odds(fight) {
  const [her] = fight.lumis, [foe] = fight.foes;
  return Math.max(0.3, Math.min(0.9, 0.55 * B.statOf(her, 'speed') / Math.max(1, B.statOf(foe, 'speed'))));
}

/** One turn: 'move0' to 'move3', 'defend', 'potion', a fight item, or 'run'. Returns { over: null | 'victory' | 'defeat' | 'ran', said }. */
function turn(uid, fight, action, rand) {
  const rng = { random: rand, randrange: (n) => Math.floor(rand() * n) }, [her] = fight.lumis;
  if (action !== 'run') { const no = B.teamRefusal(fight, 0, action); if (no) throw conflict(no); }
  fight.log = [];                                                                   // only what this turn brings
  if (action === 'run') {
    if (rand() < odds(fight)) { fight.outcome = 'ran'; fight.log.push(`${her.name} twists free: around two corners, over a fence, gone! ✨`); }
    else { B.teamSkip(fight, rng, 'The way is blocked!'); }                         // the turn is lost, but she keeps her guard up
  } else {
    if (action in B.KIT || action === 'potion') { const no = B.itemRefusal(her, action); if (no) throw conflict(no); withPet(uid, (pet) => { if (!B.hasItem(pet, action)) throw conflict('None of those left. The Outfitters in the tavern sell them.'); B.takeItem(pet, action); }); }
    B.teamAct(fight, 0, action, rng);
  }
  return { over: fight.outcome || null, said: fight.log.join(' ') };
}

/** The fight is over, however it ended: bruises, what she practised, and EXP for a win. Returns words about it. */
function finish(uid, fight, outcome) {
  return withPet(uid, (pet) => {
    const [her] = fight.lumis;
    for (const action of fight.used[String(uid)] || []) B.remember(pet, action);    // for her Auto stats
    B.hurt(pet, Math.max(0, her.hp));                                               // bruises stay, and mend with time or a potion
    if (outcome === 'defeat') { pet.losses = (pet.losses || 0) + 1; return ''; }
    if (outcome !== 'victory') return '';
    const got = B.teamFinish(pet, fight, 0);                                        // EXP and levels; its coins are left alone: no new coins
    return `+${got.exp} EXP.${got.levels ? ` Level ${pet.level}! ✨` : ''}`;
  });
}

/** What the page and the BBS see: both fighters, the last turn, her pockets and her chance to get away. */
function view(uid, fight) {
  const pet = saves.peek(uid) || {}, show = (f) => ({ name: f.name, tier: f.tier, level: f.level, element: f.element, hp: f.hp, hpMax: f.hpMax, mp: f.mp, mpMax: f.mpMax, weak: f.weak, stages: f.stages, status: f.status });
  const kit = Object.entries(B.KIT).map(([id, k]) => ({ id, name: k.name, about: k.about, icon: k.icon, n: Number((pet.kit || {})[id]) || 0 }));
  return { player: { ...show(fight.lumis[0]), moves: fight.lumis[0].moves }, enemy: show(fight.foes[0]), log: fight.log, run: Math.round(odds(fight) * 100), // (named like a dungeon fight: battle-ui.js draws both)
    items: [{ id: 'potion', name: 'Potion', about: 'Half her health back', icon: '🧪', n: Number(pet.potions) || 0 }, ...kit].filter((i) => i.n > 0) };
}

module.exports = { begin, turn, finish, view, odds };
