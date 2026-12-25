import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const BLOB_LIMIT = 64 * 1024 * 1024;
const BATCH_BYTES = 8 * 1024 * 1024;
const BATCH_COUNT = 64;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function committedCatalogHashes(root, head, rows) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) throw Error('Invalid catalog source HEAD');
  const hashes = [];
  let group = [], groupBytes = 0;
  const flush = () => {
    if (!group.length) return;
    // Read the actual immutable blob bytes (not the Git object ID as a substitute for SHA-256).
    const input = group.map(({file}) => head + ':' + file + '\n').join('');
    const reply = execFileSync('git', ['-C', root, 'cat-file', '--batch'], {
      input, maxBuffer: BLOB_LIMIT + 128 * group.length, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let offset = 0;
    for (const {file,bytes} of group) {
      const newline = reply.indexOf(10, offset);
      const header = newline < 0 || newline - offset > 127 ? '' : reply.toString('latin1', offset, newline);
      const match = /^(?:[a-f0-9]{40}|[a-f0-9]{64}) blob ([0-9]+)$/.exec(header);
      const end = newline + 1 + bytes;
      if (!match || Number(match[1]) !== bytes || end >= reply.length || reply[end] !== 10)
        throw Error('Invalid committed catalog blob: ' + file);
      hashes.push(hash(reply.subarray(newline + 1, end)));
      offset = end + 1;
    }
    if (offset !== reply.length) throw Error('Unexpected trailing Git catalog reply');
    group = [];
    groupBytes = 0;
  };
  for (const {file,bytes} of rows) {
    if (typeof file !== 'string' || !file || file.includes('\0') ||
        !Number.isSafeInteger(bytes) || bytes < 0 || bytes > BLOB_LIMIT)
      throw Error('Invalid catalog blob input: ' + file);
    if (/[\r\n]/.test(file)) {
      // Preserve the argv-based path for the Git line protocol's special cases.
      flush();
      const blob = execFileSync('git', ['-C', root, 'cat-file', 'blob', head + ':' + file], {
        maxBuffer: BLOB_LIMIT, stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (blob.length !== bytes) throw Error('Invalid committed catalog blob: ' + file);
      hashes.push(hash(blob));
      continue;
    }
    if (group.length >= BATCH_COUNT || groupBytes + bytes > BATCH_BYTES) flush();
    group.push({file,bytes});
    groupBytes += bytes;
  }
  flush();
  return hashes;
}
