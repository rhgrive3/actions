import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {adaptQueueVisualWorld20261031} from '../queue-visual-world-20261031-adapter.mjs';
import {directWorldBaseline, raw, rawBefore, composed} from './queue-visual-world-20261031.helper.mjs';

const sha256 = source => crypto.createHash('sha256').update(source).digest('hex');
const paths = ['src/world/props-core.js', 'src/world/props-marina-vessels.js'];
// Reviewed direct-owner revisions after adoption (integration #1995): the merged
// part box is accumulated from the same stored Float32 coordinates that
// Box3.expandByPoint read back, and the out-of-bounds plaza backdrop prop is new.
const reviewedLaterOwners = Object.freeze({
  // Shared railing posts and recessed back of the rooftop fan disk.
  'src/world/props-core.js': 'a6b85f9bde74cbc8d8b30ce457cf84b0840d75191ae8dd221da1660b63831718',
  // Halyard vessel joints, glazing and narrow pontoon drums and pennant angles. The geometric
  // checks for the new surfaces live in legacy-prop-surfaces.test.mjs.
  'src/world/props-marina-vessels.js': '71cf6c6a21632a4992ce117fd682a6ed4bba521014a5d396741189414dfe1033',
});

for (const rel of paths) test('direct owner keeps the previously emitted bytes and immutable old control: ' + rel, () => {
  assert.equal(directWorldBaseline.schema, 1);
  assert.equal(directWorldBaseline.sourceSha, 'b60a2216a4a553be9ffa6b80f2c30c325aebfd55');
  const snapshot = directWorldBaseline.modules[rel];
  const before = rawBefore(rel), current = raw(rel);
  assert.equal(sha256(before), snapshot.rawSha256, 'old raw bytes must retain their recorded identity');
  assert.equal(composed(rel, true), before, 'before=true must still execute the real old source');
  assert.notEqual(before, current, 'the optimization comparison must not become self-comparison');
  // A direct owner may only move past its adopted composed bytes through an
  // exact reviewed later revision; any other edit still fails this pin.
  const adopted = sha256(current) === snapshot.composedSha256;
  assert(adopted || reviewedLaterOwners[rel] === sha256(current), 'adopted source must equal the former composed bytes or an exact reviewed later revision');
  assert.equal(adaptBuildSource(rel, current), current, 'direct-owned production source must have zero build-time rewrite');
  assert.equal(adaptQueueVisualWorld20261031(rel, current), current, 'the removed adapter must leave the owner intact');
  assert.equal(adaptQueueVisualWorld20261031(rel, before), before, 'the removed adapter must not rewrite the old raw owner either');
});
