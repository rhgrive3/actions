// Shared continuous collision support for roller admission and roller/brush paint.
// Trace the centre path on actual collision polygons, never paint-chart
// rectangles. Coalesced intervals and streamed plane crossings follow
// continuous upper support without a geometry-density cut-off.
const WALKABLE = 0.6;
const SUPPORT_SEAM_STEP = 0.03;
const CONTINUOUS_SEAM_STEP = 0.05;

export function traceRollingFloor(owner, at, level, physics, contact, paintableOnly = true) {
  const from=owner.pos, tol=1e-9, yTol=paintableOnly?1e-8:SUPPORT_SEAM_STEP;
  if(!owner.ground?.hit || !level || !Number.isFinite(from.x+from.y+from.z+at.x+at.z))return;
  // Partial/test levels without collision queries cannot prove floor contact.
  if(typeof (level.triangleWorld?level.queryDynamicBlocks:level.queryBlocks)!=='function')return;
  // Preserve incoming main's reentrant allocation lease in the shared path:
  // both downhill support and paint own only their invocation's buffers.
  const scratchDepth=contact.rollScratchDepth||0,scratch=contact.rollScratch||=([]);
  const lease=scratch[scratchDepth]||=( {ids:[],triangle:[null,null,null]} );contact.rollScratchDepth=scratchDepth+1;
  try {
  const surfaces=[], dx=at.x-from.x,dz=at.z-from.z;
  function polygon(points,normal,faceId){
    if(paintableOnly){
      const face=level.faces[faceId];
      if(!face || !face.paintable || !(normal.y>0))return;
    }else{
      if(!(normal.y>=WALKABLE))return;
    }
    // Collision vertices define the plane. Stored float32 shading/contact
    // normals can disagree across an exact shared edge after rounding.
    const o=points[0],ex=points[1].x-o.x,ey=points[1].y-o.y,ez=points[1].z-o.z;
    const fx=points[2].x-o.x,fy=points[2].y-o.y,fz=points[2].z-o.z;
    const nx=ey*fz-ez*fy,ny=ez*fx-ex*fz,nz=ex*fy-ey*fx;
    if(ny===0)return;
    const y0=o.y-((from.x-o.x)*nx+(from.z-o.z)*nz)/ny;
    const dy=-(dx*nx+dz*nz)/ny;
    if(!Number.isFinite(y0+dy))return;
    let area=0,lo=0,hi=1;
    for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];area+=a.x*b.z-b.x*a.z;}
    if(Math.abs(area)<1e-12)return;
    const sign=Math.sign(area);
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length],ex=b.x-a.x,ez=b.z-a.z;
      const q=sign*(ex*(from.z-a.z)-ez*(from.x-a.x)),d=sign*(ex*dz-ez*dx);
      if(Math.abs(d)<1e-12){if(q < -tol)return;}
      else if(d>0)lo=Math.max(lo,-q/d);else hi=Math.min(hi,-q/d);
    }
    if(lo>hi+tol || hi<0 || lo>1)return;
    const isStart=paintableOnly
      ? (faceId===owner.ground.face && lo<=tol)
      : (lo<=tol && ((faceId>=0 && faceId===owner.ground.face) || Math.abs(y0-from.y)<=SUPPORT_SEAM_STEP));
    surfaces.push({lo:Math.max(0,lo),hi:Math.min(1,hi),y0,dy,normal:normal.clone(),face:faceId,start:isStart,endFaces:hi>=1-tol?[faceId]:[]});
  }
  const min=contact.origin.set(Math.min(from.x,at.x),-Infinity,Math.min(from.z,at.z));
  const max=contact.down.set(Math.max(from.x,at.x),Infinity,Math.max(from.z,at.z));
  const world=level.triangleWorld;
  if(world)world.queryBox(min,max,id=>{
    if(paintableOnly && (world.flags[id]&4))return;
    const normal=contact.point.fromArray(world.normals,id*3);
    const tri=world.triangle(id);
    lease.triangle[0]=tri.a;lease.triangle[1]=tri.b;lease.triangle[2]=tri.c;
    polygon(lease.triangle,normal,level.data.triangleFace[id]);
  });
  const ids=lease.ids;ids.length=0;
  if(world)level.queryDynamicBlocks(min.x,min.z,max.x,max.z,ids);
  else level.queryBlocks(min.x,min.z,max.x,max.z,ids);
  for(const id of ids){
    const block=level.blocks[id];if(!block?.solid||(paintableOnly&&block.grate))continue;
    for(const faceId of block.faces){
      const face=level.faces[faceId];if(!face || !(face.n.y>0))continue;
      const o=face.origin,u=face.u,v=face.v;
      const corners=contact.blockCorners||=( [null,at.clone(),at.clone(),at.clone()] );
      corners[0]=o;corners[1].copy(o).addScaledVector(u,face.su);
      corners[2].copy(o).addScaledVector(u,face.su).addScaledVector(v,face.sv);
      corners[3].copy(o).addScaledVector(v,face.sv);
      polygon(corners,face.n,faceId);
    }
  }
  if(!surfaces.length)return;
  // Merge actual overlapping/touching intervals on the exact same path
  // plane across chart IDs; retain accepted support membership explicitly.
  // Missing collision intervals remain gaps regardless of chart identity.
  surfaces.sort((a,b)=>a.y0-b.y0||a.dy-b.dy||a.lo-b.lo);
  let count=0;
  for(const s of surfaces){
    const prior=surfaces[count-1];
    if(prior&&prior.y0===s.y0&&prior.dy===s.dy&&s.lo<=prior.hi+tol)
      {prior.hi=Math.max(prior.hi,s.hi);prior.start ||= s.start;for(const face of s.endFaces)if(!prior.endFaces.includes(face))prior.endFaces.push(face);}
    else surfaces[count++]=s;
  }
  surfaces.length=count;
  let current=surfaces.find(s=>s.start&&s.lo<=tol);
  if(!current)return;
  // Stream the next endpoint/upper-plane crossing instead of constructing
  // all pairwise events. Storage is linear in intersecting collision pieces;
  // mesh density never silently disables a valid contact.
  let t=0;
  while(t<1-tol){
    const y=current.y0+current.dy*t;
    let next=null;
    for(const s of surfaces){
      if(s.lo>t+tol||s.hi<=t+tol||Math.abs(s.y0+s.dy*t-y)>yTol)continue;
      if(!next||s.dy>next.dy||(s.dy===next.dy&&s.hi>next.hi))next=s;
    }
    if(!next)return;current=next;
    let end=current.hi;
    for(const s of surfaces){
      if(s.dy<=current.dy)continue;
      const cross=(current.y0-s.y0)/(s.dy-current.dy);
      if(cross>t+tol&&cross<end&&cross>=s.lo-tol&&cross<=s.hi+tol)end=cross;
    }
    if(!(end>t))return;
    t=end;
  }
  contact.point.set(at.x,current.y0+current.dy,at.z);
  contact.origin.copy(contact.point).addScaledVector(current.normal,.15);
  contact.down.copy(current.normal).negate();
  const h=physics.raycast(contact.origin,contact.down,.3,contact.hit,paintableOnly);
  contact.hit=h;
  if(paintableOnly){
    if(h.hit&&current.endFaces.includes(h.face)&&h.point.distanceToSquared(contact.point)<1e-12)
      return h;
  }else{
    if(h.hit&&h.normal.y>=WALKABLE&&Math.abs(h.point.y-contact.point.y)<=SUPPORT_SEAM_STEP)
      return h;
  }
  }finally{lease.ids.length=0;lease.triangle.fill(null);contact.rollScratchDepth=scratchDepth;}
}

// Five-gate continuous paintable-ground test across chart boundaries (Item 5).
// Preserves strict rejection of non-paintable faces, grates, cliffs, +/-0.10m
// steps, teleports, steep creases, and true coplanar mesh gaps.
export function isContinuousRollingGround(level, physics, prevPos, prevFaceId, prevNormal, currPos, currFaceId, currNormal, contact) {
  if (!level?.faces || !physics?.raycast || !prevPos || !currPos || !contact) return false;
  // Gate 1: same face / paintability / walkable normal
  if (currFaceId < 0 || prevFaceId < 0) return false;
  if (currFaceId === prevFaceId) return !!level.faces[currFaceId]?.paintable;
  const fA = level.faces[prevFaceId], fB = level.faces[currFaceId];
  if (!fA || !fB || !fA.paintable || !fB.paintable) return false;
  if (!(fA.n.y >= 0.5) || !(fB.n.y >= 0.5)) return false;
  if ((prevNormal && !(prevNormal.y >= 0.5)) || (currNormal && !(currNormal.y >= 0.5))) return false;
  // Gate 2: horizontal distance and vertical displacement bounds
  const dx = currPos.x - prevPos.x, dy = currPos.y - prevPos.y, dz = currPos.z - prevPos.z;
  const dxz = Math.hypot(dx, dz);
  if (!Number.isFinite(dxz + dy) || dxz > 1.2) return false;
  if (Math.abs(dy) > Math.max(0.08, dxz * 1.15 + 0.05)) return false;
  // Gate 3: signed normal continuity (rejects steep creases and flipped ceilings)
  const nDot = fA.n.x * fB.n.x + fA.n.y * fB.n.y + fA.n.z * fB.n.z;
  if (nDot < 0.7) return false;
  // Zero-allocation scratch owned by the caller's contact object
  const sc = contact._contScratch || (contact._contScratch = {
    owner: { pos: prevPos.clone(), ground: { hit: true, face: -1 } },
    probe: prevPos.clone(),
    down: prevPos.clone().set(0, -1, 0),
    rayHit: { hit: false, dist: 0, point: prevPos.clone(), normal: prevPos.clone(), block: -1, face: -1, u: 0, v: 0 },
  });
  // Gate 4: primary exact polygon connectivity proof
  sc.owner.pos.copy(prevPos);
  sc.owner.ground.hit = true;
  sc.owner.ground.face = prevFaceId;
  if (traceRollingFloor(sc.owner, currPos, level, physics, contact, true)) return true;
  // Gate 5: secondary seam/bevel continuity (<= 0.05m) with strict coplanar-gap guard
  const distCurrToA = Math.abs(dx * fA.n.x + dy * fA.n.y + dz * fA.n.z);
  const distPrevToB = Math.abs(-dx * fB.n.x - dy * fB.n.y - dz * fB.n.z);
  // Exact coplanar failure of Gate 4 indicates a true mesh gap, never a seam step.
  if (distCurrToA <= 1e-7 && distPrevToB <= 1e-7 && nDot >= 0.99999) return false;
  const sinTheta = Math.sqrt(Math.max(0, 1 - Math.min(1, nDot * nDot)));
  const allowedPlaneDev = CONTINUOUS_SEAM_STEP + dxz * sinTheta;
  if (distCurrToA > allowedPlaneDev || distPrevToB > allowedPlaneDev) return false;
  if (nDot > 0.995 && Math.abs(dy) > CONTINUOUS_SEAM_STEP) return false;
  const samples = Math.max(1, Math.ceil(dxz / 0.05));
  sc.down.set(0, -1, 0);
  for (let i = 1; i <= samples; i++) {
    const t = i / (samples + 1);
    const sx = prevPos.x + dx * t, sy = prevPos.y + dy * t, sz = prevPos.z + dz * t;
    sc.probe.set(sx, sy + 0.15, sz);
    const h = physics.raycast(sc.probe, sc.down, 0.3, sc.rayHit, true);
    if (!h?.hit || h.face < 0 || !level.faces[h.face]?.paintable || h.normal.y < 0.5 || Math.abs(h.point.y - sy) > CONTINUOUS_SEAM_STEP) {
      return false;
    }
  }
  return true;
}
