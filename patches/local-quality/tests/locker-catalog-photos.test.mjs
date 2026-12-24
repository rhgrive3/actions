import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { createHash } from 'node:crypto';
import {qualityIdentity} from '../adapter.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {SPECIES, BROWS, PRESETS, HAIR_STYLES} from '../../../inkwave-public/src/game/character-style.js';
import {PACK_HAIR_STYLES} from '../../../inkwave-public/src/game/player-look-labels.js';
const read=rel=>readFileSync(new URL('../../../'+rel,import.meta.url),'utf8');
const asset=(key,suffix)=>readFileSync(new URL('../assets/locker-photos/'+key+suffix+'.png',import.meta.url));
test('every required photograph is RGBA, the expected resolution and part of the build identity',()=>{
 const identity=qualityIdentity(), keys=[];

 for(const model of ['pack','stock'])for(const species of SPECIES){
  const hairs=model==='pack'?PACK_HAIR_STYLES[species].map(x=>x.slot):Array.from({length:HAIR_STYLES},(_,i)=>i);
  const options=['species',...hairs.map(id=>'hair-'+id),...PRESETS.map(p=>'preset-'+p.id),...BROWS.map((_,i)=>'brow-'+i)];
  for(const [suffix,size] of [['',320],['-160',160]]){
   const hairHashes=new Set();
   for(const k of options){
    const name=model+'-'+species+'-'+k,b=asset(name,suffix);
    assert.equal(b.subarray(1,4).toString(),'PNG',name);
    assert.equal(b.readUInt32BE(16),size,name);assert.equal(b.readUInt32BE(20),size,name);
    assert.equal(b[25],6,'RGBA '+name);
    const key='assets/locker-photos/'+name+suffix+'.png';
    const hash=createHash('sha256').update(b).digest('hex');
    keys.push(key); assert.equal(identity[key],hash,key);
    if(k.startsWith('hair-'))hairHashes.add(hash);
   }
   assert.equal(hairHashes.size,hairs.length,model+' '+species+' unique hairstyles at '+size);
  }
 }
 const declared=Object.keys(identity).filter(key=>key.startsWith('assets/locker-photos/'));
 assert.deepEqual(declared,keys.sort());
});
test('only the right pedestal uses 3D; left gallery holds labelled responsive photos',()=>{
 const code=adaptBuildSource('src/ui/menus.js',read('inkwave-public/src/ui/menus.js'));
 const locker=code.slice(code.indexOf('  _scr_locker() {'),code.indexOf('  // ================================================================ SCREEN: loadout'));
 assert(locker.includes("loading: 'lazy'")&&locker.includes("decoding: 'async'")&&locker.includes("srcset: photo.slice"));
 assert(locker.includes('sc.showLocker(style, teamColor(), this._loadout().weapon'));
 assert.match(locker,/this\._saveStyle\(style\);\n[^\n]+sc\.setStyle\(style, cause\)/);
 assert.doesNotMatch(locker,/requestPortraits|sc\.portrait\(|portraitObserver|canvas|handles\.splice/i);
 assert(locker.includes('fallbackArt(sec, i)')&&locker.includes('withoutPackHair'));
});
