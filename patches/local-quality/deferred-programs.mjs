// A material first seen in the middle of a match needs a new shader program.
// Three.js starts the build and at once asks for its uniforms, which blocks the
// main thread until the driver has finished. With KHR_parallel_shader_compile
// the build runs elsewhere, so leave that one object out until it is ready.
//
// Only visible objects of the playing match's own scene are left out. Paint
// splats, shadow maps and full-screen passes are drawn from other scenes and
// must not be lost; the native stage is compiled while loading and shares state
// between draws; a character must never blink.
const STAGE = 'native-source-display'; // group name set by native-render.mjs
export const PROGRAM_WAIT_MS = 1500;   // then draw it anyway, as before

export function installDeferredPrograms(renderer, G, now = () => performance.now()) {
  if (!renderer || renderer._iwProgramPending) return renderer?._iwProgramPending ?? null;
  const since = new WeakMap(), stats = { programs: 0, draws: 0 };
  const isCharacter = object => {
    for (let o = object; o; o = o.parent) if (G.actors?.some(a => a.character?.root === o)) return true;
    return false;
  };
  const pending = (program, scene, object) => {
    if (program.isReady() || scene !== G.scene || G.match?.state !== 'playing') return false;
    if (object.parent?.name === STAGE || isCharacter(object)) return false;
    let start = since.get(program);
    if (start === undefined) { since.set(program, start = now()); stats.programs++; }
    if (now() - start > PROGRAM_WAIT_MS) return false;
    stats.draws++;
    return true;
  };
  pending.stats = stats;
  return renderer._iwProgramPending = pending;
}
