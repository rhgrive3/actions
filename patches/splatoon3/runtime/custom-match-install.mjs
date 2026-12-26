// Custom offline matches (owner request 2026-11-05): Bot roster per slot,
// match-wide rule multipliers ("Mutators") and the Boss Battle squad size.
// INKWAVE features; Splatoon 3 has no equivalent offline mode, so nothing here
// is a retail rule. Online rooms, the Practice Range, the title demo and
// replays never read these settings: they apply to offline matches only.
//
// Fairness: Mutators are applied by the gear owner's finalizer to EVERY actor
// of the match (player and Bots alike) and by one damage wrapper for every
// attacker, so no side gets a different rule.
// Shared setup owner for both main-thread and dedicated simulation realms.
import { G } from '../../../src/core/ctx.js';
import { WEAPONS } from '../../../src/config.js';
import { addGearFinalizer } from './gear.mjs';
import { NEUTRAL_MUTATORS, normalizeCustomMatch, readCustomMatch, mutatorsActive, customMatchApplies, applyRoster, activeMutators,
  setActiveMutators, applyMutatorsToActor, setCustomMatchWeapons } from './custom-match-rules.mjs';

const workerRules = new WeakMap();
// Match.setup already read and normalized these settings. Do not reread storage
// when the Worker boots, after the page has constructed its actors.
export function workerCustomRules(match) {
  return workerRules.get(match);
}
export function installCustomMatch({ Match, Projectiles }, readRules = () => readCustomMatch()) {
  if (installCustomMatch.done) return;
  installCustomMatch.done = true;
  setCustomMatchWeapons(WEAPONS);
  addGearFinalizer((a, info) => { if (activeMutators() !== NEUTRAL_MUTATORS) applyMutatorsToActor(a, info); });
  const setup = Match.prototype.setup;
  Match.prototype.setup = function (...args) {
    const applies = customMatchApplies(this, G);
    const cfg = applies ? normalizeCustomMatch(readRules(this)) : null;
    if (cfg) workerRules.set(this, { allies: cfg.allies, enemies: cfg.enemies, mutators: cfg.mutators });
    else workerRules.delete(this);
    // Gear equips run inside the native setup (Actor construction): the rule
    // must be active before it, for every actor alike.
    setActiveMutators(applies ? cfg.mutators : null);
    if (applies && this.mode === 'boss' && this.bossCfg && cfg.bossSquad !== this.bossCfg.squad)
      this.bossCfg = Object.freeze({ ...this.bossCfg, squad: cfg.bossSquad });
    const result = setup.apply(this, args);
    this.s3Custom = applies ? { roster: applyRoster(this, cfg), mutators: { ...activeMutators() }, bossSquad: this.mode === 'boss' ? this.bossCfg?.squad : null } : null;
    if (applies && mutatorsActive(cfg.mutators)) for (const a of this.actors) a.s3RefreshGear?.();
    return result;
  };
  // One damage rule for every attacker. An own instance property, replaced on
  // each setup, so no prototype wrapper order matters.
  const P = Projectiles.prototype;
  const prevSetupProjectiles = Match.prototype.setup;
  Match.prototype.setup = function (...args) {
    const result = prevSetupProjectiles.apply(this, args);
    const projectiles = G.projectiles;
    if (projectiles && Object.hasOwn(projectiles, 'applyHit') && projectiles.applyHit.s3Mutator) delete projectiles.applyHit;
    const k = this.s3Custom?.mutators?.damage ?? 1;
    if (projectiles && k !== 1) {
      const wrapped = function (attacker, victim, amount, ...rest) {
        return P.applyHit.call(this, attacker, victim, Number.isFinite(amount) ? amount * k : amount, ...rest);
      };
      wrapped.s3Mutator = k;
      projectiles.applyHit = wrapped;
    }
    const boss = this.boss || (this.mode === 'boss' ? G.boss : null);
    if (boss) applyBossDamageMutator(boss, k);
    if (G.boss && G.boss !== boss) applyBossDamageMutator(G.boss, 1);
    return result;
  };
}

function unwrapMutator(obj, prop) {
  if (!obj || !Object.hasOwn(obj, prop) || !obj[prop]?.s3Mutator) return;
  if (obj[prop].s3Base && obj[prop].s3Base !== Object.getPrototypeOf(obj)?.[prop]) obj[prop] = obj[prop].s3Base;
  else delete obj[prop];
}
function wrapDamageArg(obj, prop, argIndex, k) {
  if (!obj) return;
  unwrapMutator(obj, prop);
  const base = obj[prop];
  if (k === 1 || typeof base !== 'function') return;
  const wrapped = function (...args) {
    if (Number.isFinite(args[argIndex])) args[argIndex] *= k;
    return base.apply(this, args);
  };
  wrapped.s3Mutator = k;
  wrapped.s3Base = base;
  obj[prop] = wrapped;
}
/** Apply (or restore when k === 1) the Custom Match damage multiplier to Boss incoming and outgoing damage paths. */
export function applyBossDamageMutator(boss, k = 1) {
  if (!boss) return;
  const scale = Number.isFinite(k) && k > 0 ? k : 1;
  wrapDamageArg(boss, 'applyDamage', 1, scale);
  wrapDamageArg(boss, '_hitCrab', 2, scale);
  wrapDamageArg(boss.hz, '_damage', 1, scale);
}
