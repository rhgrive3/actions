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
  assert.equal(adaptS3HairLook('src/game/character-geo.js', other), other);
});

test('S3 hair look: a missing or doubled anchor fails the build closed', () => {
  const raw = readSource(MATS);
  assert.throws(() => adaptS3HairLook(MATS, raw.replace('mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge)', 'core')), /S3 hair look conflict/);
  assert.throws(() => adaptS3HairLook(MATS, 'x'), /S3 hair look conflict/);
});
