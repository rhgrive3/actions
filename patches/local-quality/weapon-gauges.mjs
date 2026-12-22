// Weapon screen gauges. Splatoon 3 shows three gauges per weapon, and which three depends on the
// weapon class (a shooter lists range / damage / fire rate, a roller range / ink speed / handling).
// Values: WeaponInfoMain.UIParam, Ver.11.3.0 (Leanny/splat3, data/mush/1130), 0-100. The sub/special
// variants (-01 / -02) carry the same three values as their base weapon in that table.
// Display only: matchmaking, bots and combat keep reading their own numbers.
import { isJa } from '../../src/i18n.js';

const NAMES = {
  range: ['Range', '射程'], power: ['Damage', '攻撃力'], blaze: ['Fire rate', '連射力'],
  explosion: ['Impact', '爆発力'], charge: ['Charge speed', 'チャージ速度'], mobility: ['Mobility', '機動性'],
  paintSpeed: ['Ink speed', '塗り進み速度'], weight: ['Handling', '軽さ'], defence: ['Durability', '耐久力'],
};
const CLASS_GAUGES = {
  shooter: ['range', 'power', 'blaze'],
  blaster: ['range', 'explosion', 'blaze'],
  roller: ['range', 'paintSpeed', 'weight'],
  brush: ['range', 'paintSpeed', 'weight'],
  charger: ['range', 'charge', 'mobility'],
  slosher: ['range', 'power', 'weight'],
  spinner: ['range', 'charge', 'mobility'],
  maneuver: ['range', 'power', 'mobility'],
  shelter: ['range', 'power', 'defence'],
  stringer: ['range', 'charge', 'mobility'],
  saber: ['range', 'power', 'weight'],
};
const VALUES = {
  shooter: ['shooter', 52, 47, 60],
  's3-shooter-short': ['shooter', 12, 52, 75],
  's3-shooter-first': ['shooter', 36, 22, 75],
  's3-shooter-precision': ['shooter', 43, 22, 75],
  's3-shooter-blaze': ['shooter', 36, 10, 90],
  's3-shooter-gravity': ['shooter', 55, 75, 25],
  's3-shooter-quickmiddle': ['shooter', 50, 29, 75],
  's3-shooter-expert': ['shooter', 70, 64, 30],
  's3-shooter-heavy': ['shooter', 74, 80, 10],
  's3-shooter-long': ['shooter', 82, 35, 30],
  's3-shooter-quicklong': ['shooter', 68, 10, 60],
  's3-shooter-triplequick': ['shooter', 63, 30, 65],
  's3-shooter-triplemiddle': ['shooter', 70, 64, 30],
  's3-shooter-flash': ['shooter', 77, 52, 30],
  blaster: ['blaster', 27, 70, 20],
  's3-blaster-short': ['blaster', 19, 70, 30],
  's3-blaster-long': ['blaster', 56, 70, 10],
  's3-blaster-lightshort': ['blaster', 21, 25, 65],
  's3-blaster-light': ['blaster', 62, 35, 40],
  's3-blaster-lightlong': ['blaster', 72, 35, 30],
  's3-blaster-precision': ['blaster', 45, 70, 15],
  roller: ['roller', 48, 45, 55],
  's3-roller-compact': ['roller', 20, 68, 65],
  's3-roller-heavy': ['roller', 76, 25, 20],
  's3-roller-hunter': ['roller', 58, 45, 45],
  's3-roller-wide': ['roller', 56, 54, 60],
  's3-brush-mini': ['brush', 5, 100, 100],
  's3-brush-normal': ['brush', 23, 80, 85],
  's3-brush-heavy': ['brush', 33, 85, 60],
  charger: ['charger', 88, 50, 40],
  's3-charger-quick': ['charger', 75, 70, 60],
  's3-charger-normalscope': ['charger', 91, 50, 30],
  's3-charger-long': ['charger', 96, 20, 15],
  's3-charger-longscope': ['charger', 100, 20, 5],
  's3-charger-light': ['charger', 78, 90, 80],
  's3-charger-keeper': ['charger', 78, 41, 70],
  's3-charger-pencil': ['charger', 91, 43, 80],
  slosher: ['slosher', 58, 85, 50],
  's3-slosher-diffusion': ['slosher', 31, 75, 70],
  's3-slosher-launcher': ['slosher', 60, 90, 40],
  's3-slosher-bathtub': ['slosher', 85, 35, 50],
  's3-slosher-washtub': ['slosher', 77, 65, 20],
  's3-slosher-double': ['slosher', 60, 55, 35],
  splatling: ['spinner', 78, 40, 55],
  's3-spinner-quick': ['spinner', 62, 84, 90],
  's3-spinner-hyper': ['spinner', 85, 10, 20],
  's3-spinner-downpour': ['spinner', 84, 18, 60],
  's3-spinner-serein': ['spinner', 74, 37, 70],
  's3-spinner-hypershort': ['spinner', 70, 14, 90],
  dualies: ['maneuver', 50, 29, 60],
  's3-maneuver-short': ['maneuver', 25, 47, 80],
  's3-maneuver-gallon': ['maneuver', 66, 76, 35],
  's3-maneuver-dual': ['maneuver', 70, 22, 70],
  's3-maneuver-stepper': ['maneuver', 58, 22, 90],
  's3-maneuver-long': ['maneuver', 78, 20, 25],
  's3-shelter-normal': ['shelter', 43, 65, 60],
  's3-shelter-wide': ['shelter', 62, 85, 85],
  's3-shelter-compact': ['shelter', 50, 30, 25],
  's3-shelter-focus': ['shelter', 56, 75, 19],
  's3-stringer-normal': ['stringer', 88, 40, 40],
  's3-stringer-short': ['stringer', 60, 77, 60],
  's3-stringer-explosion': ['stringer', 83, 33, 30],
  's3-saber-normal': ['saber', 75, 43, 60],
  's3-saber-lite': ['saber', 58, 29, 75],
  's3-saber-heavy': ['saber', 63, 57, 45],
  charger_scope: ['charger', 91, 50, 30],
};

/** The weapon's three gauges as [{ key, label, value }] (value 0-1), or [] for an unlisted weapon. */
export function weaponGauges(id) {
  const row = VALUES[id] || VALUES[String(id).replace(/-0\d$/, '')];
  if (!row) return [];
  return CLASS_GAUGES[row[0]].map((key, i) => ({ key, label: NAMES[key][isJa ? 1 : 0], value: row[i + 1] / 100 }));
}
