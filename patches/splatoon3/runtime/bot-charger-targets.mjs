// Shared Bot-only target cohort and measured full-charge reach (meters).
export const TARGET_CHARGER_7_IDS = Object.freeze(new Set([
  'charger',
  'charger_scope',
  's3-charger-normalscope',
  's3-charger-long',
  's3-charger-longscope',
  's3-charger-pencil',
  's3-charger-light',
]));

export const REAL_CHARGER_REACH = Object.freeze({
  charger: 24.04,
  charger_scope: 27.0,
  's3-charger-normalscope': 26.04,
  's3-charger-long': 29.05,
  's3-charger-longscope': 31.05,
  's3-charger-pencil': 26.04,
  's3-charger-light': 19.56,
});
