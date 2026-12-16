import { withBotCombatLocksImport } from '../splatoon3/bot-combat-locks-adapter.mjs';
// Bot trigger input by weapon family (owner-forwarded review 2026-11-05: turf
// outliers in a Bot-only survey). Compared with how the same weapon is
// operated in Splatoon 3:
//   - Brella: holding ZR opens the canopy (ink drain, then the canopy shot on
//     Splat/Tenta Brella) and stops the shotgun. The Bot mapped Brellas onto
//     the shooter branch and held Fire continuously, so after one pellet it
//     only opened canopies. Tap the trigger like a player firing the shotgun.
//   - Splatana: tapping ZR is the horizontal swing; only a full charge is the
//     vertical slash (catalogue `c >= 1`). Painting charged to 45 % and then
//     paused 0.3-0.65 s after every release, so the horizontal swing rate was
//     well below the tap cadence. Paint with release-on-next-frame taps, the
//     same edge pattern the quick chargers already use (`fastPaint`).
//   - Brush: turf is painted with rapid ZR flicks; holding ZR (brush-run) is
//     mainly movement, e.g. across enemy ink (game guides: "フデ移動はあくまで
//     移動手段として使って、塗りはZR連打のフデ振りで行う"). The Bot was mapped
//     onto the Roller branch and painted only by holding Fire while moving.
//     Paint with flick taps; brush-run only to cross enemy ink while travelling.
//     Flicks follow the aim (yaw and pitch). The Roller branch also froze the
//     paint sweep (sweepAmt 0) and aimed 0.42 rad down, so every flick landed
//     short on the same lane; Brushes sweep like shooters and aim slightly up.
//     BRUSH_PAINT_PITCH is calibrated with scripts/measure-inkwave-bot-turf.mjs
//     (60 s, three seeds: -0.42 / +0.05 / +0.30 rad gave Inkbrush 336 / 491 /
//     610 and Octobrush 211 / 436 / 438); it is not Splatoon 3 data.
// Bots are an INKWAVE feature: these are input patterns, not Splatoon 3 data.
// Weapon timing, ink cost, paint and damage are unchanged.
const BRUSH_PAINT_PITCH = 0.3;
export function adaptBotFamilyInput(rel, code, once) {
  if (rel !== 'src/game/bots.js') return code;
  code = once(code,
    "    const brush = w.catalogRecord?.family === 'brush';\n",
    "    const brush = w.catalogRecord?.family === 'brush';\n" +
    "    // Holding a Brella's trigger opens its canopy instead of firing; tap it.\n" +
    "    const brella = w.catalogRecord?.family === 'brella';\n",
    'bot brella identity');
  code = once(code,
    "(family === 'charger' || family === 'stringer') && a.groundTeam !== 1);",
    "(family === 'charger' || family === 'stringer') && a.groundTeam !== 1 ||\n" +
    "      family === 'splatana');   // tap = horizontal swing; only a full charge is the vertical slash",
    'bot splatana paint taps');
  code = once(code,
    "          } else {\n            it.fire = dist < range * 1.08;\n          }",
    "          } else {\n            it.fire = dist < range * 1.08 && (!brella || botReadyPress(a));\n          }",
    'bot brella fight taps');
  code = once(code,
    "      } else {\n        it.fire = needPaint && inkFrac > 0.18;\n      }",
    "      } else {\n        it.fire = needPaint && inkFrac > 0.18 && (!brella || botReadyPress(a));\n      }",
    'bot brella paint taps');
  code = once(code,
    "        else it.fire = true;\n      }\n    }\n    this._tail(",
    "        else it.fire = !brella || botReadyPress(a);\n      }\n    }\n    this._tail(",
    'bot brella foot-paint taps');
  // The Roller's idle paint roll is drawn every tick; botFrameChance keeps the
  // per-second rate of the 60 Hz 0.02 draw at any frame rate.
  code = once(code,
    "        it.fire = inkFrac > 0.08 && (needPaint || Math.random() < 0.02) && wantMove;\n",
    "        if (brush) {\n" +
    "          // Brushes paint with rapid flicks; brush-run (held ZR) is travel across enemy ink.\n" +
    "          if (needPaint && inkFrac > 0.08) it.fire = botReadyPress(a);\n" +
    "          else it.fire = inkFrac > 0.08 && wantMove && a.groundTeam === 2;\n" +
    "        } else it.fire = inkFrac > 0.08 && (needPaint || Math.random() < botFrameChance(0.02, dt)) && wantMove;\n",
    'bot brush paint flicks');
  code = once(code,
    "      const sweepAmt = family === 'roller' ? 0 : 0.55;\n",
    "      const sweepAmt = family === 'roller' && !brush ? 0 : 0.55;   // Brush flicks fan across the lane\n",
    'bot brush paint sweep');
  code = once(code,
    "      wantPitch = family === 'charger' ? -0.12 : family === 'blaster' ? -0.28 : family === 'slosher'",
    `      wantPitch = brush ? ${BRUSH_PAINT_PITCH} : family === 'charger' ? -0.12 : family === 'blaster' ? -0.28 : family === 'slosher'`,
    'bot brush paint pitch');
  // Boss refill still uses _puddleFire; normal turf has botApplyRefillPuddle.
  // Budget two edge-triggered attempts per refill so a failed footprint
  // (e.g. a grate) cannot turn repeated brush taps into an ink sink.
  code = once(code,
    "this.refillUntil = 0.8 + Math.random() * 0.15; this.path = null;",
    "this.refillUntil = 0.8 + Math.random() * 0.15; this.path = null; this._puddleAttempts = 0; this._puddleLastShotT = -9;",
    'reset boss puddle budget');
  code = once(code,
    "    if (k !== 'charger' && k !== 'splatling' && k !== 'stringer' && k !== 'splatana') return true;\n",
    "    if (k === 'roller' || k === 'brush' || (k === 'charger' && this.a.weaponRunner.catalogState?.rounds > 0)) {\n" +
    "      if (!botReadyPress(this.a) || this.a.weaponRunner.flick >= 0 || (this._puddleAttempts || 0) >= 2 || this.t - (this._puddleLastShotT ?? -9) < .25) return false;\n" +
    "      this._puddleAttempts = (this._puddleAttempts || 0) + 1; this._puddleLastShotT = this.t;\n" +
    "      return true;\n" +
    "    }\n" +
    "    if (k !== 'charger' && k !== 'splatling' && k !== 'stringer' && k !== 'splatana')\n" +
    "      return this.a.weapon?.catalogRecord?.family !== 'brella' || botReadyPress(this.a);\n",
    'bot edge-triggered puddle taps');
  return withBotCombatLocksImport(code);
}
