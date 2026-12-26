// Only settings read by the simulation's aim controls. The page keeps its
// regular preferences object and static INIT; the Worker observes changed
// primitives with the input sample that first uses them.
const KEYS = [
  'sensitivity', 'aimAssist', 'aimAssistMouse', 'padSensitivity', 'padLegacyGain',
  'invertX', 'invertY', 'padInvertX', 'gyro', 'gyroSens', 'gyroInvertX', 'gyroInvertY',
];
const primitive = v => v == null || typeof v === 'boolean' || Number.isFinite(v);

export function createWorkerAimSettingsDelta() {
  const last = {};
  return settings => {
    let diff;
    for (const key of KEYS) {
      const raw = settings?.[key];
      const value = primitive(raw) ? raw : undefined;
      if (Object.is(last[key], value)) continue;
      last[key] = value;
      (diff ??= {})[key] = value;
    }
    return diff;
  };
}

export function applyWorkerAimSettingsDelta(settings, diff) {
  if (!diff) return;
  for (const key of KEYS) {
    if (Object.hasOwn(diff, key) && primitive(diff[key])) settings[key] = diff[key];
  }
}
