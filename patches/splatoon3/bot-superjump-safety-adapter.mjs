// Respawn SuperJump safety adapter for src/game/bots.js.
// Applied after adaptSuperJumpChain and adaptBotCoverCombat; preserves all
// upstream and #412 chain-jump anchors while filtering unsafe frontline jumps.

const IMPORT = "import { scoreSafeRespawnJumpAlly } from '../../patches/splatoon3/runtime/bot-superjump-safety.mjs';\n";

export function adaptBotSuperJumpSafety(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot superjump safety: repeated bots.js transform');

  code = replaceOnce(
    code,
    "          if (o.bot?.mode === 'fight' && o.bot.seeTimer > 0) continue;\n" +
    "          if (o.lastDamage !== undefined && o.lastDamage < 1.5) continue;\n" +
    "          const targetPos = o.superJumpState?.to || o.pos;\n" +
    "          if (!isSafeJumpPos(targetPos)) continue;\n" +
    "          const d = targetPos.distanceTo(enemyPad);\n" +
    "          if (d < bd && targetPos.distanceTo(a.pos) > 18) { bd = d; best = o; }",
    "          const targetPos = o.superJumpState?.to || o.pos;\n" +
    "          if (!isSafeJumpPos(targetPos)) continue;\n" +
    "          if (targetPos.distanceTo(a.pos) <= 18) continue;\n" +
    "          const d = scoreSafeRespawnJumpAlly(a, o, targetPos, enemyPad, knownEnemies, G);\n" +
    "          if (d < bd) { bd = d; best = o; }",
    'bot respawn superjump safety scoring'
  );

  return IMPORT + code;
}
