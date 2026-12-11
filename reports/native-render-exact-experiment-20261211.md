# Native render optimization experiment — 2026-12-11

Base: 7a502bf9a17aa3f3db3566200d01812b4e440ed3. Independent reconstruction of the Gemini experiment descriptions, not its exact patches (download was unavailable). No integrated ink changes and no converter, collision, BVH, mask, chart, or game rule changes. The draft candidate is enabled by its ordinary browser URL; nativeRenderOpt=0 selects the untouched reference path. Do not merge until final-head checks and paired replays pass.

- Display-only bitwise vertex compaction includes source position/normal/UV and the existing normal cone byte, preserves per-corner attributes and index order and does not alter the authoritative source geometry. Underlay splits are excluded to avoid duplicating shared buffers.
- Opaque material sharing is restricted to identical source texture identities, tint and channel policies across quality profiles; materials used by transparent, cutout, underlay or dynamic objects are excluded. Small opaque batches are additionally partitioned by 32 m center cells.
- Static alpha cutouts gain the existing tile culler without bypassing the AO override. The existing sphere culler and draw order are retained rather than introducing unverified AABB changes.
- Reuse an underlay ray result and release derived face-UV caches after navigation/minimap setup, allowing exact lazy regeneration. No early release before other setup consumers.
- Current code has not yet demonstrated the Gemini reported numbers or real-device performance. Four paired production replays and existing native tests are required before considering enabling it. The original R1 AABB and AO hook elision are intentionally not included; they require separate evidence. The four stages are representative, not a claim of all-23 runtime validation.

Follow-up: use a bounded numeric hash table rather than per-vertex string allocation, verify UV cache rebuild predicates, and apply a stricter per-view 0.02% changed-pixel / 17-level maximum RGB gate in addition to the existing thresholds. These are tolerance gates, not a claim of exact rendered pixels.
