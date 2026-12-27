import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {MessageChannel} from 'node:worker_threads';
import {fixture} from './source-fixture.mjs';
import {buildSourceBVH} from '../../native-stages/runtime/source-convert.mjs';
// The fixture supplies isolated Worker globals and transfers the real protocol
// messages via MessagePort. No renderer or native level asset download is needed.
const sim = 'patches/splatoon3/runtime/match-simulation.mjs';
function exposePaint(rel, code) {
  return rel === sim ? code + '\nexport { SimulationPaint };' : code;
}
const profileOpts={mode:'turf',noBots:true,difficulty:'normal',duration:.2,style:{hair:0,skin:2,outfit:0,eyes:0},weapon:'shooter'};
const tri=new Float32Array([-8,0,-8,8,0,8,8,0,-8,-8,0,-8,-8,0,8,8,0,8]);
function world(){return {
    triangles:tri,normals:Float32Array.of(0,1,0,0,1,0),flags:Uint32Array.of(3,3),objectIds:Uint32Array.of(0,0),
    ...buildSourceBVH(tri),triangleFace:Int32Array.of(0,0),mask:new Uint8Array(64).fill(1),
    manifest:{id:'worker-projection',bounds:{minX:-8,maxX:8,minY:0,maxY:0,minZ:-8,maxZ:8},
      spawnPads:[[-4,0,0],[4,0,0]],spawnBarrier:.1,objects:[{name:'Fld_Floor',collidable:true,bounds:[[-8,0,-8],[8,0,8]]}],
      faces:[{origin:[-8,0,-8],n:[0,1,0],u:[1,0,0],v:[0,0,1],su:16,sv:16,nu:8,nv:8,cu:2,cv:2,grid:0,triangles:[0,1],object:0,bounds:[[-8,0,-8],[8,0,8]],area:256}]}};
}
async function runRound(source, optimization) {
  const f=await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true,includeCharacter:true,
    // Probe the source-compose binding, not a minifier's local name.
    compositionOptions:{}, adaptRuntime:exposePaint,
    extraExports:"export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';"+
      "export { listen, SimulationPaint } from './patches/splatoon3/runtime/match-simulation.mjs';"+
      "export { Match } from './inkwave-public/src/game/match.js'; export { Input } from './inkwave-public/src/core/input.js';"+
      "export { cameraSample } from './patches/splatoon3/runtime/match-bridge.mjs';"});
  f.setRandom(()=>.375);
  const {G,THREE}=f;
  const level=new f.NativeLevel(source,{optimization});
  const input=Object.assign(Object.create(f.Input.prototype),{keys:new Set(),pressed:new Set(),padPressed:new Set(),mouse:{},
    _dev:'kbm',locked:true,enabled:true});
  const rig=new f.CameraRig(new THREE.PerspectiveCamera(70,16/9,.15,500));
  const size=2048,cell=.5;
  Object.assign(G,{scene:new THREE.Scene(),teamHex:['#ff8a14','#2f5bff'],settings:{quality:'medium'},profile:{},level,rig,
    camera:rig.camera,paint:new f.SimulationPaint(null,level,{atlasSize:size,maxDensity:18,cell}),physics:new f.NativePhysics(level)});
  G.game={profile:G.profile,rig,input,settings:G.settings};
  const m=new f.Match({...profileOpts,CharacterClass:f.Character,input,rig});
  const random=[];
  G.match=G.game.match=m;
  f.setRandom(()=>{random.push(.375);return .375;});
  m.setup();
  f.setRandom(()=>.375);
  const weapons=m.actors.map(a=>a.weaponId),slots=m.actors.map(()=>null);
  const d={type:'init',opts:profileOpts,verify:false,random,nav:{},time:0,settings:G.settings,mobile:{},profile:G.profile,
   teamHex:G.teamHex,quality:{},level:source,optimization,unseenPoses:!optimization,size,cell,camera:f.cameraSample(G),slots,weapons,grid:G.paint.grid.length,turfTotal:G.paint.turfTotal};
  m.dispose();
  const {port1:page,port2:worker}=new MessageChannel();
  const reply=async(type)=>{const [p]=await once(page,'message');if(p.type==='error')throw Error(p.message+'\n'+p.stack);assert.equal(p.type,type);return p;};
  worker.on('message',data=>f.context.self.onmessage({data}));
  f.context.self={postMessage:(data,transfer=[])=>worker.postMessage(data,transfer)};
  try {
    f.listen();await reply('boot');
    page.postMessage(d);const ready=await reply('ready');
    assert.equal(ready.turfPack,false);
    assert.equal(G.poseUnseen,!optimization,'the native pose option keeps its existing Worker admission');
    assert.equal(G.proceduralBotPoses, !optimization, 'Turf Worker selects its bot rig without a host option');
    assert.equal(G.match.local.character.proceduralBotPose, false, 'the player always keeps the full rig');
    const ownLevel=G.level,sourceCount=ownLevel.data.manifest.faces?.length??0;
    const before=G.paint.coverage();
    // Direct real CPU paint plus support ray to exercise the same live chart,
    // geometry references and score denominator used by timed simulation.
    const p=new THREE.Vector3(0,0,0),hit=G.physics.raycast(p.clone().setY(1),new THREE.Vector3(0,-1,0),3);
    assert.equal(hit.face,0);assert.deepEqual([...ownLevel.faces[0].triangles],[0,1]);
    G.paint.splat(p.clone().setY(.025),3,0,{face:0,seed:.23,instant:true});
    const paintAfter=G.paint.coverage();
    assert.ok(paintAfter[0]>before[0],JSON.stringify({paintAfter,before}));
    let ticks=0, result;
    for(let id=1;id<=54;id++){
      const camera=f.cameraSample(G);
      page.postMessage({type:'steps',frames:[{id,baseTick:ticks,count:15,dt:.25,time:0,paused:false,freeze:true,rendered:[true],camera}]});
      result=await reply('frame');
      assert.equal(result.id,id);assert.equal(result.count,15);ticks+=result.count;
      if(result.state==='judge'||result.state==='results')break;
    }
    assert.equal(result.state,'judge');
    assert.equal(result.result.winner,0);
    assert.deepEqual(result.result.coverage,Array.from(paintAfter));
    assert.notEqual(ownLevel.data,source);
    assert.equal(source.manifest.faces.length,1,'a second round can still use its original page projection');
    assert.equal(sourceCount,0,'only the Worker constructor rows are retired');
  } finally {
    worker.removeAllListeners('message');
    page.close();
    worker.close();
  }
}
test('Worker retires native staging rows without losing collision or Turf data, including fresh rematch', async () => {
  const source=world();
  for (const optimization of [false,true])
    await runRound(source,optimization);
});
