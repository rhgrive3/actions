import fs from 'node:fs';
import path from 'node:path';

export const SOURCE_TEST_DIRECTORIES = [
  'patches/splatoon3/tests', 'patches/reliability/tests',
  'patches/network-replication/tests', 'patches/local-quality/tests',
];
// These two source files exercise a real browser and stay in validate_core,
// where Chromium is already installed. CPU shards never install browsers.
export const BROWSER_SOURCE_TESTS = [
  'patches/local-quality/tests/paint-mipmaps.test.mjs',
  'patches/local-quality/tests/settings-hud-queue.test.mjs',
];

export function discoverSourceTestFiles(root) {
  const walk = directory => fs.readdirSync(path.join(root, directory), {withFileTypes: true})
    .flatMap(entry => entry.isDirectory() ? walk(directory + '/' + entry.name)
      : entry.isFile() && entry.name.endsWith('.test.mjs') ? [directory + '/' + entry.name] : []);
  const files = SOURCE_TEST_DIRECTORIES.flatMap(directory => {
    const tests = walk(directory);
    if (!tests.length) throw Error('Empty source test directory: ' + directory);
    return tests;
  }).filter(file => !BROWSER_SOURCE_TESTS.includes(file));
  const extra = 'scripts/tests/inkwave-idle-resources-gates.test.mjs';
  if (!fs.statSync(path.join(root, extra)).isFile()) throw Error('Missing source test: ' + extra);
  return [...files, extra].sort();
}

// Canonical sorted patch-test files are sharded by file, never by test case.
export function selectTestShard(files, shardIndex = 0, shardCount = 1) {
  if (!Array.isArray(files)) throw new TypeError('test files must be an array');
  if (!Number.isSafeInteger(shardCount) || shardCount < 1)
    throw new RangeError('shard count must be a positive integer');
  if (!Number.isSafeInteger(shardIndex) || shardIndex < 0 || shardIndex >= shardCount)
    throw new RangeError('shard index must be within the configured shard count');
  return files.filter((_, index) => index % shardCount === shardIndex);
}

// Reserve the last lane for explicitly selected files without re-numbering the
// original sorted modulo partition. Default callers keep their old partition.
export function selectIsolatedTestShard(files, shardIndex, shardCount, isolatedFiles) {
  selectTestShard(files, shardIndex, shardCount);
  if (shardCount < 2) throw new RangeError('isolated partition needs at least two shards');
  if (!Array.isArray(isolatedFiles) || !isolatedFiles.length)
    throw new TypeError('isolated test files must be a non-empty array');
  if (new Set(files).size !== files.length || new Set(isolatedFiles).size !== isolatedFiles.length)
    throw new Error('duplicate test file in isolated partition');
  const isolated = new Set(isolatedFiles);
  for (const file of isolated)
    if (!files.includes(file)) throw new Error('missing isolated test file: ' + file);
  if (shardIndex === shardCount - 1) return files.filter(file => isolated.has(file));
  return selectTestShard(files, shardIndex, shardCount - 1).filter(file => !isolated.has(file));
}

// Lane 2 and the isolated last lane both run one test process at a time on the
// same VM image. Lane 2 alone took 38-46 minutes of the 60-minute limit while
// the isolated lane finished in 13-18, so hand every third lane-2 file over.
// Each file still runs once, serially, in its own process; other lanes keep
// exactly the files selectIsolatedTestShard gave them.
export const SERIAL_DONOR_SHARD = 2;
export function shareSerialLane(files, shardIndex, shardCount, isolatedFiles) {
  const own = selectIsolatedTestShard(files, shardIndex, shardCount, isolatedFiles);
  const receiver = shardCount - 1;
  if (receiver <= SERIAL_DONOR_SHARD || ![SERIAL_DONOR_SHARD, receiver].includes(shardIndex)) return own;
  const handedOver = (_, index) => index % 3 === 2;
  if (shardIndex === SERIAL_DONOR_SHARD) return own.filter((file, index) => !handedOver(file, index));
  return [...own, ...selectIsolatedTestShard(files, SERIAL_DONOR_SHARD, shardCount, isolatedFiles).filter(handedOver)];
}
