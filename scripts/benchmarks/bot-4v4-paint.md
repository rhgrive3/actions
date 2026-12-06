# Bot paint benchmarks (4v4)

Run from the repository root (Node 22.12 or later):

```sh
node scripts/benchmarks/bot-4v4-paint.mjs --cohort catalog --workers 4 --out-json /tmp/inkwave-catalog.json
node scripts/benchmarks/bot-4v4-paint.mjs --cohort declined17 --workers 4 --out-json /tmp/inkwave-declined17.json
node --test scripts/tests/bot-4v4-paint-bench.test.mjs
```

The default catalog schedule runs 33 Turf and five Splat Zones conditions for
66 weapons. Every weapon has two Turf trials per side; the five Zones matches
are a separate layout sample, not a balanced weapon sweep. Other catalog sizes
use the shortest four-slot cycle that gives equal Turf exposure on both sides.
The revised catalog schedule replaces the historical 17-Turf schedule, which
padded the last squad and overrepresented two weapons. Rerun both builds with
the revised harness rather than comparing old and new catalog receipts.
`declined17` is the fixed 17-weapon subset from the
paired Turf comparison of `3ee56b0ace` and `2a30d878e7`; the JSON lists ID,
baseline and main paint, percent change, and original observations. It runs 17
lineups, each mirrored at the same seed, for 34 Turf matches. Each weapon has
eight trials per side across the five layouts. No score thresholds are based
on that sample. Both modes default to a 45-second budget. `--smoke` runs two
tasks only; it is a wiring/roster check, not a performance gate.

For a comparison run the **same benchmark script** and options twice, passing
`--repo /path/to/checkout` and separate output paths. Use exact clean
checkouts; the receipt records the source SHA and working-tree status for
the entire input checkout (including untracked files), the harness fingerprint, seed, roster, and actual ticks.
Both sides within each match run the same build. The primary paint metric is
per-actor accumulated engine credit; final team occupancy is a separate
metric. Zones counts are the end-of-sample state, not a win-rate estimate.
No main/sub/special attribution is inferred from a later credit event.

The test fixture already registers each actor. The benchmark does not push it
again and rejects duplicate references, duplicate IDs, or unequal teams. Zones
also checks the exact rows consumed by the ranked frame. Simulation uses
production-composed rules with bundled fallback layouts and a headless
renderer. It does not test native-stage geometry, GPU/browser performance,
or all weapons on every stage.
