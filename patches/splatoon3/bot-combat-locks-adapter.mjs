// Shared import of the late-stage override locks (runtime/bot-combat-locks.mjs)
// for the bots.js adapters that read or set them. Each adapter calls this, so
// the import is added once whichever of them runs first.
export const BOT_COMBAT_LOCKS_IMPORT =
  "import { LOCK_NO_AUTO_SQUID, LOCK_NO_HIT_HOP, LOCK_NO_MOVE_SMOOTHING, hasCombatLock, setCombatLock } from '../../patches/splatoon3/runtime/bot-combat-locks.mjs';\n";

export function withBotCombatLocksImport(code) {
  return code.includes(BOT_COMBAT_LOCKS_IMPORT) ? code : BOT_COMBAT_LOCKS_IMPORT + code;
}
