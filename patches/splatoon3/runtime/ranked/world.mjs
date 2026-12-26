import { createTowerModel, SPLATOON3_TOWER_DIMENSIONS } from './tower-model.mjs';
import { createRankedStage } from './stages.mjs';
import { createZoneCoveragePair } from './zone-coverage-samples.mjs';
import { createSmallClamResources, createSmallClamInventory, updateSmallClamInventory, SMALL_CLAM_HALF_HEIGHT } from './small-clam-model.mjs';
import { createPowerClamResources } from './power-clam-model.mjs';
import { createClamBarrier } from './clam-presentation.mjs';
import { createClamBasketModel } from './clam-basket-model.mjs';
import { createRainmakerModel, createRainmakerPresentation } from './rainmaker-model.mjs';
import { createRainmakerBarrier, createRainmakerChargeAura } from './rainmaker-visuals.mjs';
import { createRainmakerCarrierMarker } from './rainmaker-carrier-marker.mjs';

// Shared with the separately bundled native ink mesh.
const SEPARATE_PAINT_MESH = Symbol.for('inkwave.separate-paint-mesh');
const TEAM_INK_FALLBACK = [0x35c9df, 0xf35bce];
const NEUTRAL = 0x9ceff2;
const EPSILON = 1e-6;
const INVALID_BEARING = [0, 0, 1];
const TOWER_NATIVE_TRIG = [Math.atan2, Math.cos, Math.sin];

const finite = Number.isFinite;
const validTeam = team => team === 0 || team === 1;
const vec = value => Array.isArray(value) && value.length >= 3 && finite(value[0]) && finite(value[1]) && finite(value[2])
  ? value : null;
const idKey = value => value === null || value === undefined ? '' : String(value);

function setVec(target, value) {
  const p = vec(value);
  if (p) target.set(p[0], p[1], p[2]);
  else if (value && finite(value.x) && finite(value.y) && finite(value.z)) target.copy(value);
  else target.set(0, 0, 0);
  return target;
}

function floorCellCenter(face, i, j, out) {
  return out.copy(face.origin)
    .addScaledVector(face.u, (i + 0.5) * face.cu)
    .addScaledVector(face.v, (j + 0.5) * face.cv)
    .addScaledVector(face.n, 0.06);
}

function zoneCaptureBand(zone) {
  return finite(zone?.heightTolerance) ? Math.max(0, zone.heightTolerance) + EPSILON : Infinity;
}
function zoneCaptureRadius(face) {
  return Math.max(0.08, Math.min(0.42, Math.hypot(face.cu, face.cv) * 0.72));
}
function zoneCaptureSeed(index, cell) {
  return ((index + 1) * 0x9e3779b1 + (cell + 1) * 0x85ebca6b) >>> 0;
}
function zoneCaptureGeometry(face, i, j, zone, band, radius, center) {
  floorCellCenter(face, i, j, center);
  let stampRadius = radius;
  if (band !== Infinity && (face.u.y || face.v.y)) {
    // A single sloped face can cross the height band. A face-restricted
    // splat can still reach adjacent cells on that face, so constrain only
    // stamps near an excluded cell. Blast splats include ancillary drops
    // out to 2.7 times the radius, beyond the main blob. Leave room for
    // the network's centimetre rounding of the
    // position and radius as well as floating point error.
    const reach = radius * 2.7 + 0.03;
    const diMax = Math.ceil(reach / face.cu + 0.5), djMax = Math.ceil(reach / face.cv + 0.5);
    let nearest = Infinity;
    for (let dj = Math.max(-djMax, -j); dj <= Math.min(djMax, face.nv - 1 - j); dj++) {
      for (let di = Math.max(-diMax, -i); di <= Math.min(diMax, face.nu - 1 - i); di++) {
        if (!di && !dj) continue;
        const du = di * face.cu, dv = dj * face.cv;
        // Ancillary droplets can claim a cell by touching its interior,
        // even when its centre is outside the splat.
        const distance = Math.hypot(Math.max(0, Math.abs(du) - face.cu / 2), Math.max(0, Math.abs(dv) - face.cv / 2));
        if (distance >= nearest || distance > reach) continue;
        if (Math.abs(center.y + du * face.u.y + dv * face.v.y - zone.center[1]) > band) nearest = distance;
      }
    }
    if (nearest < Infinity) {
      stampRadius = Math.min(radius, Math.max(0, (nearest - 0.03) / 2.7));
      // Keep a small stamp effective on the actual plane instead of losing
      // most of its radius to the normal offset used for indexing.
      center.addScaledVector(face.n, -0.06);
    }
  }
  return stampRadius;
}

// Debug inspection retains `center` without one persistent Vector3 per cell.
const zoneAreaTotals = new WeakMap();
class RankedZoneCell {
  constructor(face, cell, area, i, j) { this.face = face; this.cell = cell; this.area = area; this.i = i; this.j = j; }
  get center() { return floorCellCenter(this.face, this.i, this.j, this.face.origin.clone()); }
}
const packedZoneCells = new WeakMap();
function ownedZoneCells(lists,index){
  const record=packedZoneCells.get(lists)?.[index];
  if(!record)return null;
  // `defineProperty`/delete bypass the normal setter, so validate the exact
  // accessor before using the private representation as authoritative input.
  return Object.getOwnPropertyDescriptor(lists,index)?.get===record.getView?record:null;
}
const zoneCaptureLookups = new WeakMap();
function visitZoneCaptureCells(packed, cells, visit) {
  if (packed) {
    for (let n = 0; n < packed.cells.length; n++)
      visit(packed.faces[packed.faceIds[n]], packed.cells[n], packed.ii[n], packed.jj[n]);
    if (packed.captureOnly) for (const { face, cell, i, j } of packed.captureOnly) visit(face, cell, i, j);
  } else for (const { face, cell, i, j } of cells || []) visit(face, cell, i, j);
}
class ZoneCellBuilder {
  constructor(){this.cells=[];this.areas=[];this.ii=[];this.jj=[];this.faceIds=[];this.faces=[];this.faceMap=new Map();this.total=0;this.compatible=true;}
  push(face,cell,area,i,j){
    let id=this.faceMap.get(face);
    if(id===undefined){id=this.faces.length;this.faces.push(face);this.faceMap.set(face,id);}
    this.compatible &&= Number.isSafeInteger(cell)&&cell>=0&&cell<=0x7fffffff&&Number.isSafeInteger(i)&&i>=0&&i<=0x7fffffff&&Number.isSafeInteger(j)&&j>=0&&j<=0x7fffffff&&id<=0xffffffff;
    this.cells.push(cell);this.areas.push(area);this.ii.push(i);this.jj.push(j);this.faceIds.push(id);this.total+=area;
  }
  finish(){
    this.faceMap=null;
    if(!this.compatible)return this;
    this.cells=Int32Array.from(this.cells);this.ii=Int32Array.from(this.ii);this.jj=Int32Array.from(this.jj);
    this.faceIds=Uint32Array.from(this.faceIds);this.areas=Float64Array.from(this.areas);
    return this;
  }
  view(){
    const rows=Array.from(this.cells,(cell,i)=>Object.freeze(new RankedZoneCell(this.faces[this.faceIds[i]],cell,this.areas[i],this.ii[i],this.jj[i])));
    Object.freeze(rows);zoneAreaTotals.set(rows,this.total);return rows;
  }
}
function publishZoneCells(builders){
  const lists=new Array(builders.length),records=builders.map(b=>b.finish());
  packedZoneCells.set(lists,records);
  for(let index=0;index<records.length;index++){
    const record=records[index];let view;
    if(!record.compatible){lists[index]=record.view();records[index]=null;continue;}
    // Diagnostic callers receive the original immutable Array/Object shape
    // only on demand. Replacing a list always restores the generic path.
    record.getView=()=>view||(view=record.view());
    Object.defineProperty(lists,index,{enumerable:true,configurable:true,
      get:record.getView,
      set(value){view=value;records[index]=null;Object.defineProperty(lists,index,{value,writable:true,enumerable:true,configurable:true});}});
  }
  return lists;
}

function updateBlockBounds(block) {
  block.aabbMin.set(Infinity, Infinity, Infinity);
  block.aabbMax.set(-Infinity, -Infinity, -Infinity);
  const corner = block._rankedCorner || (block._rankedCorner = block.center.clone());
  for (let i = 0; i < 8; i++) {
    corner.copy(block.center)
      .addScaledVector(block.axes[0], (i & 1 ? 1 : -1) * block.half.x)
      .addScaledVector(block.axes[1], (i & 2 ? 1 : -1) * block.half.y)
      .addScaledVector(block.axes[2], (i & 4 ? 1 : -1) * block.half.z);
    block.aabbMin.min(corner);
    block.aabbMax.max(corner);
  }
}

function parseState(engine) {
  return engine?.rule?.state ?? engine?.state ?? {};
}

/**
 * Live ranked presentation and stage geometry for the active INKWAVE blockout.
 * Coordinates are calibrated to the current collision layouts; none are retail
 * Splatoon collision data. Rule state remains owned by the pure rule modules.
 */
export class RankedWorld {
  constructor(api, match, stage = createRankedStage(api?.G, match?.mode)) {
    this.api = api || {};
    this.G = api?.G || {};
    this.THREE = api?.THREE;
    if (!this.THREE) throw new TypeError('RankedWorld requires the runtime THREE namespace');
    this.match = match || null;
    this.mode = match?.mode ?? null;
    this.stage = stage;
    this.teamInk = [0, 1].map(team => {
      const value = this.G.teamColors?.[team]?.getHex?.() ?? this.G.teamHex?.[team];
      if (typeof value === 'string') return new this.THREE.Color(value).getHex();
      return finite(value) ? value : TEAM_INK_FALLBACK[team];
    });
    this.level = this.G.level || null;
    this._spatialBlocks = this.level?.blocks;
    this._spatialHash = this.level?.hash;
    this._spatialBlockCount = this.level?.blocks?.length;
    this._spatialStampBuffer = this.level?.blockStamp;
    this._spatialStamp = this.level?._stamp;
    this.physics = this.G.physics || null;
    this.paint = this.G.paint || null;
    this.disposed = false;
    this._lastPosition = new this.THREE.Vector3();
    this._position = new this.THREE.Vector3();
    this._delta = new this.THREE.Vector3();
    this._forward = new this.THREE.Vector3(0, 0, 1);
    this._side = new this.THREE.Vector3(1, 0, 0);
    this._a = new this.THREE.Vector3();
    this._b = new this.THREE.Vector3();
    this._hit = api?.Hit ? new api.Hit() : undefined;
    this._towerProgress = this.mode === 'tower' ? this._centerProgress() : 0;
    this._towerPath = this.mode === 'tower' ? stage?.tower?.path || [] : [];
    this._towerLengths = [0];
    this._towerSegmentLengths = [];
    for (let i = 1; i < this._towerPath.length; i++) {
      const a = this._towerPath[i - 1], b = this._towerPath[i];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      this._towerSegmentLengths.push(length); this._towerLengths.push(this._towerLengths[i - 1] + length);
    }
    this._towerPathTotal = this._towerLengths.at(-1) || 0;
    this._towerBearings = [];
    for (let i = 1; i < this._towerPath.length; i++) {
      const a = this._towerPath[i - 1], b = this._towerPath[i], dx = b[0] - a[0], dz = b[2] - a[2], d = Math.hypot(dx, dz);
      this._towerBearings.push(d > EPSILON ? [dx / d, dz / d] : [0, 1]);
    }
    const _s3d = SPLATOON3_TOWER_DIMENSIONS;
    const _rawHalf = Number(stage?.tower?.halfSize);
    this._towerHalfWidth = this.mode === 'tower'
      ? Math.max(0.8, Math.min(_s3d.outerHalfX, Number.isFinite(_rawHalf) && _rawHalf > 0 ? _rawHalf : _s3d.outerHalfX))
      : _s3d.outerHalfX;
    this._towerHalfLength = Number.isFinite(_rawHalf) && _rawHalf > 0
      ? this._towerHalfWidth
      : _s3d.outerHalfZ;
    const _rawPedH = Number(stage?.tower?.pedestalHeight);
    const _rawLift = Number(stage?.tower?.localLift);
    this._towerPedestalHeight = Number.isFinite(_rawPedH) && _rawPedH > 0
      ? _rawPedH
      : Number.isFinite(_rawLift) && _rawLift > 0
        ? (_rawLift >= 4.0 ? 4.0 : _rawLift >= 3.0 ? 3.0 : _rawLift >= 2.0 ? 2.0 : Math.max(0.36, _rawLift - 0.04))
        : (Number.isFinite(_rawHalf) && _rawHalf > 0 && _rawHalf <= 1.45 ? 0.36 : _s3d.defaultPedestalHeight);
    this._towerCoreHalfW = _s3d.pedestalHalf * (this._towerHalfWidth / _s3d.outerHalfX);
    this._towerCoreHalfL = _s3d.pedestalHalf * (this._towerHalfLength / _s3d.outerHalfZ);
    this.towerGrateBlocks = [];
    this.towerGrateBlockIds = [];
    this._towerGrateSpecs = [];
    this._towerDeckTop = 0;
    this._zoneMaterials = [];
    this._zoneBandMaterials = [];
    this._zoneColorValues = [];
    this._emptyZoneCoverage = Object.freeze((stage?.zones || []).map(() => Object.freeze([0, 0])));
    this._zoneCells = [];
    this._clamMarkers = new Map();
    this._inventoryMarkers = new Map();
    this.group = new this.THREE.Group();
    this.group.name = 'ranked-world';
    this.zoneGroup = new this.THREE.Group(); this.zoneGroup.name = 'ranked-zones';
    this.towerGroup = new this.THREE.Group(); this.towerGroup.name = 'ranked-tower-visuals';
    this.rainmakerGroup = new this.THREE.Group(); this.rainmakerGroup.name = 'ranked-rainmaker-visuals';
    this.clamsGroup = new this.THREE.Group(); this.clamsGroup.name = 'ranked-clams-visuals';
    this.group.add(this.zoneGroup, this.towerGroup, this.rainmakerGroup, this.clamsGroup);
    this.G.scene?.add?.(this.group);
    if (this.mode === 'zones') { this._makeZoneLines(); this._buildZoneIndex(); }
    if (this.mode === 'tower') {
      this._makeTower();
      this._installTowerCollider();
      this._syncTower(null, false);
      this._installTowerPaintFace();
    }
    if (this.mode === 'rainmaker' || this.mode === 'clams') this._makeObjectives();
  }

  _material(color, options = {}) {
    return new this.THREE.MeshStandardMaterial({ color, ...options });
  }

  _makeZoneLines() {
    const THREE = this.THREE;
    for (const zone of this.stage?.zones || []) {
      const [x, y, z] = zone.center;
      const [width, depth] = zone.size;
      const hw = width / 2, hd = depth / 2;
      const zoneRoot = new THREE.Group();
      zoneRoot.name = `ranked-zone-${this._zoneMaterials.length}`;

      const points = [
        new THREE.Vector3(x - hw, y + 0.1, z - hd),
        new THREE.Vector3(x + hw, y + 0.1, z - hd),
        new THREE.Vector3(x + hw, y + 0.1, z + hd),
        new THREE.Vector3(x - hw, y + 0.1, z + hd),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(points);
      const mat = new THREE.LineBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.94 });
      const line = new THREE.LineLoop(geo, mat);
      line.name = `ranked-zone-line-${this._zoneMaterials.length}`;
      zoneRoot.add(line);

      const band = Math.min(0.28, hw * 0.25, hd * 0.25);
      const by = y + 0.045;
      const ix = hw - band, iz = hd - band;
      const bandPos = new Float32Array([
        x - hw, by, z - hd,  x + hw, by, z - hd,  x + ix, by, z - iz,  x - ix, by, z - iz,
        x + hw, by, z - hd,  x + hw, by, z + hd,  x + ix, by, z + iz,  x + ix, by, z - iz,
        x + hw, by, z + hd,  x - hw, by, z + hd,  x - ix, by, z + iz,  x + ix, by, z + iz,
        x - hw, by, z + hd,  x - hw, by, z - hd,  x - ix, by, z - iz,  x - ix, by, z + iz,
      ]);
      const bandGeo = new THREE.BufferGeometry();
      bandGeo.setAttribute('position', new THREE.BufferAttribute(bandPos, 3));
      bandGeo.setIndex([
        0, 1, 2, 0, 2, 3,
        4, 5, 6, 4, 6, 7,
        8, 9, 10, 8, 10, 11,
        12, 13, 14, 12, 14, 15,
      ]);
      const bandMat = new THREE.MeshBasicMaterial({
        color: NEUTRAL,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const bandMesh = new THREE.Mesh(bandGeo, bandMat);
      bandMesh.name = `ranked-zone-band-${this._zoneMaterials.length}`;
      zoneRoot.add(bandMesh);

      this.zoneGroup.add(zoneRoot);
      this._zoneMaterials.push(mat);
      this._zoneBandMaterials.push(bandMat);
    }
  }

  _makeTower() {
    const THREE = this.THREE;
    const path = this.stage?.tower?.path || [];
    if (path.length >= 2) {
      const railGeo = new THREE.BufferGeometry().setFromPoints(path.map(p => new THREE.Vector3(p[0], p[1] - this._towerPedestalHeight - 0.02, p[2])));
      const rail = new THREE.Line(railGeo, new THREE.LineBasicMaterial({ color: 0xffd85a, transparent: true, opacity: 0.75 }));
      rail.name = 'ranked-tower-route';
      this.towerGroup.add(rail);
    }
    this.tower = new THREE.Group();
    this.tower.name = 'ranked-moving-tower';
    const _s3d = SPLATOON3_TOWER_DIMENSIONS;
    const pedHalfW = _s3d.pedestalHalf * (this._towerHalfWidth / _s3d.outerHalfX);
    const pedHalfL = _s3d.pedestalHalf * (this._towerHalfLength / _s3d.outerHalfZ);
    const deckW = Math.max(0.2, pedHalfW * 2);
    const deckL = Math.max(0.2, pedHalfL * 2);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.072, deckL),
      this._material(0x8c959e, { metalness: 0.18, roughness: 0.62 }));
    deck.position.y = -0.036;
    deck.name = 'tower-solid-floor';
    this.tower.add(deck);
    const grate = new THREE.Group();
    const points = [];
    const gw = Math.max(0.1, pedHalfW);
    const gl = Math.max(0.1, pedHalfL);
    for (let i = -4; i <= 4; i++) {
      const vx = i * (gw / 4);
      const vz = i * (gl / 4);
      points.push(new THREE.Vector3(-gw, 0.012, vz), new THREE.Vector3(gw, 0.012, vz));
      points.push(new THREE.Vector3(vx, 0.012, -gl), new THREE.Vector3(vx, 0.012, gl));
    }
    const grateGeo = new THREE.BufferGeometry().setFromPoints(points);
    const grateLines = new THREE.LineSegments(grateGeo, new THREE.LineBasicMaterial({ color: 0x9ba2a8, transparent: true, opacity: 0.55 }));
    grateLines.name = 'tower-grate-lines';
    grate.add(grateLines);
    this.tower.add(grate);
    this.towerInkGeometry = new THREE.BufferGeometry();
    const hw = this._towerCoreHalfW, hl = this._towerCoreHalfL;
    this.towerInkGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
      hw, 0.009, -hl, -hw, 0.009, -hl, -hw, 0.009, hl, hw, 0.009, hl,
    ], 3));
    this.towerInkGeometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    this.towerInkGeometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.towerInkMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uPaint: { value: this.paint?.texture || null },
        uAtlasOrigin: { value: new THREE.Vector2() },
        uAtlasScale: { value: new THREE.Vector2() },
        uTeam0: { value: new THREE.Color(this.teamInk[0]) },
        uTeam1: { value: new THREE.Color(this.teamInk[1]) },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform sampler2D uPaint; uniform vec2 uAtlasOrigin; uniform vec2 uAtlasScale; uniform vec3 uTeam0; uniform vec3 uTeam1; varying vec2 vUv; void main(){ vec4 ink=texture2D(uPaint,uAtlasOrigin+vUv*uAtlasScale); if(ink.a<0.025) discard; float share=clamp(ink.r/max(ink.a,0.001),0.0,1.0); vec3 color=mix(uTeam0,uTeam1,step(0.5,share)); gl_FragColor=vec4(color,clamp(ink.a,0.0,0.94)); }',
      transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, toneMapped: false,
    });
    this.towerInkMesh = new THREE.Mesh(this.towerInkGeometry, this.towerInkMaterial);
    this.towerInkMesh.name = 'tower-paintable-floor';
    this.towerInkMesh.visible = false;
    this.tower.add(this.towerInkMesh);
    this.tower.add(createTowerModel(THREE, this._towerHalfWidth, this._towerHalfLength, this._towerPedestalHeight));
    this.towerGroup.add(this.tower);
  }

  _makeObjectives() {
    const THREE = this.THREE;
    if (this.mode === 'rainmaker') {
      this.rainmaker = new THREE.Group();
      this.rainmaker.name = 'ranked-rainmaker';
      const core = createRainmakerModel(THREE);
      this.rainmakerPresentation = createRainmakerPresentation(THREE, core);
      core.position.y = 1;
      core.name = 'rainmaker-core';
      this.rainmaker.add(core);
      this.rainmakerBarrier = createRainmakerBarrier(THREE);
      const shield = this.rainmakerBarrier.mesh;
      this.rainmaker.add(shield);
      this.rainmakerCore = core;
      this.rainmakerShield = shield;
      this.rainmakerGroup.add(this.rainmaker);
      this.rainmakerAura = createRainmakerChargeAura(THREE);
      this.rainmakerGroup.add(this.rainmakerAura.group);
      this.rainmakerCarrierIndicator = createRainmakerCarrierMarker(THREE);
      this.rainmakerCarrier = this.rainmakerCarrierIndicator.mesh;
      this.rainmakerGroup.add(this.rainmakerCarrier);
      this.rainmakerMarkers = { checkpoints: [], goals: [] };
      const makeObjectiveMarker = ({ pos, team, kind, index = 0, radius }) => {
        const group = new THREE.Group();
        group.position.set(pos[0], pos[1], pos[2]);
        group.name = `rainmaker-${kind}-${team}${kind === 'checkpoint' ? `-${index}` : ''}`;
        const color = this.teamInk[team];
        const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, kind === 'goal' ? 0.08 : 0.055, 8, 28),
          this._material(color, { transparent: true, opacity: 0.9, emissive: color, emissiveIntensity: 0.12 }));
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.08;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.12, kind === 'goal' ? 1.8 : 1.2, 8),
          this._material(0x555860, { metalness: 0.25, roughness: 0.6 }));
        post.position.y = kind === 'goal' ? 0.9 : 0.6;
        group.add(ring, post);
        if (kind === 'goal') {
          const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.48, 8), this._material(color, { emissive: color, emissiveIntensity: 0.18 }));
          arrow.position.y = 1.95;
          arrow.rotation.x = team === 0 ? Math.PI / 2 : -Math.PI / 2;
          group.add(arrow);
        }
        this.rainmakerGroup.add(group);
        return { group, ring, team, kind, index };
      };
      for (let team = 0; team < 2; team++) {
        const checkpoints = this.stage?.rainmaker?.checkpoints?.[team] || [];
        for (let index = 0; index < checkpoints.length; index++) {
          this.rainmakerMarkers.checkpoints.push(makeObjectiveMarker({
            pos: checkpoints[index], team, kind: 'checkpoint', index, radius: 1.15,
          }));
        }
        const goal = this.stage?.rainmaker?.goals?.[team];
        if (goal) this.rainmakerMarkers.goals.push(makeObjectiveMarker({ pos: goal, team, kind: 'goal', radius: 1.8 }));
      }
    }
    if (this.mode === 'clams') {
      this.baskets = [];
      for (let team = 0; team < 2; team++) {
        const marker = new THREE.Group();
        const color = this.teamInk[team];
        const model = createClamBasketModel(THREE, color), hoop = model.hoop;
        const barrier = createClamBarrier(THREE, color), gate = barrier.mesh;
        marker.add(model.group, gate);
        marker.name = `ranked-clam-basket-${team}`;
        this.clamsGroup.add(marker);
        this.baskets.push({ marker, gate, hoop, barrier, model });
      }
      this.smallClamResources = createSmallClamResources(THREE);
      this.powerClamResources = createPowerClamResources(THREE);
      this.clamGeometry = this.smallClamResources.geometry;
      this.clamMaterials = [this.smallClamResources.material, this.powerClamResources.material];
    }
  }

  _towerPosition(engine) {
    const state = engine?.rule?.state;
    if (vec(state?.position)) return state.position;
    const path = this.stage?.tower?.path || [];
    if (path.length < 2) return [0, 0, 0];
    const progress = Math.max(0, Math.min(1, finite(state?.progress) ? state.progress : this._centerProgress()));
    let total = 0;
    const segmentLengths = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      segmentLengths.push(d); total += d;
    }
    let at = progress * total;
    for (let i = 0; i < segmentLengths.length; i++) {
      const length = segmentLengths[i];
      if (at <= length || i === segmentLengths.length - 1) {
        const t = length > EPSILON ? Math.max(0, Math.min(1, at / length)) : 0;
        const a = path[i], b = path[i + 1];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      }
      at -= length;
    }
    return path[path.length - 1].slice();
  }

  _centerProgress() {
    const path = this.stage?.tower?.path || [];
    if (path.length < 2) return 0.5;
    let total = 0, center = 0;
    const centerIndex = Math.max(0, Math.min(path.length - 1, Math.trunc(this.stage?.tower?.centerIndex ?? Math.floor(path.length / 2))));
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      total += length;
      if (i <= centerIndex) center += length;
    }
    return total > EPSILON ? center / total : 0.5;
  }

  _installTowerCollider() {
    const level = this.level;
    if (!level || typeof level._addBlock !== 'function' || !Array.isArray(level.blocks) || !Array.isArray(level.hash)) return;
    const point = this._towerPosition(null);
    const coreW = this._towerCoreHalfW, coreL = this._towerCoreHalfL;
    const size = [coreW * 2, 0.24, coreL * 2];
    level._addBlock({ kind: 'obox', center: [point[0], point[1] - 0.12, point[2]], size, rotY: 0,
      paint: false, hidden: true, color: '#47454b', tag: 'ranked-tower', grate: false });
    this.towerBlock = level.blocks[level.blocks.length - 1];
    this.towerBlockId = this.towerBlock?.id ?? -1;
    this.towerBlock.faces.fill(-1);
    const grateW = this._towerHalfWidth - coreW;
    const grateL = this._towerHalfLength - coreL;
    this.towerGrateBlocks = [];
    this.towerGrateBlockIds = [];
    this._towerGrateSpecs = [];
    if (grateW > 1e-4 && grateL > 1e-4) {
      const specs = [
        { ox: 0, oz: +(coreL + grateL * 0.5), sx: this._towerHalfWidth * 2, sz: grateL },
        { ox: 0, oz: -(coreL + grateL * 0.5), sx: this._towerHalfWidth * 2, sz: grateL },
        { ox: +(coreW + grateW * 0.5), oz: 0, sx: grateW, sz: coreL * 2 },
        { ox: -(coreW + grateW * 0.5), oz: 0, sx: grateW, sz: coreL * 2 },
      ];
      for (const spec of specs) {
        level._addBlock({ kind: 'obox', center: [point[0] + spec.ox, point[1] - 0.12, point[2] + spec.oz],
          size: [spec.sx, 0.24, spec.sz], rotY: 0, paint: false, hidden: true, color: '#8c959e',
          tag: 'ranked-tower-grate', grate: true });
        const gb = level.blocks[level.blocks.length - 1];
        gb.faces.fill(-1);
        this.towerGrateBlocks.push(gb);
        this.towerGrateBlockIds.push(gb.id);
        this._towerGrateSpecs.push(spec);
      }
    }
    const _s3d = SPLATOON3_TOWER_DIMENSIONS;
    const _poleScale = Math.min(1, Math.min(this._towerHalfWidth / _s3d.outerHalfX, this._towerHalfLength / _s3d.outerHalfZ));
    const _poleW = _s3d.poleShaftHalf * 2 * _poleScale;
    const _poleH = _s3d.finialTopY * _poleScale;
    this._towerPoleCenterY = _poleH * 0.5;
    level._addBlock({ kind: 'obox', center: [point[0], point[1] + this._towerPoleCenterY, point[2]], size: [_poleW, _poleH, _poleW], rotY: 0,
      paint: false, hidden: true, color: '#d2a840', tag: 'ranked-tower-pole', grate: false });
    this.towerPoleBlock = level.blocks[level.blocks.length - 1];
    this.towerPoleBlockId = this.towerPoleBlock?.id ?? -1;
    this.towerPoleBlock.faces.fill(-1);
    const stamps = new Uint32Array(level.blocks.length);
    if (level.blockStamp) stamps.set(level.blockStamp.subarray(0, Math.min(level.blockStamp.length, stamps.length)));
    level.blockStamp = stamps;
    this._indexTowerRoute();
  }

  _installTowerPaintFace() {
    const level = this.level, paint = this.paint, block = this.towerBlock;
    if (!level || !paint || !block || !Array.isArray(level.faces) || !Array.isArray(paint.paintFaces)
      || !paint.grid || !paint.dead || typeof paint.splat !== 'function' || !paint.texture
      || !Number.isFinite(paint.size) || !Number.isFinite(paint.ppm)) return false;

    const su = this._towerCoreHalfW * 2, sv = this._towerCoreHalfL * 2;
    const pad = Math.max(0, Math.trunc(paint.pad || 0));
    let baseY = Number.isFinite(paint.usedHeight) ? paint.usedHeight : 0;
    if (!Number.isFinite(paint.usedHeight)) {
      for (const f of paint.paintFaces) {
        const atlas = f?.atlas;
        if (atlas && Number.isFinite(atlas.y) && Number.isFinite(atlas.h)) baseY = Math.max(baseY, atlas.y + atlas.h);
      }
    }
    let atlasX = 0, atlasY = baseY;
    const neededSide = Math.ceil(Math.max(su, sv) * paint.ppm) + pad * 2;
    let spareSide = paint.size - baseY;
    if (spareSide < neededSide) {
      const free = this._findFreePaintSquare(paint.size, paint.paintFaces);
      if (free && free.size > spareSide) {
        atlasX = free.x; atlasY = free.y; spareSide = free.size;
      }
    }
    const dynamicPpm = Math.min(paint.ppm, (spareSide - pad * 2) / Math.max(su, sv));
    if (!Number.isFinite(dynamicPpm) || dynamicPpm < 0.5) return false;
    const width = Math.ceil(su * dynamicPpm) + pad * 2;
    const height = Math.ceil(sv * dynamicPpm) + pad * 2;
    if (width > spareSide || height > spareSide || atlasX + width > paint.size || atlasY + height > paint.size) return false;

    const oldGrid = paint.grid, oldDead = paint.dead;
    const nu = Math.max(1, Math.round(su / (paint.cell || 0.25)));
    const nv = Math.max(1, Math.round(sv / (paint.cell || 0.25)));
    const cellCount = nu * nv;
    const face = {
      id: level.faces.length, block: block.id, [SEPARATE_PAINT_MESH]: true,
      n: new this.THREE.Vector3(0, 1, 0), u: new this.THREE.Vector3(-1, 0, 0), v: new this.THREE.Vector3(0, 0, 1),
      origin: new this.THREE.Vector3(), su, sv, wall: false, turf: true, ceiling: false,
      paintable: true, pattern: block.pattern, color: block.color,
      groundedBottom: false, atlas: { x: atlasX, y: atlasY, w: width, h: height, ppm: dynamicPpm, pad },
      grid: oldGrid.length, nu, nv, cu: su / nu, cv: sv / nv,
    };
    const grid = new Uint8Array(oldGrid.length + cellCount);
    grid.set(oldGrid);
    const dead = new Uint8Array(oldDead.length + cellCount);
    dead.set(oldDead);
    this.towerPaintBase = { oldGrid, oldDead, oldTurfTotal: paint.turfTotal, oldTurfArea: paint.turfArea,
      oldUsedHeight: paint.usedHeight, paint, level, face, cellCount, oldGridLength: oldGrid.length };
    paint.grid = grid;
    paint.dead = dead;
    paint.paintFaces.push(face);
    level.faces.push(face);
    block.faces[2] = face.id;
    paint.turfTotal = (paint.turfTotal || 0) + cellCount;
    paint.turfArea = (paint.turfArea || 0) + su * sv;
    paint.usedHeight = Math.max(Number.isFinite(paint.usedHeight) ? paint.usedHeight : 0, atlasY + height);
    this.towerInkMaterial.uniforms.uPaint.value = paint.texture;
    const atlas = face.atlas;
    this.towerInkMaterial.uniforms.uAtlasOrigin.value.set((atlas.x + pad) / paint.size, (atlas.y + pad) / paint.size);
    this.towerInkMaterial.uniforms.uAtlasScale.value.set((su * dynamicPpm) / paint.size, (sv * dynamicPpm) / paint.size);
    this.towerInkMesh.visible = true;
    this.towerPaintFace = face;
    this.towerPaintReady = true;
    this._extendPaintDryRegion(paint.usedHeight);
    this._updateTowerPaintGeometry();
    const buried = paint.dead.subarray(face.grid, face.grid + cellCount);
    let deadCells = 0;
    for (let i = 0; i < buried.length; i++) if (buried[i]) deadCells++;
    const liveCells = cellCount - deadCells;
    paint.turfTotal -= cellCount - liveCells;
    paint.turfArea -= (cellCount - liveCells) * face.cu * face.cv;
    this.towerPaintBase.liveCells = liveCells;
    return true;
  }

  _findFreePaintSquare(size, faces) {
    const rectangles = [];
    for (const face of faces || []) {
      const rect = face?.atlas;
      if (!rect) continue;
      const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
      const x1 = Math.min(size, Math.ceil(rect.x + rect.w)), y1 = Math.min(size, Math.ceil(rect.y + rect.h));
      if (x0 < x1 && y0 < y1) rectangles.push({ x0, y0, x1, y1 });
    }
    rectangles.sort((a, b) => a.y0 - b.y0);
    // A column is blocked until the furthest end of a rectangle that has
    // already started. This avoids a second atlas-sized pixel buffer.
    const blockedUntil = new Uint32Array(size);
    let next = 0;
    let previous = new Uint16Array(size + 1), current = new Uint16Array(size + 1);
    let best = 0, bestX = 0, bestY = 0;
    for (let y = 0; y < size; y++) {
      current[0] = 0;
      while (next < rectangles.length && rectangles[next].y0 === y) {
        const { x0, x1, y1 } = rectangles[next++];
        for (let x = x0; x < x1; x++) if (blockedUntil[x] < y1) blockedUntil[x] = y1;
      }
      for (let x = 0; x < size; x++) {
        if (blockedUntil[x] <= y) {
          const side = 1 + Math.min(previous[x + 1], current[x], previous[x]);
          current[x + 1] = side;
          if (side > best) { best = side; bestX = x + 1 - side; bestY = y + 1 - side; }
        } else current[x + 1] = 0;
      }
      const swap = previous; previous = current; current = swap;
    }
    return best ? { x: bestX, y: bestY, size: best } : null;
  }

  _extendPaintDryRegion(usedHeight) {
    const paint = this.paint;
    if (!paint || !Number.isFinite(usedHeight)) return;
    const yTop = Math.min(1, ((usedHeight + 2) / paint.size) * 2 - 1);
    if (paint._iwSetDryRegionTop?.(yTop)) return;
    const positions = paint.dryMesh?.geometry?.getAttribute?.('position');
    if (!positions) return;
    positions.setY(2, yTop);
    positions.setY(3, yTop);
    positions.needsUpdate = true;
  }

  _clearTowerPaintAtlasRect() {
    const state = this.towerPaintBase, renderer = state?.paint?.renderer, rect = state?.face?.atlas;
    if (!renderer || !state.paint.rt || !rect || typeof renderer.setRenderTarget !== 'function'
      || typeof renderer.setScissor !== 'function' || typeof renderer.setScissorTest !== 'function'
      || typeof renderer.setClearColor !== 'function' || typeof renderer.clear !== 'function') return;
    const viewport = renderer.getViewport?.(new this.THREE.Vector4());
    const scissor = renderer.getScissor?.(new this.THREE.Vector4());
    const scissorTest = renderer.getScissorTest?.() ?? false;
    const target = renderer.getRenderTarget?.() ?? null;
    const color = renderer.getClearColor?.(new this.THREE.Color()) || null;
    const alpha = renderer.getClearAlpha?.() ?? 1;
    try {
      renderer.setRenderTarget(state.paint.rt);
      renderer.setScissor(rect.x, rect.y, rect.w, rect.h);
      renderer.setScissorTest(true);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
    } finally {
      renderer.setRenderTarget(target);
      if (viewport && typeof renderer.setViewport === 'function') renderer.setViewport(viewport.x, viewport.y, viewport.z, viewport.w);
      if (scissor) renderer.setScissor(scissor.x, scissor.y, scissor.z, scissor.w);
      renderer.setScissorTest(scissorTest);
      if (color) renderer.setClearColor(color, alpha);
    }
  }

  _updateTowerPaintGeometry() {
    const face = this.towerPaintFace, block = this.towerBlock;
    if (!face || !block) return;
    face.n.copy(block.axes[1]);
    face.v.copy(block.axes[2]);
    face.u.crossVectors(face.v, face.n).normalize();
    face.origin.copy(block.center)
      .addScaledVector(face.n, block.half.y)
      .addScaledVector(face.u, -face.su / 2)
      .addScaledVector(face.v, -face.sv / 2);
    if (!this._towerPaintDeadInitialized && face.id >= 0 && this.towerPoleBlockId >= 0) {
      const p = this._paintSampleScratch || (this._paintSampleScratch = new this.THREE.Vector3());
      this._towerPaintDeadInitialized = true;
      for (let j = 0; j < face.nv; j++) for (let i = 0; i < face.nu; i++) {
        const k = face.grid + j * face.nu + i;
        p.copy(face.origin).addScaledVector(face.u, (i + 0.5) * face.cu).addScaledVector(face.v, (j + 0.5) * face.cv).addScaledVector(face.n, 0.06);
        if (this.level.pointInside(p, 0, block.id)) this.paint.dead[k] = 1;
      }
    }
  }

  _indexTowerRoute() {
    const level = this.level, block = this.towerBlock;
    if (!level || !block || this.towerBlockId < 0) return;
    const path = this.stage?.tower?.path || [];
    if (!path.length) return;
    const radius = Math.hypot(this._towerHalfWidth, this._towerHalfLength) + 0.2;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of path) {
      minX = Math.min(minX, p[0] - radius); maxX = Math.max(maxX, p[0] + radius);
      minZ = Math.min(minZ, p[2] - radius); maxZ = Math.max(maxZ, p[2] + radius);
    }
    const x0 = level._hxi(minX), x1 = level._hxi(maxX), z0 = level._hzi(minZ), z1 = level._hzi(maxZ);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const bucket = level.hash[z * level.hw + x];
      if (!bucket.includes(this.towerBlockId)) bucket.push(this.towerBlockId);
      for (const gid of this.towerGrateBlockIds || []) if (gid >= 0 && !bucket.includes(gid)) bucket.push(gid);
      if (this.towerPoleBlockId >= 0 && !bucket.includes(this.towerPoleBlockId)) bucket.push(this.towerPoleBlockId);
    }
  }

  _riderOnBlock(actor) {
    if (actor?.grounded !== true || actor?.ground?.hit !== true) return false;
    return this.isTowerSurfaceBlock(actor.ground.block);
  }

  isTowerSurfaceBlock(blockId) {
    return Number.isInteger(blockId) && blockId >= 0
      && (blockId === this.towerBlockId || (this.towerGrateBlockIds?.includes(blockId) ?? false));
  }

  _inTowerVolume(actor, allowAir = false) {
    if (!actor?.pos || !this.towerBlock) return false;
    const p = actor.pos;
    const dx = p.x - this.towerBlock.center.x, dz = p.z - this.towerBlock.center.z;
    const localX = dx * this.towerBlock.axes[0].x + dz * this.towerBlock.axes[0].z;
    const localZ = dx * this.towerBlock.axes[2].x + dz * this.towerBlock.axes[2].z;
    const footY = p.y;
    const top = this._towerDeckTop;
    const pad = allowAir ? 0.12 : 0.02;
    if (allowAir && actor.form === 'squid' && actor.grounded !== true) {
      const outsideCore = Math.abs(localX) > this._towerCoreHalfW + 0.02 || Math.abs(localZ) > this._towerCoreHalfL + 0.02;
      if (outsideCore && (footY < top - 0.01 || (actor.vel?.y ?? 0) <= 0)) return false;
    }
    return Math.abs(localX) <= this._towerHalfWidth + pad
      && Math.abs(localZ) <= this._towerHalfLength + pad
      && footY >= top - 0.32 && footY <= top + (allowAir ? 3.0 : 0.28);
  }

  riderAfterActors(actor) {
    return actor.alive !== false && (this._riderOnBlock(actor)
      || (!actor.grounded && !!actor._rankedOnTower && this._inTowerVolume(actor, true)));
  }

  _refreshRideLatches() {
    for (const actor of this.match?.actors || []) {
      if (!actor || actor.alive === false) { if (actor) actor._rankedOnTower = false; continue; }
      const directContact = this._riderOnBlock(actor);
      if (directContact) actor._rankedOnTower = true;
      else if (actor.grounded) actor._rankedOnTower = false;
      else if (actor._rankedOnTower && !this._inTowerVolume(actor, true)) actor._rankedOnTower = false;
    }
  }

  _carryRiders(delta) {
    if (!delta) return;
    for (const actor of this.match?.actors || []) {
      if (!actor || actor.alive === false) continue;
      const directContact = this._riderOnBlock(actor);
      const latchedAir = !actor.grounded && actor._rankedOnTower && this._inTowerVolume(actor, true);
      if (!directContact && !latchedAir) continue;
      if (!actor.pos) continue;
      actor.pos.add(delta);
      actor.character?.root?.position?.add?.(delta);
    }
  }

  _collectRiderOffsets(refreshLatches = false, lease = null) {
    const offsets = lease ? lease.offsets : [];
    if (!this.towerBlock) return offsets;
    const block = this.towerBlock;
    for (const actor of this.match?.actors || []) {
      if (!actor || actor.alive === false) {
        if (refreshLatches && actor) actor._rankedOnTower = false;
        continue;
      }
      if (!refreshLatches && !actor.pos) continue;
      const directContact = this._riderOnBlock(actor);
      if (refreshLatches) {
        if (directContact) actor._rankedOnTower = true;
        else if (actor.grounded) actor._rankedOnTower = false;
        else if (actor._rankedOnTower && !this._inTowerVolume(actor, true)) actor._rankedOnTower = false;
      }
      if (!actor.pos) continue;
      const latchedAir = !actor.grounded && actor._rankedOnTower && this._inTowerVolume(actor, true);
      if (!directContact && !latchedAir) continue;
      const rel = this._a.copy(actor.pos).sub(block.center);
      const row=lease?(lease.records[offsets.length]||=( {actor:null,x:0,y:0,z:0} )):{};
      row.actor=actor;row.x=rel.dot(block.axes[0]);row.y=rel.dot(block.axes[1]);row.z=rel.dot(block.axes[2]);offsets.push(row);
    }
    return offsets;
  }

  _syncTower(engine, carry = true) {
    if (this.mode !== 'tower' || !this.towerBlock) return;
    // Public offset snapshots stay fresh. Only this synchronous consumer
    // borrows depth-isolated rows, and releases actor references on errors.
    const depth=this._riderLeaseDepth||0;
    const owned=carry&&this._collectRiderOffsets===RankedWorld.prototype._collectRiderOffsets;
    const lease=owned?((this._riderLeases||=([]))[depth]||=( {offsets:[],records:[]} )):null;
    if(lease){this._riderLeaseDepth=depth+1;lease.offsets.length=0;}
    try {
    // Capture the pre-move rider latches and offsets in one actor traversal.
    const riders = carry ? this._collectRiderOffsets(true,lease) : (this._refreshRideLatches(), []);
    const target = this._towerPosition(engine);
    setVec(this._position, target);
    const progress = engine?.rule?.state?.progress ?? this._towerProgress;
    let at = this._towerPathTotal * Math.max(0, Math.min(1, finite(progress) ? progress : 0.5)), bearing = INVALID_BEARING;
    for (let i = 0; i < this._towerBearings.length; i++) {
      const length = this._towerSegmentLengths[i];
      if (at <= length || i === this._towerBearings.length - 1) { bearing = this._towerBearings[i]; break; }
      at -= length;
    }
    const [dx, dz] = bearing;
    this._forward.set(dx, 0, dz).normalize();
    this._side.set(this._forward.z, 0, -this._forward.x).normalize();
    const nativeTrig = Math.atan2 === TOWER_NATIVE_TRIG[0] && Math.cos === TOWER_NATIVE_TRIG[1] && Math.sin === TOWER_NATIVE_TRIG[2];
    let angles = this._towerBearingAngles;
    if (!nativeTrig || !angles || !Object.is(angles.dx, dx) || !Object.is(angles.dz, dz)) {
      const yaw = Math.atan2(dx, dz), cosYaw = Math.cos(yaw), sinYaw = Math.sin(yaw);
      angles = {dx, dz, yaw, cosYaw, sinYaw};
      if (nativeTrig) this._towerBearingAngles = angles;
    }
    const {yaw, cosYaw, sinYaw} = angles;
    const transformChanged = !this._towerTransformReady || !this._position.equals(this._lastPosition) || yaw !== this._towerYaw;
    this.towerBlock.center.set(this._position.x, this._position.y - 0.12, this._position.z);
    this.towerBlock.axes[0].set(cosYaw, 0, -sinYaw);
    this.towerBlock.axes[1].set(0, 1, 0);
    this.towerBlock.axes[2].set(sinYaw, 0, cosYaw);
    if (transformChanged) updateBlockBounds(this.towerBlock);
    for (let i = 0; i < (this.towerGrateBlocks?.length || 0); i++) {
      const gb = this.towerGrateBlocks[i], spec = this._towerGrateSpecs[i];
      gb.center.set(
        this._position.x + this.towerBlock.axes[0].x * spec.ox + this.towerBlock.axes[2].x * spec.oz,
        this._position.y - 0.12,
        this._position.z + this.towerBlock.axes[0].z * spec.ox + this.towerBlock.axes[2].z * spec.oz,
      );
      gb.axes[0].copy(this.towerBlock.axes[0]);
      gb.axes[1].copy(this.towerBlock.axes[1]);
      gb.axes[2].copy(this.towerBlock.axes[2]);
      if (transformChanged) updateBlockBounds(gb);
    }
    if (this.towerPoleBlock) {
      this.towerPoleBlock.center.set(this._position.x, this._position.y + (this._towerPoleCenterY ?? SPLATOON3_TOWER_DIMENSIONS.finialTopY * 0.5), this._position.z);
      this.towerPoleBlock.axes[0].copy(this.towerBlock.axes[0]);
      this.towerPoleBlock.axes[1].copy(this.towerBlock.axes[1]);
      this.towerPoleBlock.axes[2].copy(this.towerBlock.axes[2]);
      if (transformChanged) updateBlockBounds(this.towerPoleBlock);
    }
    this._towerDeckTop = this._position.y;
    if (transformChanged) {
      this.tower.position.copy(this._position);
      this.tower.rotation.y = yaw;
      this.tower.updateMatrixWorld(true);
      this._updateTowerPaintGeometry();
      this._towerTransformReady = true; this._towerYaw = yaw;
      this.level?.markCollisionChanged?.();
    }
    for (const rider of riders) {
      const { actor, x, y, z } = rider;
      actor.pos.copy(this.towerBlock.center)
        .addScaledVector(this.towerBlock.axes[0], x)
        .addScaledVector(this.towerBlock.axes[1], y)
        .addScaledVector(this.towerBlock.axes[2], z);
      const root = actor.character?.root?.position;
      if (root) root.copy(actor.pos).setY(actor.pos.y + (actor.smoothY || 0));
    }
    this._refreshRideLatches();
    this._towerProgress = finite(engine?.rule?.state?.progress) ? engine.rule.state.progress : this._towerProgress;
    this._lastPosition.copy(this._position);
    } finally {
      if(lease){for(const row of lease.records)row.actor=null;lease.offsets.length=0;this._riderLeaseDepth=depth;}
    }
  }

  beforeActors(engine) {
    if (this.disposed) return;
    this._syncTower(engine, true);
  }

  update(engine, dt = 0) {
    if (this.disposed) return;
    if (this.mode === 'tower') this._syncTower(engine, true);
    if (this.mode === 'zones') this._updateZoneColors(engine);
    if (this.mode === 'rainmaker') this._updateRainmaker(engine, dt);
    if (this.mode === 'clams') {
      this._updateBaskets(engine, dt);
      this._updateClams(engine);
      this._updateInventories(engine);
    }
  }

  _updateZoneColors(engine) {
    const state = parseState(engine);
    const zones = state?.zones;
    for (let i = 0; i < this._zoneMaterials.length; i++) {
      const team = Array.isArray(zones) ? zones[i]?.team : -1;
      const color = validTeam(team) ? this.teamInk[team] : NEUTRAL;
      if (this._zoneColorValues[i] !== color) {
        this._zoneMaterials[i].color.setHex(color);
        this._zoneBandMaterials[i]?.color?.setHex?.(color);
        this._zoneColorValues[i] = color;
      }
    }
  }

  _findActor(id) {
    if (id === null || id === undefined) return null;
    const key = idKey(id);
    const actors=this.match?.actors || [], length=actors.length;
    for(let i=0;i<length;i++){const actor=actors[i];if(idKey(actor?.nid ?? `${actor?.team}:${actor?.slot}`)===key)return actor||null;}
    return null;
  }

  _updateRainmaker(engine, dt = 0) {
    const rainmaker = engine?.rule?.state;
    if (this.mode !== 'rainmaker' || !this.rainmaker) return;
    let position = vec(rainmaker?.pos) || this.stage?.rainmaker?.center || [0, 0, 0];
    const carrier = this._findActor(rainmaker?.carrier);
    if (carrier?.pos && validTeam(carrier.team)) this.rainmaker.position.copy(carrier.pos);
    else this.rainmaker.position.set(position[0], position[1], position[2]);
    if (carrier) this.rainmaker.rotation.y = 0;
    else if (Number.isFinite(dt) && dt > 0) this.rainmaker.rotation.y += dt === 1 / 60 ? 0.018 : 0.018 * dt * 60;
    const barrier = rainmaker?.barrier || {};
    const shieldColor = validTeam(barrier.team) ? this.teamInk[barrier.team] : 0xffdc5c;
    this.rainmakerBarrier.update(barrier, shieldColor, dt);
    this.rainmakerCarrierIndicator.update(carrier, rainmaker?.holderRemaining);
    if (carrier?.pos) this.rainmakerCarrier.position.set(carrier.pos.x, carrier.pos.y + 1.6, carrier.pos.z);
    else { this.rainmakerCarrier.position.copy(this.rainmaker.position); this.rainmakerCarrier.position.y += 2.2; }
    const charge = rainmaker?.charge?.pending?.charge ?? rainmaker?.charge?.value ?? 0;
    this.rainmakerPresentation.update(carrier, charge);
    this.rainmakerAura.update(carrier, charge, this.rainmakerCore, dt, rainmaker?.shotSequence ?? 0);
    const checkpoints = rainmaker?.checkpoint?.passed;
    if (!this._rainmakerCoreWhite) { this.rainmakerCore.material.color.setHex(0xffffff); this._rainmakerCoreWhite = true; }
    const shown = this.rainmaker.userData.checkpointsPassed;
    let same = Array.isArray(shown) && shown.length === (Array.isArray(checkpoints) ? checkpoints.length : 0);
    if (same && Array.isArray(checkpoints)) for (let i = 0; i < checkpoints.length; i++) {
      if ((i in shown) !== (i in checkpoints) || !Object.is(shown[i], checkpoints[i])) { same = false; break; }
    }
    if (!same) this.rainmaker.userData.checkpointsPassed = Array.isArray(checkpoints) ? checkpoints.slice() : [];
    const opened = rainmaker?.checkpoint?.goalOpen || [];
    for (const marker of this.rainmakerMarkers?.checkpoints || []) {
      const passed = checkpoints?.[marker.team] === true
        && rainmaker?.checkpoint?.choice?.[marker.team] === marker.index;
      if (marker._passed !== passed) { marker.ring.material.opacity = passed ? 0.28 : 0.9; marker._passed = passed; }
      marker.group.userData.passed = passed;
    }
    for (const marker of this.rainmakerMarkers?.goals || []) {
      const isOpen = !!opened[marker.team];
      if (marker._open !== isOpen) { marker.ring.material.opacity = isOpen ? 0.95 : 0.3; marker._open = isOpen; }
      marker.group.userData.open = isOpen;
    }
  }

  _updateBaskets(engine, dt = 0) {
    if (this.mode !== 'clams' || !this.baskets) return;
    const baskets = engine?.rule?.state?.baskets || [];
    for (let team = 0; team < this.baskets.length; team++) {
      const item = this.baskets[team], state = baskets[team] || {};
      const goal = vec(state.goalPos) || vec(state.goal) || this.stage?.clams?.goals?.[team] || [0, 0, team ? 25 : -25];
      item.marker.position.set(goal[0], goal[1], goal[2]);
      const open = !!state.barrierOpen;
      item.barrier.update(state, dt);
      item.model?.update(state, dt);
      const color = open ? 0x8dffcf : this.teamInk[team];
      if (item._hoopColor !== color) { item.hoop.material.color.setHex(color); item._hoopColor = color; }
      item.marker.userData.barrierOpen = open;
      item.marker.userData.openTimer = finite(state.openTimer) ? state.openTimer : 0;
      item.marker.userData.cooldown = finite(state.cooldown) ? state.cooldown : 0;
    }
  }

  _clamMarker(clam) {
    const THREE = this.THREE;
    const key = idKey(clam.id);
    let marker = this._clamMarkers.get(key);
    const power = clam.kind === 'power';
    const resources = power ? this.powerClamResources : this.smallClamResources;
    if (marker) {
      if (marker.kind === clam.kind) return marker;
      marker.mesh.geometry = resources.geometry; marker.mesh.material = resources.material;
      marker.kind = clam.kind;
      marker.mesh.name = power ? `power-clam-${key}` : `clam-${key}`;
      return marker;
    }
    const mesh = new THREE.Mesh(resources.geometry, resources.material);
    mesh.name = power ? `power-clam-${key}` : `clam-${key}`;
    this.clamsGroup.add(mesh);
    marker = { mesh, kind: clam.kind };
    this._clamMarkers.set(key, marker);
    return marker;
  }

  _updateClams(engine) {
    if (this.mode !== 'clams' || !this.clamGeometry) return;
    const state = engine?.rule?.state;
    const scratch = this._clamSetScratch || (this._clamSetScratch = { value: new Set(), busy: false });
    const nested = scratch.busy, present = nested ? new Set() : scratch.value;
    const clamsScratch = this._clamsScratch || (this._clamsScratch = []);
    const clams = nested ? [] : clamsScratch;
    clams.length = 0;
    const drillScratch = this._drillScratch || (this._drillScratch = [
      { id: 'drill-0', kind: 'power', team: 0, pos: null, drilling: true },
      { id: 'drill-1', kind: 'power', team: 1, pos: null, drilling: true },
    ]);
    const stateClams = state?.clams;
    if (stateClams) for (let i = 0; i < stateClams.length; i++) clams.push(stateClams[i]);
    const baskets = state?.baskets;
    if (baskets) for (let i = 0; i < baskets.length; i++) {
      const basket = baskets[i];
      if (!basket?.pendingBreak) continue;
      const drill = !nested && (basket.team === 0 || basket.team === 1) ? drillScratch[basket.team]
        : { id: `drill-${basket.team}`, kind: 'power', team: basket.team, pos: null, drilling: true };
      drill.pos = basket.pendingBreak.pos;
      clams.push(drill);
    }
    if (!nested) scratch.busy = true;
    try {
    const timeDescriptor = Object.getOwnPropertyDescriptor(this.G, 'time');
    const stableClock = timeDescriptor && 'value' in timeDescriptor;
    let clockReady = false, visualClock = 0, spin = 0;
    for (const clam of clams) {
      if (!clam || clam.id === undefined || clam.carrier !== null && clam.carrier !== undefined) continue;
      const p = vec(clam.pos);
      if (!p) continue;
      const key = idKey(clam.id), marker = this._clamMarker(clam);
      present.add(key);
      marker.mesh.visible = true;
      marker.mesh.position.set(p[0], p[1] + (clam.kind === 'power' ? .255 : SMALL_CLAM_HALF_HEIGHT), p[2]);
      const velocity = vec(clam.velocity);
      if (!clockReady || !stableClock) {
        visualClock = finite(this.G.time) ? this.G.time : 0;
        spin = visualClock * 1.4;
        clockReady = true;
      }
      if (velocity) marker.mesh.rotation.set(velocity[0] * 0.04, velocity[1] * 0.04 + spin, velocity[2] * 0.04);
      else marker.mesh.rotation.y = spin;
      if (clam.drilling) marker.mesh.rotation.z = visualClock * 24;
    }
    for (const [key, marker] of this._clamMarkers) {
      if (!present.has(key)) {
        marker.mesh.visible = false;
        // Keep a small reusable cache, never one hidden Mesh per match throw.
        if (this._clamMarkers.size > 48) { this.clamsGroup.remove(marker.mesh); this._clamMarkers.delete(key); }
      }
    }
    } finally {
      present.clear();
      if (!nested) {
        clams.length = 0;
        drillScratch[0].pos = null;
        drillScratch[1].pos = null;
        scratch.busy = false;
      }
    }
  }

  _updateInventories(engine) {
    if (this.mode !== 'clams' || !this.smallClamResources) return;
    const inventories = engine?.rule?.state?.inventories || {};
    const scratch = this._inventoryScratch || (this._inventoryScratch = { present: new Set(), actors: new Map(), busy: false });
    const nested = scratch.busy, present = nested ? new Set() : scratch.present, actors = nested ? new Map() : scratch.actors;
    if (!nested) scratch.busy = true;
    try {
    let actorsReady = false;
    for (const id in inventories) {
      if (!Object.prototype.hasOwnProperty.call(inventories, id)) continue;
      const inventory = inventories[id];
      if (!inventory || !(inventory.small > 0 || inventory.power)) continue;
      if (!actorsReady) {
        for (const actor of this.match?.actors || []) {
          const key = idKey(actor?.nid ?? `${actor?.team}:${actor?.slot}`);
          if (!actors.has(key)) actors.set(key, actor);
        }
        actorsReady = true;
      }
      const actor = actors.get(id) || null;
      if (!actor?.pos) continue;
      present.add(id);
      let marker = this._inventoryMarkers.get(id);
      if (!marker) {
        marker = new this.THREE.Group();
        const small = createSmallClamInventory(this.THREE, this.smallClamResources);
        const power = new this.THREE.Mesh(this.powerClamResources.geometry, this.powerClamResources.material);
        marker.add(small, power);
        marker.userData.smallClams = small; marker.userData.powerClam = power;
        marker.name = `ranked-clam-inventory-${id}`;
        this.clamsGroup.add(marker);
        this._inventoryMarkers.set(id, marker);
      }
      marker.visible = true;
      const small = marker.userData.smallClams, power = marker.userData.powerClam;
      updateSmallClamInventory(this.THREE, small, inventory.power ? 0 : inventory.small);
      small.visible = !inventory.power && small.count > 0;
      power.visible = !!inventory.power;
      // A carried clam trails behind the carrier; this is presentation only.
      // Local visual offsets do not change rule positions or throw origins.
      const yaw = finite(actor.yaw) ? actor.yaw : 0;
      marker.position.set(actor.pos.x - Math.sin(yaw) * .72,
        actor.pos.y + (inventory.power ? .34 : .16), actor.pos.z - Math.cos(yaw) * .72);
      marker.rotation.y = yaw;

    }
    for (const [id, marker] of this._inventoryMarkers) if (!present.has(id)) marker.visible = false;
    } finally { present.clear(); actors.clear(); if (!nested) scratch.busy = false; }
  }

  _buildZoneIndex() {
    const faces = this.paint?.paintFaces;
    const zones = this.stage?.zones || [];
    this._zoneCells = zones.map(() => []);
    if (!Array.isArray(faces) || !this.paint?.grid) return;
    const builders=zones.map(()=>new ZoneCellBuilder());
    const p = new this.THREE.Vector3();
    let zoneBounds;
    const { dead, turfIgnore } = this.paint;
    for (const face of faces) {
      // Keep height-band and floor eligibility; the native mask also excludes
      // duplicate/occluded chart cells from the ranked scoring denominator.
      if (!face?.turf || face.n?.y <= 0.7 || !Number.isInteger(face.grid) || face.grid < 0) continue;
      for (let j = 0; j < face.nv; j++) for (let i = 0; i < face.nu; i++) {
        const cell = face.grid + j * face.nu + i;
        if (dead?.[cell]) continue;
        floorCellCenter(face, i, j, p);
        zoneBounds ||= zones.map(zone => {
          const [cx, cy, cz] = zone.center, [width, depth] = zone.size;
          return { minX: cx - width / 2 - EPSILON, maxX: cx + width / 2 + EPSILON,
            minZ: cz - depth / 2 - EPSILON, maxZ: cz + depth / 2 + EPSILON, cy,
            height: finite(zone.heightTolerance) ? Math.max(0, zone.heightTolerance) + EPSILON : Infinity };
        });
        for (let index = 0; index < zones.length; index++) {
          const bounds = zoneBounds[index];
          // Source-calibrated zones mark a floor band. Do not count a box top
          // or another storey merely because it overlaps that floor in X/Z.
          if (Math.abs(p.y - bounds.cy) > bounds.height) continue;
          if (p.x < bounds.minX || p.x > bounds.maxX || p.z < bounds.minZ || p.z > bounds.maxZ) continue;
          const builder = builders[index];
          // An ignored floor chart cannot contribute area, but groundProbe
          // may still select it for swimming. Capture it without adding it
          // to the coverage index.
          if (turfIgnore?.[cell]) (builder.captureOnly ||= []).push({ face, cell, i, j });
          else builder.push(face, cell, face.cu * face.cv, i, j);
        }
      }
    }
    // These published lists/areas cannot change in place. A custom or replaced
    // index has no private total and takes the original ordered sum below.
    this._zoneCells=publishZoneCells(builders);
  }

  zoneCoverage() {
    const zones = this.stage?.zones || [], paint = this.paint, grid = paint?.grid;
    const turfVersion = paint?._s3ObservedPaintVersion === paint?.version && finite(paint?._s3TurfVersion);
    const version = turfVersion ? paint._s3TurfVersion : paint?.version;
    const cached = this._zoneCoverageCache;
    if (grid && finite(version) && cached?.paint === paint && cached.grid === grid && cached.version === version && cached.turfVersion === turfVersion
      && cached.cells === this._zoneCells && cached.zones === zones && cached.value.length === zones.length) return cached.value;
    const value = zones.map((_, index) => {
      const packed=ownedZoneCells(this._zoneCells,index);
      if(packed){
        let teamOneArea=0,teamTwoArea=0;
        for(let i=0;i<packed.cells.length;i++){
          const team=this.paint.grid[packed.cells[i]],area=packed.areas[i];
          if(team===1)teamOneArea+=area;else if(team===2)teamTwoArea+=area;
        }
        const a=packed.total<=0?0:teamOneArea/packed.total,b=packed.total<=0?0:teamTwoArea/packed.total;
        return grid&&finite(version)?createZoneCoveragePair(a,b):[a,b];
      }
      const cells = this._zoneCells[index], total = cells && zoneAreaTotals.get(cells);
      let totalArea=total === undefined ? 0 : total, teamOneArea=0, teamTwoArea=0;
      for (const entry of cells || []) {
        if (total === undefined) totalArea += entry.area;
        const team = this.paint.grid[entry.cell];
        if (team === 1) teamOneArea += entry.area;
        else if (team === 2) teamTwoArea += entry.area;
      }
      const a = totalArea <= 0 ? 0 : teamOneArea / totalArea;
      const b = totalArea <= 0 ? 0 : teamTwoArea / totalArea;
      return grid && finite(version) ? createZoneCoveragePair(a, b) : [a, b];
    });
    if (grid && finite(version)) {
      // Production clear, stamped paint and owner replay all advance version.
      // A replaced grid/index invalidates even if its numeric version repeats.
      for (const pair of value) Object.freeze(pair); Object.freeze(value);
      this._zoneCoverageCache = { paint, grid, version, turfVersion, cells: this._zoneCells, zones, value };
    }
    return value;
  }

  zoneCaptureStamp(index, cell) {
    const packed = ownedZoneCells(this._zoneCells, index);
    let entry;
    if (packed) {
      let lookup = zoneCaptureLookups.get(packed);
      if (!lookup) {
        lookup = new Map();
        visitZoneCaptureCells(packed, null, (face, id, i, j) => lookup.set(id, { face, i, j }));
        zoneCaptureLookups.set(packed, lookup);
      }
      entry = lookup.get(cell);
    } else {
      const cells = this._zoneCells?.[index];
      if (Array.isArray(cells)) entry = cells.findLast(row => row.cell === cell);
    }
    if (!entry || this.paint?.dead?.[cell]) return null;
    const { face, i, j } = entry, zone = this.stage?.zones?.[index];
    const stamp = this._zoneCaptureVerify || (this._zoneCaptureVerify = { center: new this.THREE.Vector3() });
    stamp.radius = zoneCaptureGeometry(face, i, j, zone, zoneCaptureBand(zone), zoneCaptureRadius(face), stamp.center);
    stamp.seed = zoneCaptureSeed(index, cell);
    stamp.faceId = face.id;
    return stamp;
  }

  captureZone(index, team) {
    if (!validTeam(team) || typeof this.paint?.splat !== 'function') return 0;
    const zone = this.stage?.zones?.[index], band = zoneCaptureBand(zone);
    let claimed = 0, lastFace = null, radius = 0;
    const stamp = (face, cell, i, j) => {
      if (this.paint.dead?.[cell]) return;
      const center = this._zoneCapturePoint || (this._zoneCapturePoint = new this.THREE.Vector3());
      if (face !== lastFace) {
        radius = zoneCaptureRadius(face);
        lastFace = face;
      }
      const stampRadius = zoneCaptureGeometry(face, i, j, zone, band, radius, center);
      // Use the production paint owner for the grid, atlas, and online stamp.
      claimed += this.paint.splat(center, stampRadius, team, {
        seed: zoneCaptureSeed(index, cell),
        kind: 'blast', instant: true, face: face.id,
      }) || 0;
    };
    const packed = ownedZoneCells(this._zoneCells, index);
    visitZoneCaptureCells(packed, packed ? null : this._zoneCells?.[index], stamp);
    return claimed;
  }

  floorAt(x, z, yMax) {
    const y = this.level?.groundHeight?.(x, z, yMax);
    return finite(y) ? y : null;
  }

  blocked(a, b) {
    const segment = this.physics?.segment;
    if (typeof segment !== 'function') return false;
    setVec(this._a, a); setVec(this._b, b);
    return !!segment.call(this.physics, this._a, this._b, this._hit, false)?.hit;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.rainmakerPresentation?.release();
    this.group?.parent?.remove?.(this.group);
    this.group?.traverse?.(object => {
      if (object.isInstancedMesh) object.dispose?.();
      if (object.geometry && object.geometry !== this.smallClamResources?.geometry && object.geometry !== this.powerClamResources?.geometry) object.geometry.dispose?.();
      if (Array.isArray(object.material)) object.material.forEach(material => material.dispose?.());
      else if (object.material && !this.clamMaterials?.includes(object.material)) object.material.dispose?.();
    });
    this.smallClamResources?.geometry.dispose?.(); this.powerClamResources?.geometry.dispose?.();
    this.clamMaterials?.forEach(material => material.dispose?.());
    const paintState = this.towerPaintBase;
    if (paintState) {
      const { paint, level, face, oldGrid, oldDead, oldGridLength, liveCells } = paintState;
      this._clearTowerPaintAtlasRect();
      for (let i = 0; i < paintState.cellCount; i++) {
        const cell = face.grid + i, owner = paint.grid[cell];
        if (!paint.dead[cell] && owner === 1) paint.counts[0] = Math.max(0, paint.counts[0] - 1);
        if (!paint.dead[cell] && owner === 2) paint.counts[1] = Math.max(0, paint.counts[1] - 1);
      }
      oldGrid.set(paint.grid.subarray(0, oldGridLength));
      oldDead.set(paint.dead.subarray(0, oldGridLength));
      paint.grid = oldGrid;
      paint.dead = oldDead;
      paint.turfTotal = Math.max(0, paint.turfTotal - liveCells);
      paint.turfArea = Math.max(0, paint.turfArea - liveCells * face.cu * face.cv);
      const paintFaceIndex = paint.paintFaces.indexOf(face);
      if (paintFaceIndex >= 0) paint.paintFaces.splice(paintFaceIndex, 1);
      if (level.faces[level.faces.length - 1] === face) level.faces.pop();
      else level.faces[face.id] = null;
      const block = level.blocks[face.block];
      if (block?.faces?.[2] === face.id) block.faces[2] = -1;
      paint.usedHeight = paintState.oldUsedHeight;
      if (Number.isFinite(paintState.oldUsedHeight)) this._extendPaintDryRegion(paintState.oldUsedHeight);
      this.towerPaintReady = false;
    }
    const level = this.level;
    const grateRemoval = [];
    for (let i = (this.towerGrateBlocks?.length || 0) - 1; i >= 0; i--) {
      grateRemoval.push([this.towerGrateBlockIds[i], this.towerGrateBlocks[i]]);
    }
    const removal = [[this.towerPoleBlockId, this.towerPoleBlock], ...grateRemoval, [this.towerBlockId, this.towerBlock]];
    const collisionChanged = !!level && removal.some(([id, block]) => block && level.blocks?.[id] === block && block.solid);
    if (level) {
      const removeIds = removal.map(([id, block]) => block && Number.isInteger(id) && id >= 0 ? id : -1).filter(id => id >= 0);
      for (const bucket of level.hash || []) {
        for (const id of removeIds) { const at = bucket.indexOf(id); if (at >= 0) bucket.splice(at, 1); }
      }
    }
    if (level) for (const [id, block] of removal) {
      if (!block || !Number.isInteger(id) || id < 0) continue;
      if (level.blocks?.[id] === block && id === level.blocks.length - 1) {
        level.blocks.pop();
      } else {
        block.solid = false;
        block.paint = false;
        block.tag = null;
      }
    }
    if (level && removal.some(([id, block]) => Number.isInteger(id) && id >= 0 && level.blocks?.[id] === block)) {
      // A non-ranked block was appended after the tower; keep array indices stable and leave both colliders inert.
      for (const [id, block] of removal) {
        if (Number.isInteger(id) && id >= 0 && level.blocks?.[id] === block) {
          block.solid = false; block.paint = false; block.tag = null;
        }
      }
    }
    if (collisionChanged) level.markCollisionChanged?.();
    const preserveStamp = !!level && !this.towerBlock && !this.towerPoleBlock &&
      level?.blocks === this._spatialBlocks && level?.hash === this._spatialHash &&
      level?.blocks?.length === this._spatialBlockCount &&
      level?.blockStamp === this._spatialStampBuffer && level.blockStamp instanceof Uint32Array && level.blockStamp.length === level.blocks.length &&
      Number.isInteger(this._spatialStamp) && this._spatialStamp >= 1 &&
      Number.isInteger(level._stamp) && level._stamp >= this._spatialStamp && level._stamp < 0xfffffffe;
    if (level?.blocks && !preserveStamp) {
      level.blockStamp = new Uint32Array(level.blocks.length);
      level._stamp = 1;
    }
    for (const actor of this.match?.actors || []) actor._rankedOnTower = false;
  }
}

export { createRankedStage };
