# Bot stage x rule audit (30 matches, 0 errors)

> Historical output from the original `5543770` gameplay audit. The generated tables and flags below are unchanged. Per-minute rates with less than 60 seconds of match/controllable time and the derived outliers are uncorrected; any `/min` on `stuckSec` means seconds per bot per match. Clam Blitz `objShare`/off-objective stalls used only the defending goal; `undefined` for Clam Blitz `near obj` is missing data, not zero. See the [audit README](README.md) for scope and limitations.

## By stage
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| halyard | 64 | 0.96 | 633 | 1.36 | 0.46 | 0.2 | 0.09 | 0.38 | 30.95 | 15.07 | 41.35 | 42.81 | 93.79 |
| native:mincemeat | 48 | 0.96 | 1637 | 0.64 | 0.59 | 0.16 | 0.06 | 0.38 | 35.79 | 8.64 | 69.8 | 51.6 | 8.53 |
| native:scorch | 64 | 0.94 | 829 | 2.05 | 0.61 | 0.14 | 0 | 0.31 | 38.06 | 5.2 | 124.88 | 35.47 | 60.36 |
| scorch | 64 | 0.99 | 933 | 0.77 | 0.63 | 0.15 | 0.03 | 0.22 | 18.15 | 11.74 | 34.15 | 41.09 | 16.7 |

## By rule
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clams | 64 | 0.98 | 1156 | 1.49 | 0.61 | 0.08 | 0.02 | 0.18 | 8.74 | 4.44 | 72.57 | 39.12 | 37.89 |
| rainmaker | 64 | 0.93 | 896 | 0.32 | 0.59 | 0.17 | 0.02 | 0.92 | 96.83 | 4.28 | 48.01 | 24.02 | 0.09 |
| tower | 48 | 0.99 | 656 | 2.13 | 0.53 | 0.19 | 0.08 | 0.07 | 5.67 | 22.86 | 116.16 | 58.72 | 150.25 |
| zones | 64 | 0.97 | 1079 | 1.24 | 0.55 | 0.21 | 0.06 | 0.04 | 4.17 | 12.63 | 45.02 | 50.88 | 26.58 |

## By family
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| blaster | 23 | 1.03 | 759 | 0 | 0.58 | 0.19 | 0.03 | 0.15 | 11.95 | 12.16 | 83.89 | 59.26 | 103.28 |
| brella | 14 | 0.88 | 829 | 1.11 | 0.54 | 0.16 | 0.1 | 0.05 | 6.24 | 13.26 | 147.63 | 69.42 | 54.31 |
| brush | 14 | 0.81 | 739 | 0.11 | 0.6 | 0.1 | 0.05 | 0.56 | 37.66 | 4.41 | 27.95 | 16.89 | 7.91 |
| charger | 31 | 1.28 | 692 | 0.35 | 0.53 | 0.19 | 0 | 0.15 | 13.87 | 15.32 | 42.18 | 30.7 | 95.54 |
| dualies | 32 | 0.95 | 969 | 4.52 | 0.56 | 0.11 | 0.02 | 0.47 | 21.66 | 10.82 | 73.64 | 29.71 | 7.44 |
| roller | 19 | 0.9 | 853 | 0.03 | 0.57 | 0.14 | 0 | 0.6 | 66.46 | 3.86 | 38.99 | 29.07 | 29.19 |
| shooter | 42 | 0.99 | 1004 | 1.11 | 0.56 | 0.18 | 0.06 | 0.44 | 56.83 | 6.68 | 72.33 | 43.32 | 70.53 |
| slosher | 21 | 1.1 | 1388 | 2.26 | 0.53 | 0.18 | 0.03 | 0.51 | 44.98 | 5.02 | 95.86 | 45.88 | 35.73 |
| splatana | 16 | 0.48 | 1020 | 0.56 | 0.64 | 0.12 | 0.17 | 0.13 | 22.54 | 25.34 | 42.92 | 50.31 | 8.62 |
| splatling | 19 | 1 | 1359 | 0.11 | 0.6 | 0.23 | 0.04 | 0.11 | 10.07 | 9.97 | 59.13 | 52.69 | 2.98 |
| stringer | 9 | 0.72 | 1148 | 2.17 | 0.71 | 0.14 | 0.07 | 0 | 15.26 | 6.74 | 57.82 | 55.74 | 48.39 |

## Ranked matches
| match | counts | winner | sec | near obj (t0,t1) | holding (t0,t1) |
|---|---|---|---|---|---|
| halyard.clams.s0 | 100-20 | null | 90 | undefined | undefined |
| halyard.clams.s1 | 55-62 | null | 90 | undefined | undefined |
| halyard.rainmaker.s0 | 83-84 | null | 90 | 0.27,0.62 | 0.15,0.2 |
| halyard.rainmaker.s1 | 32-100 | null | 90 | 0.48,0.44 | 0.22,0.09 |
| halyard.tower.s0 | 93-61 | null | 90 | 0.46,0.71 | 0.16,0.41 |
| halyard.tower.s1 | 0-67 | 0 | 85.18 | 0.73,0.22 | 0.69,0.18 |
| halyard.zones.s0 | 97-89 | null | 90 | 0.29,0.24 | 0.75,0.89 |
| halyard.zones.s1 | 95-80 | null | 90 | 0.35,0.38 | 0.51,0.87 |
| native-mincemeat.clams.s0 | 74-80 | null | 90 | undefined | undefined |
| native-mincemeat.clams.s1 | 80-100 | null | 90 | undefined | undefined |
| native-mincemeat.rainmaker.s0 | 100-66 | null | 90 | 0.54,0.3 | 0.11,0.05 |
| native-mincemeat.rainmaker.s1 | 100-93 | null | 90 | 0.54,0.08 | 0.37,0.01 |
| native-mincemeat.zones.s0 | 0-100 | 0 | 74.15 | 0.88,0.02 | 0.81,0 |
| native-mincemeat.zones.s1 | 55-49 | null | 90 | 0.4,0.26 | 0.34,0.38 |
| native-scorch.clams.s0 | 68-77 | null | 90 | undefined | undefined |
| native-scorch.clams.s1 | 65-59 | null | 90 | undefined | undefined |
| native-scorch.rainmaker.s0 | 96-80 | null | 90 | 0.16,0.34 | 0.08,0.27 |
| native-scorch.rainmaker.s1 | 89-95 | null | 90 | 0.35,0.22 | 0.2,0.11 |
| native-scorch.tower.s0 | 0-100 | 0 | 67.58 | 0.79,0.11 | 0.76,0 |
| native-scorch.tower.s1 | 69-100 | null | 90 | 0.77,0.15 | 0.33,0 |
| native-scorch.zones.s0 | 18-84 | null | 90 | 0.57,0.14 | 0.55,0.11 |
| native-scorch.zones.s1 | 100-0 | 1 | 78.32 | 0.02,0.55 | 0,0.77 |
| scorch.clams.s0 | 68-77 | null | 90 | undefined | undefined |
| scorch.clams.s1 | 74-100 | null | 90 | undefined | undefined |
| scorch.rainmaker.s0 | 88-74 | null | 90 | 0.33,0.39 | 0.1,0.18 |
| scorch.rainmaker.s1 | 96-91 | null | 90 | 0.36,0.2 | 0.1,0.08 |
| scorch.tower.s0 | 100-100 | null | 90 | 0.03,0.13 | 0,0 |
| scorch.tower.s1 | 23-100 | null | 90 | 0.4,0.18 | 0.24,0.03 |
| scorch.zones.s0 | 29-85 | null | 90 | 0.57,0.25 | 0.67,0.29 |
| scorch.zones.s1 | 87-46 | null | 90 | 0.28,0.57 | 0.24,0.73 |

## Flags (top 60)
- [stuck-bot] halyard clams s3-maneuver-stepper: 52.5s not moving off objective (halyard.clams.s0)
- [stuck-spot] native:scorch @-18,2,-9: 45s, 2 bots in 2 matches, brain={"ranked":90}, weapons=s3-maneuver-dual/s3-shooter-quicklong
- [stuck-bot] native:scorch tower s3-slosher-washtub: 41s not moving off objective (native-scorch.tower.s0)
- [stuck-bot] native:scorch tower s3-maneuver-dual: 30s not moving off objective (native-scorch.tower.s0)
- [uncredited-death] halyard: 9/217 deaths without an enemy splat; e.g. rainmaker/s3-blaster-long (3.17,3.8,1.04) brain=paint cause=rainmaker-shield; rainmaker/s3-maneuver-short (10.22,1.3,1.63) brain=paint cause=rainmaker-shield; rainmaker/s3-shooter-long (-3.62,1.3,3.28) brain=paint cause=rainmaker-shield
- [uncredited-death] native:scorch: 8/140 deaths without an enemy splat; e.g. clams/s3-maneuver-gallon (-7.2,-1.52,69.79) brain=paint cause=water; clams/s3-shooter-heavy (7.22,-1.54,-69.79) brain=paint cause=water; clams/s3-spinner-downpour (-7.2,-1.51,69.79) brain=paint cause=water
- [stuck-spot] halyard @12,1,15: 21.5s, 2 bots in 2 matches, brain={"ranked":39,"refill":4}, weapons=s3-charger-keeper/s3-stringer-short
- [no-progress] scorch tower: count stays 100-100 for 90s, events={}, presence=[0.03,0.13] (scorch.tower.s0)
- [stuck-bot] native:scorch zones s3-maneuver-dual: 19.5s not moving off objective (native-scorch.zones.s1)
- [stuck-bot] native:scorch tower s3-shooter-quicklong: 16.5s not moving off objective (native-scorch.tower.s1)
- [stuck-bot] halyard zones s3-stringer-short: 15s not moving off objective (halyard.zones.s1)
- [objective-ignored] scorch tower: teams near objective [0.03,0.13] of the time (scorch.tower.s0)
- [uncredited-death] native:mincemeat: 4/97 deaths without an enemy splat; e.g. rainmaker/s3-charger-long (-1.42,1.5,-18.62) brain=paint cause=rainmaker-shield; rainmaker/s3-maneuver-short (-0.83,1.5,-14.56) brain=paint cause=rainmaker-shield; rainmaker/s3-slosher-bathtub (-16.02,1.57,-13.83) brain=paint cause=rainmaker-timeout
- [stuck-spot] scorch @-3,3,36: 11s, 2 bots in 2 matches, brain={"ranked":22}, weapons=s3-maneuver-long/s3-shelter-compact
- [stuck-spot] native:mincemeat @3,6,-18: 10.5s, 2 bots in 2 matches, brain={"ranked":21}, weapons=s3-shooter-long/s3-shooter-triplemiddle
- [stuck-spot] scorch @3,3,36: 10s, 2 bots in 2 matches, brain={"ranked":20}, weapons=s3-shooter-long/s3-stringer-short
- [home-only] halyard rainmaker s3-shooter-quicklong: max advance 0.47 (0=own pad, 1=enemy pad), 1K/4D (halyard.rainmaker.s1)
- [home-only] halyard rainmaker s3-roller-wide: max advance 0.49 (0=own pad, 1=enemy pad), 4K/5D (halyard.rainmaker.s1)
- [home-only] native:mincemeat clams s3-spinner-downpour: max advance 0.45 (0=own pad, 1=enemy pad), 1K/1D (native-mincemeat.clams.s1)
- [home-only] native:mincemeat rainmaker s3-spinner-hyper: max advance 0.39 (0=own pad, 1=enemy pad), 3K/2D (native-mincemeat.rainmaker.s0)
- [home-only] native:mincemeat rainmaker s3-charger-pencil: max advance 0.42 (0=own pad, 1=enemy pad), 1K/3D (native-mincemeat.rainmaker.s0)
- [home-only] native:mincemeat rainmaker s3-spinner-serein: max advance 0.47 (0=own pad, 1=enemy pad), 2K/3D (native-mincemeat.rainmaker.s0)
- [home-only] native:mincemeat rainmaker s3-maneuver-gallon: max advance 0.45 (0=own pad, 1=enemy pad), 5K/1D (native-mincemeat.rainmaker.s0)
- [home-only] native:mincemeat rainmaker s3-brush-normal: max advance 0.44 (0=own pad, 1=enemy pad), 6K/3D (native-mincemeat.rainmaker.s1)
- [home-only] native:mincemeat rainmaker s3-spinner-quick: max advance 0.48 (0=own pad, 1=enemy pad), 1K/2D (native-mincemeat.rainmaker.s1)
- [home-only] native:mincemeat rainmaker s3-shooter-first: max advance 0.43 (0=own pad, 1=enemy pad), 2K/3D (native-mincemeat.rainmaker.s1)
- [home-only] native:mincemeat zones s3-shooter-long: max advance 0.44 (0=own pad, 1=enemy pad), 7K/1D (native-mincemeat.zones.s0)
- [home-only] native:mincemeat zones s3-spinner-serein: max advance 0.45 (0=own pad, 1=enemy pad), 3K/0D (native-mincemeat.zones.s0)
- [home-only] native:mincemeat zones s3-saber-lite: max advance 0.46 (0=own pad, 1=enemy pad), 0K/0D (native-mincemeat.zones.s0)
- [home-only] native:mincemeat zones s3-slosher-washtub: max advance 0.44 (0=own pad, 1=enemy pad), 0K/3D (native-mincemeat.zones.s1)
- [home-only] native:scorch rainmaker s3-slosher-washtub: max advance 0.48 (0=own pad, 1=enemy pad), 2K/3D (native-scorch.rainmaker.s1)
- [home-only] native:scorch tower s3-blaster-short: max advance 0.49 (0=own pad, 1=enemy pad), 1K/3D (native-scorch.tower.s0)
- [home-only] native:scorch tower s3-brush-heavy: max advance 0.48 (0=own pad, 1=enemy pad), 1K/2D (native-scorch.tower.s0)
- [home-only] native:scorch tower s3-slosher-washtub: max advance 0.45 (0=own pad, 1=enemy pad), 0K/0D (native-scorch.tower.s0)
- [home-only] native:scorch tower s3-maneuver-gallon: max advance 0.44 (0=own pad, 1=enemy pad), 0K/3D (native-scorch.tower.s0)
- [home-only] native:scorch tower s3-maneuver-long: max advance 0.47 (0=own pad, 1=enemy pad), 1K/3D (native-scorch.tower.s1)
- [home-only] native:scorch tower s3-brush-heavy: max advance 0.49 (0=own pad, 1=enemy pad), 2K/3D (native-scorch.tower.s1)
- [home-only] native:scorch tower s3-charger-keeper: max advance 0.48 (0=own pad, 1=enemy pad), 2K/4D (native-scorch.tower.s1)
- [home-only] native:scorch zones s3-shelter-wide: max advance 0.49 (0=own pad, 1=enemy pad), 1K/2D (native-scorch.zones.s0)
- [home-only] native:scorch zones s3-saber-normal: max advance 0.49 (0=own pad, 1=enemy pad), 0K/4D (native-scorch.zones.s0)
- [home-only] native:scorch zones s3-maneuver-gallon: max advance 0.48 (0=own pad, 1=enemy pad), 2K/4D (native-scorch.zones.s0)
- [home-only] native:scorch zones s3-shooter-triplequick: max advance 0.45 (0=own pad, 1=enemy pad), 2K/4D (native-scorch.zones.s1)
- [home-only] native:scorch zones s3-saber-lite: max advance 0.46 (0=own pad, 1=enemy pad), 0K/3D (native-scorch.zones.s1)
- [home-only] native:scorch zones s3-maneuver-stepper: max advance 0.45 (0=own pad, 1=enemy pad), 0K/3D (native-scorch.zones.s1)
- [home-only] native:scorch zones s3-maneuver-dual: max advance 0.49 (0=own pad, 1=enemy pad), 1K/1D (native-scorch.zones.s1)
- [home-only] scorch tower s3-brush-heavy: max advance 0.4 (0=own pad, 1=enemy pad), 0K/1D (scorch.tower.s0)
- [home-only] scorch tower s3-charger-keeper: max advance 0.45 (0=own pad, 1=enemy pad), 2K/2D (scorch.tower.s0)
- [home-only] scorch tower s3-shooter-long: max advance 0.47 (0=own pad, 1=enemy pad), 4K/0D (scorch.tower.s0)
- [home-only] scorch tower s3-stringer-short: max advance 0.47 (0=own pad, 1=enemy pad), 2K/4D (scorch.tower.s1)
- [home-only] scorch tower s3-stringer-normal: max advance 0.44 (0=own pad, 1=enemy pad), 2K/3D (scorch.tower.s1)
- [home-only] scorch zones s3-slosher-washtub: max advance 0.47 (0=own pad, 1=enemy pad), 0K/5D (scorch.zones.s1)
- [stuck-spot] native:scorch @-15,3,-9: 9s, 2 bots in 2 matches, brain={"ranked":18}, weapons=s3-shooter-flash/s3-maneuver-gallon
- [uncredited-death] scorch: 3/232 deaths without an enemy splat; e.g. rainmaker/s3-maneuver-stepper (-2.81,0,4.78) brain=paint cause=rainmaker-shield; rainmaker/s3-slosher-diffusion (-5.93,0,5.61) brain=paint cause=rainmaker-shield; rainmaker/s3-spinner-downpour (-7.51,0,-2.69) brain=paint cause=rainmaker-shield
- [family-outlier] dualies stuckSec: 4.52 /min vs median 0.56 (n=32)
- [family-outlier] slosher stuckSec: 2.26 /min vs median 0.56 (n=21)
- [family-outlier] stringer stuckSec: 2.17 /min vs median 0.56 (n=9)
- [family-outlier] roller movementStallTicks: 66.46 /min vs median 21.66 (n=19)
