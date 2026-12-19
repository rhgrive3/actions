import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveGpuEvidenceAsset, resumeGpuEvidence } from '../lib/inkwave-gpu-evidence.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-gpu-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return fs.realpathSync(root);
}

test('a report only resumes under the same build and sampling conditions', t => {
  const file = path.join(fixture(t), 'report.json');
  const conditions = {contentHash:'a'.repeat(64), views:['spawn','mid'], setupFrames:900,
    disable:'coveredInk', iterations:2, frames:12, renders:2, passProfileFrames:2, screenshot:false};
  assert.equal(resumeGpuEvidence(file, conditions, false), null);
  const old = {conditions, results:{tidewater:{}}};
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(resumeGpuEvidence(file, conditions, false), old);
  assert.deepEqual(resumeGpuEvidence(file, conditions, true), old);
  for (const patch of [
    {contentHash:'b'.repeat(64)}, {views:['mid','spawn']}, {setupFrames:1500}, {disable:'rippleCull'},
    {iterations:3}, {frames:13}, {renders:3}, {passProfileFrames:3}, {screenshot:true},
  ]) {
    assert.throws(() => resumeGpuEvidence(file, {...conditions,...patch}, false), /different build or measurement conditions/);
    assert.equal(resumeGpuEvidence(file, {...conditions,...patch}, true), null);
  }
  fs.writeFileSync(file, JSON.stringify({results:old.results}));
  assert.throws(() => resumeGpuEvidence(file, conditions, false), /different build or measurement conditions/);
  assert.equal(resumeGpuEvidence(file, conditions, true), null);
});

test('evidence asset lookup serves regular files under the site root', t => {
  const root = fixture(t);
  const index = path.join(root, 'index.html'), asset = path.join(root, 'assets', 'stage data.json');
  fs.mkdirSync(path.dirname(asset));
  fs.writeFileSync(index, '');
  fs.writeFileSync(asset, '{}');
  assert.equal(resolveGpuEvidenceAsset(root, '/'), index);
  assert.equal(resolveGpuEvidenceAsset(root, '/assets/stage%20data.json?mode=1'), asset);
  assert.throws(() => resolveGpuEvidenceAsset(root, '/assets/'), /Missing/);
  assert.throws(() => resolveGpuEvidenceAsset(root, '/missing.json'));
});
