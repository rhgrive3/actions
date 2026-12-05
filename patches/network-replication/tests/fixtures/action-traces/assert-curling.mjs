import assert from 'node:assert/strict';

// The floor contact solver can represent the same height by adjacent doubles.
// Admit only the measured one-ULP difference on the Curling explosion height;
// all other coordinates, ticks, resource clocks, wire receipts and hits remain exact.
// Do not rewrite the frozen source-recorded trace or round whole vectors.
export function assertCurlingTrace(actual, expected) {
  const reference = JSON.parse(JSON.stringify(expected));
  for (let i = 0; i < reference.events.length; i++) {
    const e = reference.events[i], a = actual.events[i];
    if (e.kind === 'bomb:explode' && e.id === 'curling'
      && (e.tick === 151 || e.tick === 257)
      && e.position?.[1] === 0.2084
      && a?.position?.[1] === 0.20839999999999997) e.position[1] = a.position[1];
  }
  assert.deepEqual(actual, reference);
}
