import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {overlayTopologyOwner,topologySurface,remapInkOverlayTriangle,topologyPaintUv} from '../tools/experimental/ink-overlay-topology.mjs';

const data=JSON.parse(fs.readFileSync(new URL('./fixtures/ink-overlay-topology-inkblot.json',import.meta.url)));
const tol=1e-8, XZ=v=>[v[0],v[2]];
const wedge=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const area=([a,b,c])=>Math.abs(wedge(XZ(a),XZ(b),XZ(c)))*.5;
const close=(a,b)=>assert(Math.abs(a-b)<tol,`${a} != ${b}`);
const weights=([a,b,c],p)=>{
  const x=XZ(a),y=XZ(b),z=XZ(c),w0=wedge(y,z,XZ(p))/wedge(x,y,z), w1=wedge(z,x,XZ(p))/wedge(x,y,z);
  return [w0,w1,1-w0-w1];
};
const mix=(p,weights,k)=>weights.reduce((total,w,i)=>total+w*p[i][k],0);
const cover=(tri,p)=>weights(tri,p).every(w=>w>=-tol);
const plane=(id,h,owner=7)=>topologySurface(id,owner,[[0,h,0],[0,h,2],[2,h,0]]);

test('exact Inkblot structural floor maps to the already-visible upper triangles without changing chart UV',()=>{
  const d=topologySurface(data.render.id,data.owner,data.render.xyz);
  const all=[];
  for(const c of data.collision){
    const s=topologySurface(c.id,data.owner,c.xyz), result=remapInkOverlayTriangle(s,[d]);
    assert(result?.lifted>0,`source ${c.id}`);
    const face={...data.chart[c.face],atlas:{x:c.face===13334?13:503,y:101,pad:4,ppm:30}};
    close(result.parts.reduce((sum,part)=>sum+area(part.logical),0),area(s.vertices));
    for(const part of result.parts) {
      part.logical.forEach((v,i)=>{
        const q=part.raster[i];
        assert.deepEqual(XZ(q),XZ(v));
        close(v[1],mix(s.vertices,weights(s.vertices,v),1));
        close(q[1],part.mapped?mix(d.vertices,weights(d.vertices,q),1):v[1]);
        assert(q[1]-v[1]<=.030000001);
        const w=weights(s.vertices,v), current=topologyPaintUv(face,1024,v);
        const cornerUv=s.vertices.map(p=>topologyPaintUv(face,1024,p));
        close(current[0],mix(cornerUv,w,0));close(current[1],mix(cornerUv,w,1));
      });
      if(part.mapped)all.push({face:c.face,part});
    }
  }
  assert.deepEqual([...new Set(all.map(x=>x.face))].sort(),[13334,13342]);
  close(all.reduce((sum,x)=>sum+area(x.part.logical),0),area(d.vertices));
  const hits=all.filter(x=>cover(x.part.logical,data.witness));
  assert.equal(hits.length,1); assert.equal(hits[0].face,13334);
  const {part}=hits[0],w=weights(part.logical,data.witness);
  close(mix(part.logical,w,1),data.witness[1]);
  const lift=mix(part.raster,w,1)-data.witness[1];
  assert(lift>.0148&&lift<.0151,`actual lift ${lift}`);
});

test('partial correction retains the full original area with exactly one owner at interior points',()=>{
  const source=plane(1,0), patch=topologySurface(2,7,[[.25,.02,.25],[.25,.02,1],[1,.02,.25]]);
  const result=remapInkOverlayTriangle(source,[patch]);
  assert(result?.lifted===1);
  close(result.parts.reduce((sum,part)=>sum+area(part.logical),0),2);
  for(const [p,mapped] of [[[.43,0,.56],true],[[.1,0,.2],false],[[.3,0,1.53],false]]){
    const all=result.parts.filter(part=>cover(part.logical,p));
    assert.equal(all.length,1);
    assert.equal(all[0].mapped,mapped);
  }
  assert.equal(source.vertices[0][1],0);
});

test('different owner, overlapping upper candidates and unsupported cover all keep the original',()=>{
  assert.equal(remapInkOverlayTriangle(plane(0,0),[plane(1,.018,8)]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[plane(1,.018),plane(2,.022)]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[plane(1,.045)]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[plane(1,-.02)]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[plane(1,0)]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[topologySurface(1,7,[[0,1,0],[0,2,0],[0,2,1]])]),null);
  assert.equal(remapInkOverlayTriangle(plane(0,0),[topologySurface(1,7,[[2,.02,2],[2,.02,3],[3,.02,2]])]),null);
  const owner={active:true,collidable:true,paintable:true,material:'GroundTest'};
  assert(overlayTopologyOwner(owner,{}));
  for(const attr of ['alpha','glass','grate','background','dynamic','movable','animated','inkUnderlayMask']){
    assert.equal(overlayTopologyOwner({...owner,[attr]:true},{}),false,attr);
  }
  assert.equal(overlayTopologyOwner(owner,{maps:{opacity:'cutout'}}),false);
});

test('atlas coordinates require matching scene order, not the adjusted raster height',()=>{
  const s=plane(0,0),p=plane(1,.02);
  const result=remapInkOverlayTriangle(s,[p]);
  assert.equal(result.parts.length,1);
  const testFace={origin:[0,0,0],u:[Math.SQRT1_2,Math.SQRT1_2,0],v:[0,0,1],atlas:{x:17,y:19,pad:2,ppm:30}};
  const part=result.parts[0];
  assert.notDeepEqual(topologyPaintUv(testFace,1024,part.logical[0]),topologyPaintUv(testFace,1024,part.raster[0]));
  assert.deepEqual(topologyPaintUv(testFace,1024,part.logical[0]),topologyPaintUv(testFace,1024,s.vertices[0]));
});
