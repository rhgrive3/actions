/**
 * Stage-aware bound for decoded RGBA/PBR textures. This is deliberately a
 * maximum dimension, not a fixed resize: original small maps remain exact.
 * System RAM (navigator.deviceMemory) is only a rough pressure hint, NOT a
 * claimed VRAM measurement. Preserve 4K on small desktop scenes; shrink only
 * genuinely large material sets where uncompressed textures risk context loss.
 */
function parseDeviceMemory(deviceMemoryGB) {
  const n = Number(deviceMemoryGB);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function countUniqueTextures(mats) {
  const unique = new Set();
  for (const m of mats) {
    if (!m) continue;
    if (m.albedo) unique.add(m.albedo);
    if (m.maps?.opacity) unique.add(m.maps.opacity);
    for (const key of ['normal', 'roughness', 'emissive'])
      if (m.maps?.[key]) unique.add(m.maps[key]);
  }
  return unique.size;
}

export function nativeStageTextureLimit(manifest, quality, {
  mobile = false, ios = false, deviceMemoryGB = null, maxTextureSize = 4096
} = {}) {
  const mats = Object.values(manifest?.materials || {});
  const vertices = Number((manifest?.sourceGeometry||manifest?.geometry)?.vertices) || 0;
  const heavy = mats.length >= 30 || vertices >= 150000;
  const memory = parseDeviceMemory(deviceMemoryGB);
  let limit = quality === 'low' ? 512 : quality === 'high' ? 4096 : 1024;
  // Map count only affects constrained High profiles. Other profiles still
  // retain their exact heavy-stage and hardware bounds without this scan.
  let uniqueCount = 0;
  if (heavy && quality === 'high' && memory !== null && memory <= (mobile ? 2 : 8)) {
    uniqueCount = countUniqueTextures(mats);
  }

  if (mobile) {
    // Mobile high was already capped at 1024 before this optimization.
    limit = Math.min(limit, 1024);
    // Only very constrained devices with unusually many maps step down.
    if (heavy && quality === 'high' && memory !== null && memory <= 2 && uniqueCount >= 80)
      limit = 512;
  } else if (heavy && quality === 'high') {
    // Avoid a blanket 1024px High-mode cap: 2K better retains close-up
    // albedo, stencil silhouettes and normal detail on ordinary desktops.
    // Extremely dense scenes on weak machines need the smaller budget.
    limit = 2048;
    if ((memory !== null && memory <= 4 && uniqueCount >= 64) ||
        (memory !== null && memory <= 8 && uniqueCount >= 160))
      limit = 1024;
  }

  // Never request an image larger than the GPU can accept.
  const hardware = Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? maxTextureSize : 4096;
  return Math.max(1, Math.min(limit, hardware));
}

/**
 * Keep visually critical albedo, cutout silhouettes, and emissive signage
 * sharper than high-frequency PBR helper maps on exceptionally large scenes.
 * On iOS/iPadOS Safari where navigator.deviceMemory is hidden, bound emissive
 * maps on ultra-heavy stages (>= 160 unique maps) while keeping albedo/opacity
 * at 1024px. Older numeric loadNativeTextures callers remain supported.
 */
export function nativeStageTextureCaps(manifest, quality, options = {}) {
  const { mobile = false, ios = false, deviceMemoryGB = null } = options;
  const maxDimension = nativeStageTextureLimit(manifest, quality, options);
  const mats = Object.values(manifest?.materials || {});
  const heavy = mats.length >= 30 || (Number((manifest?.sourceGeometry||manifest?.geometry)?.vertices) || 0) >= 150000;
  const perRole = {};
  if (quality === 'high' && heavy) {
    if (mobile && maxDimension >= 1024) {
      perRole.normal = 512;
      perRole.roughness = 512;
      const memory = parseDeviceMemory(deviceMemoryGB);
      if (ios && memory === null && countUniqueTextures(mats) >= 160) {
        perRole.emissive = 512;
      }
    } else if (!mobile && maxDimension >= 2048) {
      perRole.roughness = 1024;
    }
  }
  return { maxDimension, perRole };
}
