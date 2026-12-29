import { cachePortrait, releasePortrait } from './resource-budget.mjs';

const STRUCTURAL = new Set([
  'root', 'model', 'kid', 'squidRoot', 'u', 'mats', 'matsD', '_ownMats', 'skeleton', 'bones', 'boneList',
  'lodSets', 'meshes', 'weapons', 'weapon', 'weaponKind', 'hold', 'dual', 'style', 'rest', 'hairMeta', 'limbs',
  'legReach', 'faceRest', 'cheekRest', 'xb', 'fing', 'hairBones', 'hairIn', 'hairAx', 'hairA1', 'hairA2',
  'hairPh', 'hairTips', 'hairSpring', '_portraitAppliedStyle', '_portraitSkins', '_portraitState',
  '_portraitObjects', '_portraitWeaponStates',
  '_portraitUniformState', 'hairKeys483', 'hairAnatomy483',
]);

function copyState(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (ArrayBuffer.isView(value)) {
    const copy = new value.constructor(value);
    seen.set(value, copy);
    return copy;
  }
  if (value.isColor || value.isVector2 || value.isVector3 || value.isVector4 || value.isQuaternion || value.isEuler || value.isMatrix3 || value.isMatrix4) {
    const copy = value.clone();
    seen.set(value, copy);
    return copy;
  }
  if (Array.isArray(value)) {
    const copy = [];
    seen.set(value, copy);
    for (const item of value) copy.push(copyState(item, seen));
    return copy;
  }
  if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) {
    const copy = Object.create(Object.getPrototypeOf(value));
    seen.set(value, copy);
    for (const key of Object.keys(value)) copy[key] = copyState(value[key], seen);
    return copy;
  }
  return value;
}

function styleKey(style) {
  return ['species', 'hair', 'skin', 'outfit', 'eyes', 'hat', 'brows'].map((key) => style[key]).join(':');
}

function snapshotUniforms(uniforms) {
  const values = {}, seen = new Map();
  for (const key of Object.keys(uniforms)) values[key] = copyState(uniforms[key]?.value, seen);
  return values;
}

function restoreUniforms(uniforms, snapshot) {
  for (const key of Object.keys(snapshot)) {
    const uniform = uniforms[key];
    if (!uniform) continue;
    const current = uniform.value, saved = snapshot[key];
    if (current && saved && typeof current.copy === 'function') current.copy(saved);
    else if (ArrayBuffer.isView(current) && ArrayBuffer.isView(saved) && current.length === saved.length) current.set(saved);
    else uniform.value = copyState(saved);
  }
}

function rememberObject(c, object) {
  if (c._portraitObjects.has(object)) return;
  c._portraitObjects.set(object, {
    position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(),
    visible: object.visible, matrixAutoUpdate: object.matrixAutoUpdate, castShadow: object.castShadow,
    receiveShadow: object.receiveShadow, frustumCulled: object.frustumCulled, renderOrder: object.renderOrder,
  });
}

function restoreObjects(c) {
  c.root.traverse((object) => {
    rememberObject(c, object);
    const state = c._portraitObjects.get(object);
    object.position.copy(state.position);
    object.quaternion.copy(state.quaternion);
    object.scale.copy(state.scale);
    object.visible = state.visible;
    object.matrixAutoUpdate = state.matrixAutoUpdate;
    object.castShadow = state.castShadow;
    object.receiveShadow = state.receiveShadow;
    object.frustumCulled = state.frustumCulled;
    object.renderOrder = state.renderOrder;
    object.updateMatrix();
  });
}

function snapshotWeapon(c, weapon) {
  if (!weapon || c._portraitWeaponStates.has(weapon)) return;
  const state = {};
  for (const key of Object.keys(weapon)) {
    const value = weapon[key];
    if (key === 'left') continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value) || ArrayBuffer.isView(value)) state[key] = copyState(value);
  }
  c._portraitWeaponStates.set(weapon, state);
  snapshotWeapon(c, weapon.left);
}

function restoreWeapon(c, weapon) {
  if (!weapon) return;
  const state = c._portraitWeaponStates.get(weapon);
  if (state) {
    for (const key of Object.keys(weapon)) {
      const value = weapon[key];
      if (key !== 'left' && !(key in state) && (value === null || ['string', 'number', 'boolean'].includes(typeof value) || ArrayBuffer.isView(value))) delete weapon[key];
    }
    for (const key of Object.keys(state)) weapon[key] = copyState(state[key]);
  }
  restoreWeapon(c, weapon.left);
}

function refreshStyleRig(c, style, api) {
  c.style = style;
  let rest, hairMeta;
  if (api.getHairAnatomy483 && api.HAIR_NATIVE_483) {
    if (c.hairAnatomy483) { api.releaseHairAnatomy483?.(c.hairAnatomy483); c.hairAnatomy483 = null; }
    const anatomy = api.getHairAnatomy483(api.HAIR_NATIVE_483(), style);
    c.hairAnatomy483 = anatomy;
    hairMeta = anatomy.meta;
    rest = {};
    for (const name of api.BONE_NAMES) rest[name] = (api.REST[name] || anatomy.rest[name] || api.HEAD_C483).clone();
    if (typeof api.s3ProportionRest === 'function') api.s3ProportionRest(rest);
    c.rest = rest;
    for (const name of api.BONE_NAMES) {
      const parent = api.BONE_PARENT[name];
      const bone = c.bones[name];
      if (parent) bone.position.copy(rest[name]).sub(rest[parent]);
      else bone.position.copy(rest[name]);
    }
    c.skeleton.boneInverses = api.BONE_NAMES.map((name) => new api.THREE.Matrix4().makeTranslation(-rest[name].x, -rest[name].y, -rest[name].z));
  } else {
    rest = api.getRestPositions(style);
    c.rest = rest;
    for (const name of api.BONE_NAMES) {
      const parent = api.BONE_PARENT[name];
      const bone = c.bones[name];
      if (parent) bone.position.copy(rest[name]).sub(rest[parent]);
      else bone.position.copy(rest[name]);
    }
    c.skeleton.boneInverses = api.getBoneInverses(style).map((matrix) => matrix.clone());
    hairMeta = api.getHairStyle(style).meta;
  }
  // The bone objects survive a style swap. Remember the new bind positions
  // without replacing their neutral rotation or retaining a second rig.
  for (const name of api.BONE_NAMES) {
    const bone = c.bones[name];
    rememberObject(c, bone);
    c._portraitObjects.get(bone).position.copy(bone.position);
  }
  c.skeleton.update();
  c.hairMeta = hairMeta;
  const v1 = new api.THREE.Vector3(), v2 = new api.THREE.Vector3(), v3 = new api.THREE.Vector3(), v4 = new api.THREE.Vector3();
  const hc = rest.head.clone().add(api.HEAD_CTR);
  c.hairIn.fill(0); c.hairAx.fill(0); c.hairA1.fill(0); c.hairA2.fill(0);
  for (let strand = 0; strand < c.hairMeta.length; strand++) {
    const root = rest[`hair${strand}_0`];
    if (root) {
      v1.subVectors(hc, root).normalize();
      c.hairIn[strand * 3] = v1.x; c.hairIn[strand * 3 + 1] = v1.y; c.hairIn[strand * 3 + 2] = v1.z;
    }
    for (let segment = 0; segment <= api.HAIR_SEGS; segment++) {
      const a = rest[segment < api.HAIR_SEGS ? `hair${strand}_${segment}` : `hairTip${strand}`];
      const b = segment < api.HAIR_SEGS - 1 ? rest[`hair${strand}_${segment + 1}`] : segment === api.HAIR_SEGS - 1 ? rest[`hairTip${strand}`] : null;
      if (!a) continue;
      if (b) v1.subVectors(b, a);
      else {
        const previous = (strand * (api.HAIR_SEGS + 1) + segment - 1) * 3;
        v1.set(c.hairAx[previous], c.hairAx[previous + 1], c.hairAx[previous + 2]);
      }
      if (v1.lengthSq() < 1e-10) v1.set(0, -1, 0);
      v1.normalize(); v2.subVectors(a, hc).normalize();
      v3.crossVectors(v1, v2); if (v3.lengthSq() < 1e-8) v3.set(1, 0, 0); v3.normalize();
      v4.crossVectors(v1, v3).normalize();
      const index = (strand * (api.HAIR_SEGS + 1) + segment) * 3;
      c.hairAx[index] = v1.x; c.hairAx[index + 1] = v1.y; c.hairAx[index + 2] = v1.z;
      c.hairA1[index] = v3.x; c.hairA1[index + 1] = v3.y; c.hairA1[index + 2] = v3.z;
      c.hairA2[index] = v4.x; c.hairA2[index + 1] = v4.y; c.hairA2[index + 2] = v4.z;
    }
  }
  if (c.hairCollision) {
    c.hairCollision.fill(0);
    for (let strand = 0; strand < c.hairMeta.length; strand++) {
      const d = c.hairMeta[strand]?.dir;
      if (!d) continue;
      const ix = c.hairIn[strand * 3], iy = c.hairIn[strand * 3 + 1], iz = c.hairIn[strand * 3 + 2];
      const wx = d.y * iz - d.z * iy, wy = d.z * ix - d.x * iz, wz = d.x * iy - d.y * ix, j = strand * 4;
      c.hairCollision[j] = wx; c.hairCollision[j + 1] = wy; c.hairCollision[j + 2] = wz; c.hairCollision[j + 3] = wx * wx + wy * wy + wz * wz;
    }
  }
  c.hairBones = [];
  for (let strand = 0; strand < api.HAIR_MAX; strand++) for (let segment = 0; segment < api.HAIR_SEGS; segment++) c.hairBones.push(c.bones[`hair${strand}_${segment}`]);
  c.hairTips = [];
  for (let strand = 0; strand < api.HAIR_MAX; strand++) c.hairTips.push(c.bones[`hairTip${strand}`] || null);
  c.xb = {
    jaw: c.bones.jaw || null, lidL: c.bones.lidL || null, lidR: c.bones.lidR || null, tank: c.bones.tank || null,
    hem: c.bones.hem || null, hemF: c.bones.hemF || null, hemB: c.bones.hemB || null, toeL: c.bones.toeL || null,
    toeR: c.bones.toeR || null, earL: c.bones.earL || null, earR: c.bones.earR || null,
    cheekL: c.bones.cheekL || null, cheekR: c.bones.cheekR || null,
  };
  c.faceRest = { browL: c.bones.browL.position.clone(), browR: c.bones.browR.position.clone() };
  c.cheekRest = [c.xb.cheekL?.position.clone() || null, c.xb.cheekR?.position.clone() || null];
  const lim = (up, lo, end, side) => {
    const a = c.bones[lo].position.length(), b = c.bones[end].position.length();
    const direction = c.bones[lo].position.clone().normalize();
    const h0 = new api.THREE.Vector3(side, 0, 0);
    const basis = (v) => {
      const axis = h0.clone().addScaledVector(v, -h0.dot(v)).normalize();
      const normal = new api.THREE.Vector3().crossVectors(v, axis);
      return new api.THREE.Matrix4().makeBasis(v, axis, normal).transpose();
    };
    return { up: c.bones[up], lo: c.bones[lo], end: c.bones[end], a, b, Mu0T: basis(direction), Mf0T: basis(c.bones[end].position.clone().normalize()) };
  };
  c.limbs = {
    armL: lim('uArmL', 'fArmL', 'handL', -1), armR: lim('uArmR', 'fArmR', 'handR', -1),
    legL: lim('thighL', 'shinL', 'footL', 1), legR: lim('thighR', 'shinR', 'footR', 1),
  };
  c.legReach = (c.limbs.legL.a + c.limbs.legL.b) * 0.985;

  for (const set of c.lodSets) if (set) for (const mesh of set.list) c.kid.remove(mesh);
  for (const side of c.matsD) for (const key of Object.keys(side)) side[key].dispose();
  c.matsD = [{}, {}]; c.lodSets = [null, null, null]; c.lod.tier = -1;
  c._setTier(api.T_GAME);
  c.root.updateMatrixWorld(true);
  c.skeleton.update();
}

export function installPortraitCharacterReuse(Character, api) {
  Character.prototype.preparePortraitReuse = function preparePortraitReuse() {
    if (this._portraitState) return;
    // A native pool changes style between requests. An external head belongs
    // to one immutable style; don't let its pending mount alter this pool.
    this._skipLocalReferenceHead = true;
    this._portraitState = {};
    const seen = new Map();
    for (const key of Object.keys(this)) if (!STRUCTURAL.has(key)) this._portraitState[key] = copyState(this[key], seen);
    this._portraitObjects = new WeakMap();
    this.root.traverse((object) => rememberObject(this, object));
    this._portraitUniformState = snapshotUniforms(this.u);
    this._portraitWeaponStates = new WeakMap();
    this._portraitSkins = new Map([[this.style.skin, this.mats.skin]]);
    this._portraitAppliedStyle = styleKey(this.style);
    this._rendered = false; this._camOK = false; this._camFrame = -1;
    for (const kind of Object.keys(this.weapons)) snapshotWeapon(this, this.weapons[kind]);
  };

  Character.prototype.resetPortraitForRequest = function resetPortraitForRequest(request) {
    Character.requireWeaponOpponentPalette(request.weapon || 'shooter', request.weaponOpponentColor, this.weaponAppearancePreview, this.isLocal);
    this.preparePortraitReuse();
    const weapons = this.weapons;
    for (const kind of Object.keys(weapons)) {
      const weapon = weapons[kind];
      this.bones.handR.remove(weapon.pivot);
      if (weapon.left) this.bones.handL.remove(weapon.left.pivot);
      restoreWeapon(this, weapon);
    }
    const seen = new Map();
    for (const key of Object.keys(this._portraitState)) this[key] = copyState(this._portraitState[key], seen);
    this.weapons = weapons; this.weapon = null; this.weaponKind = null; this.hold = null; this.dual = false;
    restoreUniforms(this.u, this._portraitUniformState);
    this._wst.color = this.color;
    this._rendered = false; this._camOK = false; this._camFrame = -1;
    restoreObjects(this);
    const style = api.resolveStyle(request.style || {}, this.seed);
    if (styleKey(style) !== this._portraitAppliedStyle) {
      refreshStyleRig(this, style, api);
      this._portraitAppliedStyle = styleKey(style);
    } else this.style = style;
    api.STYLE.applyStyleUniforms(this.u, style);
    const skin = this._portraitSkins.get(style.skin) || api.makeSkinMaterial(this.u, api.SKIN_TONES[style.skin]);
    this.u.uFreckle.value = skin.userData.iwLum != null && Math.abs(skin.userData.iwLum - 0.5) < 0.2 && new api.THREE.Color(api.SKIN_TONES[style.skin]).r > 0.8 ? 1 : 0;
    this._portraitSkins.set(style.skin, skin); this.mats.skin = skin;
    for (const set of this.lodSets) if (set) for (const mesh of set.list) mesh.material = this._matFor(mesh.userData.iwMat);
    // Snapshot restoration may recover an old palette; bind this request afterward.
    this.weaponOpponentColor = request.weaponOpponentColor?.isColor ? request.weaponOpponentColor : null;
    if (this.weaponOpponentColor) this.setWeaponOpponentColor(this.weaponOpponentColor);
    this.setColor(request.color || this.color);
    this.setWeapon(request.weapon || 'shooter');
    snapshotWeapon(this, this.weapon);
    this.root.traverse((object) => rememberObject(this, object));
    const random = api.mulberry(this.seed);
    for (let i = 0; i < this.hairMeta.length; i++) this.hairPh[i] = random() * api.TAU;
    this.shufT = 4 + random() * 6; this.shiftT = 2 + random() * 3; this.nextFidget = 3 + random() * 3;
    this.bl.next = 0.6 + random() * 2.5; this.att.t = 0.3 + random() * 0.8; this.mxT = 2 + random() * 4;
    this.sighT = 4 + random() * 5; this.gripT = 4 + random() * 5; this.lookT = 0.5 + random(); this.earT = 3 + random() * 4;
    this.rng = random;
    this.setDance(request.kind === 'body' || request.kind === 'heroRoller' ? 'lobby_pose' : 'menu_idle');
    return this;
  };

  const dispose = Character.prototype.dispose;
  Character.prototype.dispose = function disposePortraitSkins() {
    if (this._portraitSkins) {
      for (const material of new Set(this._portraitSkins.values())) if (material !== this.mats.skin) material.dispose();
      this._portraitSkins.clear();
    }
    return dispose.call(this);
  };
}

function scheduleIdle(owner, callback) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const id = globalThis.requestIdleCallback(callback, { timeout: 120 });
    return { type: 'idle', id };
  }
  return { type: 'timeout', id: globalThis.setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 0) };
}

function cancelIdle(task) {
  if (!task) return;
  if (task.type === 'idle' && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(task.id);
  else globalThis.clearTimeout(task.id);
}

const PORTRAIT_WORK_INSTALLED = Symbol.for('inkwave.local-quality.portrait-work.v1');

function portraitTargetSize(req) {
  // Full-figure menu art is shown at up to two thirds of the screen height; every other tile stays within 512.
  return Math.max(32, Math.min(req?.kind?.startsWith('hero') ? 1024 : 512, (req?.size | 0) || 128));
}

export function liveMatchPortraitProtected(G) {
  const match = G?.match;
  if (!match || match.attract) return false;
  if (G?.mode !== 'match') return false;
  return match.state === 'init' || match.state === 'intro' || match.state === 'playing' || match.state === 'finish' || match.state === 'judge';
}

// Species changes constructor-owned swim geometry. Reuse a rig only for the
// same species, with at most one additional idle-prepared rig per showcase.
function portraitSpecies(style) { return style?.species === 'octoling' ? 'octoling' : 'inkling'; }
function portraitCharacterFor(showcase, request) {
  const primary = showcase._portraitCharacter;
  const species = portraitSpecies(request.style);
  if (portraitSpecies(primary?.style) === species) return primary;
  if (!showcase._portraitOtherCharacter) {
    showcase._portraitOtherCharacter = showcase._createPortraitCharacter({ ...request.style, species });
  }
  return showcase._portraitOtherCharacter;
}

function portraitModeProtected(showcase, overlayModes, G) {
  return showcase.mode === 'results'
    || (!overlayModes.has(showcase.mode) && showcase._out > 0 && showcase._lastMode === 'results')
    || liveMatchPortraitProtected(G);
}

// Every portrait mounts its own hair and drops it again, and with it the only
// users of its shaders: choosing a weapon compiled the same four each time.
// Keep one portrait's programs for the next, until the next battle.
const heldPrograms = new WeakMap();

function releaseHeldPrograms(showcase) {
  const held = heldPrograms.get(showcase);
  if (!held) return;
  heldPrograms.delete(showcase);
  for (const program of held.programs) held.release(program);
}

function holdPrograms(showcase, root) {
  const renderer = showcase.r, release = renderer?.info?._iwReleaseProgram;
  if (!release || !root?.traverse) return;
  const programs = new Set();
  root.traverse(object => {
    for (const material of [object.material].flat()) {
      // Three renames the shaders of a ShaderMaterial once it is gone.
      if (!material || material.isShaderMaterial || !renderer.properties.has(material)) continue;
      renderer.properties.get(material).programs?.forEach(program => programs.add(program));
    }
  });
  if (!programs.size) return;   // never drawn: keep what the last one left
  for (const program of programs) program.usedTimes++;
  releaseHeldPrograms(showcase);
  heldPrograms.set(showcase, { programs, release });
}

function clearPortraitPointers(showcase) {
  showcase._portraitPreparedCharacter = null;
  showcase._portraitActiveCharacter = null;
  const waiting = showcase._lockerPortraitWait;
  if (waiting) clearTimeout(waiting.timer);
  showcase._lockerPortraitWait = null;
  const locker = showcase._lockerPortraitCharacter;
  showcase._lockerPortraitCharacter = null;
  if (locker) {
    showcase.scene.remove(locker.root);
    holdPrograms(showcase, locker.root);
    locker.dispose?.();
  }
}

// A slow profile pack can finish after the normal queue wait. Retain at most
// one detached load per Showcase, without blocking other portrait requests.
const lateProfileWaits = new WeakMap();

function hasLiveProfileRequest(job) {
  return job.cbs.some(cb => !cb.profilePortraitCurrent || cb.profilePortraitCurrent());
}

function clearLateProfileWait(showcase, wait = lateProfileWaits.get(showcase), dispose = true) {
  if (!wait || lateProfileWaits.get(showcase) !== wait) return;
  lateProfileWaits.delete(showcase);
  clearTimeout(wait.timer);
  if (dispose) {
    const index = showcase._pq.indexOf(wait.job);
    if (index !== -1) showcase._pq.splice(index, 1);
    wait.character.dispose?.();
  }
}

function abandonLateProfileWait(showcase, wait) {
  if (!wait || lateProfileWaits.get(showcase) !== wait) return;
  clearLateProfileWait(showcase, wait);
  // Settle the opted-in owner only after this job is no longer joinable.
  for (const cb of wait.job.cbs.splice(0)) {
    try { cb.profilePortraitAbandoned?.(); } catch (error) { console.error('[showcase] portrait cb', error); }
  }
}

function releasePendingPortraitTargets(showcase) {
  if (showcase._portraitReleasePending) showcase._releasePortraitTargets?.(false);
}

function requeuePortraitJob(showcase, job) {
  if (showcase._portraitJob !== job) return;
  if (!job.cbs.length) {
    showcase._portraitJob = null;
    clearPortraitPointers(showcase);
    releasePendingPortraitTargets(showcase);
    return;
  }
  const duplicate = showcase._pq.findIndex((queued) => queued !== job && queued.key === job.key);
  if (duplicate >= 0) job.cbs.push(...showcase._pq.splice(duplicate, 1)[0].cbs);
  const existing = showcase._pq.indexOf(job);
  if (existing >= 0) showcase._pq.splice(existing, 1);
  showcase._pq.unshift(job);
  showcase._portraitJob = null;
  clearPortraitPointers(showcase);
}

function suspendPortraitTask(showcase, overlayModes, G) {
  if (!portraitModeProtected(showcase, overlayModes, G)) return false;
  if (showcase._portraitTask) {
    cancelIdle(showcase._portraitTask);
    showcase._portraitTask = null;
  }
  if (showcase._portraitJob) requeuePortraitJob(showcase, showcase._portraitJob);
  releaseHeldPrograms(showcase);
  return true;
}

export function installPortraitWork(Showcase, G, copyCanvas, overlayModes) {
  if (!Showcase?.prototype || Object.hasOwn(Showcase.prototype, PORTRAIT_WORK_INSTALLED)) return;
  Object.defineProperty(Showcase.prototype, PORTRAIT_WORK_INSTALLED, { value: true });
  // The native target owner knows queued work and GPU readbacks. Staging moves
  // one job out of that queue before rendering, so include its live callbacks
  // in the same ownership check rather than creating another release policy.
  const releasePortraitTargets = Showcase.prototype._releasePortraitTargets;
  if (releasePortraitTargets) {
    Showcase.prototype._releasePortraitTargets = function releaseStagedPortraitTargets(final = false) {
      if (!final && this._portraitJob?.cbs?.length) {
        this._portraitReleasePending = true;
        return false;
      }
      return releasePortraitTargets.call(this, final);
    };
  }
  const nativeRender = Showcase.prototype.render;
  if (typeof nativeRender === 'function') {
    Showcase.prototype.render = function renderWithPortraitGuard() {
      suspendPortraitTask(this, overlayModes, G);
      const waiting = this._lockerPortraitWait?.job;
      if (waiting && !waiting.cbs.length) requeuePortraitJob(this, waiting);
      return nativeRender.apply(this, arguments);
    };
  }
  const nativeHide = Showcase.prototype.hide;
  if (typeof nativeHide === 'function') {
    Showcase.prototype.hide = function hideWithPortraitGuard() {
      const result = nativeHide.apply(this, arguments);
      suspendPortraitTask(this, overlayModes, G);
      // Equipping on the weapon screen hides the unused stage too. A battle
      // closes its screen first, so nothing is carried into one.
      if (G.game?.menus?.current !== 'loadout') releaseHeldPrograms(this);
      return result;
    };
  }
  const nativePortraitStep = Showcase.prototype._portraitStep;
  Showcase.prototype._portraitStep = function stagedPortraitStep() {
    const late = lateProfileWaits.get(this);
    if (late && !hasLiveProfileRequest(late.job)) abandonLateProfileWait(this, late);
    if (suspendPortraitTask(this, overlayModes, G)) return;
    // Home can mount before the first showcase.update(), and static menus
    // don't tick it. Start its one-time compile only for live queued work.
    if (!this._warmState && G.env && this._pq.some(job => job.cbs.length)) this._warmup();
    if (!this._portraitCharacter && this._warmState === 'done' && typeof this._createPortraitCharacter === 'function') {
      this._portraitCharacter = this._createPortraitCharacter();
    }
    if (this._lockerPortraitWait) {
      const waiting = this._lockerPortraitWait.job;
      if (waiting.cbs.length) return;
      requeuePortraitJob(this, waiting);
    }
    const needsMountedHead = (req) => req?.locker === true || req?.referenceHead === true;
    if (!this._portraitCharacter && !needsMountedHead(this._portraitJob?.req) && !needsMountedHead(this._pq[0]?.req)) {
      return nativePortraitStep.call(this);
    }
    const maxInFlight = (G.game?.mobile?.touch || G.mobile?.touch) ? 1 : 2;
    if (this._warmState !== 'done' || (this._pflight || 0) >= maxInFlight || this._portraitTask) return;
    if (!this._portraitJob) {
      while (this._pq.length) {
        const next = this._pq.shift();
        if (!next?.cbs?.length) continue;
        const cached = this._pcache?.get(next.key);
        if (cached) {
          for (const cb of next.cbs.slice()) {
            try { cb(copyCanvas(cached)); } catch (error) { console.error('[showcase] portrait cb', error); }
          }
          continue;
        }
        const inFlight = this._portraitInFlight?.get(next.key);
        if (inFlight) {
          inFlight.push(...next.cbs);
          continue;
        }
        this._portraitJob = next;
        break;
      }
    }
    const job = this._portraitJob;
    if (!job) { this._portraitJob = null; releasePendingPortraitTargets(this); return; }
    if ((this._pflight || 0) > 0 && this._prt8 && this._prt8.width !== portraitTargetSize(job.req)) {
      requeuePortraitJob(this, job);
      return;
    }
    if (job._portraitCacheEpoch == null) job._portraitCacheEpoch = this._portraitCacheEpoch || 0;
    const cacheEpoch = job._portraitCacheEpoch;
    const started = performance.now();
    let step = 0;
    let animation = null, character = null;
    let cacheable = true;
    const run = (callback) => {
      this._portraitTask = scheduleIdle(this, (deadline) => {
        this._portraitTask = null;
        if (this._portraitJob !== job) return;
        if (job.cbs.length === 0) {
          this._portraitJob = null;
          clearPortraitPointers(this);
          releasePendingPortraitTargets(this);
          return;
        }
        if (portraitModeProtected(this, overlayModes, G)) {
          requeuePortraitJob(this, job);
          return;
        }
        try { callback(deadline); } catch (error) {
          console.error('[showcase] staged portrait', error);
          if (this._portraitJob === job) this._portraitJob = null;
          clearPortraitPointers(this);
          finish(null);
        }
      });
    };
    const finish = (canvas) => {
      this.portraitMs = performance.now() - started;
      for (const cb of job.cbs.slice()) { try { cb(canvas ? copyCanvas(canvas) : null); } catch (error) { console.error('[showcase] portrait cb', error); } }
      const retained = canvas && cacheable && cachePortrait(this, job.key, canvas, !!G.game?.mobile?.touch, cacheEpoch);
      if (canvas && !retained) releasePortrait(canvas);
      if (this._portraitJob === job) this._portraitJob = null;
      releasePendingPortraitTargets(this);
    };
    const render = () => {
      if (portraitModeProtected(this, overlayModes, G)) {
        requeuePortraitJob(this, job);
        return;
      }
      if ((this._pflight || 0) > 0 && this._prt8 && this._prt8.width !== portraitTargetSize(job.req)) {
        requeuePortraitJob(this, job);
        return;
      }
      let read;
      try {
        this._portraitActiveCharacter = character;
        read = this._renderPortrait(job.req);
      } catch (error) {
        console.error('[showcase] portrait', error);
        clearPortraitPointers(this);
        finish(null);
        return;
      }
      clearPortraitPointers(this);
      if (!read) { finish(null); return; }
      this._pflight = (this._pflight || 0) + 1;
      if (this._portraitJob === job) this._portraitJob = null;
      const inFlight = this._portraitInFlight || (this._portraitInFlight = new Map());
      inFlight.set(job.key, job.cbs);
      const clearInFlight = () => {
        if (this._portraitInFlight?.get(job.key) === job.cbs) this._portraitInFlight.delete(job.key);
      };
      Promise.resolve(read).then((canvas) => {
        this._pflight--; clearInFlight(); finish(canvas);
      }, (error) => {
        this._pflight--; clearInFlight(); console.error('[showcase] portrait read', error); finish(null);
      });
    };
    const fullFigure = job.req.referenceHead === true && job.req.kind?.startsWith('hero');
    const update = (deadline) => {
      // Keep all 14 pose steps, but use spare idle time for the large figure
      // instead of waiting another frame after each cheap step.
      const limit = fullFigure ? Math.min(14, step + 4) : step + 1;
      do {
        animation.time = step / 30;
        character.update(1 / 30, animation);
        step++;
      } while (step < limit && deadline?.timeRemaining?.() > 2);
      if (step < 14) run(update); else run(render);
    };
    const prepare = () => {
      animation = this._anim();
      this._portraitPreparedCharacter = character;
      step = 0;
      run(update);
    };
    run(() => {
      const locker = job.req.locker === true;
      const profileHead = !locker && job.req.referenceHead === true;
      if (profileHead) {
        const wait = lateProfileWaits.get(this);
        if (wait?.job === job && wait.ready) {
          clearLateProfileWait(this, wait, !hasLiveProfileRequest(job));
          if (!hasLiveProfileRequest(job)) { finish(null); return; }
          character = wait.character;
          this._lockerPortraitCharacter = character;
          prepare();
          return;
        }
        abandonLateProfileWait(this, wait);
        if (!hasLiveProfileRequest(job)) { finish(null); return; }
      }
      if (locker || profileHead) {
        // The locker's weapon appearance preference can change while this job waits for idle.
        // Never draw a different appearance under the previous cache key.
        if (locker && this._lockerPortraitKey && !job.key.startsWith(this._lockerPortraitKey(job.req) + '|')) {
          this._portraitJob = null;
          clearPortraitPointers(this);
          finish(null);
          return;
        }
        // Mounted pack hair is requested during construction. Recycling a prepared native
        // Character leaves its first external hair/eyes attached to later option tiles.
        character = new this.CharacterClass({
          color: this._c2.set(job.req.color || this.color).clone(),
          weapon: job.req.weapon || 'shooter', weaponOpponentColor: job.req.weaponOpponentColor,
          style: { ...job.req.style }, name: 'portrait', isLocal: false,
          weaponAppearancePreview: locker, sourceMotion: false,
        });
        this._lockerPortraitCharacter = character;
        if (locker) character._lockerPreview = true;
        character.setLod?.(locker || fullFigure ? 'hero' : 'game');
        character.setDance(fullFigure ? 'weapon_display' : (job.req.kind === 'body' || job.req.kind === 'heroRoller' ? 'lobby_pose' : 'menu_idle'));
        // A still portrait should not capture part of the transition from
        // the unarmed idle, which can pull a support hand off the grip.
        if (fullFigure) character.wDance = 1;
        const ready = character._localOctolingHeadReady;
        if (!ready) {
          if (profileHead) {
            // Keep the menu glyph, not a stale native head under this profile key.
            clearPortraitPointers(this);
            finish(null);
          } else prepare();
          return;
        }
        const ticket = { job, timer: null };
        this._lockerPortraitWait = ticket;
        const resume = (model) => {
          if (this._lockerPortraitWait !== ticket || this._portraitJob !== job) return;
          clearTimeout(ticket.timer);
          this._lockerPortraitWait = null;
          if (!job.cbs.length || portraitModeProtected(this, overlayModes, G)) {
            requeuePortraitJob(this, job);
            return;
          }
          // A provisional native image can satisfy this caller but cannot
          // poison the exact pack key or be replaced under the renderer.
          if (!model) {
            if (profileHead) {
              clearPortraitPointers(this);
              finish(null);
              return;
            }
            cacheable = false;
            character._skipLocalReferenceHead = true;
          }
          run(prepare);
        };
        let late;
        ticket.timer = setTimeout(() => {
          if (!profileHead || !hasLiveProfileRequest(job)) { resume(null); return; }
          if (this._lockerPortraitWait !== ticket || this._portraitJob !== job) return;
          this._lockerPortraitWait = null;
          this._lockerPortraitCharacter = null;
          this._portraitJob = null;
          late = { job, character, ready: false, timer: null };
          lateProfileWaits.set(this, late);
          late.timer = setTimeout(() => abandonLateProfileWait(this, late), 6800);
          releasePendingPortraitTargets(this);
        }, 1200);
        Promise.resolve(ready).then(model => {
          if (!late) { resume(model); return; }
          if (lateProfileWaits.get(this) !== late) return;
          if (!model || !hasLiveProfileRequest(job)) { abandonLateProfileWait(this, late); return; }
          // The deadline bounds loading. A hidden tab can defer the next
          // portrait frame indefinitely after the model is already mounted.
          clearTimeout(late.timer);
          late.timer = null;
          late.ready = true;
          const duplicate = this._pq.find(x => x.key === job.key);
          if (duplicate) {
            job.cbs.push(...duplicate.cbs);
            this._pq.splice(this._pq.indexOf(duplicate), 1, job);
          } else this._pq.push(job);
        }, () => {
          if (late) abandonLateProfileWait(this, late);
          else resume(null);
        });
        return;
      }
      character = portraitCharacterFor(this, job.req);
      if (!character || typeof character.resetPortraitForRequest !== 'function') throw new Error('portrait pool not ready');
      character.resetPortraitForRequest(job.req);
      prepare();
    });
  };

  const renderPortraitRun = Showcase.prototype._renderPortraitRun;
  Showcase.prototype._renderPortraitRun = function renderPooledPortrait(req, size, kind, renderer) {
    this._portraitActiveCharacter = this._portraitPreparedCharacter || null;
    try { return renderPortraitRun.call(this, req, size, kind, renderer); }
    finally { this._portraitPreparedCharacter = null; this._portraitActiveCharacter = null; }
  };

  const dispose = Showcase.prototype.dispose;
  Showcase.prototype.dispose = function disposePortraitPool() {
    cancelIdle(this._portraitTask); this._portraitTask = null; this._portraitJob = null;
    this._portraitInFlight?.clear();
    clearLateProfileWait(this);
    clearPortraitPointers(this);
    releaseHeldPrograms(this);
    for (const key of ['_portraitCharacter', '_portraitOtherCharacter']) {
      const character = this[key];
      if (!character) continue;
      this.scene.remove(character.root);
      character.dispose?.();
      this[key] = null;
    }
    return dispose.call(this);
  };
}
