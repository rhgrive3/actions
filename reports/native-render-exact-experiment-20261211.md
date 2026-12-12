# Native render optimization experiment — 2026-12-11

Base: 7a502bf9a17aa3f3db3566200d01812b4e440ed3. Independent reconstruction of the Gemini experiment descriptions, not its exact patches (download was unavailable). No integrated ink changes and no converter, collision, BVH, mask, chart, or game rule changes. In this integration branch, the draft candidate is opt-in via nativeRenderOpt=1; ordinary URLs and nativeRenderOpt=0 select the untouched reference path. Do not merge until final-head checks and paired replays pass.

- Display-only bitwise vertex compaction includes source position/normal/UV and the existing normal cone byte, preserves per-corner attributes and index order and does not alter the authoritative source geometry. Underlay splits are excluded to avoid duplicating shared buffers.
- Opaque material sharing is restricted to identical source texture identities, tint and channel policies across quality profiles; materials used by transparent, cutout, underlay or dynamic objects are excluded. Small opaque batches are additionally partitioned by 32 m center cells.
- Static alpha cutouts gain the existing tile culler without bypassing the AO override. The existing sphere culler and draw order are retained rather than introducing unverified AABB changes.
- Reuse an underlay ray result and release derived face-UV caches after navigation/minimap setup, allowing exact lazy regeneration. No early release before other setup consumers.
- Current code has not yet demonstrated the Gemini reported numbers or real-device performance. Four paired production replays and existing native tests are required before considering enabling it. The original R1 AABB and AO hook elision are intentionally not included; they require separate evidence. The four stages are representative, not a claim of all-23 runtime validation.

Follow-up: use a bounded numeric hash table rather than per-vertex string allocation, verify UV cache rebuild predicates, and apply a stricter per-view 0.02% changed-pixel / 17-level maximum RGB gate in addition to the existing thresholds. These are tolerance gates, not a claim of exact rendered pixels.

## Final comparison, exact head 25dd998b8610a934c1a6a04a3bcf21484fc76b54
Run: https://github.com/rhgrive3/actions/actions/runs/48782479160

| Stage | Whole-frame throughput | Max changed pixels in one view | Maximum channel delta | Verdict |
| --- | ---: | ---: | ---: | --- |
| mako | +0.709% | 0 | 0 | PASS |
| eeltail | +6.603% | 56 | 35 | REJECT |
| bluefin | -0.571% | 248 | 18 | REJECT |
| robo | -0.340% | 429 | 24 | REJECT |

Mako: 76 compacted meshes, 93,515 fewer vertices, 3,329,721 fewer display buffer bytes; 42 material aliases; 10,374 released face UV indices (848,016 bytes). Three matched active-play windows and seven bit-identical PNG views; actor/paint digests match. This is SwiftShader with an iPad High settings profile (effective balanced textures), not physical iPad measurement. All existing active native/fast/resource workflows passed on that head. All other stages retain the original renderer; no tolerance changes, no claim of all-stage completion. Source hash and device/profile admission are tested separately. The historical single-stage experiment covered the source/profile eligible for opt-in evaluation, not an admitted production stage. The four-stage paired replay requirement referred to the four representative stages in the table, not four windows on Mako. Rejected results remain in the record. The integrated branch requires independent cross-engine validation before release.
