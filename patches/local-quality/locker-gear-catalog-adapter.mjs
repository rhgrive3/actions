// Cosmetic choices belong to the equipment screen. The locker keeps character edits and
// still exposes its native catalogue tables for consumers of the resolved player style.
import { readFileSync, existsSync } from 'node:fs';
import { adaptLockerGearCatalogStyle } from './locker-gear-catalog-style.mjs';

function once(source, before, after, label) {
  const i = source.indexOf(before);
  if (i < 0 || source.indexOf(before, i + before.length) !== -1)
    throw new Error('Loadout gear migration conflict: ' + label);
  return source.slice(0, i) + after + source.slice(i + before.length);
}

function samePackedOctolingBrows() {
  for (const suffix of ['.png', '-160.png']) {
    const files = [0,1,2,3].map(i => new URL('./assets/locker-photos/pack-octoling-brow-' + i + suffix, import.meta.url));
    if (!files.every(file => existsSync(file))) return false;
    const first = readFileSync(files[0]);
    if (!files.slice(1).every(file => first.equals(readFileSync(file)))) return false;
  }
  return true;
}

export function adaptLockerGearCatalog(rel, code) {
  if (rel === 'styles/ui.css') return adaptLockerGearCatalogStyle(rel, code) + `
.iw-ltile__pic img { display: block; width: 100%; height: 100%; object-fit: contain; }
.iw-ltile--bust .iw-ltile__pic img { object-fit: cover; }
.iw-ltile--head .iw-ltile__pic img { translate: 0 -8%; }
`;
  if (rel !== 'src/ui/menus.js') return code;
  code = once(code, 'import { hasLocalReferenceHair, hasLocalReferenceHeadInstaller }',
    'import { hasLocalReferenceHair, hasLocalReferenceHeadInstaller, watchLocalReferenceHeadInstallers }', 'model-pack registration observer');
  const start = code.indexOf('  _scr_locker() {');
  const end = code.indexOf('  // ================================================================ SCREEN: loadout', start);
  if (start < 0 || end < 0) throw new Error('Loadout gear migration: locker boundary missing');
  let locker = code.slice(start, end);
  locker = once(locker, 'const tabs = LOCKER_TABS.map(', "const tabs = LOCKER_TABS.filter(t => t.id !== 'hat' && t.id !== 'outfit').map(", 'hide equipment categories');
  locker = once(locker, "['hair', 'HAIR'], ['hat', 'HAT'], ['eyes', 'EYES'], ['brows', 'BROWS'], ['skin', 'SKIN'], ['outfit', 'OUTFIT']", "['hair', 'HAIR'], ['eyes', 'EYES'], ['brows', 'BROWS'], ['skin', 'SKIN']", 'character summary');
  locker = once(locker, "const presetStyle = (i) => resolve({ ...presets[i].style, species: style.species });",
    "const presetStyle = (i) => resolve({ ...presets[i].style, species: style.species, hat: style.hat, outfit: style.outfit });", 'presets preserve equipment');
  locker = once(locker, "const roll = () => ({ ...LOOK.randomStyle(Math.random), species: style.species });",
    "const roll = () => ({ ...LOOK.randomStyle(Math.random), species: style.species, hat: style.hat, outfit: style.outfit });", 'shuffle preserves equipment');
  // Preserve the equipped preview and input; cards never queue their own Character or WebGL frame.
  const section = (first, next, replacement, label) => {
    const a = locker.indexOf(first), b = locker.indexOf(next, a + first.length);
    if (a < 0 || b < 0 || locker.indexOf(first, a + first.length) !== -1)
      throw new Error('Locker photo anchor: ' + label);
    locker = locker.slice(0, a) + replacement + locker.slice(b);
  };
  section('    let gen = 0;', '    const slotValue =', '', 'portrait handles');
  section('    const tileStyle =', '    const isOn =', `    const photoFor = (sec, i) => {
      const species = sec.key === 'species' ? slotValue(sec, i) : style.species;
      const pack = hasLocalReferenceHeadInstaller(species);
      let option;
      if (sec.key === 'species') option = 'species';
      else if (sec.key === 'hair') option = sec.pack ? 'hair-' + sec.pack[i].slot : 'hair-' + i;
      else if (sec.key === '_presets') option = 'preset-' + presets[i].id;
      else if (sec.key === 'brows') option = 'brow-' + ${samePackedOctolingBrows() ? "(pack && species === 'octoling' ? 0 : i)" : "i"};
      else return null;
      const id = (pack ? 'pack-' : 'stock-') + species + '-' + option;
      return new URL('../../local-hair/photos/' + id + '.png', import.meta.url).href;
    };
`, 'catalogue key');
  const button = "      const t = h('button', { class: \`iw-ltile";
  locker = once(locker, button, `      const photo = sec.art === 'portrait' ? photoFor(sec, i) : null;
      const art = photo ? h('span', { class: 'iw-ltile__art' },
        h('span', { class: 'iw-ltile__pic' }, h('img', { alt: '', loading: 'lazy', decoding: 'async', width: '320', height: '320', sizes: 'auto, 160px', srcset: photo.slice(0, -4) + '-160.png 160w, ' + photo + ' 320w', src: photo, draggable: 'false' })))
        : h('span', { class: 'iw-ltile__art', html: fallbackArt(sec, i) });
` + button, 'photo element');
  locker = once(locker, "        h('span', { class: 'iw-ltile__art', html: fallbackArt(sec, i) }),", '        art,', 'tile face');
  locker = once(locker, '      for (const hd of handles.splice(0)) hd && hd.cancel && hd.cancel();\n      gridWrap.innerHTML', '      gridWrap.innerHTML', 'build');
  locker = once(locker, "sub: 'Choose your squidkid, then make it yours'",
    "sub: LANG === 'ja' ? '一覧は見本写真。色と装備は右で確認' : 'Photo samples · see your look on the right'", 'catalogue subtitle');
  locker = once(locker, '      requestPortraits();\n      if (gridWrap.isConnected)', '      if (gridWrap.isConnected)', 'open');
  section('    // live 3D portraits:', '    const showInfo =', '', 'per-tile renderer');
  section('        // Hair tiles already override', '      }\n      return true;', '', 'selection redraw');
  section('        gen++;', '        const inp = nameRow._input;', '        stopWatchingHair?.();\n', 'destroy');
  locker = once(locker, '    let tiles = [];', `    let tiles = [];
    let hairGrid = null, hairCountLabel = null, stopWatchingHair = null;
    let nativeHairEngaged = false, pendingHairRegistry = false;`, 'catalogue mount ownership');
  locker = once(locker, "      gridWrap.innerHTML = '';\n      tiles = [];", "      gridWrap.innerHTML = '';\n      tiles = []; hairGrid = hairCountLabel = null;\n      nativeHairEngaged = false;\n      if (pendingHairRegistry) { pendingHairRegistry = false; updateHairSlot(); }", 'retire old hair section');
  locker = once(locker,
    "        gridWrap.appendChild(h('section', { class: 'iw-lsec', style: { '--dir': dirSign } },\n          h('div', { class: 'iw-lsec__title' }, h('span', null, sec.title), h('small', null, tr(sec.key === '_presets' ? '{n} LOOKS' : '{n} OPTIONS', { n: sec.count }))), grid));",
    `        const countLabel = h('small', null, tr(sec.key === '_presets' ? '{n} LOOKS' : '{n} OPTIONS', { n: sec.count }));
        if (sec.key === 'hair') { hairGrid = grid; hairCountLabel = countLabel; }
        gridWrap.appendChild(h('section', { class: 'iw-lsec', style: { '--dir': dirSign } },
          h('div', { class: 'iw-lsec__title' }, h('span', null, sec.title), countLabel), grid));`, 'retain only the live hair row');
  locker = once(locker, "      this._bind(t, { id: \`lt-\${sec.key}-\${i}\`, accept: () => wear(t) });",
    `      this._bind(t, { id: \`lt-\${sec.key}-\${i}\`, accept: () => wear(t) });
      if (sec.key === 'hair' && !sec.pack) t.addEventListener('pointerdown', () => { nativeHairEngaged = true; }, { passive: true });`,
    'let an in-progress hair gesture keep its live controls');
  locker = once(locker, '    const wear = (t) => apply(selectedStyle(t), t._sec.cause, t);', `    const wear = (t) => {
      if (t._sec.key === 'hair') {
        if (t.parentNode !== hairGrid || this.current !== 'locker' || this._scr?.el !== el) return false;
        if (!t._sec.pack) nativeHairEngaged = true;
      }
      return apply(selectedStyle(t), t._sec.cause, t);
    };`, 'retired hair tiles cannot write a style');
  locker = once(locker, '    return {\n      el,\n      initial: () => equippedTile(),', `    const refreshRegisteredHair = species => {
      if (this.current !== 'locker' || this._scr?.el !== el || !el.isConnected || style.species !== species || slots.hair.pack) return;
      // Keep a gesture's native tile and meaning. A normal tab change consumes the new catalogue.
      if (hairGrid && nativeHairEngaged) { pendingHairRegistry = true; return; }
      const oldSlot = slots.hair;
      updateHairSlot();
      if (!slots.hair.pack) return;
      // No pose / selection / persistence update: only make newly available PNG choices actionable.
      const from = hairGrid ? tiles.findIndex(tile => tile._sec === oldSlot) : -1;
      if (from < 0) { renderSheet(); return; }
      const oldCards = tiles.slice(from, from + oldSlot.count);
      const focused = oldCards.includes(this._focus) ? this._focus : null;
      const oldFocusSlot = focused && NATIVE_PACK_HAIR_SLOTS[species]?.[slotValue(oldSlot, focused._i)];
      const cards = Array.from({ length: slots.hair.count }, (_, i) => makeTile(slots.hair, i, from + i));
      hairGrid.replaceChildren(...cards);
      tiles.splice(from, oldSlot.count, ...cards);
      hairCountLabel.textContent = tr('{n} OPTIONS', { n: cards.length });
      if (focused) this._setFocus(cards.find(t => t._sec.pack[t._i].slot === oldFocusSlot) || cards.find(isOn) || cards[0], { snap: false });
      refresh();
      this._fitAll(hairGrid);
    };

    return {
      el,
      initial: () => equippedTile(),`, 'refresh precisely the current hair section');
  locker = once(locker, '      afterMount: () => {\n        movePill(true);', `      afterMount: () => {
        stopWatchingHair = watchLocalReferenceHeadInstallers(refreshRegisteredHair);
        movePill(true);`, 'watch only while the locker is mounted');
  return code.slice(0, start) + locker + code.slice(end);
}
