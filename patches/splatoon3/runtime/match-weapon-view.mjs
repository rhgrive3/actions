// Presentation snapshots only. The fixed-step Worker remains the sole owner
// of action clocks, ink, collision and damage. No controller/mesh/ledger is sent.
import { MAIN_WEAPON_CATALOG } from './main-weapon-catalog-data.mjs';
import { VARIANT_BASE_WEAPON } from './alternate-weapon-kits-data.mjs';
import { showDetachedCanopy, retireDetachedCanopy } from './brella-canopy-visual.mjs';
import { fieldPacker, restorePacked } from './match-bridge.mjs';

const RECORDS = new Map(MAIN_WEAPON_CATALOG.records.map(r => [r.id, r]));
const states = new WeakMap(), canopyScenes = new WeakMap(), ids = new WeakMap();
let sequence = 0;
const idFor = object => {
  let serial = ids.get(object);
  if (!serial) ids.set(object, serial = ++sequence);
  return serial;
};
const validNumber = n => Number.isFinite(n);
const int = n => Number.isSafeInteger(n) && n >= 0;
const vector = value => value?.isVector3 && validNumber(value.x) && validNumber(value.y) && validNumber(value.z)
  ? [value.x, value.y, value.z] : null;
const validVector = row => Array.isArray(row) && row.length === 3 && validNumber(row[0]) && validNumber(row[1]) && validNumber(row[2]);
const values = (o, names) => names.map(key => {
  const v = o?.[key];
  return validNumber(v) || typeof v === 'boolean' || typeof v === 'string' && v.length <= 32 ? v : null;
});
const assignValues = (o, row, names) => {
  for (let i = 0; i < names.length; i++) o[names[i]] = row?.[i] ?? undefined;
};
const TIMING = ['cooldown','charge','rolling','streaming','firingT','aimingSub','slosh','lockT','s3Turret'];
const FLICK = ['vertical','windup','interval','elapsed','released','rolling','depleted','groundedStart',
  'jumpConverted','rollHoldBroken','holdRoll','swingInterval','swingShape','releaseFadeAt'];
const ROLL = ['remaining','t','dur','startup','startupDur','recovery','token'];
const SPLATLING_STREAM = ['streamCharge','streamTime','streamElapsed'];
const SABER = ['serial','key','ordinal','stepped','duration','ageOffset'];

function rollSnapshot(roll, direction = roll?.direction) {
  if (!roll) return null;
  const dir = vector(direction);
  return dir && [idFor(roll), values(roll, ROLL), dir];
}

export function snapshotWeaponActor(actor) {
  const r = actor?.weaponRunner;
  if (!r) return null;
  const record = actor.weapon?.catalogRecord, family = record?.family ?? actor.weapon?.kind;
  let state = null;
  const s = r.catalogState;
  if (record && s?.id === record.id) {
    switch (family) {
      case 'brella': {
        const c = s.canopy, pos = vector(c?.pos), dir = vector(c?.dir);
        state = [s.naked || 0, c && pos && dir ? [!!c.open, !!c.launched, pos, dir] : null];
        break;
      }
      case 'roller': case 'brush': case 'slosher':
        state = [s.swingCount || 0, s.s3SwingMode ?? null, s.s3SwingInterval ?? null, s.pending ? (s.pending.remaining ?? 0) : null];
        break;
      case 'splatana':
        state = [!!s.pending, !!s.melee, s.saberSwing ? values(s.saberSwing, SABER) : null];
        break;
      case 'stringer': state = [s.bowTilt ?? null]; break;
      case 'dualies': state = [s.turret || 0, !!s.turretHeld, rollSnapshot(s.roll)]; break;
      case 'splatling': state = values(s, SPLATLING_STREAM); break;
    }
  }
  const f = family === 'roller' && !record && r.s3RollerAttack === actor.character?.s3RollerFlick ? r.s3RollerAttack : null;
  const d = family === 'dualies' && !record && r.dodge ? rollSnapshot(r.dodge, r._dodgeDir) : null;
  if (!state && !['roller','dualies','slosher'].includes(family)) return null;
  return [state, f ? [idFor(f), values(f, FLICK)] : null, values(r,TIMING), !!actor.intent?.fire, d];
}

const TERMINAL_FRAME = '_workerSplatlingTerminalFrame';
const packRunner = fieldPacker([TERMINAL_FRAME]);
export function snapshotWeaponRunner(actor) {
  const runner = actor.weaponRunner, row = packRunner(runner);
  // The reticle is rendered from the final snapshot, not the per-step pose
  // stream. No reservation/ink counters are copied, just this one true bit.
  if (actor.weapon?.kind === 'splatling' && !actor.weapon.catalogRecord && runner?.streaming && runner.s3Spin) {
    if (typeof row === 'number') return ~row;
    row[TERMINAL_FRAME] = true;
  }
  return row;
}

export function restoreWeaponRunner(runner, row, THREE) {
  const terminal = row < 0 || row[TERMINAL_FRAME] === true;
  restorePacked(runner,row < 0 ? ~row : row,THREE);
  if (terminal) runner[TERMINAL_FRAME] = true;
  else if (Object.hasOwn(runner,TERMINAL_FRAME)) delete runner[TERMINAL_FRAME];
}

function viewRoll(row, previous, THREE) {
  if (!row || !int(row[0]) || !validVector(row[2])) return null;
  // The motion controller uses reference identity to keep a hidden roll
  // blocked on reappearance and to unwrap heading across consecutive poses.
  const out = previous?.id === row[0] ? previous : { id:row[0], direction:new THREE.Vector3() };
  out.direction.fromArray(row[2]);
  assignValues(out, row[1], ROLL);
  return out;
}

export function applyWeaponActor(actor, row, THREE) {
  const r = actor?.weaponRunner, ch = actor?.character;
  if (!r || !ch) return;
  const previous = states.get(actor);
  if (!row && !previous) return;
  const state = previous || { hadCatalog: false, flick: null, catalogRoll: null, nativeRoll: null };
  if (!previous) states.set(actor, state);
  const record = actor.weapon?.catalogRecord, data = row?.[0];
  if (data && record) {
    // Build an ordinary scalar view in the presentation realm only. Existing
    // pose/reticle readers share the same fields as non-delegated rendering.
    const out = { id: record.id };
    switch (record.family) {
      case 'brella': {
        const c = data[1];
        out.naked = data[0];
        if (c && validVector(c[2]) && validVector(c[3]))
          out.canopy = { open:c[0], launched:c[1], pos:new THREE.Vector3().fromArray(c[2]), dir:new THREE.Vector3().fromArray(c[3]) };
        break;
      }
      case 'roller': case 'brush': case 'slosher':
        [out.swingCount,out.s3SwingMode,out.s3SwingInterval] = data;
        out.pending = data[3] == null ? null : { remaining:data[3] };
        break;
      case 'splatana':
        [out.pending,out.melee] = data;
        if (data[2]) { out.saberSwing = {}; assignValues(out.saberSwing,data[2],SABER); }
        break;
      case 'stringer': out.bowTilt = data[0]; break;
      case 'dualies':
        out.turret=data[0]; out.turretHeld=data[1];
        out.roll=state.catalogRoll=viewRoll(data[2],state.catalogRoll,THREE);
        break;
      case 'splatling': assignValues(out,data,SPLATLING_STREAM); break;
    }
    r.catalogState = out;
    state.hadCatalog = true;
  } else if (state.hadCatalog) {
    r.catalogState = null;
    state.hadCatalog = false;
  }
  if (!data || record?.family !== 'dualies') state.catalogRoll = null;
  const flick = row?.[1];
  if (flick && int(flick[0])) {
    if (!state.flick || state.flick.id !== flick[0]) state.flick = { id:flick[0] };
    assignValues(state.flick, flick[1], FLICK);
    ch.s3RollerFlick = state.flick;
  } else if (state.flick) {
    if (ch.s3RollerFlick === state.flick) ch.s3RollerFlick = null;
    state.flick = null;
  }
  if (row?.[2]) {
    assignValues(r, row[2], TIMING);
    if (actor.intent) actor.intent.fire = row[3];
  }
  const d = !record && actor.weapon?.kind === 'dualies' ? viewRoll(row?.[4],state.nativeRoll,THREE) : null;
  if (d || r.dodge === state.nativeRoll && state.nativeRoll) r.dodge = d;
  // Native motion reads the runner's direction independently from its
  // dodge object. Install this pose's direction before the pose/trigger.
  if (d) {
    if (r._dodgeDir?.isVector3) r._dodgeDir.copy(d.direction);
    else r._dodgeDir = new THREE.Vector3().copy(d.direction);
  }
  state.nativeRoll = d;
}

const CANOPY_STRIDE = 9, MAX_CANOPIES = 4;
export function snapshotWeaponCanopies(m, projectiles) {
  const write = projectiles?.s3WriteBrellaCanopyPresentation;
  if (!write) return undefined;
  let rows;
  for (let i = 0; i < m.actors.length; i++) {
    const actor = m.actors[i];
    if (actor.weapon?.catalogRecord?.family !== 'brella') continue;
    const buf = [];
    if (write.call(projectiles, actor, buf, 0, MAX_CANOPIES)) (rows ??= []).push([i, buf]);
  }
  return rows;
}

export function applyWeaponCanopies(G, m, rows, THREE, getWeaponDef) {
  let view = canopyScenes.get(m);
  if (!view && !rows?.length) return;
  if (!view) canopyScenes.set(m, view = new Map());
  for (const c of view.values()) c.seen = false;
  for (const [i, buf] of rows ?? []) {
    const actor = m.actors[i];
    if (!actor || !Array.isArray(buf)) continue;
    for (let k = 0; k + CANOPY_STRIDE <= Math.min(buf.length, MAX_CANOPIES * CANOPY_STRIDE); k += CANOPY_STRIDE) {
      const serial=buf[k], wid=buf[k+1], remaining=buf[k+2];
      const x=buf[k+3], y=buf[k+4], z=buf[k+5], dx=buf[k+6], dy=buf[k+7], dz=buf[k+8];
      const record = RECORDS.get(VARIANT_BASE_WEAPON[wid] ?? wid);
      if (!int(serial) || record?.family !== 'brella' || !(remaining > 0) ||
          ![remaining,x,y,z,dx,dy,dz].every(validNumber) || dx*dx+dy*dy+dz*dz < 1e-6) continue;
      let c = view.get(serial);
      if (!c) {
        const def = getWeaponDef(wid);
        if (!def?.parts?.canopy) continue;
        view.set(serial,c = { visualSource:def, pos:new THREE.Vector3(), dir:new THREE.Vector3() });
      }
      c.seen = true; c.pos.set(x,y,z); c.dir.set(dx,dy,dz);
      showDetachedCanopy({ G, THREE }, actor, c, record.id);
    }
  }
  for (const [id, c] of view) if (!c.seen) {
    retireDetachedCanopy(c); view.delete(id);
  }
}

export function disposeWeaponPresentation(m) {
  const view = canopyScenes.get(m);
  if (view) {
    for (const c of view.values()) retireDetachedCanopy(c);
    canopyScenes.delete(m);
  }
  for (const actor of m.actors) {
    if (actor.weaponRunner && Object.hasOwn(actor.weaponRunner,TERMINAL_FRAME)) delete actor.weaponRunner[TERMINAL_FRAME];
    applyWeaponActor(actor, null, null);
    states.delete(actor);
  }
}

const RAW_DRAW = ['InitRadius','EndRadius','ChangeFrame','AfterOffsetInitRadius','AfterOffsetEndRadius',
  'TailLengthMin','TailLengthMax','TailSolidFrame'];
const NATIVE_DRAW = ['initRadius','endRadius','changeTime','tailMin','tailMax','tailSolidTime','worldUnitsPerSourceUnit'];
const PETALS = ['FourPetalsCenterRadiusRate','FourPetalsPetalRadiusRate'];
const FIELD_VISUAL_KEYS = ['_iwVisualGroup','_iwVisualKind','_iwVisualEpoch','_iwVisualStartAge','_iwVisualNextSample',
  '_iwVisualRenderStart','_iwVisualRenderAge','_iwVisualLastNetStep','s3FireSeed','_iwShooterMuzzleSeen'];
const visualMode = new Set(['normal','turret','horizontal','vertical','brush','slosh','arrow','pellet',
  'saber-horizontal','saber-vertical','blaster-jump','variable']);

function visualValues(o, keys) { return o ? values(o,keys) : null; }

// Once visible, the renderer owns these clocks and pool IDs. Exclude them
// before packing so shared key lists never carry a Worker-side visual cache.
export const packWeaponShot = fieldPacker(FIELD_VISUAL_KEYS);

const catalogStyles = new Set(['normal', 'rod', 'sheet', 'crown', 'bubble']);
export function snapshotWeaponShot(shot) {
  if (shot.s3SpecialWeapon) return undefined;
  const c = shot.catalog, d = c?.descriptor, k = d?.key;
  const w = shot.s3Weapon, vol = c?.volley || shot.s3DamageGroup || shot.vol;
  const ledger = vol && typeof vol === 'object' ? vol : k === 'arrow' && d;
  const o = shot._s3PoseBirthOffset, f = shot.fidelitySloshUnit;
  const catalog = c && c.r && d ? [
    visualMode.has(k) ? k : null, d.unit, d.index, c.index, d.c?.InitRadiusForPlayer, !!c.stuck,
    visualValues(d.b?.DrawSizeParam,RAW_DRAW),
  ] : null;
  const style = shot.catalogVisual?.style;
  if (!catalog && !catalogStyles.has(style) && !w?.sourceActor && !f && !shot.fidelityRollerUnit && !shot.fidelityDrawRadius && !shot.fidelitySloshDraw && !o && !ledger) return undefined;
  return [catalog, w ? values(w,['kind','sourceActor']) : null,
    ledger ? idFor(ledger) : 0, visualValues(shot.fidelityDrawRadius,NATIVE_DRAW),
    visualValues(shot.fidelitySloshDraw,NATIVE_DRAW), visualValues(f,['UnitDelayFrame']),
    visualValues(shot.fidelityRollerUnit,PETALS),
    o && o.seed === shot.seed ? values(o,['x','y','z']) : null, catalogStyles.has(style) ? style : null];
}

const drawObject = (row, keys) => {
  if (!Array.isArray(row)) return null;
  const out = {};
  assignValues(out,row,keys);
  return out;
};

const shotGroups = new WeakMap();
export function beginWeaponShots(projectiles) {
  let groups = shotGroups.get(projectiles);
  if (!groups) shotGroups.set(projectiles, groups = new Map());
  for (const group of groups.values()) group.seen = false;
  return groups;
}

export function finishWeaponShots(groups) {
  for (const [id, group] of groups) if (!group.seen) groups.delete(id);
}

export function applyWeaponShot(shot, row, groups) {
  if (!row && !shot._iwWeaponReplica) return;
  shot._iwWeaponReplica = !!row;
  // Reconstitute only the fields actually read by existing renderers. No
  // physics descriptor, seen-set, hit record or owner reference crosses here.
  const c = row?.[0], record = RECORDS.get(VARIANT_BASE_WEAPON[shot.wid] ?? shot.wid);
  const id = row?.[2];
  let group = null;
  if (int(id) && id !== 0) {
    group = groups.get(id);
    if (!group) groups.set(id, group = {});
    group.seen = true;
  }
  if (c && record) {
    const existing = shot.catalog ??= { descriptor: { b:{}, c:{} } };
    const d = existing.descriptor;
    existing.r = record; existing.index = c[3]; existing.stuck = c[5];
    existing.volley = group;
    shot._workerVolley = group;
    d.key = c[0]; d.unit = c[1]; d.index = c[2]; d.c.InitRadiusForPlayer = c[4];
    d.b.DrawSizeParam = drawObject(c[6],RAW_DRAW);
  } else { shot.catalog = null; shot._workerVolley = null; }
  if (row?.[1]) {
    const w = shot.s3Weapon ??= {};
    assignValues(w,row[1],['kind','sourceActor']);
  } else if (shot.s3Weapon) shot.s3Weapon = null;
  shot.s3DamageGroup = group;
  shot.fidelityDrawRadius = drawObject(row?.[3],NATIVE_DRAW);
  shot.fidelitySloshDraw = drawObject(row?.[4],NATIVE_DRAW);
  shot.fidelitySloshUnit = drawObject(row?.[5],['UnitDelayFrame']);
  shot.fidelityRollerUnit = drawObject(row?.[6],PETALS);
  shot.catalogVisual = catalogStyles.has(row?.[8]) ? { style:row[8] } : null;
  shot._s3PoseBirthOffset = validVector(row?.[7])
    ? { x:row[7][0], y:row[7][1], z:row[7][2], seed:shot.seed } : null;
}
