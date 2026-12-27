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
  // A subarray of the original bank would retain every discarded track.
  // Count first, then write only live poses, headers, frames and coefficients
  // to one allocation. SourceBank stores word offsets as Float32 values.
  const source = new Float32Array(buffer);
  const width = (o) => {
    const kind = (source[o + 1] >> 4) & 7;
    return kind === 0 ? 4 : kind === 1 ? 2 : 1;
  };
  const keep = track => track >= 0 && to[Math.floor(track / STRIDE)] >= 0;
  let size = 0;
  const clips = meta.clips.map(clip => {
    const base = size, curves = base + bones.length * STRIDE;
    size = curves;
    let curveCount = 0;
    for (let i = 0; i < clip.curveCount; i++) {
      const o = clip.curves + i * CURVE;
      if (!keep(source[o])) continue;
      size += CURVE + source[o + 8] * (1 + width(o));
      curveCount++;
    }
    return { ...clip, base, curves, curveCount, boneFlags: clip.boneFlags.filter((_, i) => !drop[i]) };
  });
  if (size > 2 ** 24) return { meta, data: buffer };
  const data = new Float32Array(size);
  // Copy bit patterns, including signed zero, without creating a view per row.
  const src = new Uint32Array(buffer), dst = new Uint32Array(data.buffer);
  function copy(out, from, count) {
    for (let i = 0; i < count; i++) dst[out + i] = src[from + i];
  }
  meta.clips.forEach((clip, index) => {
    const out = clips[index];
    for (let i = 0; i < to.length; i++) {
      if (!drop[i]) copy(out.base + to[i] * STRIDE, clip.base + i * STRIDE, STRIDE);
    }
    let row = out.curves, at = row + out.curveCount * CURVE;
    for (let i = 0; i < clip.curveCount; i++) {
      const o = clip.curves + i * CURVE, track = source[o];
      if (!keep(track)) continue;
      const count = source[o + 8], keys = count * width(o);
      copy(row, o, CURVE);
      data[row] = to[Math.floor(track / STRIDE)] * STRIDE + (track % STRIDE);
      data[row + 7] = at;
      copy(at, source[o + 7], count);
      at += count;
      data[row + 9] = at;
      copy(at, source[o + 9], keys);
      at += keys;
      row += CURVE;
    }
  });
  return {
    meta: { ...meta, byteLength: data.byteLength, clips,
      bones: bones.map((bone) => ({ ...bone, index: to[bone.index], parent: bone.parent < 0 ? bone.parent : to[bone.parent] })) },
    data: data.buffer,
  };
}
