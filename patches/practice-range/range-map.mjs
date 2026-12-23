// The Practice Range stage entry. Deliberately NOT part of config MAPS: the offline stage picker, the online lobby,
// boss fallbacks, OFFLINE_MAPS and every other list built from MAPS never see it, so it cannot leak into a Turf War,
// a Boss Battle or an online room. Only startMatch({ mapId: 'range' }) (the PLAY → PRACTICE RANGE card, ?range) reaches it.
import { isJa } from '../../src/i18n.js';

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

export const RANGE_ID = 'range';
export const RANGE_MAP = Object.freeze({
  id: RANGE_ID,
  name: isJa ? '試し撃ちラボ' : 'Practice Range',
  blurb: isJa ? 'ブキ・ヒト移動・イカ移動・ボム・スペシャルをためせる練習施設。'
    : 'The ZEVANT test lab: measure range, damage, paint, movement, bombs and specials.',
  theme: RANGE_THEME,
  // one fixed reference light: before/after screenshots must be comparable (dusk is not offered on the range)
  times: { day: RANGE_THEME, dusk: RANGE_THEME },
  practice: true, noBots: true, noBoss: true,
});

export const isRangeMap = (map) => !!map && map.id === RANGE_ID;
export const rangeMapFor = (id) => (id === RANGE_ID ? RANGE_MAP : null);
