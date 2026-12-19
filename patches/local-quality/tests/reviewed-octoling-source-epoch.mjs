import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Exact raw edits from the reviewed pre-Octoling source to the current source.
// Only the text-only historical lanes use these reversible owners; all live
// model and pose fixtures still use the unmodified current source pipeline.
const owners = {
  "src/game/character.js": {
    "before": "d9979a6c4b98614a91ad79fc9f55096812c5ae70",
    "after": "76806efbba20dcebc13b4954d1485f2388e9664d",
    "hunks": [
      [
        "import * as THREE from 'three';\n// Optional source clip engine: keep the 5 MiB startup/offline graph independent of retarget assets.\n",
        "import * as THREE from 'three';\nimport { octopusGeometry, createOctopusSwimMaterials, requestLocalOctopusAsset, localOctopusAssetRetryAt } from './octoling-swim.js';\nimport { beginLocalOctolingHead } from './octoling-local-model.js';\n// Optional source clip engine: keep the 5 MiB startup/offline graph independent of retarget assets.\n"
      ],
      [
        "    pending.ready = this._sourceMotionLoader;\n  }\n",
        "    pending.ready = this._sourceMotionLoader;\n    this._localOctolingHeadReady = beginLocalOctolingHead(this);\n  }\n"
      ],
      [
        "  _buildSquid() {\n    const sh = getKidShared().squid;\n    const pivot = new THREE.Group(); this.squidRoot.add(pivot);\n",
        "  _buildSquid() {\n    const octo = this.style.species === 'octoling';\n    const sh = octo ? octopusGeometry() : getKidShared().squid;\n    // Keep an actor's selected asset stable during LOD transitions.\n    this.octopusAsset = octo && sh.kind === 'octopus-archive' ? sh : null;\n    const mats = octo ? createOctopusSwimMaterials(this.color,this.octopusAsset) :\n      { body:this.mats.squid, ghost:this.mats.squidGhost, dark:this.mats.dark, eyes:this.mats.eye };\n    if (octo) this._ownMats.push(...Object.values(mats));\n    const pivot = new THREE.Group(); this.squidRoot.add(pivot);\n"
      ],
      [
        "    this.squid = { pivot, body, ghost, dark, eyes };\n    this.squidRoot.visible = false;\n",
        "    this.squid = { pivot, body, ghost, dark, eyes };\n    this.squid.kind=sh.kind ?? 'squid';\n    if(octo){body.material=mats.body;ghost.material=mats.ghost;dark.material=mats.dark;eyes.material=mats.eyes;}\n    pivot.name=octo?'Octoling swim form':'Inkling swim form';\n    this.squidRoot.visible = false;\n"
      ],
      [
        "    if (!this.squid || !this.tank) return;\n    const K = getKidShared(TIERS[t]), sq = K.squid, T = K.tank;\n    if (sq && sq.body) {\n      let body = sq.body;\n      if (t === T_FAR && body === getKidShared('game').squid?.body) body = farGeometry(body, 1500);\n      this.squid.body.geometry = body; this.squid.ghost.geometry = body;\n",
        "    if (!this.squid || !this.tank) return;\n    const K = getKidShared(TIERS[t]), T = K.tank;\n    const octo=this.style.species==='octoling';\n    const sq=octo?octopusGeometry(TIERS[t],this.octopusAsset):K.squid;\n    if (sq && sq.body) {\n      let body = sq.body;\n      if (!octo && t === T_FAR && body === getKidShared('game').squid?.body) body = farGeometry(body, 1500);\n      this.squid.body.geometry = body; this.squid.ghost.geometry = body;\n"
      ],
      [
        "    this.squidRoot.visible = sU > 0.001;\n  }\n",
        "    this.squidRoot.visible = sU > 0.001;\n    if (this.squidRoot.visible && this.style.species === 'octoling' && !this.octopusAsset && !this._sourceMotionDisposed) {\n      if (this._pendingOctopusAsset) {\n        this._applyOctopusAsset(this._pendingOctopusAsset);\n        this._pendingOctopusAsset = null;\n      } else if (!this._octopusAssetRequested &&\n          (this._octopusAssetRetryAt === undefined ||\n           (this._octopusAssetRetryAt !== Infinity && performance.now() >= this._octopusAssetRetryAt))) {\n        const request = requestLocalOctopusAsset();\n        if (!request) this._octopusAssetRetryAt = localOctopusAssetRetryAt();\n        else {\n          this._octopusAssetRequested = true;\n          request.then(asset => {\n            if (this._sourceMotionDisposed || this.style.species !== 'octoling') return;\n            // A completion never touches the actor's meshes. Apply only on a visible tick.\n            if (asset) this._pendingOctopusAsset = asset;\n            else {\n              this._octopusAssetRequested = false;\n              this._octopusAssetRetryAt = localOctopusAssetRetryAt();\n            }\n          });\n        }\n      }\n    }\n  }\n\n  _applyOctopusAsset(asset) {\n    const { body, ghost, dark, eyes } = this.squid;\n    const rig = this.sourceMotion?.squidRig;\n    const mats = createOctopusSwimMaterials(this.color, asset);\n    for (const [part, mesh] of Object.entries({ body, ghost, dark, eyes })) {\n      const oldIndex = this._ownMats.indexOf(mesh.material);\n      if (oldIndex >= 0) this._ownMats[oldIndex] = mats[part];\n      else this._ownMats.push(mats[part]);\n      mesh.material.dispose();\n      mesh.material = mats[part];\n      if (rig?.oldMeshes[part]) rig.oldMeshes[part].material = mats[part];\n      mesh.geometry = asset[part === 'ghost' ? 'body' : part];\n    }\n    this.octopusAsset = asset;\n    this.squid.kind = asset.kind;\n    rig?.refreshGeometry();\n  }\n"
      ],
      [
        "    sq.eyes.scale.set(1, Math.max(0.08, 1 - 0.92 * bk), 1); sq.eyes.position.y = 0.09 * (1 - sq.eyes.scale.y);\n    const ghost = local && this.isLocal;\n",
        "    sq.eyes.scale.set(1, Math.max(0.08, 1 - 0.92 * bk), 1); sq.eyes.position.y = 0.09 * (1 - sq.eyes.scale.y);\n    if (sq.kind==='octopus-original') { sq.dark.scale.y=sq.eyes.scale.y; sq.dark.position.y=sq.eyes.position.y; }\n    const ghost = local && this.isLocal;\n"
      ]
    ]
  },
  "src/game/motion/source-controller.js": {
    "before": "111747a0ab4141af1cb3c58258e6ca24b88716f2",
    "after": "8bdc61a89874dbfdee3b8807307272dd5844a2d8",
    "hunks": [
      [
        " updateSquid(dt,s){\n  if(!this.active||this.character.sqScale<=0.001)return false;\n  let name,frame;\n",
        " updateSquid(dt,s){\n  if(!this.active||!this.squidRig||this.character.sqScale<=0.001)return false;\n  let name,frame;\n"
      ]
    ]
  }
};

function blob(source){
 return createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
}
function once(source,from,to){
 assert.equal(source.split(from).length,2,'exact reviewed Octoling owner anchor');
 return source.replace(from,to);
}
// Round 2 is a separate raw Character owner. Only its exact epoch may
// be peeled before verifying the already-sealed Octoling and render epochs.
const round2CharacterAfter = '6868c749c2c2e34cada4a02a151878a35cc02aab';
const round2CharacterHunks = [
  ["const _vVH = new THREE.Vector2(), _lodC = new THREE.Vector3(), _lodK = new THREE.Vector3();\n// far-tier triangle targets per part (decimated from the game tier when the builders give no far mesh)\nconst FAR_TRIS = { skin: 2600, cloth: 3800, hair: 2000, eyes: 260 };\nlet _warmRT = null;\n// G.env.getSkyColors() builds a new object per call: one shared snapshot, refreshed ~4×/s (its colours are live\n// references anyway; only the sun intensity / night numbers are copied) — no per-kid per-frame allocation\n", "const _vVH = new THREE.Vector2(), _lodC = new THREE.Vector3(), _lodK = new THREE.Vector3();\n// far-tier triangle targets per part (decimated from the game tier when the builders give no far mesh)\nconst FAR_TRIS = { skin: 2600, cloth: 3800, hair: 2000, eyes: 260 };\nconst FAR_TRIS_MOBILE = { skin: 1100, cloth: 1600, hair: 800, eyes: 160 };\nconst LOD_MEDIUM_FAR_NONLOCAL = Object.freeze({ ...LOD_QUALITY.medium, far: 145 });\nlet _warmRT = null;\n// G.env.getSkyColors() builds a new object per call: one shared snapshot, refreshed ~4×/s (its colours are live\n// references anyway; only the sun intensity / night numbers are copied) — no per-kid per-frame allocation\n"],
  ["    if (t === T_FAR) {\n      const gp = this._tierParts(T_GAME), byKey = {};\n      for (const p of gp) byKey[p.key] = p.geo;\n      for (const p of parts) {\n        const tgt = FAR_TRIS[p.key] ?? 500, n = p.geo.index ? p.geo.index.count / 3 : p.geo.attributes.position.count / 3;\n        if (p.geo === byKey[p.key] || n > tgt * 1.5) p.geo = farGeometry(p.geo, tgt);\n        if (p.key !== 'skin' && p.key !== 'cloth') p.shadow = false;   // far: only the body's bulk casts\n      }\n    }\n", "    if (t === T_FAR) {\n      const gp = this._tierParts(T_GAME), byKey = {};\n      for (const p of gp) byKey[p.key] = p.geo;\n      const q = G.settings?.quality || 'high';\n      const mobileFar = (q === 'medium' || q === 'low') && G.perfFlags?.charFarDecimate !== false;\n      const targets = mobileFar ? FAR_TRIS_MOBILE : FAR_TRIS;\n      const gate = mobileFar ? 1.15 : 1.5;\n      for (const p of parts) {\n        const tgt = targets[p.key] ?? 500, n = p.geo.index ? p.geo.index.count / 3 : p.geo.attributes.position.count / 3;\n        if (p.geo === byKey[p.key] || n > tgt * gate) p.geo = farGeometry(p.geo, tgt);\n        if (p.key !== 'skin' && p.key !== 'cloth') p.shadow = false;   // far: only the body's bulk casts\n      }\n    }\n"],
  ["      if (L.f >= 1) this._setTier(L.to);\n      return;\n    }\n    const Q = LOD_QUALITY[G.settings?.quality] || LOD_QUALITY.high;\n    let want;\n    const px = L.px = this._screenPx();\n    if (L.force >= 0) want = L.force;\n    else if (!this.inWorld) want = Q.menu;\n    else if (px <= 0) want = L.tier;\n    else want = pickTier(px, L.tier, Q, this.isLocal ? Q.heroLocal : Q.hero);\n    if (want === L.tier) return;\n    // not drawn yet, hidden, or out of a match: switch at once (nothing to pop); on screen: cross-fade\n    if (!this._rendered || !this.visible || !this.inWorld || dt <= 0 || L.force >= 0) { this._setTier(want); return; }\n    this._startFade(want);\n  }\n\n", "      if (L.f >= 1) this._setTier(L.to);\n      return;\n    }\n    const Q = LOD_QUALITY[q] || LOD_QUALITY.high;\n    // The display tier also selects lifeLv for breath, pose and shared\n    // recoil RNG. Offline shots read this rig, so the aggressive tier policy\n    // is an explicit diagnostic only, not a default rendering optimization.\n    const mobileLod = (q === 'medium' || q === 'low') && G.perfFlags?.charLodPolicy === true;\n    let want;\n    const px = L.px = this._screenPx();\n    if (L.force >= 0) want = L.force;\n    else if (!this.inWorld) want = Q.menu;\n    else if (px <= 0) want = L.tier;\n    else {\n      // Protect local player, close actors, and currently aimed target from early :far downgrade.\n      const aimPt = !this.isLocal && mobileLod ? G.match?.local?.aimPoint : null;\n      const aimed = !!(aimPt && _lodK.distanceToSquared(aimPt) < 4.84);\n      const qPick = (q === 'medium' && mobileLod && !this.isLocal && !aimed) ? LOD_MEDIUM_FAR_NONLOCAL : Q;\n      want = pickTier(px, L.tier, qPick, this.isLocal ? qPick.heroLocal : qPick.hero);\n    }\n    if (want === L.tier) return;\n    // not drawn yet, hidden, or out of a match: switch at once (nothing to pop); on screen: cross-fade\n    // On medium/low, switch non-local game <-> far immediately to avoid 0.3s double-draw & discard Early-Z stalls.\n    const skipFade = mobileLod && !this.isLocal &&\n      ((L.tier === T_GAME && want === T_FAR) || (L.tier === T_FAR && want === T_GAME));\n    if (!this._rendered || !this.visible || !this.inWorld || dt <= 0 || L.force >= 0 || skipFade) { this._setTier(want); return; }\n    this._startFade(want);\n  }\n\n"],
  ["  // instance per frame with one reused state object. Near/far LOD by camera distance (far = merged static weapon).\n  _animWeapon(dt, s, w) {\n    let near = true;\n    if (this.inWorld && !this.isLocal && G.camera) near = G.camera.position.distanceToSquared(this.root.position) < 15 * 15;\n    // a far-tier kid holds the merged weapon, decimated like the body (a 4–6k-tri gun on a 60 px kid is all waste)\n    const farT = this.lod.tier === T_FAR && this.lod.to < 0;\n    if (farT) near = false;\n    for (let x = w; x; x = x.left) {\n      if (x.farDec === farT) continue;\n      x.farDec = farT;\n      x.bodyFar.geometry = farT ? farGeometry(x.def.body, 700) : x.def.body; x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300) : x.def.ink;\n", "  // instance per frame with one reused state object. Near/far LOD by camera distance (far = merged static weapon).\n  _animWeapon(dt, s, w) {\n    let near = true;\n    const wq = G.settings?.quality || 'high';\n    // The composed helper also selects the brush's contact geometry before\n    // solving its pose. Preserve the stock distance except in the diagnostic.\n    const nearDist = (wq === 'medium' || wq === 'low') && G.perfFlags?.charLodPolicy === true ? 10 : 15;\n    if (this.inWorld && !this.isLocal && G.camera) near = G.camera.position.distanceToSquared(this.root.position) < nearDist * nearDist;\n    // a far-tier kid holds the merged weapon, decimated like the body (a 4–6k-tri gun on a 60 px kid is all waste)\n    const farT = this.lod.tier === T_FAR && this.lod.to < 0;\n    if (farT) near = false;\n    for (let x = w; x; x = x.left) {\n      const wg = x.off?.userData?.iwWeaponGlass;\n      if (wg) {\n        // Most glass can be culled at range. Silhouette-defining shells opt in\n        // explicitly on their model definition, not by material or family.\n        const showGlass = !farT || x.def.keepWeaponGlassAtFar === true;\n        if (wg.visible !== showGlass) wg.visible = showGlass;\n      }\n      if (x.farDec === farT) continue;\n      x.farDec = farT;\n      x.bodyFar.geometry = farT ? farGeometry(x.def.body, 700) : x.def.body; x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300) : x.def.ink;\n"],
];
const localPerfCharacterAfter = "69659917b10613c2f470076936cf3c33e8d70979";
const localPerfCharacterHunks = [["      const mobileFar = (q === 'medium' || q === 'low') && G.perfFlags?.charFarDecimate !== false;\n", "      const mobile = G.game?.mobile ?? G.mobile;\n      const mobileFar = (q === 'medium' || q === 'low' || !!mobile?.touch) && G.perfFlags?.charFarDecimate !== false;\n"], ["    const form = s.form || 'kid';\n    this.grounded = s.grounded ?? true;\n    if (form !== this.form) {\n", "    const form = s.form || 'kid';\n    const formChanged = form !== this.form;\n    this.grounded = s.grounded ?? true;\n    if (formChanged) {\n"], ["    this._updateFormScales(dt);\n    if (this.sourceMotion?.active) this.sourceMotion.applyForm();\n\n    // an external head turn applied after our last update (the showcase lobby glance): yaw of (now \u00b7 ours\u207b\u00b9)\n", "    this._updateFormScales(dt);\n    if (this.sourceMotion?.active) this.sourceMotion.applyForm();\n\n    // Local player visual-only deferral on intermediate fixed catch-up ticks:\n    // keep clocks, inputs, root tracking, states, sourceMotion and form lifecycle\n    // per tick, and defer pose/feet/squid/materials/LOD until the drawn tick.\n    const clock = G?.game?.s3Clock;\n    const isLocalChar = !!(s.isLocal || this.isLocal || (G.match?.local && s === G.match.local));\n    const combatActive = !!(s.firing || s.subAim || s.rolling || s.charge > 0);\n    if (isLocalChar && !formChanged && !combatActive && clock?.advancing === true && clock.finalTick === false &&\n        this.inWorld && G.match && !G.match.opts?.range && this.s3IntermediateTickBudget !== false) {\n      this._localVisualDeferredDt = (this._localVisualDeferredDt || 0) + dt;\n      return;\n    }\n    const owedVisualDt = this._localVisualDeferredDt || 0;\n    if (owedVisualDt > 0) {\n      this._localVisualDeferredDt = 0;\n      dt = clamp(dt + owedVisualDt, 0, 0.1);\n    }\n\n    // an external head turn applied after our last update (the showcase lobby glance): yaw of (now \u00b7 ours\u207b\u00b9)\n"], ["    if (this.kidScale > 0.001 && shown) {\n      if (!this.sourceMotion?.active) this._updateFeet(dt, s);\n      this._buildPose(dt, s);\n      this._applyPose(dt, s);\n    } else { this.feetValid = false; this.headInit = false; this._headSet = false; }\n    if (shown) this._updateSquid(dt, s); else this.sqInit = false;\n    this._updateMaterials(dt, s);\n    this._updateLod(dt);\n", "    const tickDt = this._dt;\n    this._dt = dt;\n    try {\n      if (this.kidScale > 0.001 && shown) {\n        if (!this.sourceMotion?.active) this._updateFeet(dt, s);\n        this._buildPose(dt, s);\n        this._applyPose(dt, s);\n      } else { this.feetValid = false; this.headInit = false; this._headSet = false; }\n    if (shown) this._updateSquid(dt, s); else this.sqInit = false;\n    this._updateMaterials(dt, s);\n      this._updateLod(dt);\n    } finally {\n      this._dt = tickDt;\n    }\n"]];
export function restoreReviewedOctolingOwner(rel,source) {
 if(rel==='src/game/character.js' && blob(source)===localPerfCharacterAfter){
  const localPerf=source;
  source=localPerfCharacterHunks.reduce((s,[before,after])=>once(s,after,before),source);
  assert.equal(blob(source),round2CharacterAfter,'complete pre-local-perf raw Character owner');
  const replay=localPerfCharacterHunks.reduce((s,[before,after])=>once(s,before,after),source);
  assert.equal(replay,localPerf,'exact replay of local-perf raw Character edits');
 }
 if(rel==='src/game/character.js' && blob(source)===round2CharacterAfter){
  const round2=source;
  source=round2CharacterHunks.reduce((s,[before,after])=>once(s,after,before),source);
  assert.equal(blob(source),owners[rel].after,'complete pre-Round-2 raw Character owner');
  const replay=round2CharacterHunks.reduce((s,[before,after])=>once(s,before,after),source);
  assert.equal(replay,round2,'exact replay of Round-2 raw Character edits');
 }
 const owner=owners[rel];
 if(!owner)return source;
 assert.equal(blob(source),owner.after,'complete current raw Octoling owner: '+rel);
 const prior=owner.hunks.reduce((s,[before,after])=>once(s,after,before),source);
 assert.equal(blob(prior),owner.before,'complete prior raw Octoling owner: '+rel);
 const replay=owner.hunks.reduce((s,[before,after])=>once(s,before,after),prior);
 assert.equal(replay,source,'exact replay of Octoling raw edits: '+rel);
 return prior;
}
