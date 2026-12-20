import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Keep a local benchmark server inside its real site root, including symlinks.
export function resolveGpuEvidenceAsset(root, requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://local').pathname);
  const file = fs.realpathSync(path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname)));
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || !fs.statSync(file).isFile())
    throw new Error('Missing');
  return file;
}

// Stage and quality selections may be extended, but measurements from
// another build or sampling recipe must never be mixed into this report.
export function resumeGpuEvidence(file, conditions, redo) {
  if (!fs.existsSync(file)) return null;
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (isDeepStrictEqual(report.conditions, conditions)) return report;
  if (redo) return null;
  throw new Error('Evidence file has different build or measurement conditions; use a new --label/--out, or --redo to replace it');
}
