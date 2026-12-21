import path from 'node:path';
import { parse } from './vendor/acorn.mjs';

// Workers do not inherit HTML import maps. Resolve the same Three modules
// relative to each staged file, before hashing. Both realms can then load the
// exact same versioned graph (including dynamic imports and import.meta.url).
export function resolveWorkerImports(file, source) {
  if (!/["']three(?:["']|\/addons\/)/.test(source)) return source;
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  for (const node of ast.body.reverse()) {
    const spec = node.source;
    if (!spec || !['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type))
      continue;
    const dest =
      spec.value === 'three'
        ? 'vendor/three/build/three.module.js'
        : spec.value.startsWith('three/addons/')
          ? 'vendor/three/jsm/' + spec.value.slice(13)
          : null;
    if (!dest) continue;
    const relative = path.posix.relative(path.posix.dirname(file), dest);
    const url = relative.startsWith('.') ? relative : './' + relative;
    source = source.slice(0, spec.start) + JSON.stringify(url) + source.slice(spec.end);
  }
  return source;
}
