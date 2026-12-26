import { PROJECTILE_VISUAL_SOURCE } from './projectile-visual-source-data.mjs';
import { VARIANT_BASE_WEAPON } from './alternate-weapon-kits-data.mjs';
import { poseBirthOffset } from './catalog-pose-birth.mjs';

// Visual reconstruction only. Extracted DrawSizeParam/tail frames are read
// verbatim; cross-section topology, Hermite smoothing and liquid links are
// INKWAVE approximations. Source coordinates use the existing provisional 1:1
// conversion, not measured metres. Hoian EP02 demonstrates history stripes,
// but its unidentified asset is NOT evidence that these weapons use that mesh.
export const HISTORY_HZ = 60;
export const HISTORY_CAPACITY = 32;
export const VISUAL_RECONSTRUCTION_STATUS = 'notRetailComparison';
// Retain the previous production framing while changing topology. These are
// UNSOURCED presentation calibrations, not extra source DrawSizeParam fields or
// Nintendo mesh widths. Source records remain available verbatim below.
export const VISUAL_WIDTH_CALIBRATION = Object.freeze({shooter:.7,bucket:.5});
const DT = 1 / HISTORY_HZ, EPS = 1e-9;
// #1431: a raw-socket catalogue birth's drawn history starts at the same
// tick's posed muzzle. Only that age-zero sample moves; physics never reads it.
function recordBirth(h,p,age,x,y,z,vx,vy,vz){
  const o=poseBirthOffset(p,age);
  return o?h.record(age,x+o.x,y+o.y,z+o.z,vx,vy,vz):h.record(age,x,y,z,vx,vy,vz);
}
// Cache immutable arithmetic intrinsics once. In VM verification fixtures,
// repeated realm-global Math/Number lookups otherwise dominate mesh generation.
const sqrt=Math.sqrt,abs=Math.abs,min=Math.min,max=Math.max,sin=Math.sin,cos=Math.cos,pow=Math.pow,isFiniteNumber=Number.isFinite;
const RINGS = 13, SIDES = 12, BODY_VERTICES = RINGS * SIDES;
const ROLLER_LINK_RING_SIN=Float64Array.from({length:RINGS},(_,ring)=>Math.sin(Math.PI*(ring/(RINGS-1))));
const SECTION_COS=new Float64Array(SIDES),SECTION_SIN=new Float64Array(SIDES),SECTION_ANGLE=new Float64Array(SIDES);
const SECTION_COS3=new Float64Array(SIDES),SECTION_SIN3=new Float64Array(SIDES),SECTION_COS4=new Float64Array(SIDES);
const SECTION_COS5=new Float64Array(SIDES),SECTION_SIN5=new Float64Array(SIDES);
const HISTORY_FRACTION=new Float64Array(RINGS);
// End-cap rings share their history endpoint. Only the middle rings sweep the
// retained path, so a fast round cannot stretch its rounded cap into a spear.
// This radius-sized surface construction is an INKWAVE approximation; it does
// not change source radii, history duration or authoritative projectile state.
for(let ring=0;ring<RINGS;ring++)HISTORY_FRACTION[ring]=max(0,min(1,(ring-2)/(RINGS-5)));
for(let i=0;i<SIDES;i++){
  const a=i/SIDES*Math.PI*2;
  SECTION_ANGLE[i]=a;SECTION_COS[i]=cos(a);SECTION_SIN[i]=sin(a);
  SECTION_COS3[i]=cos(a*3);SECTION_SIN3[i]=sin(a*3);
  SECTION_COS4[i]=max(0,cos(a*4));
  SECTION_COS5[i]=cos(a*5);SECTION_SIN5[i]=sin(a*5);
}
const SHAPE_PROFILES=Object.create(null);
for(const kind of ['shooter','bubble','explosive','spiral','bucket-front','bucket-rear','roller-horizontal','roller-vertical']) {
  const profile=SHAPE_PROFILES[kind]={width:new Float64Array(RINGS),thickness:new Float64Array(RINGS),axial:new Float64Array(RINGS),
    sphere:kind==='bubble'||kind==='explosive'||kind==='spiral'};
  for(let ring=0;ring<RINGS;ring++) {
    const u=ring/(RINGS-1);let cap=1,axial=0,width=1,thin=1;
    if(profile.sphere){cap=sin(u*Math.PI);axial=-cos(u*Math.PI);}
    else {
      const edge=1/6;
      if(u<edge){cap=sin((u/edge)*Math.PI/2);axial=-cos((u/edge)*Math.PI/2);}
      else if(u>1-edge){cap=sin((1-u)/edge*Math.PI/2);axial=cos((1-u)/edge*Math.PI/2);}
      if(kind==='bucket-front'){width=.72+.28*sin(Math.PI*u);thin=.30+.14*u;}
      else if(kind==='bucket-rear'){width=.16+.84*pow(u,1.55);thin=.12+.12*u;}
      else if(kind==='roller-horizontal'){width=.42+.58*pow(sin(Math.PI*u),.4);thin=.24;}
      else if(kind==='roller-vertical'){width=.22+.78*u;thin=.48;}
    }
    profile.width[ring]=width*cap;profile.thickness[ring]=width*thin*cap;profile.axial[ring]=axial;
  }
}
// Sloshers drawn with the Bucket Slosher sheet: Bucket, Tri-Slosher and Dread
// Wringer, including every alternate kit of those bases (owner request
// 2026-10-18). Sloshing Machine, Bloblobber and Explosher keep their own art.
export const BUCKET_SHEET_SLOSHERS = Object.freeze(['slosher', 's3-slosher-diffusion', 's3-slosher-double']);
export function usesBucketSlosherSheet(wid) {
  const base = typeof wid === 'string' && Object.hasOwn(VARIANT_BASE_WEAPON, wid) ? VARIANT_BASE_WEAPON[wid] : wid;
  return BUCKET_SHEET_SLOSHERS.includes(base);
}
const BASE_ACTOR = Object.freeze({ shooter:'WeaponShooterNormal', dualies:'WeaponManeuverDual',
  splatling:'WeaponSpinnerStandard', roller:'WeaponRollerNormal', slosher:'WeaponSlosherStrong' });
const finite = (n, fallback = 0) => isFiniteNumber(n) ? n : fallback;
const clamp = (n, a = 0, b = 1) => max(a, min(b, n));
const actorOf = p => p.catalog?.r?.sourceActor || p.s3Weapon?.sourceActor || BASE_ACTOR[p.wid];
const sourceOf = p => PROJECTILE_VISUAL_SOURCE[actorOf(p)];
// Wall-drop owns a separate source-frame clock while gameplay deliberately
// freezes flight age. The visual timeline follows that clock without editing
// the projectile age, integration, collision, paint or network state.
const visualAge = p => finite(p?.age)+finite(p?.fidelityWallDrop?.frame)/HISTORY_HZ;
// Reuse the Bucket sheet topology while retaining each weapon's drawn source
// envelope. Substituting Bucket's radius made Tri-Slosher/Dread Wringer heads
// too small, and clamping their glob indices invented extra visible fragments.
export function sharedBucketDraw(p) {
  const actor = actorOf(p);
  if (actor !== 'WeaponSlosherDiffusion' && actor !== 'WeaponSlosherDouble') return null;
  return PROJECTILE_VISUAL_SOURCE[actor].slosh[p.catalog?.descriptor?.unit ?? 0]?.drawSize ?? null;
}
export function sharedBucketDrawIndex(p) {
  return Math.max(0,p.catalog?.index??p.catalog?.descriptor?.index??0);
}
export function sharedBucketTailLength(p, speed) {
  const d = sharedBucketDraw(p);
  if (!d) return null;
  return Math.max(d.TailLengthMin, Math.min(d.TailLengthMax,
    Math.max(0, speed) * Math.min(Math.max(0, p.age || 0), d.TailSolidFrame / HISTORY_HZ)));
}
export function bucketSheetProjectile(p) {
  return usesBucketSlosherSheet(p?.wid) && (p.type === 'slosh' || p.catalog?.descriptor?.key === 'slosh');
}
export function bucketSheetHead(p) {
  return !!p.head || !!sharedBucketDraw(p) && (p.catalog?.index ?? p.catalog?.descriptor?.index) === 0;
}
function renderAge(p, alpha) {
  // A stalled remote peer stays at its playback endpoint; every connected
  // surface must use the same clock as its head, including wall-drop links.
  const viewAlpha=p.ghost&&p._netPeer?1:alpha,h=p._iwVisualHistory;
  return Math.max(h.oldestAge,Math.min(h.latestAge,visualAge(p)-DT*(1-viewAlpha)));
}
let visualUUIDState=0x117630b7;
function visualUUIDRandom() {
  // THREE generates resource UUIDs with global Math.random. Keep constructor
  // UUID draws on an isolated cosmetic stream so match RNG state/order stays
  // byte-for-byte unchanged, including the very first shot after bootstrap.
  let x=visualUUIDState;x^=x<<13;x^=x>>>17;x^=x<<5;visualUUIDState=x>>>0;
  return visualUUIDState/0x100000000;
}

// Fixed-capacity time/position/velocity ring. No vectors, arrays or callbacks
// are allocated by record/sample; tangents come from actual physics velocity.
export class ProjectileHistory {
  constructor() { this.data = new Float64Array(HISTORY_CAPACITY * 7); this.reset(); }
  reset() { this.count = 0; this.next = 0; this.latestAge = 0; }
  record(age, x, y, z, vx, vy, vz) {
    if (!Number.isFinite(age) || !Number.isFinite(x+y+z+vx+vy+vz)) return false;
    if (this.count && age < this.latestAge - EPS) return false;
    let i;
    if (this.count && Math.abs(age - this.latestAge) <= EPS)
      i = (this.next + HISTORY_CAPACITY - 1) % HISTORY_CAPACITY;
    else { i=this.next; this.next=(i+1)%HISTORY_CAPACITY; this.count=Math.min(HISTORY_CAPACITY,this.count+1); }
    const o=i*7, a=this.data;
    a[o]=age; a[o+1]=x; a[o+2]=y; a[o+3]=z; a[o+4]=vx; a[o+5]=vy; a[o+6]=vz;
    this.latestAge=age; return true;
  }
  get oldestAge() { return this.count ? this.data[((this.next-this.count+HISTORY_CAPACITY)%HISTORY_CAPACITY)*7] : 0; }
  sample(age, out, offset=0) {
    if (!this.count) {
      out[offset]=0; out[offset+1]=0; out[offset+2]=0; out[offset+3]=0; out[offset+4]=0; out[offset+5]=0;
      return false;
    }
    const a=this.data, first=(this.next-this.count+HISTORY_CAPACITY)%HISTORY_CAPACITY, first7=first*7;
    if(age<=a[first7] || age>=this.latestAge || this.count===1) {
      const o=age<=a[first7]?first7:((this.next+HISTORY_CAPACITY-1)%HISTORY_CAPACITY)*7;
      out[offset]=a[o+1]; out[offset+1]=a[o+2]; out[offset+2]=a[o+3];
      out[offset+3]=a[o+4]; out[offset+4]=a[o+5]; out[offset+5]=a[o+6];
      return true;
    }
    // Actual histories are sampled on a60Hz grid: direct addressing is O(1).
    // Adjust locally for fractional births/final samples; arbitrary public
    // record() times remain valid without assuming every gap is exactly1/60.
    let j=clamp(((age-a[first7])*HISTORY_HZ)|0,0,this.count-2);
    let lo=((first+j)%HISTORY_CAPACITY)*7,hi=((first+j+1)%HISTORY_CAPACITY)*7;
    // Preserve the previous scan's incoming-segment tangent at exact grid
    // knots, including its EPS boundary, while avoiding a scan from oldest.
    while(j>0&&a[lo]>=age-EPS){j--;lo=((first+j)%HISTORY_CAPACITY)*7;hi=((first+j+1)%HISTORY_CAPACITY)*7;}
    while(j<this.count-2&&a[hi]<age-EPS){j++;lo=hi;hi=((first+j+1)%HISTORY_CAPACITY)*7;}
    const span=a[hi]-a[lo], inverseSpan=1/max(EPS,span),u=clamp((age-a[lo])*inverseSpan), u2=u*u, u3=u2*u;
    const h00=2*u3-3*u2+1, h10=u3-2*u2+u, h01=-2*u3+3*u2, h11=u3-u2;
    const c00=6*u2-6*u, c10=3*u2-4*u+1, c01=-6*u2+6*u, c11=3*u2-2*u;
    for(let j=0;j<3;j++) {
      const p0=a[lo+1+j],p1=a[hi+1+j],delta=p1-p0;
      let m0=span*a[lo+4+j],m1=span*a[hi+4+j];
      // Bounded Hermite tangents prevent a collision-truncated segment from
      // overshooting beyond its final contact sample. This slope limiter is an
      // INKWAVE interpolation choice, not recovered Nintendo effect code.
      if(abs(delta)<EPS){m0=0;m1=0;}
      else {
        if(m0*delta<0)m0=0;if(m1*delta<0)m1=0;
        const d0=m0/delta,d1=m1/delta,q2=d0*d0+d1*d1;
        if(q2>9){const scale=3/sqrt(q2);m0*=scale;m1*=scale;}
      }
      out[offset+j]=h00*p0+h10*m0+h01*p1+h11*m1;
      out[offset+3+j]=(c00*p0+c10*m0+c01*p1+c11*m1)*inverseSpan;
    }
    return true;
  }
}

export function projectileVisualKind(p) {
  if (!p || p.s3SpecialWeapon || p.type==='kit' || p.type==='blast') return 'legacy';
  const actor=actorOf(p), family=p.catalog?.r?.family || p.s3Weapon?.kind;
  if(actor==='WeaponSlosherBathtub')return 'bubble';
  if(actor==='WeaponSlosherLauncher')return 'spiral';
  if(actor==='WeaponSlosherWashtub')return 'explosive';
  // Tri-Slosher and Dread Wringer share the Bucket sheet (see BUCKET_SHEET_SLOSHERS).
  if(sharedBucketDraw(p))return p.catalog?.descriptor?.unit===1?'bucket-rear':'bucket-front';
  if(actor==='WeaponSlosherStrong' || p.type==='slosh' && usesBucketSlosherSheet(p.wid)) {
    const u=p.catalog?.descriptor?.unit;
    return u!=null ? (u===2?'bucket-rear':'bucket-front') :
      (finite(p.fidelitySloshPacketIndex,-1)>=4 || p.fidelitySloshUnit?.UnitDelayFrame===4 ? 'bucket-rear':'bucket-front');
  }
  if(family==='roller'||family==='brush'||p.type==='drop'&&p.wid==='roller')
    return p.catalog?.descriptor?.key==='vertical'||p.fidelityMode==='vertical'?'roller-vertical':'roller-horizontal';
  if(family==='shooter'||family==='dualies'||family==='splatling'||p.type==='shot'&&(p.wid==='shooter'||p.wid==='dualies'||p.wid==='splatling'))return 'shooter';
  return 'legacy';
}

function drawRecord(p) {
  const bucket = sharedBucketDraw(p);
  if (bucket) return bucket;
  if(p.fidelitySloshDraw)return p.fidelitySloshDraw;
  if(p.fidelityDrawRadius&&!p.catalog&&(p.fidelityMode==='horizontal'||p.fidelityMode==='vertical'||p.wid==='roller'))return p.fidelityDrawRadius;
  const source=sourceOf(p), descriptor=p.catalog?.descriptor;
  if(!source)return null;
  if(descriptor) {
    const key=descriptor.key;
    const name=key==='slosh'?'UnitGroupParam':key==='vertical'?'VerticalSwingUnitGroupParam':
      key==='horizontal'?'WideSwingUnitGroupParam':key==='brush'?'SwingUnitGroupParam':null;
    if(name) {
      const group=name==='UnitGroupParam'?'slosh':name==='VerticalSwingUnitGroupParam'?'vertical':name==='WideSwingUnitGroupParam'?'wide':'brush';
      return source[group]?.[descriptor.unit]?.drawSize || null;
    }
  }
  return source.drawSize || null;
}
export function projectileDrawRadius(p, age=finite(p?.age)) {
  const d=drawRecord(p), index=sharedBucketDraw(p)?sharedBucketDrawIndex(p):p.catalog?.index ?? p.catalog?.descriptor?.index ?? p.fidelitySloshIndex ?? 0;
  if(d) {
    const init=finite(d.initRadius,finite(d.InitRadius))+index*finite(d.AfterOffsetInitRadius);
    const end=finite(d.endRadius,finite(d.EndRadius,init))+index*finite(d.AfterOffsetEndRadius);
    const duration=finite(d.changeTime,finite(d.ChangeFrame)/HISTORY_HZ);
    // Retain the existing ChangeFrame=0 immediate-EndRadius convention. A
    // zero/negative authored companion envelope is invisible, not hit-size ink.
    return Math.max(0,init+(end-init)*(duration>0?clamp(age/duration):1));
  }
  // Shooter sparse source omits DrawSizeParam. Existing native visual radius
  // is a labelled fallback; collision radius is never used when a record exists.
  return Math.max(0,finite(p?.vis,finite(p?.size,.1)));
}
export function projectileTailFrames(p, fallback=2) {
  const frames=sourceOf(p)?.tailLength?.MaxLengthFrame;
  // 2F Shooter/Dualies default remains approximate: no source/default table or
  // retained frame-measurement asset establishes it. Splatling explicit3F wins.
  return Number.isFinite(frames)&&frames>0?frames:fallback;
}
export function projectileVisualWidth(p, age=finite(p?.age)) {
  const kind=p?._iwVisualKind || projectileVisualKind(p);
  const calibration=kind==='shooter'?VISUAL_WIDTH_CALIBRATION.shooter:
    kind==='bucket-front'||kind==='bucket-rear'?VISUAL_WIDTH_CALIBRATION.bucket:1;
  return projectileDrawRadius(p,age)*calibration*projectilePresentationScale(p);
}
// Owner-requested enlargement of flying Hissen ink, including alternate kits.
// Source draw records and all simulation/paint/packet sizes stay untouched.
export const HISSEN_PRESENTATION_SCALE = 1.5;
export function projectilePresentationScale(p) {
  return p && actorOf(p)==='WeaponSlosherDiffusion' ? HISSEN_PRESENTATION_SCALE : 1;
}
function tailLimits(p) {
  const d=drawRecord(p);
  return d;
}

/** Match the existing production volume-submission owner. A loaded native
 * VTF pack must take precedence over a second polygon body. If unavailable,
 * the bounded history renderer remains the visual fallback. This is a
 * presentation decision only: projectile simulation/paint are untouched. */
export function hissenVolumeFallback(p) { const actor=actorOf(p); return actor==='WeaponSlosherDiffusion'||actor==='WeaponSlosherDouble'; }
// WallDrop retains the projectile solely to paint the descending wall ink.
// Its airborne Roller sheet/rod must end on the contact tick, on local and
// ghost playback alike. Do not kill the paint simulation or mark it recycled.
export function rollerFlightEnded(p) {
  // A smoothed frame can still be airborne before a newly received contact.
  if (!(p?._viewWallDrip ?? !!(p?.fidelityWallDrop || p?._workerWallDrop))) return false;
  const kind = p._iwVisualKind || projectileVisualKind(p);
  return kind === 'roller-horizontal' || kind === 'roller-vertical';
}
export function nativeVolumeOwns(p, engine) {
  if (!p?._inkVolumeRecipe || p._qualityDead || p.delay > 0 ||
      engine?.isInkVolumes !== true || !engine.assets) return false;
  const assets = engine.assets, recipe = p._inkVolumeRecipe;
  if(recipe==='slosher'&&hissenVolumeFallback(p)&&assets.has('hissen-fallback'))return true;
  if (p._inkVolumeAssetName && assets.has(p._inkVolumeAssetName)) return true;
  if (recipe === 'roller-horizontal' || recipe === 'roller-vertical' || recipe === 'brush')
    return assets.has('roller');
  if (recipe === 'shooter') return assets.has('shooter');
  if (recipe === 'slosher')
    return usesBucketSlosherSheet(p.wid) && assets.has('roller');
  return false;
}

export class ProjectileVisualRuntime {
  constructor(system, THREE, helpers={}) {
    this.system=system; this.THREE=THREE; this.helpers=helpers; this.capacity=700;
    this.historyPool=[]; this.trails=[]; this.trailPool=[];
    // History storage does not limit gameplay. This backend draws at most700
    // bodies (including links/tails); further bodies are omitted, as the native
    // stream also has a700-instance limit. History-pool exhaustion may route a
    // round back to that independently bounded legacy stream; it does not
    // guarantee all overflow becomes visible or improve capacity by itself.
    for(let i=0;i<this.capacity*2;i++)this.historyPool.push(new ProjectileHistory());
    for(let i=0;i<this.capacity;i++)this.trailPool.push({history:null,radius:0,endAge:0,birth:0,frames:0,r:0,g:0,b:0});
    this.stats={historiesCreated:this.historyPool.length,samplesRecorded:0,vertexCount:0,triangles:0,linkedRollerPairs:0,historicalRollerPairs:0,drawCalls:0};
    this.sample=new Float64Array(6);this.sample2=new Float64Array(6);
    this.centers=new Float64Array(RINGS*6);this.widths=new Float64Array(RINGS);
    this.thicknesses=new Float64Array(RINGS);this.cross=new Float64Array(9);
    this.membraneFrames=new Float64Array(RINGS*9);
    this.bodyColors=new Float64Array(this.capacity*3);this.bodyColors.fill(NaN);
    this.renderRecords=new Array(this.capacity);this.renderRecordCount=0;
    this.groupIds=new Float64Array(this.capacity);this.groupHeads=new Int32Array(this.capacity);
    this.groupOccupied=new Uint32Array(Math.ceil(this.capacity/32));
    this.groupNext=new Int32Array(this.capacity);this.groupSequence=0;
    this.groupLedgerIds=new WeakMap();
    this.peerGroupOwners=new Array(this.capacity);this.peerGroupActors=new Array(this.capacity);
    this.peerGroupBirths=new Float64Array(this.capacity);this.peerGroupIds=new Float64Array(this.capacity);
    this.peerGroupNext=0;
    this.lastAlpha=1;this.disposed=false;
    // One opaque CPU-mesh batch. Stored positions/normals are the same geometry
    // in beauty, shadow, depth and override-normal passes: no invisible shader
    // displacement and no per-projectile draw calls.
    const savedRandom=Math.random;
    // Synchronous construction only; no gameplay callbacks run under this
    // stream. Restore even on constructor failure before scene notifications.
    try {
    Math.random=visualUUIDRandom;
    const count=this.capacity*BODY_VERTICES, geo=this.geometry=new THREE.BufferGeometry();
    this.position=new THREE.BufferAttribute(new Float32Array(count*3),3);
    this.normal=new THREE.BufferAttribute(new Float32Array(count*3),3);
    this.color=new THREE.BufferAttribute(new Float32Array(count*3),3);
    for(const attr of [this.position,this.normal,this.color])attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position',this.position);geo.setAttribute('normal',this.normal);geo.setAttribute('color',this.color);
    const indices=new Uint32Array(this.capacity*(RINGS-1)*SIDES*6);
    let n=0;
    for(let body=0;body<this.capacity;body++)for(let ring=0;ring<RINGS-1;ring++)for(let side=0;side<SIDES;side++) {
      const a=body*BODY_VERTICES+ring*SIDES+side,b=body*BODY_VERTICES+ring*SIDES+(side+1)%SIDES;
      indices[n++]=a;indices[n++]=b;indices[n++]=a+SIDES;
      indices[n++]=b;indices[n++]=b+SIDES;indices[n++]=a+SIDES;
    }
    geo.setIndex(new THREE.BufferAttribute(indices,1));geo.setDrawRange(0,0);
    this.material=new THREE.MeshPhysicalMaterial({color:0xffffff,vertexColors:true,roughness:.14,clearcoat:1,
      clearcoatRoughness:.04,envMapIntensity:1.15});
    this.mesh=new THREE.Mesh(geo,this.material);this.mesh.frustumCulled=false;this.mesh.castShadow=true;
    this.mesh.visible=false;
    } finally { Math.random=savedRandom; }
    system.scene.add(this.mesh);
    this.ranges=[{start:0,count:0},{start:0,count:0},{start:0,count:0}];
    this.attributes=[this.position,this.normal,this.color];
    const geometryBytes=this.position.array.byteLength+this.normal.array.byteLength+
      this.color.array.byteLength+this.geometry.index.array.byteLength;
    this.stats.bufferBudget={historyBytes:this.capacity*2*HISTORY_CAPACITY*7*8,
      cpuGeometryBytes:geometryBytes,gpuGeometryBytes:geometryBytes,
      auxiliaryTypedBytes:this.sample.byteLength+this.sample2.byteLength+this.centers.byteLength+
        this.widths.byteLength+this.thicknesses.byteLength+this.cross.byteLength+this.groupIds.byteLength+
        this.groupHeads.byteLength+this.groupOccupied.byteLength+this.groupNext.byteLength+this.peerGroupBirths.byteLength+this.peerGroupIds.byteLength+
        this.bodyColors.byteLength+this.membraneFrames.byteLength};
  }
  // The match Worker keeps the flight records but never draws a body.
  releaseGeometry() {
    for(const attr of [...this.attributes,this.geometry.index])attr.array=new attr.array.constructor(0);
    this.stats.bufferBudget.cpuGeometryBytes=0;
  }
  reset(p) {
    if(p._iwVisualHistory){this.historyPool.push(p._iwVisualHistory);p._iwVisualHistory=null;}
    p._iwVisualStartAge=0;p._iwVisualNextSample=0;p._iwVisualBeforeAge=0;
    p._iwVisualBeforeX=p._iwVisualBeforeY=p._iwVisualBeforeZ=0;
    p._iwVisualBeforeVX=p._iwVisualBeforeVY=p._iwVisualBeforeVZ=0;
    p._iwVisualKind=null;p._iwVisualOrdinal=null;p._iwVisualGroup=0;p._iwVisualLastNetStep=-1;
    p._iwVisualEpoch=NaN;p._iwVisualRenderStart=0;p._iwVisualRenderAge=0;p._s3PoseBirthOffset=null;p.s3FireSeed=undefined;
  }
  // The original VTF-backed roller effect remains the presentation owner
  // whenever the installed InkVolumes pack is ready. A second procedural
  // body would duplicate its GPU draws and silently disable the source atlas.
  // If the pack is unavailable, the new bounded geometry remains the fallback.
  nativeVolumeOwns(p) { return this.helpers.nativeVolumeOwns?.(p) === true; }
  nativeShapeOwns(p) { return this.helpers.nativeShapeOwns?.(p) === true; }
  handles(p) { return rollerFlightEnded(p) || !this.nativeShapeOwns(p) && !this.nativeVolumeOwns(p) &&
    !!p._iwVisualHistory && p._iwVisualKind!=='legacy'; }
  ensureBirth(p) {
    if(rollerFlightEnded(p))return false;
    if(this.nativeShapeOwns(p)||this.nativeVolumeOwns(p))return false;
    if(p._iwVisualHistory)return true;
    // Deferred Bucket rounds have no authoritative muzzle until their actual
    // physics birth refresh. Do not draw a connection to the enqueue position.
    if(p.delay>0||p._s3SloshBirthPending)return false;
    const kind=p._iwVisualKind || projectileVisualKind(p);p._iwVisualKind=kind;
    if(kind==='legacy')return false;
    const h=this.historyPool.pop();if(!h)return false;
    h.reset();p._iwVisualHistory=h;p._iwVisualNextSample=visualAge(p)+DT;this._historyEpoch(p);
    recordBirth(h,p,visualAge(p),p.pos.x,p.pos.y,p.pos.z,p.vel.x,p.vel.y,p.vel.z);this.stats.samplesRecorded++;
    this._group(p);return true;
  }
  _group(p) {
    if(p._iwVisualGroup)return;
    const ledger=p.catalog?.volley||p.s3DamageGroup||p.vol;
    if(ledger) {
      // The render-owned weak map never writes gameplay's volley/hit ledger and
      // cannot keep its actors alive after the projectile system clears it.
      let id=this.groupLedgerIds.get(ledger);
      if(!id){id=++this.groupSequence;this.groupLedgerIds.set(ledger,id);}
      p._iwVisualGroup=id;
    } else if(p.ghost&&p._iwVisualKind==='roller-horizontal'&&p._netPeer) {
      // Legacy packets expose the same birth tick for a flick's globs but no
      // shared damage ledger. Reconstruct only visual grouping from that tick.
      const birth=finite(p._netBornTick,finite(p._netBorn)*HISTORY_HZ),actor=actorOf(p);
      for(let back=1;back<=16;back++) {
        const i=(this.peerGroupNext-back+this.capacity)%this.capacity;
        if(this.peerGroupOwners[i]===p.owner&&this.peerGroupActors[i]===actor&&this.peerGroupBirths[i]===birth){p._iwVisualGroup=this.peerGroupIds[i];return;}
      }
      const i=this.peerGroupNext;this.peerGroupNext=(i+1)%this.capacity;
      this.peerGroupOwners[i]=p.owner;this.peerGroupActors[i]=actor;this.peerGroupBirths[i]=birth;
      p._iwVisualGroup=this.peerGroupIds[i]=++this.groupSequence;
    }
  }
  _historyEpoch(p) {
    // Histories use projectile-local age. Only siblings with the same actual
    // birth clock can share those samples; a delayed or later volley must not
    // connect its age-zero muzzle to an older trajectory at the same age.
    p._iwVisualEpoch=p.ghost&&p._netPeer&&Number.isFinite(p._netBornTick)?p._netBornTick/HISTORY_HZ:
      p.ghost&&p._netPeer&&Number.isFinite(p._netBorn)?p._netBorn:
      finite(this.system.inkFlight?.time)-visualAge(p);
  }
  beginStep(p) {
    p._iwVisualBeforeAge=visualAge(p);p._iwVisualBeforeX=p.pos.x;p._iwVisualBeforeY=p.pos.y;p._iwVisualBeforeZ=p.pos.z;
    p._iwVisualBeforeVX=p.vel.x;p._iwVisualBeforeVY=p.vel.y;p._iwVisualBeforeVZ=p.vel.z;
  }
  beginPhysicsStep(p) {
    // Native delayed-Bucket birth refresh happens inside the final gameplay
    // wrapper, after the update caller's snapshot. Capture the actual launch
    // position/velocity at the inner integration boundary, before forces run.
    // Catalog derivatives call this same observer at their own fixed-step edge.
    if(!p._iwVisualHistory)this.beginStep(p);
  }
  recordStep(p,dt=DT) {
    if(this.nativeShapeOwns(p)||this.nativeVolumeOwns(p))return;
    const kind=p._iwVisualKind||projectileVisualKind(p);p._iwVisualKind=kind;
    if(this.disposed || kind==='legacy')return;
    let h=p._iwVisualHistory;
    if(!h) {
      h=this.historyPool.pop();if(!h)return;
      h.reset();p._iwVisualHistory=h;this._historyEpoch(p);
      // Delayed Slosher birth refreshes the muzzle inside its gameplay wrapper;
      // p.prev is the authoritative start after that refresh, not the enqueue pose.
      const birth=Math.max(0,visualAge(p)-Math.min(dt,visualAge(p)));
      p._iwVisualStartAge=birth;p._iwVisualNextSample=birth+DT;
      const refreshed=p.type==='slosh'&&p.fidelitySloshUnit;
      recordBirth(h,p,birth,refreshed?p.prev.x:p._iwVisualBeforeX,refreshed?p.prev.y:p._iwVisualBeforeY,refreshed?p.prev.z:p._iwVisualBeforeZ,
        p._iwVisualBeforeVX,p._iwVisualBeforeVY,p._iwVisualBeforeVZ);
      this.stats.samplesRecorded++;
    }
    this._group(p);
    const age=visualAge(p), before=finite(p._iwVisualBeforeAge), span=Math.max(EPS,age-before);
    while(p._iwVisualNextSample<=age+EPS) {
      const at=p._iwVisualNextSample,u=clamp((at-before)/span);
      // Ordinary gameplay endpoints are actual60Hz steps. The interpolation
      // here is only for fractional true-birth/attract intervals; not new physics.
      h.record(at,p._iwVisualBeforeX+(p.pos.x-p._iwVisualBeforeX)*u,p._iwVisualBeforeY+(p.pos.y-p._iwVisualBeforeY)*u,p._iwVisualBeforeZ+(p.pos.z-p._iwVisualBeforeZ)*u,
        p._iwVisualBeforeVX+(p.vel.x-p._iwVisualBeforeVX)*u,
        p._iwVisualBeforeVY+(p.vel.y-p._iwVisualBeforeVY)*u,p._iwVisualBeforeVZ+(p.vel.z-p._iwVisualBeforeVZ)*u);
      this.stats.samplesRecorded++;p._iwVisualNextSample+=DT;
    }
    // Inner fixed-tick observers run before collision resolves its exact
    // contact point. Replace the newest same-age sample with the final endpoint
    // so a retained rod cannot extend through an obstruction/target.
    if(Math.abs(h.latestAge-age)<=EPS)h.record(age,p.pos.x,p.pos.y,p.pos.z,p.vel.x,p.vel.y,p.vel.z);
    p._iwVisualLastNetStep=finite(p._netSteps,-1);
  }
  recordPhysicsPoint(p, previousAge) {
    if(this.disposed||this.nativeShapeOwns(p)||this.nativeVolumeOwns(p))return;
    const kind=p._iwVisualKind||projectileVisualKind(p);p._iwVisualKind=kind;
    if(kind==='legacy')return;
    let h=p._iwVisualHistory;
    if(!h){h=this.historyPool.pop();if(!h)return;h.reset();p._iwVisualHistory=h;this._historyEpoch(p);
      recordBirth(h,p,previousAge,p.prev.x,p.prev.y,p.prev.z,p._iwVisualBeforeVX,p._iwVisualBeforeVY,p._iwVisualBeforeVZ);
      this.stats.samplesRecorded++;
    }
    if(h.record(p.age,p.pos.x,p.pos.y,p.pos.z,p.vel.x,p.vel.y,p.vel.z))this.stats.samplesRecorded++;
    p._iwVisualNextSample=p.age+DT;this._group(p);
  }
  release(p) {
    const h=p._iwVisualHistory;if(!h)return;
    const tail=!this.nativeShapeOwns(p)&&p._iwVisualKind==='shooter'&&h.count>1?this.trailPool.pop():null;
    if(tail) {
      tail.history=h;tail.radius=projectileVisualWidth(p);tail.endAge=h.latestAge;
      tail.birth=finite(this.system.inkFlight?.time);tail.frames=projectileTailFrames(p);
      const color=p.owner?.color;tail.r=finite(color?.r,1);tail.g=finite(color?.g,1);tail.b=finite(color?.b,1);
      this.trails.push(tail);
    } else this.historyPool.push(h);
    p._iwVisualHistory=null;
  }
  _frame(dx,dy,dz) {
    const l=sqrt(dx*dx+dy*dy+dz*dz)||1;dx/=l;dy/=l;dz/=l;
    // Parallel to world up is stable and finite; sheet thickness tracks up.
    let rx=dz,ry=0,rz=-dx,rl=sqrt(rx*rx+rz*rz);
    if(rl<EPS){rx=1;rz=0;rl=1;}
    rx/=rl;rz/=rl;
    const a=this.cross;a[0]=rx;a[1]=ry;a[2]=rz;
    a[3]=dy*rz-dz*ry;a[4]=dz*rx-dx*rz;a[5]=dx*ry-dy*rx;
    a[6]=dx;a[7]=dy;a[8]=dz;
  }
  _body(h,start,end,radius,kind,r,g,b,seed=0,petalCenter=0,petalRate=0,lengthScale=1) {
    if(!(radius>0)||this.bodies>=this.capacity)return false;
    start=max(h.oldestAge,min(start,end));end=min(h.latestAge,end);
    const c=this.centers,w=this.widths,t=this.thicknesses,profile=SHAPE_PROFILES[kind]||SHAPE_PROFILES.shooter;
    if(lengthScale!==1)h.sample(end,this.sample2);
    if(profile.sphere)h.sample(end,this.sample);
    for(let ring=0;ring<RINGS;ring++) {
      const o=ring*6;
      if(profile.sphere){
        c[o]=this.sample[0];c[o+1]=this.sample[1];c[o+2]=this.sample[2];
        c[o+3]=this.sample[3];c[o+4]=this.sample[4];c[o+5]=this.sample[5];
      }
      else h.sample(start+(end-start)*HISTORY_FRACTION[ring],c,o);
      if(lengthScale!==1)for(let j=0;j<3;j++)c[o+j]=this.sample2[j]+(c[o+j]-this.sample2[j])*lengthScale;
      const axial=radius*profile.axial[ring];
      if(axial!==0) {
        const vx=c[o+3],vy=c[o+4],vz=c[o+5],scale=axial/(sqrt(vx*vx+vy*vy+vz*vz)||1);
        c[o]+=vx*scale;c[o+1]+=vy*scale;c[o+2]+=vz*scale;
      }
      w[ring]=radius*profile.width[ring];t[ring]=radius*profile.thickness[ring];
    }
    this._writeBody(c,w,t,kind,r,g,b,seed,petalCenter,petalRate);return true;
  }
  _writeBody(c,w,t,kind,r,g,b,seed,petalCenter,petalRate) {
    const pa=this.position.array,na=this.normal.array,ca=this.color.array;
    const body=this.bodies++,base=body*BODY_VERTICES,colorOffset=body*3,colors=this.bodyColors;
    // A body's color is uniform and usually unchanged across views. Rewrite
    // only changed slots; positions/normals still rebuild for every live view.
    // This also avoids uploading an unchanged color buffer every render.
    if(colors[colorOffset]!==r||colors[colorOffset+1]!==g||colors[colorOffset+2]!==b) {
      colors[colorOffset]=r;colors[colorOffset+1]=g;colors[colorOffset+2]=b;
      const start=base*3,end=(base+BODY_VERTICES)*3;
      for(let vertex=start;vertex<end;vertex+=3){ca[vertex]=r;ca[vertex+1]=g;ca[vertex+2]=b;}
      this.colorDirtyStart=min(this.colorDirtyStart,start);this.colorDirtyEnd=max(this.colorDirtyEnd,end);
    }
    const lobeMode=kind==='roller-horizontal'?1:kind==='roller-vertical'&&petalCenter+petalRate>0?2:
      kind==='spiral'?4:kind==='explosive'?5:0;
    const invPetal=lobeMode===2?1/(petalCenter+petalRate):0;
    for(let ring=0;ring<RINGS;ring++) {
      const before=ring>0?ring-1:0,after=ring<RINGS-1?ring+1:RINGS-1;
      const o=ring*6,prev=before*6,next=after*6;
      let dx=c[next]-c[prev],dy=c[next+1]-c[prev+1],dz=c[next+2]-c[prev+2];
      const length=sqrt(dx*dx+dy*dy+dz*dz);
      let directionLength=length;
      if(length<EPS){dx=c[o+3];dy=c[o+4];dz=c[o+5];directionLength=sqrt(dx*dx+dy*dy+dz*dz);}
      const inverseDirection=1/(directionLength||1);dx*=inverseDirection;dy*=inverseDirection;dz*=inverseDirection;
      let rx=dz,rz=-dx,sideLength=sqrt(rx*rx+rz*rz);
      if(sideLength<EPS){rx=1;rz=0;sideLength=1;}
      const inverseSide=1/sideLength;rx*=inverseSide;rz*=inverseSide;
      const f0=rx,f2=rz,f3=dy*rz,f4=dz*rx-dx*rz,f5=-dy*rx,f6=dx,f7=dy,f8=dz;
      const cx=c[o],cy=c[o+1],cz=c[o+2],width=w[ring],thickness=t[ring];
      const endpoint=ring===0||ring===RINGS-1,capSign=ring===0?-1:1;
      let dWidth=0,dThin=0,circular=false,circularNormalScale=0;
      if(!endpoint){
        const inverseLength=1/max(EPS,length);dWidth=(w[after]-w[before])*inverseLength;dThin=(t[after]-t[before])*inverseLength;
        circular=w[ring]===t[ring]&&dWidth===dThin;
        if(circular)circularNormalScale=1/sqrt(1+dWidth*dWidth);
      }
      const ph1=lobeMode===1?seed*7+ring*.6:lobeMode===4?ring*.75+seed*6:lobeMode===5?ring*1.2+seed*8:0;
      const cPh=lobeMode===1||lobeMode===4||lobeMode===5?cos(ph1):0;
      const sPh=lobeMode===1||lobeMode===4||lobeMode===5?sin(ph1):0;
      let vertex=(base+ring*SIDES)*3;
      for(let side=0;side<SIDES;side++,vertex+=3) {
        const cs=SECTION_COS[side],sn=SECTION_SIN[side];
        let lobe=1;
        if(lobeMode===1){
          const u=max(0,SECTION_COS5[side]*cPh-SECTION_SIN5[side]*sPh),u2=u*u;
          lobe=.86+.14*(u2*u2);
        }
        else if(lobeMode===2)lobe=(petalCenter+petalRate*SECTION_COS4[side])*invPetal;
        else if(lobeMode===4)lobe=.86+.14*(SECTION_COS3[side]*cPh-SECTION_SIN3[side]*sPh);
        else if(lobeMode===5)lobe=.92+.08*(SECTION_SIN5[side]*cPh+SECTION_COS5[side]*sPh);
        const x=cs*width*lobe,y=sn*thickness*lobe;
        pa[vertex]=cx+f0*x+f3*y;pa[vertex+1]=cy+f4*y;pa[vertex+2]=cz+f2*x+f5*y;
        let nx,ny,nz;
        if(endpoint){nx=f6*capSign;ny=f7*capSign;nz=f8*capSign;}
        else if(circular){nx=(cs*f0+sn*f3-dWidth*f6)*circularNormalScale;
          ny=(sn*f4-dWidth*f7)*circularNormalScale;nz=(cs*f2+sn*f5-dWidth*f8)*circularNormalScale;}
        else {
          // Cross-product of the ellipse's angular/longitudinal tangents.
          // Full geometry is stored on CPU, including taper normals. The small
          // decorative lobe derivative is approximated, not a retail normal map.
          const ax=-sn*width,ay=cs*thickness,sx=cs*dWidth,sy=sn*dThin;
          const nzLocal=ax*sy-ay*sx;
          const inverseNormal=1/(sqrt(ay*ay+ax*ax+nzLocal*nzLocal)||1);
          nx=(ay*f0-ax*f3+nzLocal*f6)*inverseNormal;ny=(-ax*f4+nzLocal*f7)*inverseNormal;nz=(ay*f2-ax*f5+nzLocal*f8)*inverseNormal;
        }
        na[vertex]=nx;na[vertex+1]=ny;na[vertex+2]=nz;
      }
    }
  }
  _drawRound(p,alpha) {
    if(rollerFlightEnded(p))return;
    const h=p._iwVisualHistory;if(!h||!h.count||p.delay>0)return;
    const kind=p._iwVisualKind;
    const age=renderAge(p,alpha);
    let radius=projectileVisualWidth(p,age);
    if(p.fidelitySloshDraw&&this.helpers.fidelitySlosherDrawRadius) {
      // Existing sourced fall-dependent draw scale is retained. The helper
      // reads gameplay state; render interpolation never writes p.pos/p.age.
      const current=projectileDrawRadius(p),scaled=this.helpers.fidelitySlosherDrawRadius(p);
      if(current>0)radius*=scaled/current;
    }
    let start=age;
    if(kind==='shooter')start=Math.max(0,age-projectileTailFrames(p)*DT);
    else if(kind!=='bubble'&&kind!=='explosive'&&kind!=='spiral') {
      // Missing tail fields (notably Roller/Brush) use an authored 5F history
      // window and 0..4 world-unit bounds. These are not recovered defaults;
      // Bucket's explicit same-number fields do not establish Roller timing.
      const d=tailLimits(p),solid=finite(d?.tailSolidTime,finite(d?.TailSolidFrame,5)/HISTORY_HZ);
      const min=finite(d?.tailMin,finite(d?.TailLengthMin,0)),max=finite(d?.tailMax,finite(d?.TailLengthMax,4));
      start=Math.max(h.oldestAge,age-solid);
      h.sample(age,this.sample);h.sample(start,this.sample2);
      const length=Math.hypot(this.sample[0]-this.sample2[0],this.sample[1]-this.sample2[1],this.sample[2]-this.sample2[2]);
      if(length>max&&max>=0)start=age-(age-start)*max/Math.max(EPS,length);
      // A sourced minimum may exceed the short newborn history: bounded
      // extension follows the actual tangent, never past the recorded muzzle.
      // The minimum is intentionally not an invented speed/shrink timeline.
      if(length<min)start=Math.max(h.oldestAge,age-solid);
    }
    const color=p.owner?.color, unit=p.fidelityRollerUnit||sourceOf(p)?.vertical?.[p.catalog?.descriptor?.unit];
    p._iwVisualRenderStart=start;p._iwVisualRenderAge=age;
    this._body(h,start,age,radius,kind,finite(color?.r,1),finite(color?.g,1),finite(color?.b,1),finite(p.seed),
      finite(unit?.FourPetalsCenterRadiusRate),finite(unit?.FourPetalsPetalRadiusRate),projectilePresentationScale(p));
    if(kind==='roller-horizontal'&&this.renderRecordCount<this.capacity&&p._iwVisualGroup) {
      const i=this.renderRecordCount++;this.renderRecords[i]=p;
      let slot=p._iwVisualGroup%this.capacity;
      while((this.groupOccupied[slot>>>5]&(1<<(slot&31)))&&this.groupIds[slot]!==p._iwVisualGroup)slot=(slot+1)%this.capacity;
      if(!(this.groupOccupied[slot>>>5]&(1<<(slot&31)))){
        this.groupOccupied[slot>>>5]|=1<<(slot&31);this.groupIds[slot]=p._iwVisualGroup;this.groupHeads[slot]=-1;
      }
      this.groupNext[i]=this.groupHeads[slot];this.groupHeads[slot]=i;
    }
  }
  _rollerMembrane(p,q,radius,start,end) {
    const h=p._iwVisualHistory,k=q._iwVisualHistory,c=this.centers,w=this.widths,t=this.thicknesses,f=this.membraneFrames;
    let runStart=-1,bestStart=-1,bestEnd=-1;
    const minGap2=radius*radius*.36,maxGap2=radius*radius*9,minGap=radius*.6-EPS,maxGap=radius*3+EPS,thicknessScale=radius*.08;
    // The same authored .6..3 source-radius distance bound is applied to real
    // shared-time positions, rather than only today's separated head centers.
    // Retain the latest contiguous close interval; no bridge spans a gap that
    // was rejected, an unrelated volley or a different birth clock.
    for(let ring=0;ring<RINGS;ring++) {
      const age=start+(end-start)*ring/(RINGS-1);h.sample(age,this.sample);k.sample(age,this.sample2);
      const dx=this.sample2[0]-this.sample[0],dy=this.sample2[1]-this.sample[1],dz=this.sample2[2]-this.sample[2];
      const gap2=dx*dx+dy*dy+dz*dz;
      if(gap2>=minGap2&&gap2<=maxGap2) {
        if(runStart<0)runStart=ring;
        if(ring>runStart){bestStart=runStart;bestEnd=ring;}
      } else runStart=-1;
    }
    if(bestStart<0)return false;
    const span=end-start;end=start+span*bestEnd/(RINGS-1);start+=span*bestStart/(RINGS-1);
    for(let ring=0;ring<RINGS;ring++) {
      const age=start+(end-start)*HISTORY_FRACTION[ring],o=ring*6,j=ring*9;
      h.sample(age,this.sample);k.sample(age,this.sample2);
      const dx=this.sample2[0]-this.sample[0],dy=this.sample2[1]-this.sample[1],dz=this.sample2[2]-this.sample[2];
      const gap=sqrt(dx*dx+dy*dy+dz*dz);
      // A curved interpolation can have a different gap between probe times.
      // Fail closed instead of rendering vertices outside the distance bound.
      if(gap<minGap||gap>maxGap)return false;
      const rx=dx/gap,ry=dy/gap,rz=dz/gap;
      let vx=this.sample[3]+this.sample2[3],vy=this.sample[4]+this.sample2[4],vz=this.sample[5]+this.sample2[5];
      let nx=vy*rz-vz*ry,ny=vz*rx-vx*rz,nz=vx*ry-vy*rx;
      let nl=sqrt(nx*nx+ny*ny+nz*nz);
      if(nl<EPS){nx=-ry;ny=rx;nz=0;nl=sqrt(nx*nx+ny*ny);if(nl<EPS){nx=1;ny=0;nl=1;}}
      nx/=nl;ny/=nl;nz/=nl;
      // Across follows the actual sibling separation; thickness is normal to
      // that separation and the actual mean flight tangent. Its .08 radius
      // coefficient and closed ellipse topology are authored INKWAVE choices,
      // not recovered Nintendo geometry or a physical surface-tension formula.
      f[j]=rx;f[j+1]=ry;f[j+2]=rz;f[j+3]=nx;f[j+4]=ny;f[j+5]=nz;
      f[j+6]=ry*nz-rz*ny;f[j+7]=rz*nx-rx*nz;f[j+8]=rx*ny-ry*nx;
      c[o]=(this.sample[0]+this.sample2[0])*.5;c[o+1]=(this.sample[1]+this.sample2[1])*.5;c[o+2]=(this.sample[2]+this.sample2[2])*.5;
      c[o+3]=f[j+6];c[o+4]=f[j+7];c[o+5]=f[j+8];
      const cap=SHAPE_PROFILES.shooter.width[ring];w[ring]=gap*.5*cap;t[ring]=thicknessScale*cap;
    }
    const color=p.owner.color;
    this._writeMembrane(c,w,t,f,color.r,color.g,color.b);
    this.stats.historicalRollerPairs++;return true;
  }
  _writeMembrane(c,w,t,f,r,g,b) {
    const pa=this.position.array,na=this.normal.array,ca=this.color.array,body=this.bodies++,base=body*BODY_VERTICES;
    const co=body*3,colors=this.bodyColors;
    if(colors[co]!==r||colors[co+1]!==g||colors[co+2]!==b) {
      colors[co]=r;colors[co+1]=g;colors[co+2]=b;
      const start=base*3,end=(base+BODY_VERTICES)*3;
      for(let vertex=start;vertex<end;vertex+=3){ca[vertex]=r;ca[vertex+1]=g;ca[vertex+2]=b;}
      this.colorDirtyStart=min(this.colorDirtyStart,start);this.colorDirtyEnd=max(this.colorDirtyEnd,end);
    }
    for(let ring=0;ring<RINGS;ring++) {
      const before=ring>0?ring-1:0,after=ring<RINGS-1?ring+1:RINGS-1,o=ring*6,j=ring*9,prev=before*6,next=after*6,pj=before*9,nj=after*9;
      const rx=f[j],ry=f[j+1],rz=f[j+2],nx=f[j+3],ny=f[j+4],nz=f[j+5],width=w[ring],thin=t[ring];
      let v=(base+ring*SIDES)*3;
      for(let side=0;side<SIDES;side++,v+=3) {
        const cs=SECTION_COS[side],sn=SECTION_SIN[side];
        pa[v]=c[o]+rx*width*cs+nx*thin*sn;pa[v+1]=c[o+1]+ry*width*cs+ny*thin*sn;pa[v+2]=c[o+2]+rz*width*cs+nz*thin*sn;
        // Differentiate the stored swept surface, including rotating frames,
        // so beauty, shadow and override-normal passes see the same geometry.
        const ax=-rx*width*sn+nx*thin*cs,ay=-ry*width*sn+ny*thin*cs,az=-rz*width*sn+nz*thin*cs;
        const bx=c[next]-c[prev]+cs*(f[nj]*w[after]-f[pj]*w[before])+sn*(f[nj+3]*t[after]-f[pj+3]*t[before]);
        const by=c[next+1]-c[prev+1]+cs*(f[nj+1]*w[after]-f[pj+1]*w[before])+sn*(f[nj+4]*t[after]-f[pj+4]*t[before]);
        const bz=c[next+2]-c[prev+2]+cs*(f[nj+2]*w[after]-f[pj+2]*w[before])+sn*(f[nj+5]*t[after]-f[pj+5]*t[before]);
        let mx=ay*bz-az*by,my=az*bx-ax*bz,mz=ax*by-ay*bx,nl=sqrt(mx*mx+my*my+mz*mz);
        if(nl<EPS){const sign=ring<RINGS/2?-1:1;mx=f[j+6]*sign;my=f[j+7]*sign;mz=f[j+8]*sign;nl=1;}
        na[v]=mx/nl;na[v+1]=my/nl;na[v+2]=mz/nl;
      }
    }
  }
  _rollerLinks(alpha) {
    // Source-aware history ownership; membrane shape is an authored visual
    // reconstruction only. No collision, paint, RNG or packet work occurs here.
    for(let word=0;word<this.groupOccupied.length;word++){
      let occupied=this.groupOccupied[word];
      while(occupied){
        const bit=31-Math.clz32(occupied&-occupied),slot=word*32+bit;occupied=(occupied&(occupied-1))>>>0;
        for(let i=this.groupHeads[slot];i>=0;i=this.groupNext[i]) {
      const p=this.renderRecords[i],pi=p._iwVisualOrdinal ?? p.catalog?.descriptor?.index;
      for(let j=this.groupNext[i];j>=0;j=this.groupNext[j]) {
        const q=this.renderRecords[j],qi=q._iwVisualOrdinal ?? q.catalog?.descriptor?.index;
        if(Math.abs(p._iwVisualEpoch-q._iwVisualEpoch)>EPS)continue;
        if(Number.isFinite(pi)&&Number.isFinite(qi)&&Math.abs(pi-qi)!==1)continue;
        if(!Number.isFinite(pi)&&!Number.isFinite(qi)&&p.fidelityRollerUnitIndex!==q.fidelityRollerUnitIndex)continue;
        const age=p._iwVisualRenderAge,qage=q._iwVisualRenderAge;
        const radius=Math.min(projectileDrawRadius(p,age),projectileDrawRadius(q,qage));
        if(!(radius>0)||this.bodies>=this.capacity)continue;
        const start=max(p._iwVisualRenderStart,q._iwVisualRenderStart),end=min(age,qage);
        if(end>start+EPS) {
          if(this._rollerMembrane(p,q,radius,start,end)){this.stats.linkedRollerPairs++;break;}
          continue;
        }
        p._iwVisualHistory.sample(age,this.sample);q._iwVisualHistory.sample(qage,this.sample2);
        const dx=this.sample2[0]-this.sample[0],dy=this.sample2[1]-this.sample[1],dz=this.sample2[2]-this.sample[2];
        const far=radius*3;
        if(Number.isFinite(dx+dy+dz)&&(Math.abs(dx)>far||Math.abs(dy)>far||Math.abs(dz)>far))continue;
        const distance=Math.hypot(dx,dy,dz);
        if(distance<radius*.6||distance>radius*3)continue;
        const c=this.centers,w=this.widths,t=this.thicknesses;
        for(let ring=0;ring<RINGS;ring++){const u=ring/(RINGS-1),o=ring*6;
          c[o]=this.sample[0]+dx*u;c[o+1]=this.sample[1]+dy*u;c[o+2]=this.sample[2]+dz*u;
          c[o+3]=dx;c[o+4]=dy;c[o+5]=dz;w[ring]=radius*.30*ROLLER_LINK_RING_SIN[ring];t[ring]=w[ring]*.42;
        }
        const color=p.owner.color;this._writeBody(c,w,t,'roller-link',color.r,color.g,color.b,finite(p.seed),0,0);
        this.stats.linkedRollerPairs++;break;
      }
    } }
    }
  }
  draw(alpha=1) {
    if(this.disposed)return;
    const previousRollerRecords=this.renderRecordCount;
    // The match worker's view may trail its newest step by more than one tick.
    const lag=this.system._viewLag;
    alpha=lag===undefined?clamp(finite(alpha,1)):1-lag;this.lastAlpha=alpha;this.bodies=0;this.renderRecordCount=0;this.stats.linkedRollerPairs=0;this.stats.historicalRollerPairs=0;
    this.colorDirtyStart=this.capacity*BODY_VERTICES*3;this.colorDirtyEnd=0;
    if(!this.system.list.length&&!this.trails.length){
      if(!this._emptyDraw){if(previousRollerRecords)this.groupOccupied.fill(0);this.geometry.setDrawRange(0,0);this.mesh.visible=false;}
      this.stats.vertexCount=this.stats.triangles=this.stats.drawCalls=0;this._emptyDraw=true;return;
    }
    this._emptyDraw=false;
    if(previousRollerRecords)this.groupOccupied.fill(0);
    for(const p of this.system.list){this.ensureBirth(p);if(this.handles(p))this._drawRound(p,alpha);}
    if(this.renderRecordCount>=2)this._rollerLinks(alpha);
    const now=finite(this.system.inkFlight?.time);
    for(let i=this.trails.length-1;i>=0;i--) {
      const t=this.trails[i],elapsed=Math.max(0,now-t.birth-DT*(1-alpha)),start=t.endAge+elapsed-t.frames*DT;
      if(start>=t.endAge-EPS){this.historyPool.push(t.history);t.history=null;this.trailPool.push(t);this.trails[i]=this.trails[this.trails.length-1];this.trails.pop();continue;}
      this._body(t.history,start,t.endAge,t.radius,'shooter',t.r,t.g,t.b);
    }
    const vertices=this.bodies*BODY_VERTICES,indices=this.bodies*(RINGS-1)*SIDES*6;
    this.stats.vertexCount=vertices;this.stats.triangles=indices/3;this.stats.drawCalls=this.bodies?1:0;
    this.geometry.setDrawRange(0,indices);this.mesh.visible=vertices>0;
    if(!vertices)return;
    // Reused update-range records avoid full-capacity GPU uploads.
    for(let i=0;i<2;i++){const a=this.attributes[i],r=this.ranges[i];r.count=vertices*3;a.updateRanges.length=0;a.updateRanges.push(r);a.needsUpdate=true;}
    if(this.colorDirtyEnd>this.colorDirtyStart){const a=this.color,r=this.ranges[2];
      // Multiple sync calls can precede an actual GPU upload. Keep all pending
      // color edits; THREE empties updateRanges only after consuming them.
      let start=this.colorDirtyStart,end=this.colorDirtyEnd;
      for(let i=0;i<a.updateRanges.length;i++){const pending=a.updateRanges[i];start=min(start,pending.start);end=max(end,pending.start+pending.count);}
      r.start=start;r.count=end-start;a.updateRanges.length=0;a.updateRanges.push(r);a.needsUpdate=true;}
  }
  clear() {
    for(const p of this.system.list)if(p._iwVisualHistory){this.historyPool.push(p._iwVisualHistory);p._iwVisualHistory=null;}
    for(const t of this.trails){this.historyPool.push(t.history);t.history=null;this.trailPool.push(t);}
    this.trails.length=0;this.renderRecordCount=0;this.renderRecords.fill(null);this.groupOccupied.fill(0);
    this.peerGroupOwners.fill(null);this.peerGroupActors.fill(null);this.peerGroupIds.fill(0);this.peerGroupNext=0;
    this.geometry.setDrawRange(0,0);this.mesh.visible=false;this.stats.vertexCount=this.stats.triangles=this.stats.drawCalls=0;
  }
  dispose() {
    if(this.disposed)return;this.clear();this.disposed=true;
    this.system.scene.remove(this.mesh);this.geometry.dispose();this.material.dispose();
    this.historyPool.length=0;this.trailPool.length=0;
  }
}
