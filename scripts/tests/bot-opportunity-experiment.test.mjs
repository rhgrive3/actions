import test from 'node:test';
import assert from 'node:assert/strict';
import { opportunityArm, newOpportunityStats, sampleOpportunity, noteOpportunityVolley, closeOpportunity } from '../benchmarks/lib/bot-opportunity-experiment.mjs';
test('opportunity counters include a release once and exclude short episodes', () => {
  const s = newOpportunityStats();
  for (let t=0;t<5;t++) sampleOpportunity(s,t,true,true,false);
  sampleOpportunity(s,5,false,false,false);
  for (let t=6;t<26;t++) {
    sampleOpportunity(s,t,true,true,t===10);
    if (t===10 || t===15) noteOpportunityVolley(s,t);
  }
  sampleOpportunity(s,26,false,false,false);
  for (let t=27;t<47;t++) sampleOpportunity(s,t,true,false,false);
  closeOpportunity(s,47); closeOpportunity(s,48);
  assert.equal(s.episodes,2);
  assert.equal(s.withVolley,1);
  assert.equal(s.firstVolleyTicks,4);
  assert.equal(s.noVolleyTicks,20);
  assert.equal(s.nearTicks,45);
  assert.equal(s.readyTicks,25);
  assert.equal(s.readyPressTicks,1);
  assert.equal(s.start,-1);
});
test('experiment selection fails closed', () => {
  assert.equal(opportunityArm(),'base');
  assert.equal(opportunityArm('buffer'),'buffer');
  assert.throws(()=>opportunityArm('typo'));
});
