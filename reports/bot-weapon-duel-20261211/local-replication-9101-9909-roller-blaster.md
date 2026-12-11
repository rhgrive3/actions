# 1v1 duel comparison

base `7a502bf9a17aa3f3db3566200d01812b4e440ed3` → candidate `d124d8f072bcae8ce57944b66521c3f78fa70abc`

| weapon | pairs | base K-D (K/D) | cand K-D (K/D) | ΔK/D [95% CI] | wins base→cand | hit% base→cand | bot CPU ms/tick base→cand | verdict |
|---|---:|---|---|---|---|---|---|---|
| s3-roller-wide | 18 | 56-83 (0.675) | 40-89 (0.449) | -0.225 [-0.398, -0.069] | 4→1 | 62.3→53.5 | 0.2121→0.2042 | regressed |
| s3-blaster-precision | 18 | 59-84 (0.702) | 50-85 (0.588) | -0.114 [-0.214, -0.036] | 4→3 | 52.3→49.0 | 0.216→0.1993 | regressed |
