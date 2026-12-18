import { adaptBotDecision2125 } from './bot-decision-2125-adapter.mjs';
// Compose the #2125 BotBrain decision fixes and integrated #2099 changes on the unchanged upstream file.
// Each exact-context edit fails closed if the upstream source drifts.
export function adaptIntegratedBotSource(rel, code) {
  if (rel !== 'src/game/bots.js') return code;
  code = adaptBotDecision2125(rel, code);
  const edits = [
  [
    "  return family; // Do not fold Stringer/Splatana into Charger: both release on Fire-up.\n};\n\nconst botReadyPress = a => a.weaponRunner.cooldown <= 1e-6 && !a.weaponRunner.catalogState?.pending && !a._prevIntent?.fire;\n\nexport class BotBrain {",
    "  return family; // Do not fold Stringer/Splatana into Charger: both release on Fire-up.\n};\n\nimport { TARGET_CHARGER_7_IDS } from '../../patches/splatoon3/runtime/bot-charger-targets.mjs';\n\nconst botReadyPress = a => a.weaponRunner.cooldown <= 1e-6 && !a.weaponRunner.catalogState?.pending && !a._prevIntent?.fire;\n\nexport class BotBrain {"
  ],
  [
    "    this.path = null; this.pi = 0; this.goal = -1; this.repath = 0; this.goalTimer = 0;\n    this.target = null; this.seeTimer = 0; this.react = 0; this.lostTimer = 0;",
    "    this.path = null; this.pi = 0; this.goal = -1; this.repath = 0; this.goalTimer = 0;\n    this._chargerDropGroundY = NaN;\n    this.target = null; this.seeTimer = 0; this.react = 0; this.lostTimer = 0;"
  ],
  [
    "    if (tgt && !tgt.alive) { this.target = null; }",
    "    if (tgt && !tgt.alive && !this._targetHidden()) { this.target = null; }"
  ],
  [
    "      const cp = Math.cos(this.aimPitch);\n      const d = fighting && this.target ? aimDist : this.mode === 'refill' ? 1.6 : 6;\n      a.aimPoint.set(a.pos.x + Math.sin(this.aimYaw) * cp * d, a.pos.y + 1.1 + Math.sin(this.aimPitch) * d, a.pos.z + Math.cos(this.aimYaw) * cp * d);\n      if (!fighting) { const gy = a.pos.y; if (a.aimPoint.y < gy) a.aimPoint.y = gy; }\n    }\n\n    // ---------------- smooth the move command: heading slews (no twitch at waypoint switches / strafe flips)",
    "      const cp = Math.cos(this.aimPitch);\n      const d = fighting && this.target ? aimDist : this.mode === 'refill' ? 1.6 : 6;\n      a.aimPoint.set(a.pos.x + Math.sin(this.aimYaw) * cp * d, a.pos.y + 1.1 + Math.sin(this.aimPitch) * d, a.pos.z + Math.cos(this.aimYaw) * cp * d);\n      if (!fighting) {\n        const gy = a.pos.y;\n        const dropY = this._chargerDropGroundY;\n        const minY = (this.mode === 'paint' && !this._footPaint && TARGET_CHARGER_7_IDS.has(w?.id) && Number.isFinite(dropY) && dropY < gy - 0.5)\n          ? Math.max(gy - 2.4, dropY)\n          : gy;\n        if (a.aimPoint.y < minY) a.aimPoint.y = minY;\n        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }\n\n    // ---------------- smooth the move command: heading slews (no twitch at waypoint switches / strafe flips)"
  ],
  [
    "\n  // Low on health mid-duel: head for own ink away from the threat (swim = heal + hard to spot), then come back.\n  _pickRetreat() {\n    const a = this.a, t = this.target;\n    let bestP = null, bs = -Infinity, threatBaseDistance;\n    let threatDistanceReady = false;\n    for (let i = 0; i < 16; i++) {",
    "\n  // Low on health mid-duel: head for own ink away from the threat (swim = heal + hard to spot), then come back.\n  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();\n    let bestP = null, bs = -Infinity, threatBaseDistance;\n    let threatDistanceReady = false;\n    for (let i = 0; i < 16; i++) {"
  ],
  [
    "  }\n\n  // The target is out of sight (not seen by the latest perception tick) and a sighting position is on record.\n  _targetHidden() { return !!this.target && this.hasLastSeen && this.seeTimer <= 1 + 1e-9; }\n  // The target as the Bot knows it: the live actor while it is in sight, else a stand-in at the last seen spot.\n  _trackedTarget() {\n    const t = this.target;\n    if (!t || !this._targetHidden()) return t;\n    const g = this._lastSeenGhost || (this._lastSeenGhost = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), smoothY: 0, form: 'human', grounded: true });\n    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = t.form === 'squid' ? 'human' : t.form;\n    return g;\n  }\n",
    "  }\n\n  // The target is out of sight (not seen by the latest perception tick) and a sighting position is on record.\n  // INVARIANT (m3-r7 F4): in soldier mode a non-null target ALWAYS has a sighting on\n  // record. _perceive() is the only soldier-mode place that assigns a target, and\n  // _perceive() records lastSeenPos and form from the LOS-confirmed winner\n  // on acquisition (seeTimer = 1.2). Any new code that assigns\n  // this.target must uphold this, or _trackedTarget() silently returns the live actor\n  // for an unseen enemy and every \"legal\" ghost read becomes a live-state leak.\n  // Exception: _bossTick (Boss Battle mode) assigns this.target = T (boss\n  // crab/shape) and aims via T directly inside that method, never through the\n  // _trackedTarget() ghost; the invariant above covers the soldier path only.\n  // Production BotBrain ALWAYS provides _trackedTarget() and a numeric seeTimer, so the\n  // `typeof brain._trackedTarget === 'function'` / `seeTimer === undefined` fallbacks in\n  // weapon adapters (roller/slosher/weak-combat/stringer/ranked) exist only for\n  // unit-test mock brains and are unreachable in production (m3-r8 H-4).\n  _targetHidden() { return !!this.target && this.hasLastSeen && this.seeTimer <= 1 + 1e-9; }\n  // The target as the Bot knows it: the live actor while it is in sight, else a stand-in at the last seen spot.\n  _trackedTarget() {\n    const t = this.target;\n    if (!t || !this._targetHidden()) return t;\n    const g = this._lastSeenGhost || (this._lastSeenGhost = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), smoothY: 0, form: 'human', grounded: true });\n    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;\n  }\n"
  ],
  [
    "    const _wid = a.weapon?.id;\n    if (_wid && baseAw > 0 && baseAw < Infinity) {\n      let _wAw = 0;\n      if (_wid === 's3-charger-longscope') _wAw = 35;\n      else if (_wid === 's3-charger-normalscope') _wAw = 30.5;\n      else if (_wid === 's3-charger-pencil') _wAw = 29.5;\n      else if (_wid === 'charger' || _wid === 's3-spinner-hyper') _wAw = 28.5;",
    "    const _wid = a.weapon?.id;\n    if (_wid && baseAw > 0 && baseAw < Infinity) {\n      let _wAw = 0;\n      if (_wid === 's3-charger-longscope') _wAw = 32.5;\n      else if (_wid === 's3-charger-long') _wAw = 30.4;\n      else if (_wid === 's3-charger-normalscope') _wAw = 30.5;\n      else if (_wid === 's3-charger-pencil') _wAw = 29.5;\n      else if (_wid === 'charger' || _wid === 's3-spinner-hyper') _wAw = 28.5;"
  ],
  [
    "      this.seeTimer -= 0.2;\n      if (this.target) {\n        this.lostTimer += 0.2;\n        if (this.lostTimer > 2.5 || this.target.pos.distanceTo(a.pos) > aw + 6) this.target = null;\n      }\n    }\n    this.react -= 0.2;",
    "      this.seeTimer -= 0.2;\n      if (this.target) {\n        this.lostTimer += 0.2;\n        const lastSeenFar = this.hasLastSeen && this.lastSeenPos.distanceTo(a.pos) > aw + 6;\n        if (this.lostTimer > 2.5 || lastSeenFar) this.target = null;\n      }\n    }\n    this.react -= 0.2;"
  ]
];
  for (let i = 0; i < edits.length; i++) {
    const [before, after] = edits[i];
    const first = code.indexOf(before);
    if (first < 0 || code.indexOf(before, first + before.length) >= 0) {
      throw new Error('INKWAVE integrated BotBrain patch conflict at hunk ' + (i + 1));
    }
    code = code.slice(0, first) + after + code.slice(first + before.length);
  }
  return code;
}
