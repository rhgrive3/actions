// The scalar and Vector3 fields of a match reply as one run of doubles. As
// objects they were hundreds of short-lived arrays per reply on both sides of
// the Worker boundary. The buffer they are written to stays in the Worker; what
// crosses is a copy of the used part.
//
// A row is [text number of its name list, value...]; its handle on the wire is
// the position of that first number. A Vector3 takes three places. Whatever is
// not a number is a NaN no arithmetic produces: TAG in the high word, a code or
// a text number in the low word. Texts (name lists and string values) cross
// once per Worker. Messages arrive in order, and a gap is an error.
const TAG = 0x7ff80001, QUIET_NAN = 0x7ff80000;
const NULL = 0, FALSE = 1, TRUE = 2, UNDEFINED = 3, TEXT = 4;
const LOW = new Uint8Array(new Uint32Array([1]).buffer)[0] ? 0 : 1, HIGH = 1 - LOW;
const POSE_SIZE = 14;
const MAX_TEXTS = 4096;
const NO_SHAPE = { names: [], vectors: [], text: null, id: -1, epoch: -1 };

let live = false, num = new Float64Array(8192), words = new Uint32Array(num.buffer), used = 0;
let texts = new Map(), fresh = [], base = 0, epoch = 0, shapes = new Map();

function reserve(length) {
  if (length <= num.length) return;
  const old = num;
  num = new Float64Array(Math.max(length, old.length * 2));
  words = new Uint32Array(num.buffer);
  num.set(old.subarray(0, used));
}
function textId(text) {
  let id = texts.get(text);
  if (id === undefined) {
    texts.set(text, (id = texts.size));
    fresh.push(text);
  }
  return id;
}
function tagged(at, code) {
  words[2 * at + LOW] = code;
  words[2 * at + HIGH] = TAG;
}
function put(at, v) {
  if (v === v && typeof v === 'number') num[at] = v;
  else if (typeof v === 'number') {
    words[2 * at + LOW] = 0;
    words[2 * at + HIGH] = QUIET_NAN;
  } else tagged(at, v === null ? NULL : v === false ? FALSE : v === true ? TRUE : v === undefined ? UNDEFINED : TEXT + textId(v));
}
function shapeOf(own) {
  const text = JSON.stringify(own);
  let shape = shapes.get(text);
  if (!shape) shapes.set(text, (shape = { ...NO_SHAPE, names: own.map((k) => (Array.isArray(k) ? k[0] : k)), vectors: own.map(Array.isArray), text }));
  return shape;
}

export const writingRows = () => live;

/** One writer per exclusion list, like the packer that owns it. */
export function rowWriter(skip) {
  const seen = new WeakMap();
  let latest = NO_SHAPE;
  return function write(source) {
    const start = used, previous = source ? seen.get(source) : NO_SHAPE;
    let shape = previous || latest, own = null, n = 0, at = start + 1;
    const { names, vectors } = shape;
    // Actors and pooled shots acquire many optional fields. Enumerate own
    // keys once, without a prototype walk and ownership check for every slot.
    const keys = source ? Object.keys(source) : [];
    reserve(at + keys.length * 3);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const v = source[key], type = typeof v;
      let vector = false;
      if (type === 'object') {
        if (v !== null) {
          if (!v.isVector3) continue;
          vector = true;
        }
      } else if (type !== 'number' && type !== 'boolean' && type !== 'string') continue;
      if (own || names[n] !== key || vectors[n] !== vector) {
        if (skip?.has(key)) continue;
        if (!own) own = names.slice(0, n).map((name, i) => (vectors[i] ? [name] : name));
        own.push(vector ? [key] : key);
      }
      n++;
      if (vector) {
        put(at, v.x);
        put(at + 1, v.y);
        put(at + 2, v.z);
        at += 3;
      } else if (type === 'number' && v === v) num[at++] = v;
      else put(at++, v);
    }
    if (!own && names.length !== n) own = names.slice(0, n).map((name, i) => (vectors[i] ? [name] : name));
    if (own || shape.text === null) shape = shapeOf(own ?? []);
    if (source) {
      if (previous !== shape) seen.set(source, shape);
      latest = shape;
    }
    if (shape.epoch !== epoch) {
      shape.epoch = epoch;
      shape.id = textId(shape.text);
    }
    num[start] = shape.id;
    used = at;
    return start;
  };
}

/** One pose call: what it was given and where the body stood. -1 without a stream. */
export function writePose(dt, hurt, visible, hold, undrawn, { root }, move) {
  if (!live || !move) return -1;
  const at = used, p = root.position, q = root.quaternion;
  reserve(at + POSE_SIZE);
  put(at, dt);
  put(at + 1, hurt);
  put(at + 2, visible);
  put(at + 3, hold);
  put(at + 4, undrawn);
  put(at + 5, p.x);
  put(at + 6, p.y);
  put(at + 7, p.z);
  put(at + 8, q.x);
  put(at + 9, q.y);
  put(at + 10, q.z);
  put(at + 11, q.w);
  put(at + 12, move.x);
  put(at + 13, move.z);
  used = at + POSE_SIZE;
  return at;
}

/** The Worker's side of the stream. Until it exists, packers return plain rows. */
export function rowStream() {
  live = true;
  function restart() {
    texts = new Map();
    shapes = new Map();
    fresh = [];
    base = used = 0;
    epoch++;
  }
  restart();
  return {
    begin() {
      // Setup may have written rows before the first input batch.
      if (!used && texts.size > MAX_TEXTS) restart();
    },
    take() {
      const rows = { num: num.slice(0, used), base, texts: fresh.length ? fresh : undefined };
      base += fresh.length;
      fresh = [];
      used = 0;
      return rows;
    },
    /** Plain rows again while false. */
    use(on) {
      live = on;
    },
  };
}

let view = null, viewWords = null, known = [], lists = [];

/** The page's side: call with the rows of a reply before reading its handles. */
export function openRows(rows) {
  if (rows.base === 0) {
    known = [];
    lists = [];
  } else if (rows.base !== known.length) throw Error('Worker row names');
  if (rows.texts) for (const text of rows.texts) known.push(text);
  view = rows.num;
  viewWords = new Uint32Array(view.buffer, view.byteOffset, view.length * 2);
}
function get(at) {
  const v = view[at];
  if (v === v || viewWords[2 * at + HIGH] !== TAG) return v;
  const code = viewWords[2 * at + LOW];
  return code >= TEXT ? known[code - TEXT] : code === NULL ? null : code === UNDEFINED ? undefined : code === TRUE;
}
const poseRow = { root: [0, 0, 0], rotation: [0, 0, 0, 1], move: { x: 0, z: 0 } };
/** The event as match-view reads it. The returned row is used again by the next call. */
export function readPose(event) {
  const at = event.at, row = poseRow, { root, rotation, move } = row;
  row.dt = get(at);
  row.hurt = get(at + 1);
  row.visible = get(at + 2);
  row.hold = get(at + 3);
  row.undrawn = get(at + 4);
  for (let i = 0; i < 3; i++) root[i] = get(at + 5 + i);
  for (let i = 0; i < 4; i++) rotation[i] = get(at + 8 + i);
  move.x = get(at + 12);
  move.z = get(at + 13);
  row.advancing = event.advancing;
  row.finalTick = event.finalTick;
  row.anim = event.anim;
  row.weaponView = event.weaponView;
  row.special = event.special;
  return row;
}
export function readRow(target, handle, THREE, viewOwnedKey) {
  const id = view[handle], keys = (lists[id] ??= JSON.parse(known[id]));
  let at = handle + 1;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key === 'string') {
      if (key !== viewOwnedKey) target[key] = get(at);
      at++;
    } else {
      const name = key[0];
      if (name !== viewOwnedKey) {
        if (!target[name]?.isVector3) target[name] = new THREE.Vector3();
        const v = target[name];
        v.x = get(at);
        v.y = get(at + 1);
        v.z = get(at + 2);
      }
      at += 3;
    }
  }
}
