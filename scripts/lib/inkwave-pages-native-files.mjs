// Called after the stage records have been hydrated, before the Pages build.
// Existing OBJ stages without repairs still use browser conversion + colour packs.
import fs from 'node:fs';
const root = 'native-prebuilt';
const repairs = JSON.parse(fs.readFileSync('patches/native-stages/tools/experimental/display-repairs.json'));
const full = new Set(['lemuria', 'mahi', ...Object.keys(repairs)]);
const files = new Set();
for (const id of fs.readdirSync(root)) {
  const file = root + '/' + id + '/stage.json';
  if (!fs.existsSync(file)) continue;
  const record = JSON.parse(fs.readFileSync(file));
  if (full.has(id)) {
    for (const array of Object.values(record.arrays))
      for (const chunk of array.chunks) files.add(root + '/' + id + '/' + chunk.file);
  }
  for (const pack of record.manifest.prebuiltTexturePacks)
    if (full.has(id) || pack.group === 'color') files.add(root + '/' + pack.file);
}
process.stdout.write([...files].join(','));
