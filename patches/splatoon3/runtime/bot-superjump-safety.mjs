// Safe respawn SuperJump candidate evaluator for bots.
// Uses only legally observable ally, friendly-perception, and local paint state
// (zero hidden enemy truth, zero Math.random(), zero per-call heap allocations).

const _jumpPaintScratch = { own: 0, enemy: 0, empty: 1, n: 0 };

/**
 * Evaluates a single teammate candidate for a bot's respawn SuperJump.
 * Returns a finite safety-weighted effective distance to `enemyPad`, or `Infinity` to reject.
 */
export function scoreSafeRespawnJumpAlly(a, o, targetPos, enemyPad, knownEnemies, G) {
  if (!a || !o || !targetPos || !enemyPad) return Infinity;
  if (Number.isFinite(o.hp) && o.hp < 65) return Infinity;
  if (o.lastDamage !== undefined && Number.isFinite(o.lastDamage) && o.lastDamage < 2.2) return Infinity;
  if (o.bot) {
    if (o.bot.mode === 'retreat') return Infinity;
    if ((o.bot.mode === 'fight' || o.bot.target) && (o.bot.seeTimer || 0) > 0) return Infinity;
  }
  // When the teammate is already mid-SuperJump, groundTeam reflects their launch pad, not `targetPos`.
  if (!o.superJumpState && o.groundTeam === 2) return Infinity;

  let enemyInk = 0;
  if (typeof G?.paint?.regionStats === 'function') {
    const st = G.paint.regionStats(targetPos.x, targetPos.y, targetPos.z, 3.0, a.team, _jumpPaintScratch);
    if (st && st.n > 0) {
      const en = Number.isFinite(st.enemy) ? st.enemy : 0;
      const own = Number.isFinite(st.own) ? st.own : 0;
      if (en > 0.35 || (en > 0.20 && own < 0.20)) return Infinity;
      enemyInk = en;
    }
  }

  let penalty = 0;
  if (Number.isFinite(o.hp) && o.hp < 85) penalty += 8;
  if (o.lastDamage !== undefined && Number.isFinite(o.lastDamage) && o.lastDamage < 3.5) penalty += 6;
  if (enemyInk > 0.10) penalty += 12 * enemyInk;

  if (Array.isArray(knownEnemies) && knownEnemies.length > 0) {
    for (let i = 0; i < knownEnemies.length; i++) {
      const e = knownEnemies[i];
      if (!e) continue;
      const dx = targetPos.x - e.x;
      const dz = targetPos.z - e.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 16 * 16) {
        penalty += 10;
        break;
      }
    }
  }

  return targetPos.distanceTo(enemyPad) + penalty;
}
