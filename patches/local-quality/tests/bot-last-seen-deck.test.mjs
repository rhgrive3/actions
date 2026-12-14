import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

// Hide the live actor behind a throwing getter. Use the full composed bot,
// actual Kelpline collision and nav graph. No rendered or retail AI claim.
test('a lost sighting at the lip of a raised deck routes to the deck, not the cell underneath', async t => {
  const f = await fixture({ productionComposition:true, fullRuntime:true, extraExports:`
    export { BotBrain } from './inkwave-public/src/game/bots.js';
    export { NavGraph } from './inkwave-public/src/game/nav.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
    export { nativeCombatPathGoal } from './patches/native-stages/runtime/native-combat-support.mjs';
    export { lastSeenFloorGoal } from './patches/local-quality/bot-navigation.mjs';
    export { nativeApproachEdgeAllowed } from './patches/native-stages/runtime/native-bots.mjs';
  ` });
  const { G } = f;
  const layout = f.MAP_LAYOUTS.kelpline;
  G.level = new f.Level(layout, f.map3ArtColliders(layout));
  G.physics = new f.Physics(G.level);
  const nav = G.nav = new f.NavGraph(G.level, G.physics);
  const a = f.make('shooter'), b = a.bot = new f.BotBrain(a, 'normal');
  a.isBot = true;
  b.mode = 'fight';
  b.seeTimer = 1;
  b.hasLastSeen = true;
  b.target = { team:1, alive:true, get pos(){throw new Error('hidden enemy position');} };
  const x = 11.16, z = -9.5, y = G.level.groundHeight(x,z,4);
  assert.ok(y > 3.5 && nav._clear(x,y,z));
  b.lastSeenPos.set(x,y,z);
  a.pos.set(11.5,0,z);
  const start = nav.nearest(a.pos,1.2);
  // Same coordinate, but not memory: unchanged nearest(), wrong floor.
  assert.ok(b._pathTo(b.lastSeenPos.clone(),.6));
  assert.deepEqual(Array.from(b.path),[start]);
  assert.ok(b._pathTo(b.lastSeenPos,.6));
  const dest = nav.nodes[b.goal];
  assert.equal(b.path[0],start);
  assert.equal(b.path.at(-1),dest.id);
  assert.ok(Math.abs(dest.y-y)<=.5 && Math.hypot(dest.x-x,dest.z-z)<2.2);
  for(let i=1;i<b.path.length;i++) {
    const prev = nav.nodes[b.path[i-1]];
    assert.ok(prev.nb.some(e=>e.to===b.path[i]),'no invented transition');
  }
  t.diagnostic(JSON.stringify({from:a.pos.toArray(),last:b.lastSeenPos.toArray(),
    routedTo:[dest.x,dest.y,dest.z],pathLength:b.path.length}));
  if (process.env.INKWAVE_CHECK_DECK_SAMPLES === '1') {
    let checked = 0;
    // Restricted to legal departures on the main component with a demonstrated
    // route to a neighbour of the sighting. Not a claim about every match.
    const { getNavTopologyCache } = await import('../../splatoon3/runtime/ranked/nav-reachability.mjs');
    const mask = getNavTopologyCache(nav).mainSccMask;
    for (const id of nav.validIds) {
      if (!mask[id]) continue;
      const n = nav.nodes[id];
      for (const dx of [-.66,0,.66]) for (const dz of [-.66,0,.66]) {
        if (!dx && !dz) continue;
        const sx = n.x+dx, sz = n.z+dz, sy = G.level.groundHeight(sx,sz,n.y+.6);
        if (!Number.isFinite(sy) || Math.abs(sy-n.y)>.3 || !nav._clear(sx,sy,sz)) continue;
        b.lastSeenPos.set(sx,sy,sz);
        const below = nav.nearest(b.lastSeenPos,.6), lower = nav.nodes[below];
        if (!mask[below] || sy-lower.y<1.2 || !nav.path(below,id,a.team)) continue;
        a.pos.set(lower.x,lower.y,lower.z);
        assert.ok(b._pathTo(b.lastSeenPos,.6));
        const end = nav.nodes[b.goal];
        assert.ok(Math.abs(end.y-sy)<=.5 && Math.hypot(end.x-sx,end.z-sz)<2.2);
        checked++;
      }
    }
    assert.ok(checked>0);
    t.diagnostic('Kelpline lower-cell misses routed to the recorded floor: '+checked);
    a.pos.set(11.5,0,z);
  }
  // A normal remembered position on the same floor should keep the original goal.
  b.lastSeenPos.copy(a.pos);
  assert.ok(b._pathTo(b.lastSeenPos,.6));
  assert.deepEqual(Array.from(b.path),[start]);
  // Special handling of *visible* enemies at a native spawn must not read
  // an unseen actor when it is handed a remembered position.
  const level = { native:true }, physics = { level };
  assert.equal(f.nativeCombatPathGoal(b,{level,physics,nav:{level,physics}},b.lastSeenPos,start),start);

  const grid = new f.NavGraph(G.level,G.physics,{deferBuild:true});
  grid.nx=5; grid.nz=1; grid.x0=-2; grid.z0=0;
  // 0 = lower floor; 1 = one-way sink, 2 = opposing spawn,
  // 3 = legal same-floor alternative, 4 = too high.
  grid.nodes = [[0,0,[1,2,3,4]],[-1,3,[]],[1,3,[0]],[-2,3,[0]],[2,3.8,[0]]]
    .map(([x,y,to],id)=>({x,y,z:0,id,zone:id===2?1:-1,nb:to.map(to=>({to,cost:1}))}));
  grid.valid = new Uint8Array(5).fill(1); grid.validIds=[0,1,2,3,4];
  grid.cells=[[3],[1],[0],[2],[4]];
  assert.equal(f.lastSeenFloorGoal(grid,0,0,{x:0,y:3,z:0},0,.6),3);
  assert.equal(f.lastSeenFloorGoal(grid,0,0,{x:0,y:3,z:0},1,.6),2);
  assert.equal(f.lastSeenFloorGoal(grid,0,0,{x:0,y:8,z:0},0,.6),0,'airborne sighting retains lower approach');
  assert.equal(f.lastSeenFloorGoal(grid,1,0,{x:-.8,y:3,z:0},0,.6),1,'a bot already in an off-main sink retains its reachable floor');
  // Six closer candidates are unreachable from this isolated departure.
  const isolated = { step:1, nx:1, nz:1, x0:0, z0:0, nodes:[], cells:[[]] };
  isolated.nodes = Array.from({length:11}, (_,id)=>({id,x:id===10?1.5:0,y:id===0?0:3,z:0,zone:-1,nb:(id===0?[10]:id>=1&&id<=9?[id===9?1:id+1]:[]).map(to=>({to,cost:1}))}));
  isolated.valid = new Uint8Array(11).fill(1); isolated.validIds = isolated.nodes.map(n=>n.id);
  isolated.cells[0] = isolated.validIds;
  isolated.path = ()=>{throw new Error('selection must not run A*');};
  assert.equal(f.lastSeenFloorGoal(isolated,0,0,{x:0,y:3,z:0},0,.6),10);
  // Weapon-specific edge eligibility is shared with final route admission.
  const filtered = { ...isolated, nodes:isolated.nodes.map(n=>({...n,nb:n.nb.slice()})) };
  filtered.nodes[0].nb=[{to:1,cost:1,type:'climb',climb:{kind:'gap-jump'}},{to:10,cost:2,type:'walk'}];
  assert.equal(f.lastSeenFloorGoal(filtered,0,0,{x:0,y:3,z:0},0,.6,e=>f.nativeApproachEdgeAllowed({weaponId:'charger'},e)),10);
  assert.equal(f.nativeApproachEdgeAllowed({weaponId:'shooter'},filtered.nodes[0].nb[0]),true);
});
