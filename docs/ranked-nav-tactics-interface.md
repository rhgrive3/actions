# Ranked Navigation & Tactics Interface Contract (Team A ↔ Team Tactics / Combat)

## 1. Scope & Non-Modification Guarantees

- **Frozen upstream**: `inkwave-public/` is SHA-256 locked (`patches/splatoon3/upstream-lock.json`) and must never be edited.
- **No game/rule/physics/weapon/Turf changes**: `zones.mjs`, `rainmaker.mjs`, `clams.mjs`, `engine.mjs`, `world.mjs`, weapon catalog records, `brain.diff`, and Turf War AI remain untouched (`tower.mjs` adds only the read-only `observedVelocity` field without altering rule state or physics).
- **Pure runtime modules**: All Team A logic lives in `patches/splatoon3/runtime/ranked/nav-{routes,movement-paint,wall-climb,reachability}.mjs` with zero DOM/THREE dependencies and zero edits to `patches/local-quality/adapter.mjs`, `patches/splatoon3/adapter.mjs`, `scripts/lib/inkwave-build-only-modules.mjs`, or `scripts/inkwave-source-composition.mjs`.
- **Minimal hook surface in `patches/splatoon3/runtime/ranked/bots.mjs`**: No reformatting of untouched lines. All Team A integrations enter through 5 thin, fall-through hooks that remain merge-compatible with PR #2091 (`bot/ranked-team-tactics-20261208`).

## 2. Per-Tick Ownership Pipeline

```text
BotBrain.prototype.update(dt) [wrapped by installRankedBots]
  1. Pre-checks & native tower boarding guard (!G.ranked, !alive, superJumpState, !playing, _nativeTowerBoarding)
  2. Native BotBrain.update(dt) with _tail intercepted (perception + combat tail capture; returns early on G.level?.native && _nativeTraversalHandled)
  3. Macro Goal & Role (Rule + Optional Team Tactics PR #2091):
       baseGoal = engine.rule.botGoal(row, frame)
       teamPlan = resolveRankedTeamGoal?.(this, baseGoal, engine, frame, G) ?? null
       goal     = teamPlan ? teamPlan.goal : baseGoal
       (if !goal -> guardWaterEdgeVelocity + apply nativeTail; return)
  4. Combat / Refill Arbitration (Combat & Cover Team):
       if ((refill || duel) && nativeTail) -> clearRankedTransitLatches(this); decayAccidentalClimbCd(this, dt); resetRankedWallClimbState(this, true); tower pole-orbit / hold-rider / water guard; apply nativeTail; return
  5. Goal-specific wall-climb exclusions & Wall-climb pre-emption (Team A — Hook 3, non-native stages only):
       if (wallClimbSuppressed: Rainmaker carrier / grounded Tower rider / reachable clam-throw / Power Clam holder) -> decayAccidentalClimbCd(this, dt); resetRankedWallClimbState(this, true)
       else if (!G.level?.native && updateRankedWallClimb(this, G, dt)) return result
  6. Objective Navigation & Locomotion (Team A — inside steerRanked):
       a. Hook 4A/4B: alreadyRiding early guard (Invariant T1), towerApproachPathFast (nav.cells + WeakMap SCC, dy <= 1.55)
       b. Hook 1: selectRankedRoute(...) (multi-candidate route scoring, bounded A* budget; climb disabled when wallClimbSuppressed)
       c. Hook 2: applyRankedNavMovementPaint(...) (Objective Active vs Ranked Transit paint/swim/refill)
       d. Tower hop horizontal drive (Invariant T2), dualies jump-fire guard, & contested pole micro-orbit (Invariant T5)
```

## 3. Optional `teamPlan` Input Contract (Team Tactics → Team A)

Team A must work identically when `teamPlan` is `null` or `undefined` (standalone runs, 1v0 mocks, or before PR #2091 merge).

```ts
interface RankedTeamPlanHint {
  goal: { pos: number[] | Vec3; action: string; aim?: number[] | Vec3; _tacticalStandOff?: boolean; _tacticalEvacuate?: boolean };
  role?: 'OBJECTIVE_PRIMARY' | 'VANGUARD_ESCORT' | 'FLANK_PRESSURE' | 'ANCHOR_DEFEND';
  focusMode?: boolean;               // true -> bias strongly toward shortest path (P0)
  laneHint?: 'left' | 'center' | 'right' | 'high' | null;
  duelMaxDist?: number;
  suppressAdvanceDuel?: boolean;
}
```

## 4. Module Contracts & Hook Signatures

| Module | Primary Export(s) | Storage & Mutation Rules | Fallback Contract |
|---|---|---|---|
| `nav-reachability.mjs` | `getNavTopologyCache(nav)`, `consumeAstarBudget(G, cost, team)`, `isLedgeJumpSafe(...)`, `guardWaterEdgeVelocity(...)` | `WeakMap<NavGraph, NavTopologyCache>` (never mutates `nav` or `nav.nodes`); sets `actor._s3BotFormIntentBypass = true` only during emergency water-edge squid cancel | If `nav` is mock/custom without `cells`, gracefully falls back to `nav.validIds` |
| `nav-routes.mjs` | `selectRankedRoute(brain, target, goal, engine, frame, G, opts)` | Reads only legal inputs (`allies` with `pos`/`vel` fallback when `path` is absent, `knownThreats` from `seeTimer > 1 + 1e-9` / `lastSeenPos` / ally deaths / public objective markers). Sets `brain._rankedAltRoute`, `brain._rankedBranchTag`. | Short distance (`straightDist < 14.0`, `24.0` for `collect`, or `baseCost < 15.0`), high urgency (`>= 0.85`), or budget exceeded -> returns `P0` immediately without extra A* |
| `nav-movement-paint.mjs` | `applyRankedNavMovementPaint(brain, dt, move, target, goal, engine, frame, G, opts)`, `clearRankedTransitLatches(brain)` | Enforces strict `it.fire` / `it.squid` mutual exclusion (`!(it.fire && it.squid)`). Uses `a.groundTeam` (O(1)) + cached `G.paint.regionStats`. Cooperates with `BOT_FORM_HOLD` (suppresses `_s3BotFormIntentBypass = false` during transit paint) and suppresses dualies transit fire near jump edges. | Returns `{ handled: false }` for Objective Active (`rainmakerCarrier`, reachable `throw`, `alreadyRiding`, tower hop zone, in-range `barrier`, Zones `<= 7.5m`, close `defend`/`collect`) |
| `nav-wall-climb.mjs` | `getWallClimbIndex(nav, level, physics, PLAYER)`, `updateRankedWallClimb(brain, G, dt, PLAYER)`, `resetRankedWallClimbState(brain)` | `WeakMap<NavGraph, ClimbEdgeIndex>` (never pushes to `nav.nodes[id].nb`, zero Turf contamination). Uses `actor._s3BotFormIntentBypass = true` on `PAINT_WALL -> SWIM_CLIMB` edge (zero `adapter.mjs` edits). Sets `brain._navClimbIntent`. | Immediately returns `false` on `G.level?.native === true`, unpaintable walls (`h.face < 0 \|\| !face.paintable`), tower blocks, or timeout/damage abort |

## 5. Invariants & Anti-Cheat Requirements

1. **Legal Information Only**: No module under `patches/splatoon3/runtime/ranked/nav-*.mjs` may read `pos` or `vel` of an enemy actor unless `brain.seeTimer > 1 + 1e-9 && enemy === brain.target` (or public objective state in `engine.rule.state`).
2. **Immutability**: `actor.weapon`, `actor.weapon.catalogRecord`, `brain.diff`, `nav.nodes`, and `engine.rule.state` are strictly read-only.
3. **Tower Invariants (T1–T6)**:
   - T1: `alreadyRiding` skips `needPath` / `towerApproachPath` / transit paint.
   - T2: Tower hop (`it.jump = true`) always supplies non-zero horizontal `move` toward the tower deck.
   - T3/T4/T5: Deck movement stays clamped inside safe radius (`halfSize - radius - 0.15`); uncontested riders hold still; contested pole-blocked riders may micro-orbit within safe bounds.
   - T6: `pathFinished` alone never triggers 60Hz `towerApproachPath` re-search (`_rankedPathRetry` gated).
4. **Verification Gate**: Enforced by `patches/splatoon3/tests/ranked-nav-tactics-anti-cheat.test.mjs`, `bot-ai-anti-cheat.test.mjs`, `npm run check:patches`, and `scripts/benchmarks/ranked-nav-tactics-harness.mjs` (Schema v2).
