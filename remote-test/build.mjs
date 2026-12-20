import {execFileSync} from 'node:child_process';
import {createReadStream, readdirSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildPattern} from './protocol.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(process.argv[2] || '.ci-scratch/remote-builds');
mkdirSync(root, {recursive: true});
const temporary = mkdtempSync(join(root, '.build-'));
try {
  const output = join(temporary, 'site');
  execFileSync(process.execPath, ['scripts/build-inkwave.mjs', 'inkwave-public', output], {cwd: repo, stdio: ['ignore', 2, 2]});
  const manifest = JSON.parse(readFileSync(join(output, 'inkwave-build.json'), 'utf8'));
  const htmlPath = join(output, 'index.html');
  const html = readFileSync(htmlPath, 'utf8');
  if (!buildPattern.test(manifest.build.revision) || !html.includes('</head>')) throw Error('Unexpected built artifact');
  const files = ['browser.mjs', 'match.mjs', 'protocol.mjs'];
  const harness = join('_versions', manifest.build.revision, 'remote-test');
  mkdirSync(join(output, harness), {recursive: true});
  if (existsSync(join(output, '_native-reference-assets'))) {
    throw Error('Local-only extracted assets cannot be published in a remote QA build');
  }
  const digest = createHash('sha256').update(manifest.build.revision).update(manifest.inputHash);
  const prebuilt = join(output, 'native-prebuilt');
  if (existsSync(prebuilt)) {
    for (const file of readdirSync(prebuilt, {recursive: true, withFileTypes: true})
      .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort()) {
      const payload = createHash('sha256');
      for await (const bytes of createReadStream(file)) payload.update(bytes);
      digest.update(JSON.stringify([file.slice(prebuilt.length), payload.digest('hex')]));
    }
  }
  for (const file of files) {
    const source = new URL(file, import.meta.url);
    digest.update(readFileSync(source));
    copyFileSync(source, join(output, harness, file));
  }
  digest.update(readFileSync(fileURLToPath(import.meta.url)));
  const build = digest.digest('hex');
  const remoteEntry = '<script type="module" src="./remote-test/browser.mjs"></script>';
  writeFileSync(join(output, 'qa.html'), html.replace('</head>', remoteEntry + '\n</head>'));
  writeFileSync(join(output, 'remote-build.json'), JSON.stringify({build, gameRevision: manifest.build.revision, contentHash: manifest.contentHash}));
  const destination = join(root, build);
  if (!existsSync(destination)) renameSync(output, destination);
  else {
    for (const relative of ['qa.html', 'remote-build.json', ...files.map(file => join(harness, file))]) {
      const existing = join(destination, relative);
      if (!existsSync(existing) || !readFileSync(existing).equals(readFileSync(join(output, relative)))) {
        throw Error('Existing QA build differs: ' + relative + '. Build into a fresh output root.');
      }
    }
  }
  const latest = join(temporary, 'latest-qa.json');
  writeFileSync(latest, JSON.stringify({build}) + '\n');
  renameSync(latest, join(root, 'latest-qa.json'));
  console.log(JSON.stringify({build, path: destination}));
} finally {
  rmSync(temporary, {recursive: true, force: true});
}
