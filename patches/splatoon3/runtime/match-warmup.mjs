// Caches a match otherwise fills at their first use, in the middle of play.
// Each is a pure function of the stage or the motion bank and is kept for the
// whole match, so building it while loading changes when, never what.
import { ensureSplatIndex } from '../../local-quality/ink-core-perf-runtime.mjs';
import { getNavTopologyCache } from './ranked/nav-reachability.mjs';

/** Gait landmarks of the walk, run and idle clips this character's weapon selects. */
export async function prepareMotionProfiles(character) {
  const motion = character?.sourceMotion, bank = motion?.bank;
  // Rollers keep the native rig and never sample these clips.
  if (motion?.status !== 'ready' || !bank || character.weaponKind === 'roller') return 0;
  // Source motion stays out of the boot graph; a ready controller has already loaded both modules.
  const [{ locomotionProfile }, { SOURCE_WEAPONS }] = await Promise.all([
    import('../../../src/game/motion/locomotion-profile.js'), import('../../../src/game/motion/source-controller.js')]);
  if (motion.bank !== bank) return 0;
  const family = character.weaponSourceBody || SOURCE_WEAPONS[character.weaponKind] || 'Nrml', names = new Set();
  for (const shooting of [false, true]) {
    for (const run of [false, true]) for (const clip of motion.directionClips(family, shooting, run)) names.add(clip.name);
    names.add(motion.choose([`Wait${shooting ? 'Shoot' : 'Hold'}_${family}`, `WaitHold_${family}`, 'WaitHold_Nrml', 'Wait']));
  }
  for (const name of names) locomotionProfile(bank, name);
  return names.size;
}

/** Presentation side, once per character while its materials compile. */
export async function prepareMatchCaches(THREE, actor, G) {
  // Play still builds whatever is missing here.
  try {
    prepareBotCaches(G);
    // bomb-models reaches the special presentation, which imports this file: keep it out of the static graph.
    (await import('./bomb-models.mjs')).prepareBombModel(THREE, actor.weapon?.sub);
    await prepareMotionProfiles(actor.character);
  }
  catch (error) { console.warn('[INKWAVE] match caches', error); }
}

/** Route components and the paint lookups shared by every bot. Ranked modes can still replace their graph. */
export function prepareBotCaches(G) {
  if (G.match?.ranked || !G.actors?.some(a => a.bot)) return false;
  if (G.nav?.validIds?.length) getNavTopologyCache(G.nav);
  ensureSplatIndex(G.paint);
  const at = G.level?.spawnPads?.[0];
  if (at) G.paint?.regionStats?.(at.x, at.y, at.z, 1, 0);
  return true;
}
