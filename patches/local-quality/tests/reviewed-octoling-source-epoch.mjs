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
export function restoreReviewedOctolingOwner(rel,source) {
 const owner=owners[rel];
 if(!owner)return source;
 assert.equal(blob(source),owner.after,'complete current raw Octoling owner: '+rel);
 const prior=owner.hunks.reduce((s,[before,after])=>once(s,after,before),source);
 assert.equal(blob(prior),owner.before,'complete prior raw Octoling owner: '+rel);
 const replay=owner.hunks.reduce((s,[before,after])=>once(s,before,after),prior);
 assert.equal(replay,source,'exact replay of Octoling raw edits: '+rel);
 return prior;
}
