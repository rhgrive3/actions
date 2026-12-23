import test from 'node:test';
import assert from 'node:assert/strict';
import {assertRodRounds} from '../../../scripts/lib/inkwave-splatling-render-evidence.mjs';

const evidence=(phase='first')=>({count:2,reportedCount:2,meshVisible:true,indices:600,vertices:200,calls:1,triangles:400,
  sameHeads:true,visiblePixels:90,opaquePixels:80,emptyPixels:0,authorityUnchanged:true,volumeActive:0,
  rounds:[0,1].map(()=>({kind:'spinner',kindMatches:true,positionError:0,radius:.086,attached:phase==='first'}))});

test('every native Splatling round is one visible rod, attached first and detached later',()=>{
  for(const phase of ['first','detached'])assert.doesNotThrow(()=>assertRodRounds(evidence(phase),'spinner',phase,2));
});

test('missing, hidden, foreign, duplicated and misplaced bodies are rejected',()=>{
  const mutations=[
    d=>d.count=1,d=>d.reportedCount=1,d=>d.meshVisible=false,d=>d.calls=0,d=>d.triangles=200,d=>d.sameHeads=false,d=>d.rounds.pop(),
    d=>d.rounds[0].kind='shot',d=>d.rounds[0].kindMatches=false,d=>d.rounds[1].positionError=.1,d=>d.rounds[1].radius=0,
    d=>d.rounds[1].attached=false,d=>d.visiblePixels=0,d=>d.opaquePixels=0,d=>d.emptyPixels=1,d=>d.authorityUnchanged=false,d=>d.volumeActive=1,
  ];
  for(const [i,change] of mutations.entries()){const d=evidence();change(d);assert.throws(()=>assertRodRounds(d,'spinner','first',2),undefined,'mutation '+i);}
  assert.throws(()=>assertRodRounds({...evidence(),count:0,reportedCount:0,rounds:[],triangles:0},'spinner','first',0));
});
