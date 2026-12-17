// Build-time tablet/iPad heavy-frame touch responsiveness fixes for src/core/mobile.js.
// 1. Capture pointers on the concrete pointer-events:auto target inside root rather than
//    forcing capture onto the pointer-events:none #iw-mobile-controls container (avoids
//    WebKit/iPadOS capture loss during multi-touch and heavy frames).
// 2. Fall back to e.target.closest('.iwm-b[data-c]') without forced reflow when cached
//    _hitBoxes are momentarily stale during a heavy frame or pending relayout rAF.
// 3. Sync root is-active before hit-testing when _down transitions lastDevice to 'touch'
//    (e.g. first touch on a hybrid iPad with keyboard/trackpad via canvas adoption).
// 4. Add a window pointerup/pointercancel fallback for orphaned active pointers if
//    capture failed or ended outside root.

export function adaptTabletTouchResponsiveness(rel, code, replaceOnce) {
  if (rel !== 'src/core/mobile.js') return code;

  code = replaceOnce(
    code,
    "    for (const ty of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(ty, (e) => this._up(e), { signal: sig });",
    "    for (const ty of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(ty, (e) => this._up(e), { signal: sig });\n" +
    "    for (const ty of ['pointerup', 'pointercancel']) window.addEventListener(ty, (e) => {\n" +
    "      if (e.target && (e.target === root || root.contains?.(e.target) || e.target === this.canvas)) return;\n" +
    "      if (this._ptr.has(e.pointerId) || e.pointerId === this._stick.id) this._up(e);\n" +
    "    }, { signal: sig });",
    'mobile window fallback for orphaned active pointer end',
  );

  code = replaceOnce(
    code,
    "      if (Math.hypot(x - b.x, y - b.y) <= (b.d / 2) * 1.14 && (this.visible || this.editing) && this.root?.classList?.contains('is-active') && !el.hidden && el.style?.display !== 'none' && !el.classList?.contains('is-hidden') && !(this.mapOpen && id !== 'map')) return id;\n" +
    "    }\n" +
    "    return null;\n" +
    "  }",
    "      if (Math.hypot(x - b.x, y - b.y) <= (b.d / 2) * 1.14 && (this.visible || this.editing) && this.root?.classList?.contains('is-active') && !el.hidden && el.style?.display !== 'none' && !el.classList?.contains('is-hidden') && !(this.mapOpen && id !== 'map')) return id;\n" +
    "    }\n" +
    "    return null;\n" +
    "  }\n" +
    "  _hitButtonTarget(target) {\n" +
    "    const el = target?.closest?.('.iwm-b[data-c]');\n" +
    "    const id = el?.dataset?.c;\n" +
    "    if (!id || id === 'stick' || this.els[id] !== el) return null;\n" +
    "    if (!(this.visible || this.editing) || !this.root?.classList?.contains('is-active')) return null;\n" +
    "    if (el.hidden || el.style?.display === 'none' || el.classList?.contains('is-hidden')) return null;\n" +
    "    if (this.mapOpen && id !== 'map') return null;\n" +
    "    return id;\n" +
    "  }",
    'mobile DOM-target fallback when cached hitBoxes are stale',
  );

  code = replaceOnce(
    code,
    "    this.owner.lastDevice = 'touch';\n" +
    "    try { this.root.setPointerCapture(e.pointerId); } catch { /* synthetic */ }\n" +
    "    if (this.editing) { this._editDown(e); return; }\n" +
    "    const x = e.clientX, y = e.clientY;\n" +
    "    const btn = this._hitButton(x, y);",
    "    if (this.owner.lastDevice !== 'touch') { this.owner.lastDevice = 'touch'; this._syncVisible(); }\n" +
    "    const capTarget = e.target && e.target !== this.root && this.root.contains?.(e.target) && typeof e.target.setPointerCapture === 'function' ? e.target : this.root;\n" +
    "    try { capTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ }\n" +
    "    if (this.editing) { this._editDown(e); return; }\n" +
    "    const x = e.clientX, y = e.clientY;\n" +
    "    const btn = this._hitButton(x, y) || this._hitButtonTarget(e.target);",
    'mobile capture on concrete target, sync active on touch transition, and fallback hit test',
  );

  return code;
}
