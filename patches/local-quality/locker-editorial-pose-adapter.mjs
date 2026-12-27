const DANCE = 'locker_display';

// Styling only: a grounded, asymmetrical magazine-cover stance, not a match
// idle. The lower carry keeps the player's actual weapon below the silhouette.
export function adaptLockerEditorialPose(rel, code) {
  if (rel !== 'src/game/character.js' && rel !== 'src/game/showcase.js') return code;
  const patch = (before, after) => {
    if (code.split(before).length !== 2) throw new Error('Locker display pose anchor: ' + before);
    code = code.replace(before, after);
  };
  if (rel === 'src/game/character.js') {
    patch("    } else if (name === 'locker_idle') {",
      `    } else if (name === '${DANCE}') {
      this._dLockerDisplay(D, t);
    } else if (name === 'locker_idle') {`);
    patch(" || this.dance === 'locker_idle' || this.dance === 'lobby_pose');",
      ` || this.dance === 'locker_idle' || this.dance === 'lobby_pose' || this.dance === '${DANCE}');`);
    patch('  // Loadout / lobby: confident weapon-presenting stance', `  // The right-side locker preview only. Keep both shoe soles at the same
  // height; redistribute weight through the pelvis, not by rolling a foot.
  _dLockerDisplay(D, t) {
    const H = this.hold, slow = Math.sin(t * .96);
    setE(D, FOOTL, .137, ANKLE_H, .048);
    setE(D, FOOTR, -.123, ANKLE_H, -.045);
    D[FOOTLR + 1] = .24; D[FOOTRR + 1] = -.17;
    D[HIPS_P] = .034 + .007 * slow; D[HIPS_P + 1] = -.035;
    D[HIPS + 1] = .12; D[HIPS + 2] = -.087;
    D[SPINE + 1] = -.16; D[SPINE + 2] = .049;
    D[CHEST] = -.044; D[CHEST + 1] = -.08; D[CHEST + 2] = .073 + .012 * slow;
    D[CLAVL + 2] = -.028; D[CLAVR + 2] = .016;
    D[NECK + 1] = .048; D[HEAD] = -.027;
    D[HEAD + 1] = .24; D[HEAD + 2] = -.083 + .015 * slow;
    D[MCURVE] = .87; D[MTILT] = .105; D[BROW] = -.10;
    D[EYE] = .99; D[LOOKY] = .025; D[EARS] = .26;
    setAnc(D, H.carry);
    setE(D, POLER, ...H.poleR); setE(D, POLEL, ...H.poleL);
    if (this.dual) {
      // A real anchor for both pistols (the generic lobby dance only poses one).
      setE(D, ANL, -D[ANC] + .022, D[ANC + 1] + .025, D[ANC + 2]);
      setE(D, ANLR, D[ANCR] - .13, -D[ANCR + 1], -D[ANCR + 2]);
      D[IKL] = 1;
    } else if (H.twoCarry || H.lobbyTwo) {
      // Long/heavy weapons use their real foregrip, not a detached free hand.
      D[IKL] = 1;
    } else {
      D[LTW] = 1; setE(D, LTGT, .206, .755, .011);
      setE(D, POLEL, 1, -.070, -.24);
      D[UARML + 2] = .72; D[FARML] = -1.2; D[HANDL + 2] = .27;
      D[HANDPL] = .83;
    }
  }

  // Loadout / lobby: confident weapon-presenting stance`);
    return code;
  }
  code = "import { LANG as lockerLanguage } from '../i18n.js';\n" + code;
  patch('  _updateLoadout(dt) {', `  _pedestalIdleDance() { return this.mode === 'locker' ? '${DANCE}' : 'lobby_pose'; }

  _updateLoadout(dt) {`);
  patch("      c.setLod?.(lockerPreview ? 'hero' : null);", `      c.setLod?.(lockerPreview ? 'hero' : null);
      if (this.phase === 'pose' && (c.dance === '${DANCE}' || !this.look && this.danceBack < 0))
        c.setDance(this._pedestalIdleDance());`);
  patch("          } else c.setDance('lobby_pose');", "          } else c.setDance(this._pedestalIdleDance());");
  patch("        c.trigger('land', 6); c.setDance('lobby_pose');", "        c.trigger('land', 6); c.setDance(this._pedestalIdleDance());");
  patch('            c = this._swapChar(L.style);', '            c = this._swapChar(L.style, this._pedestalIdleDance());');
  patch("this.danceBack = -1; c.setDance('lobby_pose'); }", "this.danceBack = -1; c.setDance(this._pedestalIdleDance()); }");
  patch('    c.root.rotation.y = -0.45 + yawStage + twirl;', "    c.root.rotation.y = (this.mode === 'locker' ? -.30 : -.45) + yawStage + twirl;");

  // Construct the replacement offstage with exactly the same weapon, palette
  // and hero LOD as the existing swap. Only the Locker waits for a model pack.
  patch("  _swapChar(style, dance = 'lobby_pose') {", "  _newPedestalChar(style) {");
  patch("    const old = this.chars[0];\n    const c = new this.CharacterClass({ color: this.color.clone(),",
    "    const c = new this.CharacterClass({ color: this.color.clone(),");
  patch('    c._a = old ? old._a : this._anim();', `    return c;
  }

  _swapChar(style, dance = 'lobby_pose') {
    const old = this.chars[0];
    const c = this.look?.prepared || this._newPedestalChar(style);
    if (this.look) this.look.prepared = null;
    c._a = old ? old._a : this._anim();`);

  patch('    // still before the swap point of the running change', `    if (this.mode === 'locker') {
      this._cancelLockerChange();
      if (!sameStyle(look, this.style)) this.lookNext = { style: look, cause, kind };
      return;
    }
    // still before the swap point of the running change`);
  patch('  _startLook(style, cause, kind) {', `  _cancelLockerChange() {
    this.lookNext?.prepared?.dispose?.();
    this.lookNext = null;
    if (this.look?.prepared) {
      this.look.prepared.dispose?.();
      this.look = null;
      if (this.phase === 'dip') {
        this.phase = 'pose';
        this.chars[0]._a.form = 'kid';
      }
    }
  }

  _advanceLockerChange(next) {
    if (!next.prepared) {
      const c = next.prepared = this._newPedestalChar(next.style);
      if (c._localOctolingHeadReady) {
        next.loading = true;
        // A late response can only update its own request. A missing explicit
        // look must not replace the last complete preview with a stand-in.
        const settled = mounted => { next.loading = false; next.failed = !mounted && !!next.style.referenceHair; };
        c._localOctolingHeadReady.then(settled, () => settled(null));
      } else if (next.style.referenceHair) next.failed = true;
    }
    if (next.failed) {
      this._cancelLockerChange();
      G.game?.menus?.toast?.(lockerLanguage === 'en' ? 'Could not load this preview.' : 'プレビューを読み込めませんでした。', { kind: 'error', tag: 'locker-preview' });
      return;
    }
    if (next.loading || this.look || this.phase !== 'pose') return;
    this.lookNext = null;
    this._startLook(next.style, next.cause, next.kind);
    this.look.prepared = next.prepared;
  }

  _startLook(style, cause, kind) {`);
  patch('    // character choreography', `    if (this.mode === 'locker' && this.lookNext) this._advanceLockerChange(this.lookNext);
    // character choreography`);
  patch('      if (!this.look && this.lookNext) {', "      if (this.mode !== 'locker' && !this.look && this.lookNext) {");
  patch('    const onStage = PEDESTAL.has(this.mode) && this.chars.length;', `    if (this.mode === 'locker' && mode !== 'locker' && (this.lookNext || this.look?.prepared)) this._cancelLockerChange();
    const onStage = PEDESTAL.has(this.mode) && this.chars.length;`);
  patch('  hide() {\n    if (!this.mode) return;', `  hide() {
    if (!this.mode) return;
    if (this.mode === 'locker' && (this.lookNext || this.look?.prepared)) this._cancelLockerChange();`);
  patch('    for (const c of this.chars) { this.scene.remove(c.root); c.dispose?.(); }', `    if (this.lookNext?.prepared || this.look?.prepared) this._cancelLockerChange();
    for (const c of this.chars) { this.scene.remove(c.root); c.dispose?.(); }`);
  return code;
}
