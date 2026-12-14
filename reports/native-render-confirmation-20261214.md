# Native rendering follow-up — 2026-12-14

Final historical run [48952785689](https://github.com/rhgrive3/actions/actions/runs/48952785689): 12/16 jobs passed. Candidate profiles selected for confirmation, not admission:

| Stage | Profile | Chromium | WebKit |
|---|---|---:|---:|
| Eeltail | page-cache | +1.217% | +13.431% |
| Mako | cache-frame | +0.150% | +10.623% |
| Robo | original | +3.379%, +2.565% | +24.552%, +0.511% |

Bluefin page-only failed its second WebKit pair (-1.632%). Mako compact-only and page-compact changed pixels in WebKit. Eeltail cache-only regressed in Chromium. None of these failed combinations is selected; no default renderer changes. The prior single-experiment series is independent and effects must not be added.

Run only the three cross-engine candidates (six jobs) against the current source with two opposite-order full replays per job. All requested effects must activate; every pair must preserve exact seven-view pixels, actor/paint state, and non-regressing total frame throughput. No mean can conceal a failure. Software GL results are not physical iPad measurements; real-device FPS is still required for a device-specific claim. The Mako reload-only improvement is separate (#2134).

## Final confirmation 49216129024 and adoption

| Stage/profile | Chromium pairs | WebKit pairs | Decision |
|---|---|---|---|
| Eeltail page-cache | +1.473%, +1.703% | +12.061%, -1.648% | reject |
| Mako cache-frame | +0.001%, -1.255% | +11.658%, +1.981% | reject |
| Robo original | +4.189%, +4.210% | +23.900%, +1.352% | adopt candidate |

[Run 49216129024](https://github.com/rhgrive3/actions/actions/runs/49216129024). Robo's four pairs all passed exact pixels, actor/paint state and activation. The production implementation attaches its immutable profile to the pinned Robo level only when initially activated on iPad/iOS/touch High. Explicit experiment URLs and baseline opt-out disable it; other stages and quality profiles do not inherit it. Profile is latched for the world lifetime, including texture changes. Only Robo two-engine opposite-order A/B is repeated, with ordinary URL as candidate and explicit opt-out as baseline, requiring unchanged exact image/semantic gates. No physical-device FPS claim.
