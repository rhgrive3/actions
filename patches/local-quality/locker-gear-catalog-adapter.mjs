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
  section('        gen++;', '        const inp = nameRow._input;', '', 'destroy');
  return code.slice(0, start) + locker + code.slice(end);
}
