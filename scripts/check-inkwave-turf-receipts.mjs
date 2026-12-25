import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const checkedInTurfStages = Object.freeze(['inkblot', 'crableg']);
const SHA = /^[a-f0-9]{64}$/;

// A diagnostic for checked-in metadata, not an asset-admission gate. The
// normal builder still independently verifies the recorded stage and payload.
export function inspectTurfRuleReceipts(expected, read) {
  if (typeof expected !== 'string' || !SHA.test(expected)) return checkedInTurfStages.map(id => ({ id, status: 'rules-unavailable' }));
  return checkedInTurfStages.map(id => {
    let receipt;
    try { receipt = JSON.parse(read(id)); }
    catch (error) { return { id, status: error?.code === 'ENOENT' ? 'missing' : 'unreadable' }; }
    if (receipt?.schema !== 2 || receipt.id !== id || typeof receipt.rulesSha256 !== 'string' || !SHA.test(receipt.rulesSha256))
      return { id, status: 'unreadable' };
    return { id, status: receipt.rulesSha256 === expected ? 'current' : 'stale',
      expected, recorded: receipt.rulesSha256 };
  });
}

export function reportTurfRuleReceipts(rows, { info = console.log, warn = console.warn } = {}) {
  if (rows.every(row => row.status === 'rules-unavailable')) {
    warn('::warning::Current Turf rule fingerprint could not be computed; receipt status unknown.');
    return;
  }
  info('Turf metadata rules match: ' + rows.filter(row => row.status === 'current').length + '/' + rows.length +
    ' (metadata only, not pack admission)');
  for (const row of rows) {
    if (row.status === 'stale')
      warn('::warning file=patches/native-stages/tools/turf-packs/' + row.id + '.json::Turf rule receipt is stale; expected ' +
        row.expected + ', recorded ' + row.recorded + '. Optional pack falls back to runtime preparation.');
    else if (row.status === 'missing' || row.status === 'unreadable')
      warn('::warning file=patches/native-stages/tools/turf-packs/' + row.id + '.json::Optional Turf rule metadata is ' +
        row.status + '; pack availability not established.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let expected;
  // This is advisory: the existing build and fallback tests remain the source
  // of truth even on limited CI checkouts without source or optional metadata.
  try {
    const { turfRulesSha } = await import('./lib/inkwave-turf-precompute.mjs');
    expected = turfRulesSha();
  } catch { /* surfaced explicitly by reportTurfRuleReceipts */ }
  reportTurfRuleReceipts(inspectTurfRuleReceipts(expected, id => fs.readFileSync(new URL(
    '../patches/native-stages/tools/turf-packs/' + id + '.json', import.meta.url), 'utf8')));
}
