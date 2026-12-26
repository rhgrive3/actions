import fs from 'node:fs';
import path from 'node:path';
import { parse } from './vendor/acorn.mjs';

// HTML import maps do not extend to a module Worker. Leave the page graph
// intact. Only the imports leading to bare Three specifiers need a separate copy.
// The generated graph shares unchanged leaves and all non-code assets.
const workerFile = (file) => 'match-worker/' + file;
function relative(from, to) {
  const rel = path.posix.relative(path.posix.dirname(from), to);
  return JSON.stringify(rel.startsWith('.') ? rel : './' + rel);
}
function references(node, refs, constants) {
  if (!node || typeof node !== 'object') return;
  if (
    node.type === 'MemberExpression' &&
    node.object.type === 'MetaProperty' &&
    node.object.meta.name === 'import' &&
    node.property.name === 'url'
  )
    refs.push({ start: node.start, end: node.end, assetBase: true });
  if (
    node.source?.type === 'Literal' &&
    /^(ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration|ImportExpression)$/.test(node.type)
  )
    refs.push(node.source);
  // Character loads its optional motion controller via a module-level constant.
  if (node.type === 'ImportExpression' && node.source.type !== 'Literal') {
    const value = constants.get(node.source.name);
    if (typeof value !== 'string') throw Error('Unknown Worker import: ' + node.source.name);
    refs.push({ ...node.source, value });
  }
  for (const child of Object.values(node)) references(child, refs, constants);
}
// Before minification the motion path is a concatenation of two string literals.
function staticString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type !== 'BinaryExpression' || node.operator !== '+') return;
  const left = staticString(node.left),
    right = staticString(node.right);
  if (left !== undefined && right !== undefined) return left + right;
}
function dependencies(file, code) {
  const refs = [];
  const ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  const constants = new Map();
  for (const node of ast.body) {
    if (node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) constants.set(id.name, staticString(init));
  }
  references(ast, refs, constants);
  for (const ref of refs) {
    if (ref.assetBase) continue;
    const name = ref.value;
    ref.three = name === 'three' || name.startsWith('three/addons/');
    ref.file =
      name === 'three'
        ? 'vendor/three/build/three.module.js'
        : name.startsWith('three/addons/')
          ? 'vendor/three/jsm/' + name.slice(13)
          : name.startsWith('.')
            ? path.posix.join(path.posix.dirname(file), name)
            : null;
  }
  return refs;
}
export function resolveWorkerImports(file, source, copies = new Set(), refs = dependencies(file, source)) {
  const output = copies.has(file) ? workerFile(file) : file;
  for (const ref of refs.sort((a, b) => b.start - a.start)) {
    if (!ref.file && !ref.assetBase) continue;
    const replacement = ref.assetBase
      ? 'new URL(' + relative(output, file) + ',import.meta.url).href'
      : relative(output, copies.has(ref.file) ? workerFile(ref.file) : ref.file);
    source = source.slice(0, ref.start) + replacement + source.slice(ref.end);
  }
  return source;
}

const TEXLIB = 'src/world/texlib.js';
const TEXLIB_EXTERNAL = 'src/world/stages/surfaces.js';
const THREE_FILE = 'vendor/three/build/three.module.js';

// Both realms can fetch these modules from the same URLs. Their module
// caches (including the game context) remain separate. Share the whole
// dependency chain so each realm has exactly one instance of ctx.js.
const CONTEXT = 'src/core/ctx.js';
const FACE = 'src/game/character-face.js';
const SHARED_MODULES = new Map([
  [TEXLIB, [TEXLIB_EXTERNAL]],
  [CONTEXT, []],
  [FACE, [CONTEXT]],
  ['src/game/character-mats.js', [CONTEXT, FACE]],
]);
function shareThreeModule(build, file, code, refs) {
  const html = fs.readFileSync(path.join(build, 'index.html'), 'utf8');
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  const aliases = match && JSON.parse(match[1]);
  const three = refs.find(ref => ref.value === 'three' && ref.file === THREE_FILE);
  const deps = SHARED_MODULES.get(file);
  if (!three || refs.length !== deps.length + 1 || !deps.every(dep => refs.some(ref => ref.file === dep)) ||
      aliases?.imports?.three !== './' + THREE_FILE || Object.keys(aliases.scopes || {}).length)
    throw Error('Texture library Worker share no longer preserves the page graph: ' + file);
  const shared = resolveWorkerImports(file, code, new Set(), [three]);
  fs.writeFileSync(path.join(build, file), shared);
  return shared;
}

export function stageMatchWorker(build, { shareTextureLibrary = false } = {}) {
  const entry = 'patches/splatoon3/bootstrap.mjs';
  const queue = new Set([entry]),
    copies = new Set(),
    parents = new Map(),
    modules = new Map();
  for (const file of queue) {
    let code = fs.readFileSync(path.join(build, file), 'utf8');
    let refs = dependencies(file, code);
    if (shareTextureLibrary && SHARED_MODULES.has(file)) {
      code = shareThreeModule(build, file, code, refs);
      refs = dependencies(file, code);
    }
    modules.set(file, { code, refs });
    for (const ref of refs) {
      if (ref.three) copies.add(file);
      const dep = ref.file;
      // bootstrap imports main only on the window branch.
      if (!dep || dep === 'src/main.js' || !/\.m?js$/.test(dep)) continue;
      queue.add(dep);
      if (!parents.has(dep)) parents.set(dep, []);
      parents.get(dep).push(file);
    }
  }
  // Reverse reachability also handles cycles without duplicating a singleton.
  for (const dep of copies) for (const parent of parents.get(dep) || []) copies.add(parent);
  if (!copies.has(entry)) throw Error('Missing match worker entry');
  if (shareTextureLibrary && [...SHARED_MODULES.keys()].some(file => copies.has(file)))
    throw Error('Texture library Worker share still depends on a mirrored module');
  for (const file of copies) {
    const { code, refs } = modules.get(file);
    fs.mkdirSync(path.dirname(path.join(build, workerFile(file))), { recursive: true });
    fs.writeFileSync(path.join(build, workerFile(file)), resolveWorkerImports(file, code, copies, refs), {
      flag: 'wx',
    });
  }
}
