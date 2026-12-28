// Three orders opaque draws by material, so eight players send skin, clothes,
// hair and head in turn and change program at almost every draw. Each change
// sends the camera, every light and the whole material again. Keep Three's
// order, then bring equal programs together inside each unbroken stretch of
// plain opaque draws. Anything whose place matters (stage surfaces with their
// own fast path, offsets, stencil, blending, unusual depth) ends a stretch and
// never moves, and nothing moves past it.
const STAGE = 'native-source-display'; // group name set by native-render.mjs
const LESS_EQUAL = 3, NORMAL_BLENDING = 1; // THREE.LessEqualDepth, THREE.NormalBlending
const INSTALLED = Symbol.for('inkwave.program-order.v1');

const plain = ({ object, material: m }) => m.isMeshStandardMaterial === true && object.isMesh === true && object.parent?.name !== STAGE &&
  m.transparent === false && m.depthTest === true && m.depthWrite === true && m.depthFunc === LESS_EQUAL && m.colorWrite === true &&
  m.blending === NORMAL_BLENDING && m.polygonOffset === false && m.stencilWrite === false && m.alphaToCoverage === false;

export function installProgramOrder(renderer) {
  if (!renderer || renderer[INSTALLED]) return renderer?.[INSTALLED] || null;
  const search = globalThis.location?.search;
  if (typeof search === 'string' && new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes('program-order')) return null;
  if (typeof renderer.render !== 'function' || typeof renderer.renderLists?.get !== 'function' || typeof renderer.properties?.get !== 'function') return null;
  const watched = new WeakSet(), programs = [], buckets = [], render = renderer.render;
  let enabled = true;

  // Programs keep the order in which the stretch first used them, and draws of
  // one program keep Three's order. A stretch holds a handful of programs, so a
  // search is as quick as a Map, whose table Safari builds anew after a clear.
  const gather = (list, from, to) => {
    if (to - from < 3) return;
    const properties = renderer.properties;
    let changes = 0, used = 0, last = null, bucket = null;
    for (let i = from; i < to; i++) {
      const program = properties.get(list[i].material).currentProgram;
      if (program !== last || bucket === null) {
        if (program !== last) { changes++; last = program; }
        let n = 0;
        while (n < used && programs[n] !== program) n++;
        if (n === used) { programs[used++] = program; buckets[n] ??= []; }
        bucket = buckets[n];
      }
      bucket.push(list[i]);
    }
    const move = changes > used;
    let at = from;
    for (let n = 0; n < used; n++) {
      bucket = buckets[n];
      if (move) for (let i = 0; i < bucket.length; i++) list[at++] = bucket[i];
      bucket.length = 0;
      programs[n] = null;
    }
  };
  const arrange = list => {
    let from = -1;
    for (let i = 0; i <= list.length; i++) {
      const item = list[i], first = from < 0 ? null : list[from];
      // Three's explicit orders stay above any grouping.
      const joins = item !== undefined && plain(item);
      if (first && (!joins || item.renderOrder !== first.renderOrder || item.groupOrder !== first.groupOrder)) {
        gather(list, from, i);
        from = -1;
      }
      if (joins && from < 0) from = i;
    }
  };
  // A restored context gets new lists; each list keeps one sort function.
  const watch = lists => {
    if (watched.has(lists)) return;
    watched.add(lists);
    const get = lists.get;
    lists.get = function (scene, depth) {
      const list = get.call(this, scene, depth);
      if (!watched.has(list)) {
        watched.add(list);
        const sort = list.sort;
        list.sort = function (opaque, transparent) {
          sort.call(this, opaque, transparent);
          if (enabled) arrange(this.opaque);
        };
      }
      return list;
    };
  };
  watch(renderer.renderLists);
  renderer.render = function (...args) {
    const lists = renderer.renderLists;
    if (lists) watch(lists);
    return render.apply(this, args);
  };
  return renderer[INSTALLED] = { setEnabled(on) { enabled = !!on; } };
}
