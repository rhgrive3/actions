import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nativeStageTextureLimit, nativeStageTextureCaps } from '../runtime/native-texture-budget.mjs';
import { nativeTextureProfile } from '../runtime/native-gpu-budget.mjs';

const makeManifest = (materialCount, { mapsPerMaterial = true, vertices = 150001, duplicateLastEmissive = false } = {}) => {
  const materials = Object.fromEntries(Array.from({ length: materialCount }, (_, i) => [
    'm' + i,
    {
      albedo: 'a' + i + '.png',
      maps: mapsPerMaterial
        ? {
            normal: 'n' + i + '.png',
            roughness: 'r' + i + '.png',
            emissive: (duplicateLastEmissive && i === materialCount - 1) ? 'e0.png' : 'e' + i + '.png',
            opacity: 'o' + i + '.png',
          }
        : {},
    },
  ]));
  return { geometry: { vertices }, materials };
};

test('iPadOS Safari low-RAM guard caps emissive to 512 on ultra-heavy stages (>= 160 unique maps) while keeping albedo/opacity at 1024', () => {
  // 32 materials * 5 unique maps = 160 unique textures
  const ultraHeavy = makeManifest(32);

  for (const deviceMemoryGB of [undefined, null]) {
    const caps = nativeStageTextureCaps(ultraHeavy, 'high', {
      mobile: true,
      ios: true,
      deviceMemoryGB,
    });
    assert.equal(caps.maxDimension, 1024);
    assert.deepEqual(caps.perRole, {
      normal: 512,
      roughness: 512,
      emissive: 512,
    });
    assert.equal(caps.perRole.albedo, undefined);
    assert.equal(caps.perRole.opacity, undefined);
  }

  // nativeStageTextureLimit also accepts ios=true and preserves 1024 for primary maps
  assert.equal(
    nativeStageTextureLimit(ultraHeavy, 'high', { mobile: true, ios: true, deviceMemoryGB: undefined }),
    1024
  );
});

test('iPadOS Safari guard respects uniqueCount >= 160 boundary and skips below 160', () => {
  // 32 materials * 5 - 1 duplicate = 159 unique textures
  const belowBoundary = makeManifest(32, { duplicateLastEmissive: true });
  const caps = nativeStageTextureCaps(belowBoundary, 'high', {
    mobile: true,
    ios: true,
    deviceMemoryGB: undefined,
  });
  assert.equal(caps.maxDimension, 1024);
  assert.deepEqual(caps.perRole, { normal: 512, roughness: 512 });
  assert.equal(caps.perRole.emissive, undefined);
});

test('Safari guard stays inactive when ios is false/omitted, memory is known, desktop, non-heavy, non-high, or hardware capped', () => {
  const ultraHeavy = makeManifest(32);

  // ios omitted / false -> 100% compatible with existing behavior
  const noIos = nativeStageTextureCaps(ultraHeavy, 'high', { mobile: true });
  assert.equal(noIos.maxDimension, 1024);
  assert.deepEqual(noIos.perRole, { normal: 512, roughness: 512 });

  const falseIos = nativeStageTextureCaps(ultraHeavy, 'high', { mobile: true, ios: false, deviceMemoryGB: null });
  assert.deepEqual(falseIos.perRole, { normal: 512, roughness: 512 });

  // deviceMemoryGB present -> guard does not override known memory
  const knownMem = nativeStageTextureCaps(ultraHeavy, 'high', { mobile: true, ios: true, deviceMemoryGB: 4 });
  assert.equal(knownMem.maxDimension, 1024);
  assert.deepEqual(knownMem.perRole, { normal: 512, roughness: 512 });

  // known low memory (<= 2GB) -> existing 512 maxDimension step-down applies
  const lowMem = nativeStageTextureCaps(ultraHeavy, 'high', { mobile: true, ios: true, deviceMemoryGB: 2 });
  assert.equal(lowMem.maxDimension, 512);
  assert.deepEqual(lowMem.perRole, {});

  // desktop (mobile: false) with ios: true -> desktop profile unchanged
  const desktop = nativeStageTextureCaps(ultraHeavy, 'high', { mobile: false, ios: true, deviceMemoryGB: null });
  assert.equal(desktop.maxDimension, 2048);
  assert.deepEqual(desktop.perRole, { roughness: 1024 });

  // non-high qualities -> no perRole overrides
  assert.deepEqual(nativeStageTextureCaps(ultraHeavy, 'balanced', { mobile: true, ios: true }), {
    maxDimension: 1024,
    perRole: {},
  });
  assert.deepEqual(nativeStageTextureCaps(ultraHeavy, 'low', { mobile: true, ios: true }), {
    maxDimension: 512,
    perRole: {},
  });

  // non-heavy stage -> no perRole overrides
  const light = makeManifest(5, { vertices: 10000 });
  assert.deepEqual(nativeStageTextureCaps(light, 'high', { mobile: true, ios: true }), {
    maxDimension: 1024,
    perRole: {},
  });

  // hardware maxTextureSize < 1024 -> maxDimension clamped and no perRole overrides
  const hwCapped = nativeStageTextureCaps(ultraHeavy, 'high', {
    mobile: true,
    ios: true,
    maxTextureSize: 512,
  });
  assert.equal(hwCapped.maxDimension, 512);
  assert.deepEqual(hwCapped.perRole, {});
});

test('nativeTextureProfile propagates ios to stageCaps (primary and fallback) and stays compatible with 1-arg closures', () => {
  const ultraHeavy = makeManifest(32);
  const calls = [];
  const profile = nativeTextureProfile({
    settingsQuality: 'ultra',
    tier: 0,
    touch: true,
    ios: true,
    compressed: true,
    stageCaps: (q, extra) => {
      calls.push({ q, extra });
      return nativeStageTextureCaps(ultraHeavy, q, {
        mobile: true,
        ios: !!(extra?.ios),
        deviceMemoryGB: undefined,
      });
    },
  });

  assert.equal(profile.quality, 'high');
  assert.equal(profile.caps.deferCompressedUpload, true);
  assert.equal(profile.caps.maxDimension, 1024);
  assert.deepEqual(profile.caps.perRole, { normal: 512, roughness: 512, emissive: 512 });
  assert.deepEqual(calls, [
    { q: 'high', extra: { ios: true } },
    { q: 'balanced', extra: { ios: true } },
  ]);

  // Default ios=false when omitted
  const defaultCalls = [];
  nativeTextureProfile({
    settingsQuality: 'high',
    tier: 0,
    touch: true,
    compressed: false,
    stageCaps: (q, extra) => {
      defaultCalls.push({ q, extra });
      return { maxDimension: 1024, perRole: {} };
    },
  });
  assert.deepEqual(defaultCalls, [{ q: 'balanced', extra: { ios: false } }]);

  // 1-argument stageCaps closure compatibility
  const legacyProfile = nativeTextureProfile({
    settingsQuality: 'high',
    tier: 0,
    touch: false,
    ios: true,
    compressed: false,
    stageCaps: (q) => ({ maxDimension: q === 'high' ? 2048 : 1024, perRole: {} }),
  });
  assert.equal(legacyProfile.quality, 'high');
  assert.equal(legacyProfile.caps.maxDimension, 2048);
});

test('native-quality.mjs propagates mobile.ios into nativeTextureProfile and nativeStageTextureCaps', () => {
  const src = fs.readFileSync(new URL('../runtime/native-quality.mjs', import.meta.url), 'utf8');
  assert.match(src, /nativeTextureProfile\(\{[^}]*ios:\s*!!mobile\?\.ios/);
  assert.match(src, /stageCaps:\s*\(q,\s*extra\)\s*=>\s*nativeStageTextureCaps\(/);
  assert.match(src, /ios:\s*!!\((?:extra\?\.ios\s*\?\?\s*mobile\?\.ios)\)/);
});
