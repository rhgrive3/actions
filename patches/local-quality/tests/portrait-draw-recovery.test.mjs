import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {adaptResourceSource} from '../resource-adapter.mjs';
import {adaptShowcaseShadow} from '../showcase-shadow-adapter.mjs';

const rel='src/game/showcase.js';
const replace=(code,from,to,label)=>{
  assert.equal(code.split(from).length,2,label);
  return code.replace(from,()=>to);
};
const original=fs.readFileSync(new URL('../../../inkwave-public/'+rel,import.meta.url),'utf8');
const authored=adaptShowcaseShadow(rel,adaptResourceSource(rel,original,replace),replace);
const code=authored.slice(authored.indexOf('  _renderPortraitRun(req'),authored.indexOf('  // Compile every showcase shader'));
class Color {
  constructor(value){this.value=value;}
  copy(other){return this.set(other);}
  set(other){this.value=other?.value??other;return this;}
  clone(){return new Color(this.value);}
}
const canvas=()=>({
  getContext(){return {
    createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)};},
    putImageData(image){this.image=image;},
    drawImage(){},
  };},
});
const harness=(fail,{pooled=false,cubeFace=0,mip=0,asyncRead=true}={})=>{
  const err=Error(fail), fault=at=>{if(fail===at)throw err;};
  const G={env:{envMap:{id:'portrait-env'}}};
  const Harness=vm.runInNewContext('class Harness { '+code+' }; Harness',{
    G,document:{createElement:canvas},THREE:{Color},OVERLAY:new Set(['locker']),MOODS:{loadout:{env:.8}},
    syncStudioShadow(){},effectiveQuality(){},
  });
  const sc=new Harness(), env={}, originalTarget={}, live={visible:true}, invisible={visible:false}, light={visible:true,isLight:true};
  const calls={dispose:0,visits:[],reads:0};
  const scene={environment:env,environmentIntensity:.1,children:[live,invisible,light],
    add(o){this.children.push(o);},remove(o){this.children=this.children.filter(x=>x!==o);}};
  const makeCharacter=()=>({root:{visible:true},setDance(){},update(){fault('pose');},dispose(){calls.dispose++;}});
  Object.assign(sc,{scene,mode:'locker',color:new Color('pink'),_c:new Color(),_c2:new Color(),_clr:new Color(),_out:0,
    _prt:{texture:{}},_prt8:{},_presScene:{},compCam:{},_pres:{uniforms:{tMap:{value:null},uExposure:{value:1}}},
    _pcam:{position:{set(){}},up:{set(){}},clearViewOffset(){},lookAt(){},updateProjectionMatrix(){}},
    CharacterClass:class{constructor(){fault('construct');return makeCharacter();}},_anim:()=>({})});
  const character=pooled?makeCharacter():null;
  if(character)sc._portraitActiveCharacter=character;
  const state={target:originalTarget,face:cubeFace,mip,color:'not clear',alpha:.25};
  const read=()=>{
    calls.reads++;
    assert.equal(state.target,sc._prt8);
    fault('read');
  };
  const renderer={
    autoClear:true,toneMappingExposure:1,shadowMap:{needsUpdate:false},
    getRenderTarget:()=>state.target,getActiveCubeFace:()=>state.face,getActiveMipmapLevel:()=>state.mip,
    setRenderTarget(target,face=0,level=0){Object.assign(state,{target,face,mip:level});},
    getClearAlpha:()=>state.alpha,getClearColor:color=>color.set(state.color),
    setClearColor(color,alpha){state.color=color?.value??color;state.alpha=alpha;},
    clear(){fault('clear');},
    render(s){
      calls.visits.push(s===scene?'portrait':'resolve');
      assert.equal(live.visible,false);
      assert.equal(light.visible,true);
      fault(s===scene?'draw':'resolve');
    },
    ...(asyncRead?{readRenderTargetPixelsAsync(){read();return fail==='async'?Promise.reject(err):Promise.resolve();}}:
      {readRenderTargetPixels:read}),
  };
  function restored(){
    assert.deepEqual(state,{target:originalTarget,face:cubeFace,mip,color:'not clear',alpha:.25});
    assert.equal(renderer.autoClear,true);
    assert.equal(sc._pres.uniforms.tMap.value,null);
    assert.equal(scene.environment,env);
    assert.equal(scene.environmentIntensity,.1);
    assert.equal(live.visible,true);
    assert.equal(invisible.visible,false);
    assert.deepEqual(scene.children,[live,invisible,light]);
  }
  return {render:()=>sc._renderPortraitRun({},32,'body',renderer),restored,err,calls};
};

for (const [fail,options] of [['construct',{}],['pose',{}],['clear',{}],['draw',{}],['resolve',{pooled:true}],['read',{asyncRead:false}]]){
  test('portrait restores the studio after '+fail+' fails',()=>{
    const f=harness(fail,options);
    assert.throws(f.render,error=>error===f.err);
    f.restored();
    assert.equal(f.calls.dispose,fail==='construct'||options.pooled?0:1);
  });
}
test('successful and rejected async reads both release drawing state before settlement',async()=>{
  for (const mode of ['ok','async']) {
    const f=harness(mode,{cubeFace:4,mip:2});
    const pending=f.render();
    if(mode==='async')void pending.catch(()=>{});
    f.restored();
    if(mode==='async')await assert.rejects(pending,error=>error===f.err);
    else assert.equal((await pending).width,32);
    assert.deepEqual(f.calls.visits,['portrait','resolve']);
    assert.equal(f.calls.reads,1);
    assert.equal(f.calls.dispose,1);
  }
});
