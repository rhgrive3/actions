# Hidden form matrix propagation budget — 2026-12-04

Base: 303f6a0d507a4a220af94ef7a7c9363a8a0a4841. Immutable built artifact 15202412997, run 46007199781.

Only explicitly hidden Character kid/squidRoot scene propagation is deferred during the game composer. The visibility setter recovers skipped transforms before a same-pass reveal. Direct world queries, fixed-step motion, IK, projectile logic, geometry, materials, LOD, and shadow policy are unchanged. Registration is per Character with weak ownership; replaced form nodes and disposal restore the original descriptors.

Local validation: production module installed after existing quality hooks against the base build; exact visible-state hash parity for 900 render frames / 1,125 simulation ticks with Wasm and 600 / 750 without Wasm. Four composer/direct-query adversarial cases had zero coordinate delta. Eight lifecycle and scope tests passed using the emitted Three.js implementation. The earlier prototype's paired traversal benchmark saved 14–84% of matrix propagation time across four conditions; this is not a full game or iPad FPS claim.

Unverified: full rebuilt-site CI, GPU pixels/shadow output, real native stage matches, online and iPad hardware. No gameplay or reference calibration changes are intended. Do not treat CPU fixture parity as a Splatoon 3 hardware comparison.
