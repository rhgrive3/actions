// Exact sparse drying for the RGBA8 paint atlas. No change to paint fragments,
// blend equations, mip cadence, gameplay ownership, or simulation timestamps.
import * as THREE from 'three';
import {PaintDryRegions} from './paint-dry-region-grid.mjs';

const INSTALLED = Symbol.for('inkwave.paint-dry-regions.v1');
const KEY = '_iwPaintDryRegions';
const MAX_RECTS = 256;
const FULL_QUAD_POS = new Float32Array([-1,-1,1,-1,1,1,-1,1]);

function supportedDryTarget(paint) {
  const m=paint.dryMesh?.material,tex=paint.rt?.texture;
  return !!paint.rt&&paint.rt.width===paint.size&&paint.rt.height===paint.size&&
    tex?.type===THREE.UnsignedByteType&&tex.format===THREE.RGBAFormat&&tex.colorSpace===THREE.NoColorSpace&&paint.rt.samples===0&&
    !paint.rt.scissorTest&&paint.rt.viewport.x===0&&paint.rt.viewport.y===0&&
    paint.rt.viewport.z===paint.size&&paint.rt.viewport.w===paint.size&&
    m?.fragmentShader==='precision highp float; uniform float uDry; void main() { gl_FragColor = vec4(0.0, uDry, 0.0, 0.0); }'&&
    m.vertexShader==='void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }'&&
    m.onBeforeCompile===THREE.Material.prototype.onBeforeCompile&&m.onBeforeRender===THREE.Material.prototype.onBeforeRender&&
    m.blending===THREE.CustomBlending&&m.transparent&&!m.depthTest&&!m.depthWrite&&m.colorWrite&&
    !m.premultipliedAlpha&&!m.alphaTest&&!m.alphaToCoverage&&!m.wireframe&&
    m.blendEquation===THREE.ReverseSubtractEquation&&m.blendSrc===THREE.OneFactor&&
    m.blendDst===THREE.OneFactor&&m.blendEquationAlpha===THREE.AddEquation&&
    m.blendSrcAlpha===THREE.ZeroFactor&&m.blendDstAlpha===THREE.OneFactor;
}

function allocate(paint,fine) {
  const original=paint.dryMesh?.geometry;
  const p=original?.attributes?.position;
  const m=paint.dryMesh?.material;
  // This zero-wetness optimization is valid only for the canonical UNORM8
  // subtractive dry pass, never an unknown shader or floating-point atlas.
  if(!p||!supportedDryTarget(paint))return null;
  const originalIndices=original.index?.array,order=[0,1,2,0,2,3],top=p.getY(2);
  if(p.count!==4||p.itemSize!==3||originalIndices?.length!==6||!Number.isFinite(top)||top< -1||top>1||
     order.some((value,i)=>originalIndices[i]!==value))return null;
  for(let i=0;i<4;i++)if(p.getX(i)!==(i===1||i===2?1:-1)||p.getY(i)!==(i<2?-1:top)||p.getZ(i)!==0)return null;
  // Fine-mode cover (see paint-dry-region-grid.mjs): exact, with less fill.
  const tracker=new PaintDryRegions(paint.size,top,{fine});
  const capacity=tracker.maxRects??MAX_RECTS;
  const positions=new Float32Array(capacity*12);
  const indices=new Uint16Array(capacity*6);
  for(let i=0;i<capacity;i++){
    const v=i*4,k=i*6;indices[k]=v;indices[k+1]=v+1;indices[k+2]=v+2;
    indices[k+3]=v;indices[k+4]=v+2;indices[k+5]=v+3;
  }
  const geometry=new THREE.BufferGeometry();
  const attribute=new THREE.BufferAttribute(positions,3);attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position',attribute);geometry.setIndex(new THREE.BufferAttribute(indices,1));
  geometry.setDrawRange(0,0);
  return {tracker,original,geometry,positions,attribute,range:{start:0,count:0},target:paint.rt,material:m,vertexShader:m.vertexShader,fragmentShader:m.fragmentShader,
    counters:{dryPasses:0,sparsePasses:0,fullPasses:0,coveredPixels:0,baselinePixels:0}};
}
function selectDryGeometry(paint,state){
  const t=state.tracker;
  const rebuilt=t.rebuild();
  if(t.full){paint.dryMesh.geometry=state.original;return;}
  if(rebuilt){
    const p=state.positions,n=t.axis;
    for(let i=0;i<t.count;i++){
      const a=i*4,b=i*12;
      const x0=t.rects[a]/n*2-1,x1=t.rects[a+2]/n*2-1;
      const y0=t.rects[a+1]/n*2-1,y1=Math.min(t.top,t.rects[a+3]/n*2-1);
      p[b]=x0;p[b+1]=y0;p[b+2]=0;p[b+3]=x1;p[b+4]=y0;p[b+5]=0;
      p[b+6]=x1;p[b+7]=y1;p[b+8]=0;p[b+9]=x0;p[b+10]=y1;p[b+11]=0;
    }
    state.geometry.setDrawRange(0,t.count*6);
    if(t.count){
      state.range.count=t.count*12;state.attribute.clearUpdateRanges();
      state.attribute.updateRanges.push(state.range);state.attribute.needsUpdate=true;
    }
  }
  paint.dryMesh.geometry=state.geometry;
}
function release(paint,retireOriginal=false){
  const s=paint[KEY];if(!s)return;
  if(paint.dryMesh?.geometry===s.geometry)paint.dryMesh.geometry=s.original;
  else if(retireOriginal&&paint.dryMesh?.geometry!==s.original)s.original.dispose();
  s.geometry.dispose();delete paint[KEY];
}
export function installPaintDryRegions(PaintSystem, env = globalThis) {
  const P=PaintSystem.prototype;
  if(Object.hasOwn(P,INSTALLED))return false;
  // The fine cover is the default: its atlas is byte-equal to the coarse one
  // (measure-inkwave-paint-dry.mjs --snapshot-every), without the coarse grid's
  // near-constant fallback to drying the whole atlas. ?iwPaintDryFine=0 selects
  // the coarse grid for comparison. Resolved once per installation.
  const search=env.location?.search;
  const fine=!search||new URLSearchParams(search).get('iwPaintDryFine')!=='0';
  const init=P._initGPU,draw=P._drawQuads,clear=P.clear,dispose=P.dispose;
  if([init,draw,clear,dispose].some(fn=>typeof fn!=='function'))throw new TypeError('PaintSystem lifecycle required');
  P._initGPU=function(...args){
    release(this);const result=init.apply(this,args);this[KEY]=allocate(this,fine);return result;
  };
  P.clear=function(...args){
    const result=clear.apply(this,args);this[KEY]?.tracker.reset();return result;
  };
  // The sparse scratch mesh can still be bound between draws. Resize the
  // canonical quad and its tracker together; never edit a scratch rectangle
  // or discard already tracked wet tiles when the tower changes atlas height.
  P._iwSetDryRegionTop=function(top){
    const s=this[KEY], geometry=this.dryMesh?.geometry;
    if(!s||(geometry!==s.original&&geometry!==s.geometry)||!Number.isFinite(top))return false;
    const p=s.original.attributes.position;
    const next=Math.fround(Math.max(-1,Math.min(1,top)));
    if(p.getY(2)!==next || p.getY(3)!==next){
      p.setY(2,next);p.setY(3,next);p.needsUpdate=true;
    }
    if(s.tracker.top!==next){s.tracker.top=next;s.tracker.dirty=true;}
    return true;
  };
  P._drawQuads=function(...args){
    let s=this[KEY];
    if(!s || globalThis.document?.hidden || (!this.quads&&!this.dryMesh.visible))return draw.apply(this,args);
    // Unexpected target replacement is not a license to discard unknown ink.
    if(!supportedDryTarget(this)||s.target!==this.rt || this.rt.width!==s.tracker.size || this.rt.height!==s.tracker.size ||
       (this.dryMesh.material!==s.material)||this.dryMesh.material.vertexShader!==s.vertexShader||this.dryMesh.material.fragmentShader!==s.fragmentShader||
       (this.dryMesh.geometry!==s.original&&this.dryMesh.geometry!==s.geometry)){
      // Native quality changes resample the old atlas into a new target and
      // replace the drying quad without running _initGPU. Its wet pixels are
      // unknown here: dry the complete canonical region for a full wetness
      // lifetime, then resume sparse tracking. Never treat a transferred
      // atlas as newly empty or retain a retired target's geometry.
      const targetChanged=s.target!==this.rt||
        this.rt.width!==s.tracker.size||this.rt.height!==s.tracker.size;
      const hadWet=s.tracker.live>0;
      release(this,targetChanged);
      if(!targetChanged||!(s=allocate(this,fine)))return draw.apply(this,args);
      this[KEY]=s;
      if(hadWet){
        const t=s.tracker;
        t.markPositions(FULL_QUAD_POS,1,0);
      }
    }
    const t=s.tracker, drying=this.dryMesh.visible;
    if(drying&&(!Number.isFinite(this._dryU?.uDry?.value)||this._dryU.uDry.value<0)){release(this);return draw.apply(this,args);}
    // Match exact UNORM8 dry step (avoid under-counting k/255 by 1, which doubled expiry time).
    const amount=drying?Math.min(255,Math.max(0,Math.floor(this._dryU.uDry.value*255+1e-6))):0;
    const next=t.credit+amount;
    if(drying)t.expire();
    if(this.quads){
      const profile=this._iwPaintProfileBatch;
      if(profile?.prepared&&profile.preparedCount===this.quads)t.markPixelRects(profile.rectangles,this.quads,next);
      else t.markPositions(this.aPos,this.quads,next);
    }
    if(drying){
      selectDryGeometry(this,s);
      const c=s.counters;c.dryPasses++;t.full?c.fullPasses++:c.sparsePasses++;
      c.baselinePixels+=t.size*t.size*(t.top+1)*.5;
      // Cached per rebuild: the diagnostic counter costs nothing per pass.
      if(typeof t.coveredPixels==='function')c.coveredPixels+=t.coveredPixels();
      else if(t.full)c.coveredPixels+=t.size*t.size*(t.top+1)*.5;
      else for(let i=0;i<t.count;i++){const k=i*4;
        c.coveredPixels+=(t.rects[k+2]-t.rects[k])*t.tile*Math.max(0,Math.min((t.top+1)*.5*t.size,t.rects[k+3]*t.tile)-t.rects[k+1]*t.tile);}
    }
    const result=draw.apply(this,args);
    t.credit=next;
    return result;
  };
  P.dispose=function(...args){release(this,true);return dispose.apply(this,args);};
  Object.defineProperty(P,INSTALLED,{value:true});return true;
}
