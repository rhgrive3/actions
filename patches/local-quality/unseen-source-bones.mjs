// The match Worker poses eight kids only to know where their weapons, feet and
// bodies are. Source hair, face, neck-nape, ears and the finger joints no weapon
// measurement reads are drawn by nobody there, but were sampled, blended and
// chained on every pose. Take those joints out of the Worker's copy of the bank.
//
// Every joint of a bank is computed from its own tracks and its parents only,
// and no kept joint may hang from a dropped one: the kept joints therefore get
// exactly the numbers of the complete bank (unseen-source-bones.test.mjs).
const STRIDE = 10, CURVE = 10;
// fingerB1 stays: HumanRetarget measures the hand's rest direction with it.
const UNSEEN = /^(?:Hair\d.*|ear_[LR]|eye_sqd_[LR]|eyebrow\d*|mouth\d*|nape\d+|fingerA[12]_[LR]|fingerB2_[LR]|thumb_[LR])$/;

/** Joints of `bones` whose name is unseen and whose whole subtree is, too. */
export function unseenBones(bones) {
  const drop = bones.map((bone) => UNSEEN.test(bone.name));
  for (let i = 0; i < bones.length; i++) if (!drop[i]) for (let p = bones[i].parent; p >= 0; p = bones[p].parent) drop[p] = false;
  return drop;
}

/** @returns {{meta: object, data: ArrayBuffer}} a verified bank without its unseen joints */
export function withoutUnseenBones(meta, buffer) {
  const drop = unseenBones(meta.bones);
  if (!drop.includes(true)) return { meta, data: buffer };
  const to = new Int32Array(meta.bones.length).fill(-1), bones = [];
  meta.bones.forEach((bone, i) => {
    if (!drop[i]) to[i] = bones.push(bone) - 1;
  });
  // Keys stay where they are. Base poses and curve headers get their own compact
  // tables behind them, so no two clips can disturb a table they share.
  const source = new Float32Array(buffer), tables = [];
  let at = source.length;
  const clips = meta.clips.map((clip) => {
    const base = new Float32Array(bones.length * STRIDE), curves = [];
    meta.bones.forEach((_, i) => {
      if (!drop[i]) base.set(source.subarray(clip.base + i * STRIDE, clip.base + (i + 1) * STRIDE), to[i] * STRIDE);
    });
    for (let i = 0; i < clip.curveCount; i++) {
      const o = clip.curves + i * CURVE, track = source[o];
      if (track < 0) continue; // unbound in the complete bank as well
      const bone = Math.floor(track / STRIDE);
      if (drop[bone]) continue;
      const row = source.slice(o, o + CURVE);
      row[0] = to[bone] * STRIDE + (track % STRIDE);
      curves.push(row);
    }
    const out = { ...clip, base: at, curves: at + base.length, curveCount: curves.length,
      boneFlags: clip.boneFlags.filter((_, i) => !drop[i]) };
    tables.push(base, ...curves);
    at += base.length + curves.length * CURVE;
    return out;
  });
  const data = new Float32Array(at);
  data.set(source);
  let offset = source.length;
  for (const table of tables) {
    data.set(table, offset);
    offset += table.length;
  }
  return {
    meta: { ...meta, byteLength: data.byteLength, clips,
      bones: bones.map((bone) => ({ ...bone, index: to[bone.index], parent: bone.parent < 0 ? bone.parent : to[bone.parent] })) },
    data: data.buffer,
  };
}
