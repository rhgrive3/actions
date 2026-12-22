// Build-time connections of the Turf War judgement scene (judge-stage.mjs).
// The time line, the sounds, the winner authority and the cancellation of HUD.judge() stay as they are.
export function adaptJudgeStage(rel, code, replaceOnce) {
  const patch = (before, after, label) => { code = replaceOnce(code, before, after, 'judge stage: ' + label); };
  if (rel === 'src/main.js') {
    code = "import { installJudgeStage } from '../patches/local-quality/judge-stage.mjs';\n" + code;
    patch('    // map diorama pins/finish live inside the HUD layer', '    installJudgeStage(this.hud, CameraRig?.prototype);\n    // map diorama pins/finish live inside the HUD layer', 'install');
    patch('const f = G.scene?.fog, k = this.rig.mapK;', "const f = G.scene?.fog, lens = this.match?.state === 'judge' ? this.rig.judgeLens : null, k = lens ? 1 : this.rig.mapK;", 'fog while judging');
    patch('f.near = this._fog0.near + 190 * e; f.far = this._fog0.far + 600 * e;',
      'f.near = this._fog0.near + (lens?.clear || 190) * e; f.far = this._fog0.far + (lens?.clear * 3 || 600) * e;', 'no fog between the camera and the stage');
    patch("        this.hud?.banner('timesup');", "        this.hud?.banner('timesup'); this.hud?._prepareJudge?.();", 'decode the pictures at time up');
  }
  if (rel === 'src/game/cameraRig.js') {
    patch('  _overview(dt) {\n', '  _overview(dt) {\n    if (this.judgeView?.(dt)) return;\n', 'camera');
    patch('    if (cam.fov !== fov || cam.near !== near) {',
      "    if (this.judgeLens) { if (this.mode === 'overview') { fov = this.judgeLens.fov; near = this.judgeLens.near; } else this.judgeLens = null; }\n    if (cam.fov !== fov || cam.near !== near) {", 'lens');
  }
  if (rel === 'src/ui/hud.js') {
    patch("      colorVars(el, 'ja', ca); colorVars(el, 'jb', cb);",
      "      const stage = this._judgeStage?.({ el, winner, percents: [pa, pb], localTeam, refs: [refJudd, refLil], sides: [...el.querySelectorAll('.iw-jd__side')] });\n      colorVars(el, 'ja', ca); colorVars(el, 'jb', cb);", 'scene');
    patch('          setBars(R.a, R.b);\n', '          setBars(R.a, R.b); stage?.gauge(R.a, R.b);\n', 'tank while judging');
    patch('        setBars(lerp(revealFrom.a, shareA, e), lerp(revealFrom.b, shareB, e));',
      '        setBars(lerp(revealFrom.a, shareA, e), lerp(revealFrom.b, shareB, e));\n        stage?.gauge(lerp(revealFrom.a, stage.goal[0], e), lerp(revealFrom.b, stage.goal[1], Math.min(1, e)));', 'tank result');
  }
  if (rel === 'src/world/paint.js') {
    // #1092: the scene shows the real floor, so ink that lands after the coverage was taken must not appear on it.
    patch('  splat(center, radius, team, opts = {}) {\n', '  splat(center, radius, team, opts = {}) {\n    if (this.s3Sealed && this.s3Sealed === G.match) return 0;\n', 'floor of the deadline');
    // After the #190 error reset, which stays the first statement of clear().
    const clear = '  clear() {\n    this._paintRenderError = null;\n    const r = this.renderer;\n    const prev = r.getRenderTarget();\n';
    patch(clear, clear + '    this.s3Sealed = null;\n', 'a new floor');
  }
  return code;
}
