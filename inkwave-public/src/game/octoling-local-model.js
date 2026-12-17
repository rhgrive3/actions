// Optional local model installer; stock game never downloads the supplied archive.
let mountOctoling = null;
export function registerLocalOctolingHeadInstaller(install) {
  if (typeof install !== 'function') throw new TypeError('Expected an Octoling head installer');
  mountOctoling = install;
}
export function beginLocalOctolingHead(character) {
  if (character.style.species !== 'octoling' || !mountOctoling) return null;
  return Promise.resolve().then(() => {
    if (!character._sourceMotionDisposed) return mountOctoling(character);
  }).catch(error => {
    if (!character._sourceMotionDisposed) console.warn('Could not load local Octoling head; keeping the game head.', error);
  });
}
