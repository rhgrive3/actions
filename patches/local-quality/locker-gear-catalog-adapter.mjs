// Cosmetic choices belong to the equipment screen. The locker keeps character edits and
// still exposes its native catalogue tables for consumers of the resolved player style.
import { adaptLockerGearCatalogStyle } from './locker-gear-catalog-style.mjs';

function once(source, before, after, label) {
  const i = source.indexOf(before);
  if (i < 0 || source.indexOf(before, i + before.length) !== -1)
    throw new Error('Loadout gear migration conflict: ' + label);
  return source.slice(0, i) + after + source.slice(i + before.length);
}

export function adaptLockerGearCatalog(rel, code) {
  if (rel === 'styles/ui.css') return adaptLockerGearCatalogStyle(rel, code);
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
  return code.slice(0, start) + locker + code.slice(end);
}
