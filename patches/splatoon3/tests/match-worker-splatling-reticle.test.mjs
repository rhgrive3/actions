import test from 'node:test';
import assert from 'node:assert/strict';
import { splatlingStages } from '../../local-quality/splatling-reticle.mjs';
import { readFileSync } from 'node:fs';
import { disposeWeaponPresentation, restoreWeaponRunner, snapshotWeaponActor, snapshotWeaponRunner } from '../runtime/match-weapon-view.mjs';

test('Worker Heavy Splatling reticle skips the terminal frame without copying private reservations', () => {
  const weapon = { id:'splatling',kind:'splatling',burstFirst:.5,burstMax:1,firstChargeTime:.5,chargeTime:1 };
  const owner = { weapon, character:{}, intent:{}, weaponRunner:{ streaming:true, charge:0 } };
  const view = { weapon, character:{}, intent:{}, weaponRunner:{} };
  const runner=owner.weaponRunner, display=view.weaponRunner;
  const sample=()=>{
    assert.equal(snapshotWeaponActor(owner),null,'do not send legacy reticle state with poses or triggers');
    const row=structuredClone(snapshotWeaponRunner(owner));
    restoreWeaponRunner(display,row,null);
    assert.ok(display.s3Spin == null,'do not copy the private reservation');
    return row;
  };
  const key='_workerSplatlingTerminalFrame';
  for(const t of [.2,.5,.75,1]){
    runner.burstT=t;
    for(const live of [true,false]){
      const reservation={ paid:8,unspent:5,emitted:3 };
      runner.s3Spin=live?reservation:null;
      const row=sample();
      assert.equal(row[key],live?true:undefined);
      assert.equal(Object.hasOwn(display,key),live,'the next idle row clears the previous true bit');
      assert.deepEqual(splatlingStages(display.charge,display,weapon),splatlingStages(runner.charge,runner,weapon));
      if(live){ assert.equal(runner.s3Spin,reservation); assert.equal(reservation.unspent,5); }
    }
  }
  runner.streaming=false;runner.charge=.8;sample();
  assert.deepEqual(splatlingStages(display.charge,display,weapon),splatlingStages(runner.charge,runner,weapon),'held charge unaffected');
  runner.streaming=true;runner.s3Spin={ paid:8 };sample();
  assert.equal(display[key],true);
  disposeWeaponPresentation({actors:[view]});
  assert.equal(Object.hasOwn(display,'_workerSplatlingTerminalFrame'),false);
});

test('final actor snapshot exclusively owns the legacy reticle projection', () => {
  const source = name => readFileSync(new URL('../runtime/'+name,import.meta.url),'utf8');
  const writer=source('match-simulation.mjs'), reader=source('match-view.mjs');
  assert.equal((writer.match(/snapshotWeaponRunner\(a\)/g)||[]).length,1);
  assert.match(writer,/actors: \(profile\?\.mark\('meta'\), m\.actors\.map\(\(a\) => \(\{[\s\S]*?runner: snapshotWeaponRunner\(a\)/);
  assert.equal((reader.match(/restoreWeaponRunner\(a\.weaponRunner, row\.runner, THREE\)/g)||[]).length,1);
  assert.match(reader,/function actors\(m, d\) \{[\s\S]*?restoreWeaponRunner\(a\.weaponRunner, row\.runner, THREE\)/);
});
