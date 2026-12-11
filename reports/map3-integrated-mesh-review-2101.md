# MAP3 integrated mesh optimization review candidate

Base: 6f793881d32a15cb1c0b7d7fbc09b73849615e33 (PR #2101). Independently reviewed candidates: 59ffd105 and 31f9145e.

Conservative integration: shared exact-attribute compaction, source-UV-preserving cylinder cap triangulation, certified piecewise-cubic centerline chord bounds with fallback, duplicate rail / fully buried fender omission, hatch offset correction. Original radial tessellation, closed caps, leaf allocation count, ground geometry, art collider definitions and paint data retained. The option optimizeMeshes=false provides a diagnostic baseline. Buried/duplicate parts retain their original UUID allocation count. No separate meshoptimizer dependency.

Executed against actual vendored Three r186 and latest stage definitions, with the unmodified production spatial partition adapter also evaluated. All eight stage/quality/composition combinations retained the baseline PRNG count/state and draw counts, finite attributes, valid indices and conservative bounding volumes. The disabled path matched original geometry metrics and PRNG state. These are geometry executions, not a full browser or hardware GPU benchmark.

| Mode | Stage | Quality | Triangles before/after | Vertices before/after | Buffer bytes before/after | Draws | RNG calls |
|---|---|---|---:|---:|---:|---:|---:|
| raw | Tidewater | high | 146708/138788 | 236106/202149 | 11815632/10226868 | 7 | 35596 |
| raw | Tidewater | low | 135188/127268 | 219644/188651 | 10983592/9525244 | 7 | 35596 |
| raw | Kelpline | high | 130864/122692 | 232048/190168 | 11609768/9682856 | 8 | 35800 |
| raw | Kelpline | low | 127432/119444 | 227164/186480 | 11360600/9488424 | 8 | 35800 |
| spatial adapter | Tidewater | high | 146708/138788 | 236106/202149 | 11268912/9727284 | 15 | 35660 |
| spatial adapter | Tidewater | low | 135188/127268 | 219644/188651 | 10475464/9064252 | 15 | 35660 |
| spatial adapter | Kelpline | high | 130864/122692 | 232048/190168 | 10995296/9103544 | 16 | 35864 |
| spatial adapter | Kelpline | low | 127432/119444 | 227164/186480 | 10759808/8921784 | 16 | 35864 |

Open gates: full repository test/CI, official browser scripts, deterministic paint/physics replay, multi-view screenshot comparison and actual hardware GPU timing. The curve bound certifies the centerline, not every surface pixel; the optimized geometry is not pixel-identical. Do not merge on this receipt alone.
