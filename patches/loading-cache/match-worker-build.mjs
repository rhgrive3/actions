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

export function stageMatchWorker(build) {
  const entry = 'patches/splatoon3/bootstrap.mjs';
  const queue = new Set([entry]),
    copies = new Set(),
    parents = new Map(),
    modules = new Map();
  for (const file of queue) {
    const code = fs.readFileSync(path.join(build, file), 'utf8');
    const refs = dependencies(file, code);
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
  for (const file of copies) {
    const { code, refs } = modules.get(file);
    fs.mkdirSync(path.dirname(path.join(build, workerFile(file))), { recursive: true });
    fs.writeFileSync(path.join(build, workerFile(file)), resolveWorkerImports(file, code, copies, refs), {
      flag: 'wx',
    });
  }
}
