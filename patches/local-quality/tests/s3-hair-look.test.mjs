import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource, qualityIdentity } from '../adapter.mjs';
import { adaptS3HairLook } from '../s3-hair-look-adapter.mjs';
import { readSource } from '../../reliability/tests/hud-fixture.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../../../scripts/lib/inkwave-build-only-modules.mjs';

const MATS = 'src/game/character-mats.js';
const GEO = 'src/game/character-geo.js';
const compose = (rel, input = readSource(rel)) => adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, input))));
const hairBody = (src) => {
  const at = src.indexOf('export function makeHairMaterial');
  assert.ok(at >= 0, 'makeHairMaterial');
  const end = src.indexOf('\nexport function ', at + 10);
  return src.slice(at, end < 0 ? undefined : end);
};

test('S3 hair look: composed materials parse and the adapter is a build-only quality module', () => {
  new vm.SourceTextModule(compose(MATS));
  assert.ok(JSON.stringify(qualityIdentity()).includes('s3-hair-look-adapter.mjs'));
  assert.ok(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/s3-hair-look-adapter.mjs'));
});

test('S3 hair look: cap rim, panel undersides and strand inner faces blend toward an ink-tinted cream', () => {
  const hair = hairBody(compose(MATS));
  // the pale side is the team ink mixed toward cream, never a fixed white
  assert.match(hair, /vec3 iwPale = mix\(tc, vec3\(1\.000, 0\.965, 0\.920\), 0\.80\);/);
  assert.match(hair, /vec3 iwPaleS = mix\(base, vec3\(1\.000, 0\.965, 0\.920\), 0\.80\);/);
  assert.doesNotMatch(hair, /diffuseColor\.rgb = vec3\(1\.0\)/);
  // a rim only along the hairline rows of the cap, and only on the side toward the face (no seam around the nape)
  assert.match(hair, /float iwFront = smoothstep\(-0\.15, 0\.5, iwHq\.y \/ max\(length\(iwHq\), 1e-4\)\);/);
  assert.match(hair, /float iwRim = \(1\.0 - smoothstep\(0\.02, 0\.2, vGearCol\.g\)\) \* iwFront;/);
  // panel undersides take the same pale side
  assert.match(hair, /if \(panelInner > 0\.0\) \{\n\s*diffuseColor\.rgb = mix\(diffuseColor\.rgb, iwPale \* mix\(0\.86, 1\.0, vHair\.z\), panelInner\);/);
  // strands: only the scalp-facing side, and never the brows (vTint < -0.5)
  assert.match(hair, /float iwInnerS = \(1\.0 - smoothstep\(-0\.32, 0\.12, cs\)\) \* step\(-0\.5, vTint\);/);
  // the bright ink over the lip replaces the dark blend exactly once
  assert.equal(hair.split('mix(mix(core, tc, 0.7), tc, 0.6 + 0.4 * edge)').length, 2);
  assert.ok(!hair.includes('mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge)'));
});

test('S3 hair look: the hair program key is unchanged and other files pass through', () => {
  const src = compose(MATS);
  assert.ok(src.includes("m.customProgramCacheKey = () => 'iw-hair4'"));
  const other = 'export const x = 1;\n';
  assert.equal(adaptS3HairLook('src/game/character-face.js', other), other);
});

test('S3 hair look: a missing or doubled anchor fails the build closed', () => {
  const raw = readSource(MATS);
  assert.throws(() => adaptS3HairLook(MATS, raw.replace('mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge)', 'core')), /S3 hair look conflict/);
  assert.throws(() => adaptS3HairLook(MATS, 'x'), /S3 hair look conflict/);
});

test('S3 hair look: the gloss is softer and broader, not a hard plastic coat', () => {
  const hair = hairBody(compose(MATS));
  assert.ok(hair.includes('roughness: 0.44, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4'));
  assert.ok(!hair.includes('roughness: 0.34, metalness: 0, clearcoat: 1,'));
  assert.match(hair, /material\.clearcoat = 0\.6 \* mix\(1\.0, 0\.55, /);
  assert.ok(hair.includes('(iwCup > 0.5 ? 0.2 : 0.18) + geometryRoughness'));
});

test('S3 hair look: the cap and bob fringe edges are cut into points, except at the far detail level', () => {
  const geo = compose(GEO);
  new vm.SourceTextModule(geo);
  assert.equal(geo.split('function iwTooth(u)').length, 2);
  assert.match(geo, /const S3_TEETH = \{"depth":0\.13,"period":0\.62,"phase":0\.31,"reach":0\.95\};/);
  assert.match(geo, /const line = D && D\.lod === 'far' \? iwLine0 : \(az\) => iwLine0\(az\) - S3_TEETH\.depth \* /);
  assert.match(geo, /return \(D && D\.lod === 'far' \? 0 : -S3_TEETH\.depth \* sstep\(0\.62, 0\.3, a\) \* iwTooth\(/);
  // the tooth profile is a unit triangle wave: 0 at the notches, 1 at the points
  const iwTooth = new Function(geo.match(/function iwTooth\(u\) \{[^\n]*\}/)[0] + '\nreturn iwTooth;')();
  for (const [u, v] of [[0, 0], [0.25, 0.5], [0.5, 1], [0.75, 0.5], [1, 0], [-0.5, 1]]) assert.ok(Math.abs(iwTooth(u) - v) < 1e-12, String(u));
});

test('S3 hair look: only the exact pre-fdb74165 cap passes through without the fringe points', () => {
  const prior = 'function buildCap(pole = null, hat = null, D = null) {\n  return 1;\n}\n';
  assert.equal(adaptS3HairLook(GEO, prior), prior);
  assert.throws(() => adaptS3HairLook(GEO, 'function buildCap(pole = null, hat = null, D = null, spike = false) {\n'), /S3 hair look conflict/);
  const raw = readSource(GEO);
  assert.throws(() => adaptS3HairLook(GEO, raw.replace('function buildBobCap(pole = null, hat = null, D = null, bob = true) {\n', '')), /S3 hair look conflict/);
});

test('S3 hair look: the cap breaks into rounded tentacle bundles that never sink into the skin', () => {
  const geo = compose(GEO);
  assert.equal(geo.split('const gd = 0.016 * sstep(50, 90, nA), dd = new V3();').length, 3);
  assert.ok(!geo.includes('const gd = 0.00045 * sstep(50, 90, nA)'));
  assert.equal(geo.split('return Math.min(gd * (1 - Math.sqrt(Math.abs(Math.sin(a * 4 + 0.2 * Math.sin(e * 5)))) - 0.45) * ').length, 3);
  assert.equal(geo.split(', capOffset(az, el) - 0.0022);').length, 3);
  const mats = hairBody(compose(MATS));
  assert.ok(mats.includes('iwAO *= (1.0 - 0.32 * groove)'));
});

test('S3 hair look: the nape splits between the bundles and the long curtain hangs as separate tentacles', () => {
  const geo = compose(GEO);
  assert.match(geo, /const S3_NAPE = \{"depth":0\.32,"from":1\.2,"full":2,"sharp":1\.2\};/);
  assert.match(geo, /\+ S3_NAPE\.depth \* sstep\(S3_NAPE\.from, S3_NAPE\.full, Math\.abs\(az\)\) \* iwNotch\(iwPoleQ, az, iwLine0\(az\)\);/);
  assert.equal(geo.split('function iwNotch(q, az, el)').length, 2);
  assert.ok(geo.includes('const width=lerp(1,0.74,sstep(0.02,0.4,u))*lerp(1,0.62,part)*cap;'));
});
