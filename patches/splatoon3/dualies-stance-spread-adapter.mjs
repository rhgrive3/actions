// The two normal shot rays use the 2026-11-09 calibration (~35 px at
// 720p in the lane). Arm IK is independent: dualies-motion.mjs moves the
// visible grips forward and inward and preserves the gameplay sockets.
// getAimMuzzle still needs the original aim anchor during the initial raise.
export const DUALIES_AIM_ANCHOR_X = -0.345;
export const DUALIES_AIM_ANCHOR_Z = 0.2;

export function adaptDualiesStanceSpread(rel, code, replaceOnce) {
  if (rel === 'src/game/character.js') {
    code = replaceOnce(code, 'const STANCE_LOCK = [0.165, 0.035, 0.42, -0.165, -0.035, -0.42];',
      'const STANCE_LOCK = [0.17, 0.21, 0.21, -0.155, -0.085, -0.54];',
      'post-slide lead foot ahead of the braced rear foot');
    return replaceOnce(code,
      '  aim: { p: [-0.055, -0.07, 0.27], r: [0, 0.03, 0] }, twoAim: 0,',
      `  aim: { p: [${DUALIES_AIM_ANCHOR_X}, -0.07, ${DUALIES_AIM_ANCHOR_Z}], r: [0, 0.03, 0] }, twoAim: 0,
  gripAim: [-0.155, -0.045, 0.27], gripLock: [-0.115, -0.05, 0.31],`,
      'Dualies independent grip and guide anchors');
  }
  if (rel === 'src/game/motion/source-controller.js') {
    // The generic WaitShoot_Nrml legs otherwise replace the held crouch
    // as soon as the short dodge animation timer expires.
    // On the way out it blends from the drawn low stance: without rearming its
    // activation pose, walking off stood the body up .3 units in one frame.
    return replaceOnce(code, 'if(this.time<this.dodgeUntil||this.time<this.specialUntil){',
      'if(c.s3DualiesPlanted){this.activationTime=0;this.activationPose=null;}\n  if(c.s3DualiesPlanted||this.time<this.dodgeUntil||this.time<this.specialUntil){',
      'retain dualies planted legs throughout turret fire');
  }
  if (rel === 'src/game/weapons.js') {
    // Both legacy and catalogue Dualies need the same post-pose connection.
    // Queue only a real socket. Blocked muzzles retain their safe origin.
    const start = code.indexOf('  _fireRound('), end = code.indexOf('\n  fireDualies(', start);
    if (start < 0 || end <= start) throw Error('Dualies round method missing');
    const block = replaceOnce(code.slice(start, end), '    this._push(p);\n    if (a.isLocal || a._nearCamera()) {',
      `    this._push(p);
    const birth = w.kind === 'dualies' && hand != null && a[POSE_BIRTH_TAG];
    if (birth) {
      birth.begin(a, hand, m);
      birth.attach(p, m);
    }
    const wantFx = a.isLocal || a._nearCamera(), muzzleKind = w.kind === 'dualies' ? 'shooter-rod' : 'shooter';
    const deferFlash = birth && birth.commit(a, m, dir, a.color, muzzleKind, wantFx);
    if (wantFx) {`,
      'join dualies shot to displayed pistol');
    return "import { POSE_BIRTH_TAG } from '../../patches/splatoon3/runtime/catalog-pose-birth.mjs';\n" +
      code.slice(0, start) + replaceOnce(block, "G.fx?.muzzle(m, dir, a.color, 'shooter');",
        "if (!deferFlash) G.fx?.muzzle(m, dir, a.color, muzzleKind);", 'dualies single muzzle flash') + code.slice(end);
  }
  return code;
}
