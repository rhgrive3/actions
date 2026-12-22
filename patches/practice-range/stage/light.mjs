// Practice Range light: the hall is lit from above through its roof lights, not by the low afternoon sun of the outdoor
// stages. It is the 'day' theme with the key light almost overhead (short, tidy shadows that do not hide floor marks),
// a stronger neutral fill and a cooler grade. Only a match on the range selects it (range-map.mjs `times`).
export const RANGE_THEME = 'range-hall';

export function rangeTheme(day) {
  return {
    ...day,
    sunAz: 236, sunEl: 74,
    sunColor: '#fff6ea', sunIntensity: 2.7,
    hemiSky: '#dbe6f5', hemiGround: '#c9c6c0', hemiGroundK: 1.5, hemiIntensity: 0.8, envK: 0.5,
    grade: { ...day.grade, uExposure: 0.95, uSat: 1.12, uContrast: 1.07, uVignette: 0.16 },
  };
}

// themes = Environment.THEMES (src/world/environment.js). Idempotent; other themes are never touched.
export function registerRangeTheme(themes) {
  if (themes && themes.day && !themes[RANGE_THEME]) themes[RANGE_THEME] = rangeTheme(themes.day);
  return !!themes?.[RANGE_THEME];
}
