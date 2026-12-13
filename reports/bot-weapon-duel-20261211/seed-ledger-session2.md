# Seed / namespace ledger (orchestrator-owned) — 2026-12-11 session 2
Consumed before this session: 7101–7505, 9101–9909, 11101–11505 (holdout); 101–808 dev; 4v4 ns v1..v3.
| range | role | who may use | status |
|---|---|---|---|
| 13101,13202,...,13808 | exploration / tuning 1v1 | all Muses | open (tuning; never used for final claims) |
| 101..808 | exploration (legacy dev) | all Muses | open |
| 15101,15202,...,15909 | per-change gate (orchestrator adoption) | orchestrator only | reserved; consumed when used for a decision |
| 17101,17202,...,17909 | final holdout (integrated build) | orchestrator only | reserved; consumed at final |
| 4v4 ns bot-weapon-ai-20261211-v4 | final 4v4 holdout | orchestrator / CI | reserved |
| 15101..15909 | gate | first used 13:19 for base run (all targets) + m7 examiner gate |

## Canonical notes
- 13:26 run on 8f1c018 INTERRUPTED (my pkill -f hit my own shell; signal reached the unsetsid'd runner). Before interruption: 7062 result lines; fails = late-root-20261029 (known, base also fails), boss-storm-cover (known), native-turf-start-replay "native initial spawn and first Charger launch..." (38.7 s under load 30).
- native-turf-start-replay rerun alone: canon PASS 47.6 s, base PASS 49.1 s -> load-dependent flake, not a regression.
- Final canonical must be run with setsid, on the integrated build, with other load stopped.

## Gate decisions (seeds 15101..15909, 18 pairs, base = 8f1c018 logic) — these seeds are now CONSUMED
| cand | commit | weapon | exploration Δ | gate Δ [95% CI] | decision |
|---|---|---|---|---|---|
| m7 | 7ce8c4cb5 | s3-spinner-hypershort | +0.152 [0.057,0.289] (32p) | -0.060 [-0.207,0.066] | REJECT as whole (mid-range mechanism loss); READY-only re-evaluated by m7c |
| m3 | 02728e0bc | s3-saber-heavy | +0.100 [-0.038,0.293] (16p) | +0.089 [-0.044,0.222] | ADOPT candidate (pending review m9b) |
| m4 | d12889845 | s3-roller-wide | -0.007 (16p) / +0.125 (101..808) | -0.058 [-0.194,0.061], hit 65.9->62.9 | REJECT |
| m5 | 7dcb3958b | brushes | mini +0.048 / normal +0.171 (2nd opp +0.284/+0.263) | mini -0.06 [-0.341,0.189] (hit 49->64%, opp-first 73->61), normal +0.106 [-0.188,0.444], heavy identical | ADOPT (mini uncertain, noted) |
Note: 15101..15909 are reused as the per-change gate for later INDEPENDENT changes (m8b, ...). They were never shown to Muses and no change was tuned on them; they are not used for any final claim. Final claims use 17101..17909 only.
m8b oscillation check (orchestrator): mode flips per 16 matches base->cand: roller-wide 366->371, brush-heavy 323->334, brush-mini 298->298, washtub 383->401 (6-tick sampling) -> no oscillation signature
| m8b | f4370365d | 8 targets (shared refill exit) | roller-wide +0.140 [+0.019,+0.296], brush-heavy +0.111 | washtub +0.09, saber +0.061, mini +0.08, normal -0.008, others ~0 | NOT ADOPTED AS-IS: review B1 refill<->fight per-tick oscillation (reproduced). Fix -> re-gate on 19101..19909 |
| m7c | 183e28f60 (orchestrator-built) | s3-spinner-hypershort READY+valve | -0.013 / +0.197 | -0.039 [-0.1, 0] | REJECT |
| 19101,19202,...,19909 | re-gate set for revised candidates | orchestrator only | reserved |
| m6b | 907bee830 | visible-special evade (8 targets) | trizooka deaths 221->215, 1 timeout stall | not gated | REJECT (special first-volley deaths are intrinsic; shooter mirror dies the same way 21/21) |
Reviews: m9b on m3 -> High H1 (factor fitted to Splattershot, active vs unmeasured families), H2 (false wave-harass claim) -> m3c revising.
         m9e on m5 -> Inkbrush sign-unstable (101..808 -0.143) -> m5c scoping to Octobrush only.
| m4b | none | wide roller geometry | 3 variants negative | - | NO CHANGE |
| m7d | 8b504c52f | washtub ghost hold | +0.162 [-0.098,0.462]; opp2 -0.158 (4 seeds) | gate2 19xxx: +0.075 [-0.044,0.239] | pending long-shooter 101..808 + review |
| m7d | (cont) | | long-shooter 101..808 +0.345 [0.058,0.645] improved | | ADOPT candidate pending review m9f |
| m6c | 9046b39b8 | Fluid V standoff | +0.080 / val 505..808 +0.050 | gate2 -0.056 [-0.211,0.136] | REJECT |
| m5c | 30790bed6 | Octobrush-only reach | normal +0.171/+0.201/opp2 +0.263; mini/heavy identical | gate1 normal +0.106 (fingerprint-identical); gate2 queued | ADOPT candidate |
| m5c | 30790bed6 | | | gate2 normal -0.008 [-0.266,0.252], mini/heavy identical | ADOPT (Octobrush: 4/5 sets positive) |
| m3c | 68a5294a6 | Dental 0.90xR shooter/slosher only | +0.187 [0.026,0.393] / 101..808 -0.032 | gate2 -0.089 [-0.226,0.044], hit 46->38 | pending: original m3 on gate2 for attribution |
| m3 (orig) | 02728e0bc | | | gate2 -0.078 [-0.263,0.122] | Dental standoff REJECTED overall: signs flip across seed sets (g1 +0.089, g2 -0.078; m3c g2 -0.089), blaster -0.286 for orig |
| 21101,21202,...,21909 | gate3 (N-ZAP85, no sub/special) | orchestrator only | started 15:23: base 8f1c018, m8c 19572dd12, m7e 14a0471ac, integrated brushes |
| P0 new-cond | 7a502bf vs head | 13101..13808: hyper +0.079, quick +0.213, mini +0.162*, shelter +0.002, bathtub -0.066 | CI 10p regressions not replicated; running 101..808+21xxx for hyper/shelter/bathtub |
| brella retreat | cd8a6105d | shelter-normal 34p -0.156 regression (fight-on gate) | fix: brella in RETREAT_UNCHANGED_FAMILIES; 4 brellas 32/32 identical to base | ADOPTED |
| 23101..23909 | gate4 (new cond) | orchestrator only | started: base (8f1c018) + n1 b748786ac |
| n1 | b748786ac | Fluid V cluster release | +0.284*/+0.106/+0.118 | gate4 +0.170 [-0.019,0.358] | ADOPT pending review n9 |
| n2 | f8ee58153 | Examiner no dodge-hop while charging | +0.215*/+0.013/+0.055 | gate4 +0.089 [-0.123,0.34] | ADOPT pending review n9b |
| n3 | 76da6b33c | Explosher re-spacing | +0.045/+0.109 | gate4 -0.196 [-0.378,0.005] | REJECT |
| n1 | integrated d926f9494 | review n9: no blocking; timeouts were mutual paint-wander, 0/18 on gate4 | ADOPTED |
| n4/n4b | 07d5b5024/029e7d7d3 | Dental precharge (rejected: reaction-window = fairness), swim-only -0.026/-0.032 | - | REJECT; guard test integrated |
| n2 | integrated 6e7cf208b | review n9b no blocking | ADOPTED |
| n2b | integrated b38f7d14e | hyper +0.072/+0.074/+0.170/gate -0.083; downpour +0.142/+0.172/-0.067/gate +0.186* | ADOPTED (3/4 positive each, reviewed mechanism) |
| n5 | 86e49aba2 | readiness = each module release rule (charger legacy) | cd8->strict non-charger mixed: s1 ~+, s2 mostly - (Fluid V -0.037/-0.053, mini -0.076/-0.109) | - | REJECT (no measurable benefit, wide shared change); audit findings recorded |
| FINAL | 20e537dfe | 17101..17505 CI 1v1 + 4v4 v4 pushed 18:56 | consumed by final validation |
| 17606..17909 | final local holdout (12 weapons) | started 18:56 | consumed by final |
