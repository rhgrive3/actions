// Offline/prototype: reconcile a shallow display/paint topology mismatch.
// No collision, chart, atlas, scene-depth, or scoring mutations. The caller
// must supply *final* rendered vertices for the same authenticated stage.
const EPS = 1e-9;
const MIN_UP = .995;
const MAX_GAP = .03;
const MIN_LIFT = .001;
const MAX_NEAR_HITS = 32;
const MAX_PIECES = 48;
const MAX_OBJECT_TRIS = 512;

// Exclude transparent/dynamic/raised cover semantics. The static source
// owner is itself paintable; not a nearby decoration selected by material.
export function overlayTopologyOwner(o, material) {
  return !!(o?.active && o.collidable && o.paintable && material &&
    !(o.alpha || o.glass || o.grate || o.background || o.dynamic ||
      o.movable || o.animated || o.inkUnderlayMask || material.hasAlpha ||
      material.maps?.opacity || /_Water$/.test(o.material || '')));
}
const cross = (a, b, c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const xz = v => [v[0],v[2]];
const bounds = points => [
  Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),
  Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1])),
];
const touches = (a,b) => a[0]<=b[2] && a[2]>=b[0] && a[1]<=b[3] && a[3]>=b[1];
function signedArea(p) {
  let sum=0;
  for(let i=1;i+1<p.length;i++)sum+=cross(p[0],p[i],p[i+1]);
  return sum*.5;
}
const area = p => Math.abs(signedArea(p));

export function topologySurface(id, owner, vertices) {
  if (!Number.isInteger(owner) || owner<0 || vertices?.length!==3 ||
      vertices.some(v=>v.length!==3 || !v.every(Number.isFinite))) return null;
  const [p,q,r]=vertices, a=q.map((v,i)=>v-p[i]), b=r.map((v,i)=>v-p[i]);
  const n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const length=Math.hypot(...n);
  // An underside/vertical lip is not a visible floor to repaint.
  if (!(n[1]>0 && length>EPS && n[1]/length>=MIN_UP)) return null;
  const footprint=vertices.map(xz);
  return {id,owner,vertices,footprint,bounds:bounds(footprint),
    normal:n.map(k=>k/length), origin:p, slopeX:-n[0]/n[1], slopeZ:-n[2]/n[1]};
}

function height(surface, p) {
  const [x,y,z]=surface.origin;
  return y+(p[0]-x)*surface.slopeX+(p[1]-z)*surface.slopeZ;
}
function clean(poly) {
  const out=[];
  for(const p of poly) {
    const prev=out.at(-1);
    if (!prev || Math.hypot(p[0]-prev[0],p[1]-prev[1])>EPS) out.push(p);
  }
  if(out.length>1&&Math.hypot(out[0][0]-out.at(-1)[0],out[0][1]-out.at(-1)[1])<=EPS)out.pop();
  return out.length>=3?out:[];
}

// Split on a common evaluated edge, sharing each intersection point exactly
// between the two halves. Tangential contact generates no finite triangles.
function split(poly,distance) {
  if (!poly.length) return [[],[]];
  const within=[],outside=[];
  let prev=poly.at(-1), dp=distance(prev);
  for(const p of poly) {
    const d=distance(p);
    if (dp*d<0) {
      const t=dp/(dp-d), edge=[prev[0]+(p[0]-prev[0])*t,prev[1]+(p[1]-prev[1])*t];
      within.push(edge); outside.push(edge);
    }
    if(d>=0)within.push(p);
    if(d<=0)outside.push(p);
    prev=p; dp=d;
  }
  return [clean(within),clean(outside)];
}

function clip(poly, shape, keepOutside=false) {
  const sign=Math.sign(signedArea(shape)), outside=[];
  for(let i=0;i<shape.length&&poly.length;i++) {
    const a=shape[i], b=shape[(i+1)%shape.length];
    const [inside,part]=split(poly,p=>sign*cross(a,b,p));
    if(keepOutside && part.length && area(part)>EPS) outside.push(part);
    poly=inside;
  }
  return {poly,outside};
}

function triangles(poly,logical,raster) {
  const src=v=>[v[0],height(logical,v),v[1]];
  const dst=v=>[v[0],raster===logical?height(logical,v):Math.max(height(logical,v),height(raster,v)),v[1]];
  const rows=[];
  for(let i=1;i+1<poly.length;i++) {
    const tri=[poly[0],poly[i],poly[i+1]];
    if (area(tri)>EPS) rows.push({logical:tri.map(src),raster:tri.map(dst),surface:raster.id,mapped:raster!==logical});
  }
  return rows;
}

// Null means use the original unsplit overlay triangle verbatim. Otherwise
// every covered point keeps its original logical coordinate; only raster Y
// changes where a locally supported display triangle wins depth. Advance no
// farther on ambiguous overlaps, budget exhaustion, or failed coverage.
export function remapInkOverlayTriangle(source, candidates) {
  if (!source || !candidates || candidates.length>MAX_OBJECT_TRIS) return null;
  const sourceArea=area(source.footprint);
  if(!(sourceArea>EPS))return null;
  const tolerance=Math.max(EPS,sourceArea*2e-8);
  const matches=[];
  for(const visual of candidates) {
    if(!visual || visual.owner!==source.owner || !touches(source.bounds,visual.bounds)) continue;
    let dot=0;
    for(let i=0;i<3;i++)dot+=source.normal[i]*visual.normal[i];
    if(dot<.998)continue;
    const {poly}=clip(source.footprint,visual.footprint);
    if (area(poly)<=EPS)continue;
    const lifts=poly.map(p=>height(visual,p)-height(source,p));
    if(Math.min(...lifts)<-EPS || Math.max(...lifts)>MAX_GAP+EPS || Math.max(...lifts)<MIN_LIFT)continue;
    if(matches.length>=MAX_NEAR_HITS)return null;
    // Don't accidentally label the same point with two competing render
    // planes. A shared edge/point has zero area and is harmless.
    if(matches.some(row=>area(clip(poly,row.poly).poly)>tolerance))return null;
    matches.push({visual,poly});
  }
  if(!matches.length)return null;
  let untouched=[source.footprint];
  const lifted=[];
  for(const {visual,poly} of matches) {
    const next=[];
    let acceptedArea=0;
    for(const old of untouched) {
      const cut=clip(old,poly,true);
      acceptedArea+=area(cut.poly);
      next.push(...cut.outside);
    }
    if(Math.abs(acceptedArea-area(poly))>tolerance || next.length>MAX_PIECES)return null;
    untouched=next;
    lifted.push(...triangles(poly,source,visual));
    if(lifted.length>MAX_PIECES)return null;
  }
  const base=untouched.flatMap(poly=>triangles(poly,source,source));
  if(lifted.length+base.length>MAX_PIECES)return null;
  const parts=[...base,...lifted];
  const winding=Math.sign(signedArea(source.footprint));
  if(!parts.length || parts.some(row=>Math.sign(signedArea(row.logical.map(xz)))!==winding))return null;
  const wetArea=parts.reduce((sum,row)=>sum+area(row.logical.map(xz)),0);
  if(Math.abs(wetArea-sourceArea)>tolerance)return null;
  return {parts, lifted:lifted.length,area:sourceArea};
}

// Measure/archive the existing packed atlas coordinates, using the immutable
// logical position rather than the displaced display position.
export function topologyPaintUv(face, size, [x,y,z]) {
  const o=face.origin, u=face.u, v=face.v, a=face.atlas;
  const dx=x-o[0],dy=y-o[1],dz=z-o[2];
  return [(a.x+a.pad+(dx*u[0]+dy*u[1]+dz*u[2])*a.ppm)/size,
    (a.y+a.pad+(dx*v[0]+dy*v[1]+dz*v[2])*a.ppm)/size];
}
