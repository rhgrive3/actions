# Optional native Turf judge packs
These v2 sidecars precompute classification and the detail-plane table for an already-admitted static prebuilt
stage. They contain no texture, source mesh or ownership data. Each cell stores
one judge-exclusion bit; each face stores one UV-cache warm bit and a little-endian
16-bit detail plane id (zero means none). One bit per plane selects the shared
horizontal projection instead of the first member's original basis. The live
code still builds the same UV indices and reconstructs the same ordered planes
from the original face vectors. The collision mesh, ink
ownership, water rule, score formula and runtime geometry are unchanged.

Regenerate after supported source/rule changes (Node + esbuild, exact restored
LFS records): `node patches/native-stages/tools/precompute-turf.mjs inkblot crableg`.
The generator uses the composed gameplay modules and checks every original
stage chunk. Run it twice and compare the resulting files. Rebuild the game;
ensure the emitted manifest admits the intended pair and compare loaded levels
to a baseline with the optional requests blocked. No pack is used on
browser-converted or edited stage inputs. For Pages, the original record
identity governs admission before texture-only transport rewriting; the emitted
record still has its own exact digest.

A build with absent/stale packs, or a browser with missing, invalid, or too-slow
optional data, computes Turf eligibility the old way without extending the
geometry wait. A malformed plane table also runs the original classifier and
plane grouper. The compressed and decoded lengths and SHA-256 receipts are
separate. Current water height and post-restoration face/cell shape must match.
The offline Turf match Worker normally reuses a verified copy of the pack
that the page applied, without fetching it again or transferring the page’s
own buffer. Missing, disallowed, invalid, late or unsupported handoffs fall
back to the existing classification and plane-grouping path.
