import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { adaptQualitySource } from '../adapter.mjs';
let sourceRoot;
export function initialize(data) { sourceRoot = data.sourceRoot; }
export function resolve(specifier, context, nextResolve) {
  if (specifier === 'three') return { url: pathToFileURL(sourceRoot + '/vendor/three/build/three.module.js').href, shortCircuit: true };
  if (specifier.startsWith('three/addons/')) return { url: pathToFileURL(sourceRoot + '/vendor/three/jsm/' + specifier.slice(13)).href, shortCircuit: true };
  // Authored modules use the emitted site's sibling src/ and patches/ layout.
  // Keep the source checkout bridge explicit; unresolved files still fail in Node.
  if (specifier.startsWith('.') && context.parentURL) {
    const target = new URL(specifier, context.parentURL);
    // A queried compatibility facade must retain the fixture's isolated registry.
    if (target.pathname === sourceRoot.replace(/\/$/, '') + '/src/world/props-core.js' &&
        new URL(context.parentURL).pathname.endsWith('/src/world/props.js')) {
      target.search = new URL(context.parentURL).search;
      return nextResolve(target.href, context);
    }
    const sourcePatches = pathToFileURL(sourceRoot + '/patches/');
    const repoPatches = new URL('../../../patches/', import.meta.url);
    const repoSource = new URL('../../../src/', import.meta.url);
    if (target.href.startsWith(sourcePatches.href)) {
      return nextResolve(new URL(target.href.slice(sourcePatches.href.length), repoPatches).href, context);
    }
    if (context.parentURL.startsWith(repoPatches.href) && target.href.startsWith(repoSource.href)) {
      return nextResolve(new URL(target.href.slice(repoSource.href.length), pathToFileURL(sourceRoot + '/src/')).href, context);
    }
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  const target = new URL(url);
  if (target.pathname === sourceRoot.replace(/\/$/, '') + '/src/world/props.js') {
    // Negative controls use the exact source from before this migration.
    // The loader still gives it the original src/world/props.js URL so imports resolve unchanged.
    const legacy = target.searchParams.get('patched') === 'false';
    let source = await fs.readFile(legacy
      ? new URL('./fixtures/props-before-direct-migration.js.txt', import.meta.url)
      : target, 'utf8');
    // Compare the same authored fan housing on both sides. Its exposed
    // surface stayed fixed, but its buried back moved clear of the hub.
    if (legacy) source = source.replace(
      "B.cyl('paint', 'ink', 0.34, 0.03, 0, yt - 0.01, 0.0, { seg: 24 });",
      "B.cyl('paint', 'ink', 0.34, 0.02, 0, yt - 0.005, 0.0, { seg: 24 });");
    if (!legacy) source = adaptQualitySource('src/world/props.js', source);
    if (target.searchParams.get('practice') === 'true') {
      const registration = new URL('./fixtures/pr183/props.mjs', import.meta.url).href;
      source = 'import { register as registerPractice } from ' + JSON.stringify(registration) + ';\n' + (legacy
        ? source.replace('export class PropKit {', 'registerPractice(D, {});\nexport class PropKit {')
        : source.replace('registerPropPack(id, stage.register)', "registerPropPack(id, id === 'range' ? registerPractice : stage.register)"));
    }
    return { format: 'module', source, shortCircuit: true };
  }
  return nextLoad(url, context);
}
