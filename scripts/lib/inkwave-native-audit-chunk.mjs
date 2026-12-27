// Use the checked-out stage manifest as the authority even when the raw
// arrays live in a separate LFS checkout.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export function auditChunk(id, { file, sha256 }) {
  const root = process.env.INKWAVE_NATIVE_AUDIT_ARRAYS;
  const override = root && join(root, id, file);
  const path = override && existsSync(override) ? override
    : new URL('../../native-prebuilt/' + id + '/' + file, import.meta.url);
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw Error(id + '/' + file + ' checksum error. Fetch Git LFS geometry.');
  return bytes;
}
