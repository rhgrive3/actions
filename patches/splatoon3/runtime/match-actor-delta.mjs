// Private, lossless projection of fields() groups. This is not a checkpoint:
// neither event, pose nor paint order may be deduplicated. The presentation
// side reconstructs full authority before the existing Actor restore path.
const GROUPS = ['body', 'stats', 'intent', 'anim', 's3', 'runner'];
const sameValue = (a, b) =>
  Object.is(a, b) ||
  (a?.xyz && b?.xyz &&
    Object.is(a.xyz[0], b.xyz[0]) &&
    Object.is(a.xyz[1], b.xyz[1]) &&
    Object.is(a.xyz[2], b.xyz[2]));

function encodeGroup(next, previous, keys, oldKeys) {
  if (!previous || oldKeys.length !== keys.length) return [next];
  let changed = null;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    // A shape change is a replacement, including deletion and enumeration
    // order. Never synthesize a stale value for a missing authoritative key.
    if (oldKeys[i] !== key) return [next];
    if (!sameValue(next[key], previous[key]))
      (changed ??= Object.create(null))[key] = next[key];
  }
  return changed;
}

export function createActorFrameEncoder(epoch) {
  let last = 0, previous, shapes;
  return (frame) => {
    if ((frame.first ?? frame.id) !== last + 1 || frame.id < last + 1)
      throw Error('Actor snapshot encode sequence');
    const base = previous && previous.length === frame.actors.length ? last : 0;
    const next = [], nextShapes = [];
    for (let i = 0; i < frame.actors.length; i++) {
      const row = frame.actors[i];
      const full = next[i] = [];
      const keys = nextShapes[i] = [];
      for (let g = 0; g < GROUPS.length; g++) {
        const name = GROUPS[g];
        const value = full[g] = row[name];
        keys[g] = Object.keys(value);
        row[name] = encodeGroup(value, base ? previous[i][g] : null, keys[g], base ? shapes[i][g] : null);
      }
    }
    frame.actorSnapshot = { epoch, base };
    previous = next;
    shapes = nextShapes;
    last = frame.id;
  };
}

function decodeGroup(change, previous) {
  if (Array.isArray(change) && change.length === 1 && change[0] && typeof change[0] === 'object')
    return change[0];
  if (!previous || (change !== null && (!change || typeof change !== 'object' || Array.isArray(change))))
    throw Error('Actor snapshot lost baseline');
  if (change === null) return previous;
  for (const key of Object.keys(change)) {
    if (!Object.hasOwn(previous, key)) throw Error('Actor snapshot changed shape without replacement');
  }
  return { ...previous, ...change };
}

export function createActorFrameDecoder(epoch) {
  let last = 0, previous;
  return (frame) => {
    const header = frame.actorSnapshot;
    if (
      header?.epoch !== epoch ||
      (frame.first ?? frame.id) !== last + 1 ||
      frame.id < last + 1 ||
      (header.base !== 0 && (header.base !== last || previous?.length !== frame.actors.length))
    ) throw Error('Actor snapshot decode epoch/sequence');
    const next = [];
    for (let i = 0; i < frame.actors.length; i++) {
      const row = frame.actors[i];
      const full = next[i] = [];
      for (let g = 0; g < GROUPS.length; g++) {
        const name = GROUPS[g];
        full[g] = row[name] = decodeGroup(row[name], header.base ? previous[i][g] : null);
      }
    }
    previous = next;
    last = frame.id;
  };
}
