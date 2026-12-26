// Optional local reference models. The stock game never downloads archives.
const installers = new Map();
const installerWatchers = new Set();
let localOctopusDirectory = null;
export function configureLocalOctopusAsset(directory) { localOctopusDirectory = directory; }
export function configuredLocalOctopusDirectory() { return localOctopusDirectory; }

export function registerLocalReferenceHeadInstaller(species, install) {
  if (species !== 'inkling' && species !== 'octoling') throw new TypeError('Unknown local model species');
  if (typeof install !== 'function') throw new TypeError('Expected a local head installer');
  const firstInstall = !installers.has(species);
  installers.set(species, install);
  if (firstInstall) for (const notify of installerWatchers) {
    try { notify(species); } catch (error) { console.warn('[inkwave] model catalogue update failed', error); }
  }
}

export function watchLocalReferenceHeadInstallers(notify) {
  installerWatchers.add(notify);
  return () => installerWatchers.delete(notify);
}

export function hasLocalReferenceHeadInstaller(species) {
  return installers.has(species);
}

export function registerLocalOctolingHeadInstaller(install) {
  registerLocalReferenceHeadInstaller('octoling', install);
}

export function hasLocalReferenceHair(style) {
  if (!style || style.referenceHairSpecies !== style.species || typeof style.referenceHair !== 'string') return false;
  if (style.referenceHairFallback !== undefined && style.referenceHairFallback !== style.hair) return false;
  if (style.species === 'octoling') return /^00[0-7]$/.test(style.referenceHair);
  return style.species === 'inkling' && /^0(?:0[0-9]|1[0-5])$/.test(style.referenceHair);
}

// Retain the Character startup hook's name for older overlays and built sites.
export function beginLocalOctolingHead(character) {
  const install = installers.get(character.style?.species);
  if (!install) return null;
  return Promise.resolve().then(() => {
    if (!character._sourceMotionDisposed && !character._skipLocalReferenceHead) return install(character);
  }).catch(error => {
    if (!character._sourceMotionDisposed) console.warn('Could not load local reference head; keeping the game head.', error);
  });
}
