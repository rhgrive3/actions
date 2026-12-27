import { legacyPadToS3 } from '../splatoon3/runtime/pad-sensitivity.mjs';

// Splatoon 3 independent aim-control profiles for TV/Tabletop and Handheld modes.
//
// In Splatoon 3 (Ver. 11.3.0), the Options menu maintains two independent
// aim profiles: TV/Tabletop Mode and Handheld Mode.
// The following settings are stored independently per mode:
//   - Motion Controls ON/OFF (gyro)
//   - Motion-Control Sensitivity (gyroSens: -5..+5)
//   - Right Stick Sensitivity (padSensitivity)
//   - Right Stick Up/Down (invertY: Normal / Invert)
//   - Right Stick Left/Right (invertX: Normal / Invert)
//
// Non-aim settings (mouse sensitivity, touch swipe look, HUD layout, video,
// audio, matchmaking defaults) remain global and shared across both modes.

export const AIM_PROFILE_KEYS = ['gyro', 'gyroSens', 'padSensitivity', 'invertY', 'invertX'];
export const AIM_PROFILES = ['tv', 'handheld'];

export const DEFAULT_AIM_PROFILES = Object.freeze({
  tv: Object.freeze({
    gyro: false,
    gyroSens: 0,
    padSensitivity: 0,
    invertY: false,
    invertX: false,
  }),
  handheld: Object.freeze({
    gyro: false,
    gyroSens: 0,
    padSensitivity: 0,
    invertY: false,
    invertX: false,
  }),
});

export function createDefaultAimProfiles() {
  return {
    tv: {
      gyro: false,
      gyroSens: 0,
      padSensitivity: 0,
      invertY: false,
      invertX: false,
    },
    handheld: {
      gyro: false,
      gyroSens: 0,
      padSensitivity: 0,
      invertY: false,
      invertX: false,
    },
  };
}

export function sanitizeAimProfile(profile, fallback = {}) {
  const result = {
    gyro: profile?.gyro != null ? Boolean(profile.gyro) : (fallback.gyro ?? false),
    gyroSens: Number.isFinite(Number(profile?.gyroSens)) ? Number(profile.gyroSens) : (fallback.gyroSens ?? 0),
    padSensitivity: Number.isFinite(Number(profile?.padSensitivity)) ? Number(profile.padSensitivity) : (fallback.padSensitivity ?? 0),
    invertY: profile?.invertY != null ? Boolean(profile.invertY) : (fallback.invertY ?? false),
    invertX: profile?.invertX != null ? Boolean(profile.invertX) : (fallback.invertX ?? false),
  };
  const gain = profile?.padLegacyGain ?? (profile?.padSensitivity === undefined ? fallback.padLegacyGain : undefined);
  if (Number.isFinite(gain) && ((gain >= .2 && gain < .5 && result.padSensitivity === -5) ||
      (gain > 2 && gain <= 3 && result.padSensitivity === 5))) result.padLegacyGain = gain;
  return result;
}

export function syncActiveAimValues(settings) {
  if (!settings || typeof settings !== 'object') return;
  const mode = settings.aimProfile === 'handheld' ? 'handheld' : 'tv';
  const active = settings.aimProfiles?.[mode];
  if (active) {
    settings.gyro = active.gyro;
    settings.gyroSens = active.gyroSens;
    settings.padSensitivity = active.padSensitivity;
    settings.padLegacyGain = active.padLegacyGain;
    settings.invertY = active.invertY;
    settings.invertX = active.invertX;
  }
}

export function migrateAimProfiles(settings, defaults = {}) {
  if (!settings || typeof settings !== 'object') return settings;

  const hasExistingProfiles = Boolean(settings.aimProfiles && typeof settings.aimProfiles === 'object');
  const existingProfiles = hasExistingProfiles ? settings.aimProfiles : null;

  // Deep-owned container for profiles so instances and DEFAULT_SETTINGS never share pointers
  settings.aimProfiles = {};

  const userFlat = {
    gyro: settings.gyro,
    gyroSens: settings.gyroSens,
    padSensitivity: settings.padSensitivity,
    padLegacyGain: settings.padLegacyGain,
    invertY: settings.invertY,
    invertX: settings.invertX,
  };

  const defaultProfiles = createDefaultAimProfiles();
  const baseForTv = sanitizeAimProfile(userFlat, defaultProfiles.tv);
  const baseForHh = sanitizeAimProfile(userFlat, defaultProfiles.handheld);

  if (existingProfiles) {
    settings.aimProfiles.tv = sanitizeAimProfile(existingProfiles.tv, baseForTv);
    settings.aimProfiles.handheld = sanitizeAimProfile(existingProfiles.handheld, baseForHh);
  } else {
    settings.aimProfiles.tv = sanitizeAimProfile(userFlat, defaultProfiles.tv);
    settings.aimProfiles.handheld = sanitizeAimProfile(userFlat, defaultProfiles.handheld);
  }

  // An explicit mode selector is required because browser form factors cannot
  // be reliably guessed as physical Switch console play modes.
  if (settings.aimProfile !== 'tv' && settings.aimProfile !== 'handheld') {
    settings.aimProfile = (defaults && defaults.aimProfile === 'handheld') ? 'handheld' : 'tv';
  }

  syncActiveAimValues(settings);
  return settings;
}

export function applyAimSettingsChange(settings, partial) {
  if (!settings || !partial || typeof partial !== 'object') return settings;
  if (!settings.aimProfiles) migrateAimProfiles(settings);

  // 1. Explicit profile selection or reset to defaults
  if (partial.aimProfiles === null) {
    const def = createDefaultAimProfiles();
    settings.aimProfiles = {
      tv: { ...def.tv },
      handheld: { ...def.handheld },
    };
    settings.aimProfile = 'tv';
  } else if (partial.aimProfile === 'tv' || partial.aimProfile === 'handheld') {
    settings.aimProfile = partial.aimProfile;
  }

  // 2. Direct per-profile updates if provided in partial.aimProfiles
  if (partial.aimProfiles && typeof partial.aimProfiles === 'object') {
    if (partial.aimProfiles.tv && typeof partial.aimProfiles.tv === 'object') {
      if ('padSensitivity' in partial.aimProfiles.tv) delete settings.aimProfiles.tv.padLegacyGain;
      Object.assign(settings.aimProfiles.tv, sanitizeAimProfile(partial.aimProfiles.tv, settings.aimProfiles.tv));
    }
    if (partial.aimProfiles.handheld && typeof partial.aimProfiles.handheld === 'object') {
      if ('padSensitivity' in partial.aimProfiles.handheld) delete settings.aimProfiles.handheld.padLegacyGain;
      Object.assign(settings.aimProfiles.handheld, sanitizeAimProfile(partial.aimProfiles.handheld, settings.aimProfiles.handheld));
    }
  }

  // 3. Flat aim keys in partial update the active profile
  const active = settings.aimProfiles[settings.aimProfile];
  for (const k of AIM_PROFILE_KEYS) {
    if (k in partial && !(partial.aimProfiles && partial.aimProfiles[settings.aimProfile] && k in partial.aimProfiles[settings.aimProfile])) {
      if (k === 'padSensitivity') delete active.padLegacyGain;
      active[k] = partial[k];
    }
  }

  // 4. Non-aim settings apply globally to settings
  for (const [k, v] of Object.entries(partial)) {
    if (k !== 'aimProfiles' && k !== 'padLegacyGain' && !AIM_PROFILE_KEYS.includes(k) && k !== 'aimProfile') {
      settings[k] = v;
    }
  }

  // 5. Keep active flat values synchronized for existing consumers
  syncActiveAimValues(settings);
  return settings;
}


const SETTINGS_KEY = 'inkwave.settings';
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

export function persistSettingsChange(getStorage, local, partial) {
  try {
    const storage = getStorage();
    const text = storage.getItem(SETTINGS_KEY);
    let stored;
    try { stored = JSON.parse(text); } catch { /* replace malformed settings as on startup */ }
    // Keep live settings in this tab; apply the explicit edit to the latest
    // durable settings instead of persisting this tab's whole stale object.
    const latest = record(stored) ? { ...local, ...stored, aimProfiles: stored.aimProfiles } : { ...local };
    if (record(stored) && stored.padSensitivityScale !== 's3') {
      // A legacy replacement can arrive after boot. Preserve its old gains
      // using the same conversion as startup before adding this settings edit.
      const gain = (value, fallback = 1) => Number.isFinite(value) ? Math.max(.2, Math.min(3, value)) : fallback;
      latest.padSensitivity = gain(stored.padSensitivity);
      migrateAimProfiles(latest);
      for (const mode of ['tv', 'handheld']) {
        const profile = latest.aimProfiles[mode];
        const value = gain(profile.padSensitivity, latest.padSensitivity);
        delete profile.padLegacyGain;
        if (value < .5 || value > 2) profile.padLegacyGain = value;
        profile.padSensitivity = legacyPadToS3(value);
      }
      latest.padSensitivityScale = 's3';
      syncActiveAimValues(latest);
    } else migrateAimProfiles(latest);

    let durable = partial;
    // Flat values are edits to the profile selected in the acting tab.
    // Keep an independently selected profile on disk unless this edit
    // explicitly selects one or resets the profiles.
    if (partial.aimProfiles !== null && !['tv', 'handheld'].includes(partial.aimProfile) && latest.aimProfile !== local.aimProfile) {
      const mode = local.aimProfile;
      const profile = { ...partial.aimProfiles?.[mode] };
      for (const key of AIM_PROFILE_KEYS) if (Object.hasOwn(partial, key)) {
        if (durable === partial) durable = { ...partial };
        if (!Object.hasOwn(profile, key)) profile[key] = partial[key];
        delete durable[key];
      }
      if (durable !== partial) durable.aimProfiles = { ...partial.aimProfiles, [mode]: profile };
    }
    applyAimSettingsChange(latest, durable);
    storage.setItem(SETTINGS_KEY, JSON.stringify(latest));
    return true;
  } catch { return false; }
}
