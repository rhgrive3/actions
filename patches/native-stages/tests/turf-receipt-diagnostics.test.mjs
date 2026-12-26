import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {inspectTurfRuleReceipts, reportTurfRuleReceipts} from '../../../scripts/check-inkwave-turf-receipts.mjs';

const expected = 'a'.repeat(64), old = 'b'.repeat(64);
const row = (id, rulesSha256=expected) => JSON.stringify({schema:2,id,rulesSha256});
function capture(rows) {
  const info=[], warnings=[];
  reportTurfRuleReceipts(rows,{info:text=>info.push(text),warn:text=>warnings.push(text)});
  return {info,warnings};
}

test('matching optional metadata stays one quiet line, never claims authorization',()=>{
  const output=capture(inspectTurfRuleReceipts(expected,id=>row(id)));
  assert.equal(output.info.length,1);
  assert.match(output.info[0],/2\/2 \(metadata only, not pack admission\)/);
  assert.deepEqual(output.warnings,[]);
});
test('stale metadata identifies the exact expected and recorded fingerprint without throwing',()=>{
  const output=capture(inspectTurfRuleReceipts(expected,id=>row(id,id==='crableg'?old:expected)));
  assert.match(output.info[0],/1\/2/);
  assert.equal(output.warnings.length,1);
  assert.ok(output.warnings[0].includes('crableg.json::'));
  assert.ok(output.warnings[0].includes('expected '+expected+', recorded '+old));
  assert.match(output.warnings[0],/falls back to runtime preparation/);
});
test('missing/invalid optional metadata is explicit and never claimed as a stale digest match',()=>{
  const s=inspectTurfRuleReceipts(expected,id=>{
    if(id==='inkblot')throw Object.assign(Error('no metadata'),{code:'ENOENT'});
    return row('incorrect');
  });
  assert.deepEqual(s.map(x=>x.status),['missing','unreadable']);
  const output=capture(s);
  assert.match(output.info[0],/0\/2/);
  assert.equal(output.warnings.length,2);
  assert.ok(output.warnings.every(w=>!w.includes('expected '+expected)));
});
test('when the actual composer fingerprint cannot be computed no metadata is read',()=>{
  const output=capture(inspectTurfRuleReceipts(undefined,()=>assert.fail('not measured')));
  assert.deepEqual(output.info,[],'an unavailable fingerprint is not zero matches');
  assert.equal(output.warnings.length,1);
  assert.match(output.warnings[0],/status unknown/);
});
test('native source validation runs this advisory once with its ordinary contract suite',()=>{
  const workflow=readFileSync(new URL('../../../.github/workflows/validate-inkwave-native-stage5.yml',import.meta.url),'utf8');
  const contract=workflow.split(/\n  placement-worker:/)[0];
  assert.equal(workflow.match(/^        run: node scripts\/check-inkwave-turf-receipts\.mjs$/gm)?.length,1);
  assert.match(contract,/Report committed Turf rule receipts \(advisory\)\n        continue-on-error: true\n        run: node scripts\/check-inkwave-turf-receipts\.mjs\n      - name: Geometry, paint and existing stage\/rule contracts \(no third-party assets\)\n        run: node [^\n]*patches\/native-stages\/tests\/\*\.test\.mjs/);
});
