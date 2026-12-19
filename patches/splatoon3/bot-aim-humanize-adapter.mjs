// Normal-difficulty Bot aim humanizing (runtime/bot-aim-humanize.mjs). Applied last, so every
// anchor is the final composed text of bots.js / config.js.
const IMPORT = "import { botAimLeadOffset, botAimBeforePerceive, botAimAfterPerceive } from '../../patches/splatoon3/runtime/bot-aim-humanize.mjs';\n";
export const NORMAL_AIM_HUMANIZE = { leadLag: 0.3, trackLag: 0.15, reacquire: 0.6 };

export function adaptBotAimHumanize(rel, code, replaceOnce) {
  if (rel === 'src/config.js') {
    return replaceOnce(code,
      "  normal: { id: 'normal', name: 'Fresh',  reaction: 0.32, aimError: 0.06, fireDiscipline: 0.8,  awareness: 21, aimOmega: 13, aimTurn: 10 },",
      "  normal: { id: 'normal', name: 'Fresh',  reaction: 0.32, aimError: 0.06, fireDiscipline: 0.8,  awareness: 21, aimOmega: 13, aimTurn: 10," +
      ` leadLag: ${NORMAL_AIM_HUMANIZE.leadLag}, trackLag: ${NORMAL_AIM_HUMANIZE.trackLag}, reacquire: ${NORMAL_AIM_HUMANIZE.reacquire} },`,
      'Normal Bot aim humanizing values');
  }
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot aim humanize: repeated bots.js transform');
  code = replaceOnce(code, '      this._perceive();\n',
    '      botAimBeforePerceive(this);\n      this._perceive();\n      botAimAfterPerceive(this);\n', 'bot re-peek reaction');
  code = replaceOnce(code,
    "      _v.set(t.pos.x + t.vel.x * lead, t.pos.y + (t.smoothY || 0) + (t.form === 'squid' ? 0.3 : 0.85), t.pos.z + t.vel.z * lead);\n      botBlasterAimPoint(",
    "      const _aimO = botAimLeadOffset(this, t, dt, lead);\n      _v.set(t.pos.x + _aimO.x, t.pos.y + (t.smoothY || 0) + (t.form === 'squid' ? 0.3 : 0.85), t.pos.z + _aimO.z);\n      botBlasterAimPoint(",
    'bot lead with perceived velocity');
  return IMPORT + code;
}
