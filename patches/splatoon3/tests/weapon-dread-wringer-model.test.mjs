import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

test('production Dread Wringer finishes keep the three distinct fixed palettes and native anchors', async () => {
  const f=await fixture({fullRuntime:true,includeCharacter:true,productionComposition:true,extraExports:`
export {getWeaponDef} from './inkwave-public/src/game/character-weapons.js';`});
  const base=f.getWeaponDef('s3-slosher-double');
  const d=f.getWeaponDef('Slosher_Double_01');
  const hornz=f.getWeaponDef('Slosher_Double_02');
  const fixed=(mesh,hex)=>{
    const {position,color}=mesh.attributes,c=new f.THREE.Color(hex),vertices=[];
    for(let i=0;i<color.count;i++){
      if(Math.abs(c.r-color.getX(i))<1e-5 && Math.abs(c.g-color.getY(i))<1e-5 && Math.abs(c.b-color.getZ(i))<1e-5){
        vertices.push([position.getX(i),position.getY(i),position.getZ(i)]);
      }
    }
    return vertices;
  };
  for(const [model,id] of [[base,'s3-slosher-double'],[d,'Slosher_Double_01'],[hornz,'Slosher_Double_02']]){
    assert.equal(model,f.getWeaponDef(id));
    assert.ok(model.body.index.count/3<16000);
    assert.ok(model.body.attributes.position.array.every(Number.isFinite));
    assert.deepEqual(model.ink.index.array,base.ink.index.array);
    assert.deepEqual(model.ink.attributes.position.array,base.ink.attributes.position.array);
    assert.ok(model.muzzle.distanceTo(base.muzzle)<1e-8);
    assert.ok(model.inHand.pos.distanceTo(base.inHand.pos)<1e-8);
    assert.ok(model.inHand.quat.angleTo(base.inHand.quat)<1e-7);
    assert.deepEqual(model.s3CarryGrip,base.s3CarryGrip);
    assert.deepEqual(model.parts.surface.pivot,base.parts.surface.pivot);
    model.inkStatic.computeBoundingBox();
    const liquid=model.inkStatic.boundingBox,surface=model.parts.surface.pivot;
    assert.ok(Math.abs(surface.y-liquid.max.y)<.006,'liquid surface sits on its fill volume');
    assert.ok(surface.z>liquid.min.z&&surface.z<liquid.max.z,'liquid surface stays inside the tray');
    // Grip the integral brow, not a detached black bar. Measure distance
    // to actual fixed-color surface triangles rather than tessellation vertices.
    const browHex=model===hornz?'#a5a39a':'#e5d21c',brow=new f.THREE.Color(browHex);
    const {position,color}=model.body.attributes,indices=model.body.index.array;
    const tri=new f.THREE.Triangle(),nearest=new f.THREE.Vector3(),grip=model.s3CarryGrip.L.pos;
    let gap=Infinity;
    for(let i=0;i<indices.length;i+=3){
      const j=indices[i];
      if(Math.abs(color.getX(j)-brow.r)>1e-5||Math.abs(color.getY(j)-brow.g)>1e-5||Math.abs(color.getZ(j)-brow.b)>1e-5)continue;
      tri.a.fromBufferAttribute(position,j);tri.b.fromBufferAttribute(position,indices[i+1]);tri.c.fromBufferAttribute(position,indices[i+2]);
      tri.closestPointToPoint(grip,nearest);gap=Math.min(gap,nearest.distanceTo(grip));
    }
    assert.ok(gap<.012,'rolled brow lies at the native carry grip, gap '+gap);
    // getWeaponDef returns the finished mesh after the 1.6x slosher family
    // scale, not the slab's authoring coordinates. This cutoff excludes the
    // rear wheels, which share the rollers' rubber color.
    const rollers=fixed(model.body,'#222224').filter(([, , z])=>z>.45);
    const span=points=>Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0]));
    const upperDrum=rollers.filter(p=>p[1]>0),lowerDrum=rollers.filter(p=>p[1]<0);
    assert.ok(upperDrum.length>0,`${id}: finished upper roller has rubber vertices in front of z=.45`);
    assert.ok(lowerDrum.length>0,`${id}: finished lower roller has rubber vertices in front of z=.45`);
    assert.ok(span(lowerDrum)>span(upperDrum)*1.15,'broad lower roller and narrower upper roller');
    assert.ok(Math.max(...upperDrum.map(p=>p[2]))+.025<Math.max(...lowerDrum.map(p=>p[2])),
      'lower apron projects forward beyond upper outlet');
    assert.ok(liquid.max.y-liquid.min.y<.009,'only a shallow pool occupies the lower spillway');

  }
  assert.ok(fixed(base.body,'#e5d21c').length>50,'base yellow fixed upper mouth');
  assert.ok(fixed(d.body,'#e5d21c').length>50,'D preserves gold upper mouth');
  assert.ok(fixed(d.body,'#77604b').length>10,'D fixed bronze press arms');
  const upper=fixed(hornz.body,'#a5a39a'), lower=fixed(hornz.body,'#d34983');
  assert.ok(upper.length>50 && lower.length>10,'Hornz has gray scoop and separate pink low tray');
  assert.ok(Math.max(...lower.map(v=>v[1]))<.046 && Math.max(...upper.map(v=>v[1]))>.15,
    'Hornz has pink sidewalls and sole below the gray brow');
  assert.ok(lower.some(([x,y,z])=>Math.abs(x)>.104&&y<0&&z>.47),'pink reaches the lower nose, not only a thin foot');
  assert.ok(fixed(hornz.body,'#332632').some(([x,y])=>Math.abs(x)>.12&&y<0),'Hornz fork markings on the low cheeks');
  assert.ok(fixed(d.body,'#dfddd1').some(([x,y])=>Math.abs(x)>.12&&y<0),'D stencil lies on the dark sidewall');
  assert.equal(fixed(hornz.body,'#e5d21c').length,0);
  const rail=(model,hex)=>{
    const v=fixed(model.body,hex), depths=v.map(p=>p[2]);
    assert.ok(v.some(p=>p[0]<-.1)&&v.some(p=>p[0]>.1),'both metal rails have their own fixed finish');
    assert.ok(Math.max(...depths)-Math.min(...depths)>.4,'the rails run along the chassis');
  };
  rail(base,'#777a80');
  rail(d,'#70563b');
  rail(hornz,'#27292a');
  const scoop=fixed(base.body,'#e5d21c');
  const frontDepth=(min,max)=>Math.max(...scoop.filter(p=>p[1]>min&&p[1]<max).map(p=>p[2]));
  assert.ok(frontDepth(.11,.21)+.025<frontDepth(.015,.055),
    'the top of the lip leans back rather than curling forward');

  // Check along the real indexed mesh in front projection, independent of
  // raster lighting: both mouths must show recess, not a cap at the lip.
  function nearestSurface(model,y){
    const {position}=model.body.attributes, ix=model.body.index.array;let z=-Infinity;
    for(let n=0;n<ix.length;n+=3){
      const [a,b,c]=[ix[n],ix[n+1],ix[n+2]];
      const ax=position.getX(a),ay=position.getY(a),bx=position.getX(b),by=position.getY(b),
        cx=position.getX(c),cy=position.getY(c);
      const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(det)<1e-9) continue;
      const u=((by-cy)*-cx+(cx-bx)*(y-cy))/det;
      const v=((cy-ay)*-cx+(ax-cx)*(y-cy))/det,w=1-u-v;
      if(Math.min(u,v,w)>=-1e-6)z=Math.max(z,u*position.getZ(a)+v*position.getZ(b)+w*position.getZ(c));
    }
    return z;
  }
  for(const model of [base,d,hornz]){
    const top=nearestSurface(model,.101), bottom=nearestSurface(model,-.036);
    assert.ok(Number.isFinite(top)&&top<.413,'upper outlet has measurable throat depth: '+top);
    assert.ok(Number.isFinite(bottom)&&bottom<.489,'lower outlet has measurable throat depth: '+bottom);
  }

});

test('firing all three Dread Wringers keeps the shallow surface on the fill through near/far recovery', async t => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
    includeCharacter: true, extraExports: `
export {weaponDetailMotionSnapshot} from './patches/splatoon3/runtime/weapon-detail-motion.mjs';` });
  const { G, THREE } = f;
  G.scene = new THREE.Scene(); G.camera = new THREE.PerspectiveCamera(45, 1, .1, 100);
  G.physics.segment = (_a, _b, hit) => { hit.hit = false; return hit; };
  G.camera.position.set(0, 10, 4);
  const point = new THREE.Vector3();
  const range = (mesh, off) => {
    const g = mesh.geometry, p = g.getAttribute('position'), ix = g.index;
    const end = Math.min(ix?.count ?? p.count, g.drawRange.start + g.drawRange.count);
    assert.ok(end > g.drawRange.start);
    let bottom = Infinity, top = -Infinity;
    for (let i = g.drawRange.start; i < end; i++) {
      point.fromBufferAttribute(p, ix ? ix.getX(i) : i);
      off.worldToLocal(mesh.localToWorld(point));
      bottom = Math.min(bottom, point.y); top = Math.max(top, point.y);
    }
    return { bottom, top };
  };
  const close = (actual, expected, what) =>
    assert.ok(Math.abs(actual - expected) < 1e-7, `${what}: got ${actual}, expected ${expected}`);
  for (const id of ['s3-slosher-double', 's3-slosher-double-01', 's3-slosher-double-02']) await t.test(id, () => {
    G.projectiles.clear(); G.time = 0;
    const a = new f.Actor({ team: 0, name: id, weapon: id, CharacterClass: f.Character });
    const ch = a.character;
    ch.actor = a; ch.onEvent = null; a._integrate = () => {}; a._spawnBarrier = () => {};
    a.pos.set(0, 10, 0); a.grounded = a.ground.hit = true;
    a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 11.05, 60);
    G.actors = [a]; G.scene.add(ch.root);
    const step = (fire = false) => { a.intent.fire = fire; G.time += 1 / 60; a.update(1 / 60); };
    try {
      ch.setLod('game');
      for (let i = 0; i < 3; i++) step();
      const w = ch.weapon, skin = w.parts.surface;
      assert.equal(w.def.modelId, 's3-slosher-double');
      assert.equal(w.near, true);
      const near = range(w.ink, w.off), far = range(w.inkFar, w.off);
      const allowed = (near.top - near.bottom) / 2;
      assert.ok(allowed > 0 && allowed < .002, 'the shallow pool remains thin');
      const baseY = skin.userData.rest.y;
      for (let i = 0; !G.projectiles.list.length && i < 60; i++) {
        close(skin.position.y, baseY, 'untouched before actual shot');
        step(i === 0);
      }
      assert.equal(G.projectiles.list.length, 16, 'actual two-stream release');
      let peak = 0;
      for (let i = 0; i < 40; i++) {
        const farTier = i >= 2 && i < 12;
        ch.setLod(farTier ? 'far' : 'game');
        step();
        assert.equal(w.near, !farTier); assert.equal(w.ink.visible, !farTier);
        assert.equal(w.inkFar.visible, farTier); assert.equal(skin.visible, !farTier);
        const { bucketDrain } = f.weaponDetailMotionSnapshot(ch);
        const nf = range(w.ink, w.off), ff = range(w.inkFar, w.off);
        const drop = near.top - nf.top;
        peak = Math.max(peak, drop);
        close(baseY - skin.position.y, drop, 'surface dip matches drawn near fill top');
        close(far.top - ff.top, drop, 'merged far fill dips by the same amount');
        close(nf.bottom, near.bottom, 'near fill base is anchored');
        close(ff.bottom, far.bottom, 'far fill base is anchored');
        close(drop, allowed * bucketDrain, 'shallow draw and recovery curve');
        if (!farTier) {
          const surface = range(skin.userData.mesh, w.off);
          assert.ok(surface.bottom > nf.bottom && surface.bottom < nf.top && surface.top > nf.top,
            'visible skin overlaps the fill top without passing through its bottom');
        }
      }
      assert.ok(peak > .9 * allowed, 'measurable drain, not a frozen surface');
      assert.equal(f.weaponDetailMotionSnapshot(ch).bucketDrain, 0);
      close(skin.position.y, baseY, 'fully refilled');
      t.diagnostic(`${id}: peak ${peak.toFixed(6)} m, 40 release-to-recovery frames incl. both LODs`);
    } finally { G.scene.remove(ch.root); ch.dispose(); }
  });
});
