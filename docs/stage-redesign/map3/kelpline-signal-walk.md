# Kelpline: central boarding deck and signal walk

Keep the inner deck at Y=3.6 and replace only the outside 3.9-unit strip with an optional 1.2-unit rise: 8 units up at 15%, eight at Y=4.8, 3.5 units down at 34.3%, then a 2.5-unit turning landing. The route rejoins the same deck. Its mirror on the other team is exact. The new route also links to the existing balcony and a grate to the lower passage. Spawn, the departure ramp, and ranked objectives are unchanged.

## Central walkable surface by bounded height band

Horizontal projected walkable area in |Z| < 24, sampled on the same 0.1-unit grid with actor clearance. Overlapping but usable levels count independently. This is area, not match traffic, total paintable area, or a claim about the original game's floor proportions.

Corrected remeasurement, 2026-12-14: the sampler includes walkable obstacle ramps (including both island ramps), with the production humanoid terrain radius 0.35 WU, height 1.45 WU and step-up 0.35 WU. Both built artifacts were extracted and measured with the same corrected algorithm and production Level/Physics/runtime in a local Node VM. Before: [build of c1a3ac3](https://github.com/rhgrive3/actions/actions/runs/49260899074), layout hash `7c0fd8ed`; after: [build of dd896f0](https://github.com/rhgrive3/actions/actions/runs/49261826297), layout hash `6be1b7ab`. The later sticker/spray-art and test/documentation edits are not included in the after artifact. Each Kelpline grid contains 880 × 1440 cells, exactly 0.01 WU² per cell.

| Y range (upper end excluded) | Before (WU²) | After (WU²) |
| --- | ---: | ---: |
| 0–0.6 | 2041.10 | 2041.10 |
| 0.6–1.8 | 620.38 | 620.38 |
| 1.8–3.0 | 171.20 | 171.20 |
| 3.0–4.2 | 984.32 | 895.44 |
| 4.2–5.4 | 171.62 | 248.06 |
| 5.4–6.6 | 124.64 | 124.64 |
| Total | 4113.26 | 4100.82 |

Tidewater is a control: both artifacts have layout hash `b319daf7` and the same central terrain area, 3424.80 WU², with every sampled height band identical. The former generic-radius table (3996.87 / 3980.55 WU²) is superseded. Run `node --experimental-vm-modules scripts/measure-map3-walkable-elevation.mjs . 0.1` using the corrected sampler and the appropriate source or `INKWAVE_BUILT_SITE` artifact to reproduce the corrected values.

For comparison, the official [Crableg stage showcase](https://x.com/SplatoonJP/status/1696447601695133864) uses the grate route and lower ground for different purposes. The official [Shipshape showcase](https://x.com/SplatoonJP/status/1696809996837863810) brings the elevated side approach across the central route. These are design references only; the native games' collision/height statistics and current balance were not measured.

## Local verification

- Real composed Actor: both teams, three simulation steps (30/60/120 Hz) and four routes from the same entry: the inner deck, signal walk, side balcony, and descent through the existing grate. Measured 4.60–4.70 seconds on the direct line and 6.33–6.47 seconds on the high route with the same input harness. A faster direct path remains.
- The kiosk passage remains 2.1 units wide. A 1.7-unit trial blocked two of four swimmers at 60 Hz and was discarded. The final width passed both teams at 30/60/120 Hz, and matched the previous deck in 48 independent crossing scenarios with steering and mixed combat inputs.
- The turning landing is a single slab so a coasting squid cannot be deflected sideways by an invisible seam. Independent replay compared 2,010 boundary stops and crossings at 30/60/120 Hz. The 50 pre-existing edge drops reproduced at the same inputs; the two additional drops in the split-floor trial did not reproduce on the final candidate. A dedicated two-team regression checks the actual dry landing.
- The rebuilt deck narrowly misses the original shelf layout at the existing 2048-atlas density. For this configuration only, the deterministic retry reuses room on earlier shelves before reducing density. It adds no faces and does not discard existing paintable faces. The prior deck, other stages, and the 4096 profile keep their existing packing path.
- Re-baked Kelpline-only ambient occlusion using 64 rays per texel. Face hash `6be1b7ab`. Tidewater's baked lighting was not regenerated.
- Match win rates, device FPS, and production deployment are not inferred from these tests.
