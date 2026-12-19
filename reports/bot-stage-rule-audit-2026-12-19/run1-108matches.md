# Bot stage x rule audit (108 matches, 0 errors)

> Historical output from the original `5543770` gameplay audit. The generated tables and flags below are unchanged. Per-minute rates with less than 60 seconds of match/controllable time and the derived outliers are uncorrected; any `/min` on `stuckSec` means seconds per bot per match. Clam Blitz `objShare`/off-objective stalls used only the defending goal; `undefined` for Clam Blitz `near obj` is missing data, not zero. See the [audit README](README.md) for scope and limitations.

## By stage
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| cargo | 80 | 0.99 | 985 | 0.97 | 0.48 | 0.21 | 0.16 | 0.35 | 32.46 | 24.94 | 38.32 | 26.23 | 95.98 |
| halyard | 80 | 0.96 | 710 | 0.98 | 0.47 | 0.13 | 0.08 | 0.35 | 25.06 | 14.97 | 41.19 | 40.89 | 33.59 |
| kelpline | 80 | 0.99 | 1394 | 0.78 | 0.57 | 0.1 | 0.11 | 0.25 | 37.9 | 30.81 | 58.33 | 45.51 | 100.56 |
| native:eeltail | 80 | 0.99 | 1396 | 1.33 | 0.66 | 0.13 | 0.04 | 0.47 | 40.54 | 4.55 | 95.44 | 43.8 | 42.46 |
| native:hammerhead | 80 | 0.98 | 1038 | 1.23 | 0.64 | 0.12 | 0.08 | 0.53 | 50.03 | 7.13 | 93.14 | 40.71 | 20.19 |
| native:mincemeat | 64 | 0.98 | 1635 | 0.7 | 0.63 | 0.1 | 0.05 | 0.55 | 38.17 | 3.82 | 84.01 | 33.04 | 2.39 |
| native:museum | 80 | 0.99 | 1000 | 1.68 | 0.66 | 0.12 | 0.12 | 0.28 | 28.26 | 8.18 | 67.2 | 27.25 | 33.14 |
| native:scorch | 80 | 0.95 | 1098 | 1.4 | 0.63 | 0.1 | 0.01 | 0.43 | 31.5 | 4.53 | 99.45 | 31.06 | 61.96 |
| native:undertow | 80 | 0.99 | 974 | 0.51 | 0.7 | 0.11 | 0.03 | 0.21 | 17.24 | 5.94 | 82.26 | 34.34 | 19.72 |
| scorch | 80 | 0.98 | 951 | 1.19 | 0.61 | 0.11 | 0.05 | 0.2 | 16.19 | 10.5 | 33.46 | 24.88 | 10.01 |
| tidewater | 80 | 0.98 | 1211 | 0.81 | 0.57 | 0.13 | 0.09 | 0.26 | 25.46 | 15.82 | 48.43 | 44.76 | 76.13 |

## By rule
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clams | 176 | 0.99 | 1146 | 0.94 | 0.64 | 0.1 | 0.05 | 0.29 | 19.44 | 6.77 | 69.03 | 35.41 | 22.77 |
| rainmaker | 176 | 0.94 | 962 | 0.79 | 0.59 | 0.16 | 0.03 | 0.9 | 85.73 | 5.66 | 54.78 | 24.35 | 0.88 |
| tower | 160 | 0.99 | 791 | 0.45 | 0.57 | 0.23 | 0.11 | 0.17 | 14.59 | 22.97 | 88.83 | 43.69 | 184.93 |
| turf | 176 | 0.99 | 1540 | 0.64 | 0.68 | 0 | 0.15 | 0.23 | 26.3 | 18.92 | 70.29 | 35.92 | 6.45 |
| zones | 176 | 1 | 1117 | 2.42 | 0.53 | 0.14 | 0.04 | 0.14 | 7.62 | 7.05 | 54.43 | 39.99 | 27.08 |

## By family
| key | n | kd | turf | stuckSec | homeShare | objShare | wallPinEvents | ledgeStallEvents | movementStallTicks | wallPushTicks | ditherTicks | loopTicks | idleTicks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| blaster | 88 | 0.88 | 957 | 1.08 | 0.62 | 0.13 | 0.05 | 0.41 | 27.55 | 8.73 | 70.04 | 37.17 | 25.14 |
| brella | 63 | 0.8 | 1171 | 0.62 | 0.64 | 0.11 | 0.08 | 0.17 | 17.91 | 7.55 | 71.82 | 25.62 | 41.91 |
| brush | 52 | 0.97 | 961 | 2.38 | 0.64 | 0.11 | 0.18 | 1.31 | 101.83 | 15.49 | 42.88 | 24.75 | 82.3 |
| charger | 108 | 1.42 | 790 | 1.04 | 0.58 | 0.13 | 0.01 | 0.05 | 4.42 | 5.83 | 56.38 | 40.11 | 32.69 |
| dualies | 81 | 0.93 | 1215 | 1.14 | 0.58 | 0.1 | 0.08 | 0.71 | 39.41 | 15.96 | 60.03 | 27.87 | 50.27 |
| roller | 78 | 1.13 | 1080 | 0.38 | 0.61 | 0.14 | 0.1 | 0.74 | 65.62 | 9.9 | 60.58 | 26.18 | 44.93 |
| shooter | 161 | 0.87 | 1095 | 0.86 | 0.61 | 0.13 | 0.1 | 0.22 | 32.04 | 14.22 | 86.95 | 38.93 | 53.66 |
| slosher | 89 | 0.98 | 1302 | 1.37 | 0.56 | 0.15 | 0.05 | 0.24 | 25.54 | 12.34 | 64.85 | 38.22 | 77.22 |
| splatana | 39 | 0.55 | 960 | 1.63 | 0.6 | 0.09 | 0.1 | 0.09 | 7.93 | 8.74 | 65.57 | 45.12 | 37.35 |
| splatling | 56 | 1.1 | 1564 | 0.98 | 0.58 | 0.13 | 0.05 | 0.1 | 23.38 | 28.14 | 46.87 | 41.35 | 14.67 |
| stringer | 49 | 1.05 | 1472 | 0.92 | 0.61 | 0.1 | 0.03 | 0.01 | 2.61 | 7.89 | 89.93 | 47.33 | 33.15 |

## Ranked matches
| match | counts | winner | sec | near obj (t0,t1) | holding (t0,t1) |
|---|---|---|---|---|---|
| cargo.clams.s0 | 100-53 | null | 90 | undefined | undefined |
| cargo.clams.s1 | 53-100 | null | 90 | undefined | undefined |
| cargo.rainmaker.s0 | 52-100 | null | 90 | 0.46,0.46 | 0.2,0.13 |
| cargo.rainmaker.s1 | 88-83 | null | 90 | 0.3,0.32 | 0.16,0.05 |
| cargo.tower.s0 | 61-79 | null | 90 | 0.58,0.66 | 0.22,0.07 |
| cargo.tower.s1 | 95-27 | null | 90 | 0.62,0.81 | 0.02,0.21 |
| cargo.zones.s0 | 82-73 | null | 90 | 0.48,0.54 | 0.45,0.58 |
| cargo.zones.s1 | 91-70 | null | 90 | 0.54,0.41 | 0.43,0.5 |
| halyard.clams.s0 | 80-55 | null | 90 | undefined | undefined |
| halyard.clams.s1 | 56-100 | null | 90 | undefined | undefined |
| halyard.rainmaker.s0 | 59-96 | null | 90 | 0.48,0.35 | 0.25,0.17 |
| halyard.rainmaker.s1 | 84-85 | null | 90 | 0.29,0.27 | 0.05,0.1 |
| halyard.tower.s0 | 58-92 | null | 90 | 0.59,0.52 | 0.38,0.19 |
| halyard.tower.s1 | 87-70 | null | 90 | 0.61,0.48 | 0.23,0.25 |
| halyard.zones.s0 | 96-72 | null | 90 | 0.38,0.24 | 0.68,0.87 |
| halyard.zones.s1 | 69-86 | null | 90 | 0.29,0.23 | 0.86,0.57 |
| kelpline.clams.s0 | 77-100 | null | 90 | undefined | undefined |
| kelpline.clams.s1 | 100-64 | null | 90 | undefined | undefined |
| kelpline.rainmaker.s0 | 98-57 | null | 90 | 0.3,0.4 | 0.16,0.31 |
| kelpline.rainmaker.s1 | 100-94 | null | 90 | 0.13,0.22 | 0.04,0.05 |
| kelpline.tower.s0 | 45-38 | null | 90 | 0.49,0.42 | 0.44,0.35 |
| kelpline.tower.s1 | 5-82 | null | 90 | 0.59,0.36 | 0.52,0.34 |
| kelpline.zones.s0 | 66-23 | null | 90 | 0.25,0.37 | 0.28,0.59 |
| kelpline.zones.s1 | 51-63 | null | 90 | 0.18,0.25 | 0.62,0.36 |
| native-eeltail.clams.s0 | 80-57 | null | 90 | undefined | undefined |
| native-eeltail.clams.s1 | 46-100 | null | 90 | undefined | undefined |
| native-eeltail.rainmaker.s0 | 100-16 | null | 90 | 0.28,0.38 | 0.11,0.23 |
| native-eeltail.rainmaker.s1 | 32-95 | null | 90 | 0.4,0.27 | 0.25,0.11 |
| native-eeltail.tower.s0 | 35-99 | null | 90 | 0.65,0.29 | 0.31,0.01 |
| native-eeltail.tower.s1 | 94-44 | null | 90 | 0.37,0.57 | 0.1,0.25 |
| native-eeltail.zones.s0 | 64-50 | null | 90 | 0.12,0.38 | 0.24,0.45 |
| native-eeltail.zones.s1 | 63-27 | null | 90 | 0.27,0.41 | 0.25,0.49 |
| native-hammerhead.clams.s0 | 56-77 | null | 90 | undefined | undefined |
| native-hammerhead.clams.s1 | 100-4 | null | 90 | undefined | undefined |
| native-hammerhead.rainmaker.s0 | 19-69 | null | 90 | 0.31,0.35 | 0.25,0.13 |
| native-hammerhead.rainmaker.s1 | 25-100 | null | 90 | 0.29,0.21 | 0.15,0.07 |
| native-hammerhead.tower.s0 | 88-0 | 1 | 50.02 | 0.2,0.68 | 0.03,0.28 |
| native-hammerhead.tower.s1 | 100-0 | 1 | 36.87 | 0.05,0.63 | 0,0.36 |
| native-hammerhead.zones.s0 | 100-0 | 1 | 78.07 | 0.06,0.75 | 0,0.77 |
| native-hammerhead.zones.s1 | 16-88 | null | 90 | 0.58,0.08 | 0.66,0.13 |
| native-mincemeat.clams.s0 | 100-100 | null | 90 | undefined | undefined |
| native-mincemeat.clams.s1 | 68-80 | null | 90 | undefined | undefined |
| native-mincemeat.rainmaker.s0 | 100-67 | null | 90 | 0.35,0.17 | 0.18,0.07 |
| native-mincemeat.rainmaker.s1 | 50-67 | null | 90 | 0.46,0.29 | 0.29,0.08 |
| native-mincemeat.zones.s0 | 23-71 | null | 90 | 0.47,0.16 | 0.51,0.19 |
| native-mincemeat.zones.s1 | 49-67 | null | 90 | 0.46,0.38 | 0.5,0.24 |
| native-museum.clams.s0 | 9-53 | null | 90 | undefined | undefined |
| native-museum.clams.s1 | 71-53 | null | 90 | undefined | undefined |
| native-museum.rainmaker.s0 | 100-0 | 1 | 55.8 | 0.06,0.33 | 0,0.28 |
| native-museum.rainmaker.s1 | 13-100 | null | 90 | 0.4,0.26 | 0.17,0.06 |
| native-museum.tower.s0 | 0-78 | 0 | 39.62 | 0.68,0.68 | 0.4,0.06 |
| native-museum.tower.s1 | 0-100 | 0 | 29.72 | 0.57,0.08 | 0.46,0 |
| native-museum.zones.s0 | 72-17 | null | 90 | 0.15,0.44 | 0.19,0.56 |
| native-museum.zones.s1 | 0-100 | 0 | 81.58 | 0.78,0 | 0.74,0 |
| native-scorch.clams.s0 | 80-74 | null | 90 | undefined | undefined |
| native-scorch.clams.s1 | 80-100 | null | 90 | undefined | undefined |
| native-scorch.rainmaker.s0 | 87-90 | null | 90 | 0.48,0.14 | 0.26,0.09 |
| native-scorch.rainmaker.s1 | 98-87 | null | 90 | 0.21,0.32 | 0.02,0.16 |
| native-scorch.tower.s0 | 63-95 | null | 90 | 0.57,0.36 | 0.24,0.07 |
| native-scorch.tower.s1 | 63-100 | null | 90 | 0.75,0.12 | 0.45,0.06 |
| native-scorch.zones.s0 | 64-45 | null | 90 | 0.1,0.3 | 0.24,0.49 |
| native-scorch.zones.s1 | 75-11 | null | 90 | 0.12,0.5 | 0.17,0.6 |
| native-undertow.clams.s0 | 35-59 | null | 90 | undefined | undefined |
| native-undertow.clams.s1 | 100-59 | null | 90 | undefined | undefined |
| native-undertow.rainmaker.s0 | 62-86 | null | 90 | 0.3,0.27 | 0.13,0.16 |
| native-undertow.rainmaker.s1 | 77-52 | null | 90 | 0.32,0.25 | 0.19,0.16 |
| native-undertow.tower.s0 | 0-100 | 0 | 25.88 | 0.53,0.18 | 0.42,0.03 |
| native-undertow.tower.s1 | 40-0 | 1 | 35.82 | 0.27,0.47 | 0.2,0.37 |
| native-undertow.zones.s0 | 86-65 | null | 90 | 0.16,0.6 | 0.18,0.5 |
| native-undertow.zones.s1 | 65-69 | null | 90 | 0.18,0.31 | 0.38,0.36 |
| scorch.clams.s0 | 35-100 | null | 90 | undefined | undefined |
| scorch.clams.s1 | 80-74 | null | 90 | undefined | undefined |
| scorch.rainmaker.s0 | 63-79 | null | 90 | 0.34,0.42 | 0.16,0.1 |
| scorch.rainmaker.s1 | 90-88 | null | 90 | 0.15,0.43 | 0.02,0.09 |
| scorch.tower.s0 | 100-100 | null | 90 | 0.05,0.14 | 0,0 |
| scorch.tower.s1 | 100-96 | null | 90 | 0.17,0.22 | 0,0.01 |
| scorch.zones.s0 | 62-73 | null | 90 | 0.59,0.36 | 0.51,0.44 |
| scorch.zones.s1 | 73-65 | null | 90 | 0.43,0.38 | 0.44,0.55 |
| tidewater.clams.s0 | 74-70 | null | 90 | undefined | undefined |
| tidewater.clams.s1 | 100-71 | null | 90 | undefined | undefined |
| tidewater.rainmaker.s0 | 100-53 | null | 90 | 0.41,0.32 | 0.08,0.17 |
| tidewater.rainmaker.s1 | 70-97 | null | 90 | 0.38,0.38 | 0.22,0.2 |
| tidewater.tower.s0 | 93-77 | null | 90 | 0.51,0.59 | 0.35,0.44 |
| tidewater.tower.s1 | 79-71 | null | 90 | 0.49,0.42 | 0.45,0.38 |
| tidewater.zones.s0 | 51-76 | null | 90 | 0.42,0.23 | 0.53,0.27 |
| tidewater.zones.s1 | 99-7 | null | 90 | 0.08,0.67 | 0.01,0.76 |

## Flags (top 60)
- [stuck-spot] native:hammerhead @-18,10,0: 60s, 2 bots in 2 matches, brain={"refill":30,"ranked":90}, weapons=s3-slosher-double/s3-charger-long
- [stuck-bot] native:hammerhead zones s3-slosher-double: 48s not moving off objective (native-hammerhead.zones.s0)
- [stuck-spot] native:scorch @-9,3,-6: 42.5s, 2 bots in 2 matches, brain={"ranked":83,"retreat":2}, weapons=s3-maneuver-stepper/s3-brush-normal
- [stuck-bot] native:museum turf s3-brush-mini: 41.5s not moving off objective (native-museum.turf.s0)
- [uncredited-death] halyard: 11/279 deaths without an enemy splat; e.g. rainmaker/s3-slosher-launcher (-1.2,1.3,4.3) brain=paint cause=?; rainmaker/s3-shooter-first (-2.05,-1.62,7.66) brain=paint cause=?; rainmaker/s3-saber-lite (14.27,-1.59,-6.29) brain=paint cause=?
- [stuck-spot] scorch @12,0,9: 31.5s, 2 bots in 2 matches, brain={"ranked":63}, weapons=s3-blaster-precision/s3-spinner-serein
- [uncredited-death] native:scorch: 10/190 deaths without an enemy splat; e.g. clams/s3-shooter-triplemiddle (7.2,-1.53,-69.79) brain=paint cause=?; clams/s3-shooter-first (-7.2,-1.52,69.79) brain=paint cause=?; clams/s3-spinner-serein (7.16,-1.54,-69.79) brain=paint cause=?
- [stuck-bot] native:scorch zones s3-brush-normal: 28.5s not moving off objective (native-scorch.zones.s1)
- [stuck-bot] halyard rainmaker s3-charger-keeper: 27s not moving off objective (halyard.rainmaker.s1)
- [stuck-bot] native:scorch zones s3-shooter-long: 26.5s not moving off objective (native-scorch.zones.s1)
- [stuck-spot] native:scorch @0,6,15: 23s, 2 bots in 2 matches, brain={"ranked":46}, weapons=s3-charger-pencil/s3-shooter-long
- [stuck-spot] native:eeltail @-15,6,3: 22s, 2 bots in 2 matches, brain={"refill":11,"ranked":33}, weapons=roller/s3-brush-normal
- [stuck-spot] native:museum @-9,4,-3: 21.5s, 3 bots in 2 matches, brain={"ranked":43}, weapons=s3-shooter-expert/s3-charger-quick/s3-blaster-precision
- [stuck-bot] native:museum zones s3-blaster-precision: 20.5s not moving off objective (native-museum.zones.s1)
- [no-progress] native:mincemeat clams: count stays 100-100 for 90s, events={"clam-pickup:t0":31,"clam-pickup:t1":33,"clam-spawn":10,"clam-power-create:t0":1,"clam-drop:t1":4,"clam-drop:t0":6,"clam-collision":36,"clam-expire:t0":1,"clam-power-create:t1":1,"clam-expire":10,"clam-throw:t1":1,"clam-paint:t1":1,"clam-expire:t1":1}, presence=undefined (native-mincemeat.clams.s0)
- [no-progress] scorch tower: count stays 100-100 for 90s, events={}, presence=[0.05,0.14] (scorch.tower.s0)
- [stuck-bot] halyard clams s3-saber-lite: 19s not moving off objective (halyard.clams.s1)
- [stuck-bot] scorch tower s3-spinner-serein: 18.5s not moving off objective (scorch.tower.s1)
- [stuck-bot] tidewater rainmaker s3-shooter-blaze: 18s not moving off objective (tidewater.rainmaker.s1)
- [uncredited-death] scorch: 6/296 deaths without an enemy splat; e.g. rainmaker/s3-shooter-quicklong (-1.62,0,-4.88) brain=paint cause=?; rainmaker/roller (-5.32,0,-5.63) brain=paint cause=?; rainmaker/s3-charger-normalscope (-5.97,0,4) brain=paint cause=?
- [stuck-bot] native:scorch zones s3-slosher-diffusion: 17.5s not moving off objective (native-scorch.zones.s0)
- [stuck-bot] native:museum zones s3-stringer-explosion: 17s not moving off objective (native-museum.zones.s0)
- [stuck-spot] native:eeltail @0,6,-9: 16.5s, 3 bots in 2 matches, brain={"ranked":33}, weapons=s3-slosher-washtub/s3-stringer-short/s3-blaster-lightshort
- [stuck-bot] native:eeltail zones s3-maneuver-dual: 15.5s not moving off objective (native-eeltail.zones.s0)
- [objective-ignored] scorch tower: teams near objective [0.05,0.14] of the time (scorch.tower.s0)
- [stuck-spot] native:museum @6,3,6: 13.5s, 2 bots in 2 matches, brain={"ranked":27}, weapons=s3-stringer-explosion/s3-blaster-precision
- [uncredited-death] tidewater: 4/247 deaths without an enemy splat; e.g. rainmaker/s3-saber-heavy (0.61,-1,-2.08) brain=paint cause=?; rainmaker/s3-blaster-lightshort (5.29,1.2,-24.03) brain=paint cause=?; rainmaker/s3-blaster-long (5.65,1.2,-25.23) brain=paint cause=?
- [stuck-spot] native:museum @-12,4,9: 11.5s, 3 bots in 3 matches, brain={"ranked":18,"refill":5}, weapons=s3-shooter-flash/roller/s3-shelter-wide
- [stuck-spot] native:museum @-15,3,-24: 11s, 3 bots in 2 matches, brain={"ranked":21,"refill":1}, weapons=s3-charger-normalscope/s3-slosher-diffusion/dualies
- [stuck-spot] tidewater @-15,5,0: 10.5s, 2 bots in 2 matches, brain={"ranked":21}, weapons=s3-maneuver-stepper/s3-brush-mini
- [stuck-spot] cargo @9,0,-18: 10s, 2 bots in 2 matches, brain={"ranked":15,"refill":5}, weapons=roller/s3-maneuver-gallon
- [home-only] cargo tower slosher: max advance 0.48 (0=own pad, 1=enemy pad), 0K/4D (cargo.tower.s1)
- [home-only] cargo turf s3-slosher-washtub: max advance 0.45 (0=own pad, 1=enemy pad), 3K/3D (cargo.turf.s0)
- [home-only] halyard turf s3-saber-heavy: max advance 0.47 (0=own pad, 1=enemy pad), 1K/4D (halyard.turf.s0)
- [home-only] kelpline clams s3-blaster-short: max advance 0.45 (0=own pad, 1=enemy pad), 1K/2D (kelpline.clams.s0)
- [home-only] kelpline clams s3-shooter-heavy: max advance 0.44 (0=own pad, 1=enemy pad), 3K/2D (kelpline.clams.s1)
- [home-only] kelpline clams s3-blaster-short: max advance 0.45 (0=own pad, 1=enemy pad), 2K/3D (kelpline.clams.s1)
- [home-only] kelpline rainmaker s3-blaster-lightshort: max advance 0.49 (0=own pad, 1=enemy pad), 2K/2D (kelpline.rainmaker.s1)
- [home-only] kelpline turf s3-spinner-serein: max advance 0.49 (0=own pad, 1=enemy pad), 3K/1D (kelpline.turf.s0)
- [home-only] kelpline turf s3-blaster-precision: max advance 0.38 (0=own pad, 1=enemy pad), 0K/1D (kelpline.turf.s0)
- [home-only] kelpline turf s3-shooter-long: max advance 0.44 (0=own pad, 1=enemy pad), 0K/0D (kelpline.turf.s0)
- [home-only] kelpline turf s3-shelter-wide: max advance 0.46 (0=own pad, 1=enemy pad), 3K/1D (kelpline.turf.s1)
- [home-only] kelpline turf s3-stringer-normal: max advance 0.39 (0=own pad, 1=enemy pad), 0K/2D (kelpline.turf.s1)
- [home-only] kelpline turf s3-blaster-lightshort: max advance 0.42 (0=own pad, 1=enemy pad), 0K/3D (kelpline.turf.s1)
- [home-only] kelpline turf splatling: max advance 0.4 (0=own pad, 1=enemy pad), 1K/4D (kelpline.turf.s1)
- [home-only] kelpline turf s3-shelter-wide: max advance 0.41 (0=own pad, 1=enemy pad), 0K/0D (kelpline.turf.s1)
- [home-only] kelpline zones s3-stringer-normal: max advance 0.48 (0=own pad, 1=enemy pad), 2K/1D (kelpline.zones.s1)
- [home-only] native:eeltail clams s3-brush-heavy: max advance 0.45 (0=own pad, 1=enemy pad), 3K/3D (native-eeltail.clams.s1)
- [home-only] native:eeltail clams s3-roller-hunter: max advance 0.47 (0=own pad, 1=enemy pad), 0K/3D (native-eeltail.clams.s1)
- [home-only] native:eeltail clams s3-spinner-hypershort: max advance 0.45 (0=own pad, 1=enemy pad), 4K/3D (native-eeltail.clams.s1)
- [home-only] native:eeltail clams s3-brush-heavy: max advance 0.33 (0=own pad, 1=enemy pad), 0K/3D (native-eeltail.clams.s1)
- [home-only] native:eeltail rainmaker s3-blaster-lightshort: max advance 0.49 (0=own pad, 1=enemy pad), 2K/4D (native-eeltail.rainmaker.s0)
- [home-only] native:eeltail rainmaker s3-maneuver-gallon: max advance 0.46 (0=own pad, 1=enemy pad), 2K/2D (native-eeltail.rainmaker.s0)
- [home-only] native:eeltail tower blaster: max advance 0.49 (0=own pad, 1=enemy pad), 1K/3D (native-eeltail.tower.s0)
- [home-only] native:eeltail tower s3-slosher-washtub: max advance 0.48 (0=own pad, 1=enemy pad), 4K/2D (native-eeltail.tower.s0)
- [home-only] native:eeltail turf s3-charger-light: max advance 0.44 (0=own pad, 1=enemy pad), 1K/1D (native-eeltail.turf.s0)
- [home-only] native:eeltail turf s3-stringer-explosion: max advance 0.44 (0=own pad, 1=enemy pad), 0K/1D (native-eeltail.turf.s1)
- [home-only] native:eeltail turf s3-charger-pencil: max advance 0.36 (0=own pad, 1=enemy pad), 0K/1D (native-eeltail.turf.s1)
- [home-only] native:eeltail turf s3-roller-heavy: max advance 0.3 (0=own pad, 1=enemy pad), 0K/1D (native-eeltail.turf.s1)
- [home-only] native:eeltail zones s3-maneuver-dual: max advance 0.49 (0=own pad, 1=enemy pad), 3K/2D (native-eeltail.zones.s0)
