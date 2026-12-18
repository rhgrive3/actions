// Opt-in 90s Bot behavior trace infrastructure (Phase 3 - Role 3).
// Zero-mutation, zero-PRNG, zero-Three.js-allocation read-only telemetry.

const DEFAULT_STEP = 1 / 60;
const EPS = 1e-9;

// Known target charger real full-charge reach (m) matching bot-weak-weapon-combat.mjs
const CHARGER_REAL_REACH = Object.freeze({
  charger: 24.0,
  charger_scope: 27.0,
  's3-charger-normalscope': 26.0,
  's3-charger-long': 29.0,
  's3-charger-longscope': 31.0,
  's3-charger-pencil': 26.0,
  's3-charger-light': 19.5,
});

function resolveRawFamily(weapon) {
  if (!weapon) return 'shooter';
  const catFam = weapon.catalogRecord?.family || weapon.family;
  if (catFam) return catFam;
  if (weapon.brush) return 'brush';
  const src = weapon.sourceMainActor || '';
  const id = weapon.id || '';
  if (src.includes('Charger') || id.includes('charger')) return 'charger';
  if (src.includes('Roller') || id.includes('roller')) return 'roller';
  if (src.includes('Brush') || id.includes('brush')) return 'brush';
  if (src.includes('Stringer') || id.includes('stringer')) return 'stringer';
  if (src.includes('Saber') || src.includes('Splatana') || id.includes('saber') || id.includes('splatana')) return 'splatana';
  if (src.includes('Spinner') || src.includes('Splatling') || id.includes('spinner') || id.includes('splatling')) return 'splatling';
  if (src.includes('Shelter') || src.includes('Brella') || id.includes('shelter') || id.includes('brella')) return 'brella';
  if (src.includes('Slosher') || id.includes('slosher')) return 'slosher';
  if (src.includes('Blaster') || id.includes('blaster')) return 'blaster';
  if (weapon.kind === 'dualies' || id.includes('dualies')) return 'dualies';
  return weapon.behaviorKind || weapon.kind || 'shooter';
}

function resolveMinShotInkFrac(weapon, rawFamily) {
  if (!weapon) return 0.03;
  const p = weapon.catalogRecord?.parameters;
  if (rawFamily === 'charger') {
    if (Number.isFinite(weapon.inkMin) && weapon.inkMin > 0) return weapon.inkMin / 100;
    if (Number.isFinite(p?.WeaponParam?.InkConsumeMinCharge)) return p.WeaponParam.InkConsumeMinCharge;
    if (Number.isFinite(weapon.inkFull) && weapon.inkFull > 0) return (weapon.inkFull * 0.2) / 100;
    return 0.04;
  }
  if (rawFamily === 'roller') {
    if (Number.isFinite(p?.WeaponWideSwingParam?.InkConsume)) return p.WeaponWideSwingParam.InkConsume;
    if (Number.isFinite(weapon.flickInk) && weapon.flickInk > 0) return weapon.flickInk / 100;
    return 0.08;
  }
  if (rawFamily === 'brush') {
    if (Number.isFinite(p?.WeaponSwingParam?.InkConsume)) return p.WeaponSwingParam.InkConsume;
    if (Number.isFinite(weapon.flickInk) && weapon.flickInk > 0) return weapon.flickInk / 100;
    if (Number.isFinite(weapon.inkPerShot) && weapon.inkPerShot > 0) return weapon.inkPerShot / 100;
    return 0.03;
  }
  if (rawFamily === 'stringer') {
    if (Number.isFinite(weapon.inkMin) && weapon.inkMin > 0) return weapon.inkMin / 100;
    return 0.04;
  }
  if (rawFamily === 'splatana') {
    if (Number.isFinite(p?.spl__WeaponSaberParam?.SwingParam?.InkConsume)) return p.spl__WeaponSaberParam.SwingParam.InkConsume;
    if (Number.isFinite(weapon.inkPerShot) && weapon.inkPerShot > 0) return weapon.inkPerShot / 100;
    return 0.04;
  }
  if (rawFamily === 'splatling') {
    if (Number.isFinite(weapon.inkMin) && weapon.inkMin > 0) return weapon.inkMin / 100;
    if (Number.isFinite(weapon.inkPerShot) && weapon.inkPerShot > 0) return (weapon.inkPerShot * 2) / 100;
    return 0.04;
  }
  if (Number.isFinite(p?.WeaponParam?.InkConsume)) return p.WeaponParam.InkConsume;
  if (Number.isFinite(weapon.inkPerShot) && weapon.inkPerShot > 0) return weapon.inkPerShot / 100;
  return 0.02;
}

function resolveEffectiveCombatRange(weapon, rawFamily) {
  if (!weapon) return 12;
  const wId = weapon.id || '';
  if (rawFamily === 'charger') {
    if (Object.prototype.hasOwnProperty.call(CHARGER_REAL_REACH, wId)) return CHARGER_REAL_REACH[wId];
    if (Number.isFinite(weapon.rangeMax) && weapon.rangeMax > 0) return weapon.rangeMax;
  }
  if (rawFamily === 'blaster') {
    const base = Number.isFinite(weapon.range) && weapon.range > 0 ? weapon.range : 12;
    const blastR = weapon.catalogRecord?.parameters?.BlastParam?.DistanceDamage?.at?.(-1)?.Distance ?? weapon.splashRadius ?? 2.2;
    return base + (Number.isFinite(blastR) ? blastR * 0.7 : 1.54);
  }
  if (rawFamily === 'roller') return Math.max(6, Number(weapon.range) || 9.0);
  if (rawFamily === 'brush') return Math.max(5.5, Number(weapon.range) || 8.6);
  return Number.isFinite(weapon.range) && weapon.range > 0 ? weapon.range : 12;
}

function computeMedian(sortedOrRaw) {
  const n = sortedOrRaw.length;
  if (n === 0) return 0;
  const copy = sortedOrRaw.slice().sort((a, b) => a - b);
  const mid = n >> 1;
  return (n & 1) === 1 ? copy[mid] : (copy[mid - 1] + copy[mid]) * 0.5;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

/**
 * Returns a subclass of BaseHeadlessPaint that instruments splat/_cpuSplat to measure
 * pre-impact cell color breakdown (neutralClaimed, enemyClaimed, allyOverwritten)
 * aggregated per splat() call and per owning actor. Never instantiate when trace is disabled.
 */
export function createTracingPaintClass(BaseHeadlessPaint) {
  return class TracingHeadlessPaint extends BaseHeadlessPaint {
    constructor(...args) {
      super(...args);
      this._tracer = null;
      this._traceStack = [];
      this._traceDepth = 0;
      this._tracePool = [];
      this._activeSplatCtx = null;
    }

    setTracer(tracer) {
      this._tracer = tracer || null;
    }

    splat(center, radius, team, opts = {}) {
      const tracer = this._tracer;
      if (!tracer || opts?.cosmetic) {
        return super.splat(center, radius, team, opts);
      }
      const owner = opts?.claimOwner ?? this._paintOwnerContext?.owner ?? this._paintNextOwner ?? null;
      const depth = this._traceDepth++;
      let frame = this._tracePool[depth];
      if (!frame) {
        frame = { owner: null, neutral: 0, enemy: 0, ally: 0 };
        this._tracePool[depth] = frame;
      }
      frame.owner = owner;
      frame.neutral = 0;
      frame.enemy = 0;
      frame.ally = 0;
      this._traceStack.push(frame);
      try {
        return super.splat(center, radius, team, opts);
      } finally {
        this._traceStack.pop();
        this._traceDepth--;
        if (frame.owner && (frame.neutral > 0 || frame.enemy > 0 || frame.ally > 0)) {
          tracer.onSplatCellStats(frame.owner, {
            neutralClaimed: frame.neutral,
            enemyClaimed: frame.enemy,
            allyOverwritten: frame.ally,
          });
        }
      }
    }

    _paintClaimPreparedCell(index, value, orderId, orderState) {
      const ctx = this._activeSplatCtx;
      if (!ctx) {
        return super._paintClaimPreparedCell(index, value, orderId, orderState);
      }
      const prev = this.grid ? this.grid[index] : 0;
      const ok = super._paintClaimPreparedCell(index, value, orderId, orderState);
      if (ok && ctx.isTurf && !(this.dead && this.dead[index])) {
        if (prev === value) {
          ctx.allyArea += ctx.cellA;
        } else if (prev === 0) {
          ctx.neutralArea += ctx.cellA;
        } else if (prev === 3 - value) {
          ctx.enemyArea += ctx.cellA;
        }
      }
      return ok;
    }

    _cpuSplat(f, lu, lv, r, team, seed, sdu, sdv, sa, kind, orderId = 0, orderState = null) {
      const tracer = this._tracer;
      if (!tracer || r <= 0.02) {
        return super._cpuSplat(f, lu, lv, r, team, seed, sdu, sdv, sa, kind, orderId, orderState);
      }
      const stack = this._traceStack;
      const frame = stack.length > 0 ? stack[stack.length - 1] : null;
      const owner = frame?.owner ?? this._paintOwnerContext?.owner ?? this._paintNextOwner ?? null;
      const cu = f?.cu || 0.25;
      const cv = f?.cv || 0.25;
      const cellA = cu * cv;

      // Intercept exact cells touched by the production engine via _paintClaimPreparedCell
      // (zero shape approximation, zero RNG/state mutation).
      const prevCtx = this._activeSplatCtx;
      const ctx = {
        isTurf: Boolean(f?.turf),
        cellA,
        neutralArea: 0,
        enemyArea: 0,
        allyArea: 0,
      };
      this._activeSplatCtx = ctx;
      let claimed = 0;
      try {
        claimed = super._cpuSplat(f, lu, lv, r, team, seed, sdu, sdv, sa, kind, orderId, orderState);
      } finally {
        this._activeSplatCtx = prevCtx;
      }

      const enemyClaimed = ctx.enemyArea;
      const neutralClaimed = ctx.neutralArea;
      const allyOverwritten = ctx.allyArea;

      if (frame) {
        frame.neutral += neutralClaimed;
        frame.enemy += enemyClaimed;
        frame.ally += allyOverwritten;
      } else if (owner && (neutralClaimed > 0 || enemyClaimed > 0 || allyOverwritten > 0)) {
        tracer.onSplatCellStats(owner, { neutralClaimed, enemyClaimed, allyOverwritten });
      }
      return claimed;
    }

    _traceDelayedOwnership(g, fn) {
      const tracer = this._tracer;
      if (!tracer || !g || typeof fn !== 'function') return fn ? fn() : 0;
      const team = g.team;
      const owner = g.paintOwner ?? null;
      const validTeam = team === 0 || team === 1;
      const hasGrid = validTeam && this.grid && typeof this.grid.length === 'number' && Array.isArray(g.entries) && g.entries.length > 0;
      let faceSnapshots = null;
      if (owner && hasGrid) {
        const stride = g.entryStride === 8 ? 8 : 7;
        const seenFaces = new Set();
        faceSnapshots = [];
        for (let i = 0; i < g.entries.length; i += stride) {
          const face = g.entries[i];
          if (!face || !face.turf || seenFaces.has(face)) continue;
          if (!Number.isInteger(face.grid) || !(face.nu > 0) || !(face.nv > 0)) continue;
          const start = face.grid;
          const end = start + face.nu * face.nv;
          if (start < 0 || end > this.grid.length) continue;
          seenFaces.add(face);
          faceSnapshots.push({
            face,
            start,
            end,
            cellArea: (face.cu || 0.25) * (face.cv || 0.25),
            before: this.grid.slice(start, end),
          });
        }
      }
      const hasCounts = validTeam && (Array.isArray(this.counts) || ArrayBuffer.isView(this.counts));
      const beforeOwn = hasCounts ? (this.counts[team] || 0) : 0;
      const beforeEnemy = hasCounts ? (this.counts[1 - team] || 0) : 0;
      const claimed = fn();
      if (claimed > 0 && owner && validTeam) {
        let neutralClaimed = 0;
        let enemyClaimed = 0;
        if (faceSnapshots && faceSnapshots.length > 0) {
          const ownVal = team + 1;
          const enemyVal = (1 - team) + 1;
          for (const snap of faceSnapshots) {
            const { start, end, cellArea, before } = snap;
            for (let k = start; k < end; k++) {
              if (this.dead && this.dead[k]) continue;
              const after = this.grid[k];
              if (after !== ownVal) continue;
              const prev = before[k - start];
              if (prev === ownVal) continue;
              if (prev === enemyVal) enemyClaimed += cellArea;
              else if (prev === 0) neutralClaimed += cellArea;
            }
          }
        } else if (hasCounts) {
          const deltaOwn = Math.max(0, (this.counts[team] || 0) - beforeOwn);
          const deltaEnemy = Math.max(0, beforeEnemy - (this.counts[1 - team] || 0));
          const enemyRatio = deltaOwn > 0 ? Math.min(1, deltaEnemy / deltaOwn) : 0;
          enemyClaimed = claimed * enemyRatio;
          neutralClaimed = Math.max(0, claimed - enemyClaimed);
        }
        if (neutralClaimed > 0 || enemyClaimed > 0) {
          tracer.onSplatCellStats(owner, {
            neutralClaimed,
            enemyClaimed,
            allyOverwritten: 0,
          });
        }
      }
      return claimed;
    }

    _advanceSplatOwnership(g, ...args) {
      if (typeof super._advanceSplatOwnership !== 'function') return 0;
      return this._traceDelayedOwnership(g, () => super._advanceSplatOwnership(g, ...args));
    }

    _finishSplatOwnership(g, ...args) {
      if (typeof super._finishSplatOwnership !== 'function') return 0;
      return this._traceDelayedOwnership(g, () => super._finishSplatOwnership(g, ...args));
    }
  };
}

function createCounterBlock() {
  return {
    canFireNotFiringTicks: 0,
    canFireNotFiringEvents: 0,
    wastedChargeCancel: 0,
    wastedChargeDeath: 0,
    wastedChargeOverhold: 0,
    overPaintShots: 0,
    overPaintTicks: 0,
    outOfRangeFireCount: 0,
    dryFireTicks: 0,
    refillEntries: 0,
    refillTicks: 0,
    refillStallEvents: 0,
    movementStallTicks: 0,
    wallPinEvents: 0,
    ledgeStallEvents: 0,
    modeThrashEvents: 0,
    targetThrashEvents: 0,
    blindTargetLeakTicks: 0,
    blindTargetPosReadTicks: 0,
    blindTargetElevationMismatchTicks: 0,
    aliveTicks: 0,
    deadTicks: 0,
    superJumpTicks: 0,
    spawnDropTicks: 0,
    effectiveUptimeTicks: 0,
    paintNeutralArea: 0,
    paintEnemyArea: 0,
    paintAllyOverwrittenArea: 0,
    weaponFires: 0,
    turfCreditSum: 0,
    detectCount: 0,
    detectAbortedCount: 0,
  };
}

function cloneCounterBlock(c) {
  return { ...c };
}

/**
 * Creates a read-only, zero-PRNG bot behavior tracer for a single match.
 */
export function createBotMatchTracer({ actors = [], brains = [], G, onEvent, durationSec = 90, stepSec = DEFAULT_STEP } = {}) {
  const step = Number.isFinite(stepSec) && stepSec > 0 ? stepSec : DEFAULT_STEP;
  const numBuckets = Math.max(1, Math.ceil((durationSec || 90) / 15));
  const halfMarkTick = Math.round(45 / step);
  const states = new Map();
  const stateList = [];

  for (let i = 0; i < actors.length; i++) {
    const actor = actors[i];
    if (!actor) continue;
    const brain = brains[i] || actor.bot || null;
    const rawFamily = resolveRawFamily(actor.weapon);
    const minShotInkFrac = resolveMinShotInkFrac(actor.weapon, rawFamily);
    const effRange = resolveEffectiveCombatRange(actor.weapon, rawFamily);
    const isChargeFamily = rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'stringer' || rawFamily === 'splatana';
    const buckets15s = new Array(numBuckets);
    for (let b = 0; b < numBuckets; b++) buckets15s[b] = createCounterBlock();

    const st = {
      actor,
      brain,
      weaponId: actor.weaponId || actor.weapon?.id || 'unknown',
      rawFamily,
      minShotInkFrac,
      effRange,
      isChargeFamily,
      counts: createCounterBlock(),
      buckets15s,
      snapshot45s: null,

      // Per-tick transient flags
      firedThisTick: false,
      turfAddedThisTick: 0,
      splattedThisTick: false,
      blindTargetPosReadThisTick: false,

      // Previous tick snapshots
      prevMode: brain?.mode || 'paint',
      prevTarget: brain?.target || null,
      prevSeeTimer: brain?.seeTimer || 0,
      prevCharging: Boolean(actor.weaponRunner?.charging),
      prevCharge: actor.weaponRunner?.charge || 0,
      prevRounds: actor.weaponRunner?.catalogState?.rounds || 0,
      prevStored: Boolean(actor.weaponRunner?.s3Stored || actor.weaponRunner?.catalogState?.stored),
      prevReleaseHold: Boolean(actor.weaponRunner?.s3ReleaseHold),
      prevX: actor.pos?.x || 0,
      prevZ: actor.pos?.z || 0,
      prevAlive: actor.alive !== false,

      // Streaks & timers
      canFireNotFiringStreak: 0,
      overPaintIntentStreak: 0,
      overPaintSplatStreak: 0,
      dryFireStreak: 0,
      movementStallStreak: 0,
      refillOffInkTime: 0,
      refillStallReported: false,
      chargeOverholdTime: 0,
      chargeOverholdReported: false,
      chargeReleaseGraceTicks: 0,
      pendingCancelFromCharge: 0,

      // Ring buffers for thrashing (fixed-size typed arrays, zero GC)
      modeTimes: new Float64Array(16),
      modeTimeHead: 0,
      modeTimeCount: 0,
      lastModeThrashT: -99,

      targetTimes: new Float64Array(16),
      targetTimeHead: 0,
      targetTimeCount: 0,
      lastTargetThrashT: -99,

      // Detect-to-attack latency tracking
      detectStartT: -1,
      detectTarget: null,
      detectChargeStarted: false,
      detectAttacked: false,
      latenciesMs: [],
      chargeStartLatenciesMs: [],
    };
    states.set(actor, st);
    stateList.push(st);
  }

  let unsubs = [];
  let auditCleanups = [];
  let auditBot = null;
  let auditInPerceive = false;
  let auditHitThisTick = false;

  function installHiddenTargetReadAudit() {
    uninstallHiddenTargetReadAudit();
    // Install lightweight one-time getter traps on each actor's `pos` and wrap each
    // bot's `update` / `_perceive` once per match (zero per-tick allocation, zero RNG/state mutation).
    for (let i = 0; i < stateList.length; i++) {
      const st = stateList[i];
      const actor = st.actor;
      if (actor && Object.prototype.hasOwnProperty.call(actor, 'pos')) {
        const prevDesc = Object.getOwnPropertyDescriptor(actor, 'pos');
        if (prevDesc && prevDesc.configurable !== false) {
          let currentPos = actor.pos;
          const prevGet = prevDesc.get;
          const prevSet = prevDesc.set;
          Object.defineProperty(actor, 'pos', {
            configurable: true,
            enumerable: prevDesc.enumerable !== false,
            get() {
              if (
                auditBot &&
                !auditInPerceive &&
                actor === auditBot.target &&
                (typeof auditBot._targetHidden === 'function'
                  ? auditBot._targetHidden()
                  : (auditBot.seeTimer ?? 0) <= 1 + EPS)
              ) {
                auditHitThisTick = true;
              }
              return prevGet ? prevGet.call(this) : currentPos;
            },
            set(v) {
              if (prevSet) prevSet.call(this, v);
              else currentPos = v;
            },
          });
          auditCleanups.push(() => {
            if (prevGet || prevSet) {
              Object.defineProperty(actor, 'pos', prevDesc);
            } else {
              Object.defineProperty(actor, 'pos', {
                configurable: true,
                enumerable: prevDesc.enumerable !== false,
                writable: prevDesc.writable !== false,
                value: currentPos,
              });
            }
          });
        }
      }

      const brain = st.brain || actor?.bot || null;
      if (brain && typeof brain.update === 'function') {
        const hadOwnUpdate = Object.prototype.hasOwnProperty.call(brain, 'update');
        const origUpdate = brain.update;
        brain.update = function auditedBotUpdate(...args) {
          const prevBot = auditBot;
          const prevHit = auditHitThisTick;
          auditBot = brain;
          auditHitThisTick = false;
          try {
            return origUpdate.apply(this, args);
          } finally {
            if (auditHitThisTick) st.blindTargetPosReadThisTick = true;
            auditBot = prevBot;
            auditHitThisTick = prevHit;
          }
        };
        auditCleanups.push(() => {
          if (hadOwnUpdate) brain.update = origUpdate;
          else delete brain.update;
        });
      }

      if (brain && typeof brain._perceive === 'function') {
        const hadOwnPerceive = Object.prototype.hasOwnProperty.call(brain, '_perceive');
        const origPerceive = brain._perceive;
        brain._perceive = function auditedBotPerceive(...args) {
          const prevFlag = auditInPerceive;
          auditInPerceive = true;
          try {
            return origPerceive.apply(this, args);
          } finally {
            auditInPerceive = prevFlag;
          }
        };
        auditCleanups.push(() => {
          if (hadOwnPerceive) brain._perceive = origPerceive;
          else delete brain._perceive;
        });
      }
    }
  }

  function uninstallHiddenTargetReadAudit() {
    for (let i = auditCleanups.length - 1; i >= 0; i--) {
      try {
        auditCleanups[i]();
      } catch {
        // Ignore cleanup errors on already-disposed objects
      }
    }
    auditCleanups = [];
    auditBot = null;
    auditInPerceive = false;
    auditHitThisTick = false;
  }

  function attach() {
    detach();
    installHiddenTargetReadAudit();
    if (typeof onEvent !== 'function') return detach;
    const u1 = onEvent('weapon:fire', (ev) => {
      const st = ev?.actor ? states.get(ev.actor) : null;
      if (!st) return;
      st.firedThisTick = true;
      st.counts.weaponFires++;
    });
    const u2 = onEvent('turf', (ev) => {
      const st = ev?.actor ? states.get(ev.actor) : null;
      if (!st || !(ev.area > 0)) return;
      st.turfAddedThisTick += ev.area;
      st.counts.turfCreditSum += ev.area;
    });
    const u3 = onEvent('splatted', (ev) => {
      const st = ev?.victim ? states.get(ev.victim) : null;
      if (!st) return;
      st.splattedThisTick = true;
    });
    unsubs = [u1, u2, u3].filter((fn) => typeof fn === 'function');
    return detach;
  }

  function detach() {
    for (let i = 0; i < unsubs.length; i++) unsubs[i]();
    unsubs = [];
    uninstallHiddenTargetReadAudit();
  }

  function onSplatCellStats(actor, stats) {
    const st = actor ? states.get(actor) : null;
    if (!st || !stats) return;
    const neutral = stats.neutralClaimed > 0 ? stats.neutralClaimed : 0;
    const enemy = stats.enemyClaimed > 0 ? stats.enemyClaimed : 0;
    const ally = stats.allyOverwritten > 0 ? stats.allyOverwritten : 0;
    const c = st.counts;
    c.paintNeutralArea += neutral;
    c.paintEnemyArea += enemy;
    c.paintAllyOverwrittenArea += ally;

    const total = neutral + enemy + ally;
    if (total > 0 && st.brain?.mode === 'paint' && !st.brain?._footPaint) {
      if ((neutral + enemy) / total < 0.10) {
        st.overPaintSplatStreak++;
        if (st.overPaintSplatStreak >= 3) {
          c.overPaintShots++;
        }
      } else {
        st.overPaintSplatStreak = 0;
      }
    }
  }

  function beforeTick() {
    for (let i = 0; i < stateList.length; i++) {
      const st = stateList[i];
      const a = st.actor;
      const b = st.brain || a.bot;
      const wr = a.weaponRunner;

      st.firedThisTick = false;
      st.turfAddedThisTick = 0;
      st.splattedThisTick = false;
      st.blindTargetPosReadThisTick = false;

      st.prevMode = b?.mode || 'paint';
      st.prevTarget = b?.target || null;
      st.prevSeeTimer = b?.seeTimer || 0;
      st.prevCharging = Boolean(wr?.charging);
      st.prevCharge = wr?.charge || 0;
      st.prevRounds = wr?.catalogState?.rounds || 0;
      st.prevStored = Boolean(wr?.s3Stored || wr?.catalogState?.stored);
      st.prevReleaseHold = Boolean(wr?.s3ReleaseHold);
      st.prevX = a.pos?.x || 0;
      st.prevZ = a.pos?.z || 0;
      st.prevAlive = a.alive !== false;
    }
  }

  function pushRingWindow(buf, head, count, nowSec, windowSec) {
    const len = buf.length;
    buf[head] = nowSec;
    const nextHead = (head + 1) % len;
    const nextCount = Math.min(len, count + 1);
    let inWindow = 0;
    for (let k = 0; k < nextCount; k++) {
      const idx = (nextHead - 1 - k + len) % len;
      if (nowSec - buf[idx] <= windowSec + EPS) inWindow++;
      else break;
    }
    return { nextHead, nextCount, inWindow };
  }

  function afterTick(tick, curSec) {
    const bucketIdx = Math.min(numBuckets - 1, Math.max(0, Math.floor(curSec / 15)));
    const timeLeft = typeof G?.match?.time === 'number' ? G.match.time : Math.max(0, durationSec - curSec);

    for (let i = 0; i < stateList.length; i++) {
      const st = stateList[i];
      const a = st.actor;
      const b = st.brain || a.bot;
      const wr = a.weaponRunner;
      const it = a.intent;
      const c = st.counts;
      const bk = st.buckets15s[bucketIdx];

      const alive = a.alive !== false;
      const inkFrac = (a.ink ?? 0) / 100;
      const mode = b?.mode || 'paint';
      const curTarget = b?.target || null;
      const seeTimer = b?.seeTimer || 0;
      const charging = Boolean(wr?.charging);
      const charge = wr?.charge || 0;
      const rounds = wr?.catalogState?.rounds || 0;
      const hasStored = Boolean(wr?.s3Stored || wr?.catalogState?.stored);
      const releaseHold = Boolean(wr?.s3ReleaseHold);
      const streaming = Boolean(wr?.streaming);
      const pending = Boolean(wr?.catalogState?.pending);
      const flickActive = Number.isFinite(wr?.flick) && wr.flick >= 0;
      const sloshActive = Number.isFinite(wr?.slosh) && wr.slosh >= 0;
      const cooldown = wr?.cooldown || 0;

      // ---- 0. Time budget breakdown
      const inSuperJump = Boolean(a.superJumpState);
      const inSpawnDrop = alive && !a.grounded && (a.invuln || 0) > 0 && (a.vel?.y ?? 0) < -0.5;
      if (alive) {
        c.aliveTicks++;
        bk.aliveTicks++;
        if (inSuperJump) {
          c.superJumpTicks++;
          bk.superJumpTicks++;
        } else if (inSpawnDrop) {
          c.spawnDropTicks++;
          bk.spawnDropTicks++;
        }
      } else {
        c.deadTicks++;
        bk.deadTicks++;
      }

      // ---- 1. Can-fire-but-doesn't
      let canFire = false;
      if (
        alive && !inSuperJump && !a.climbing && !a.specialActive &&
        !it?.sub && !it?.special && !wr?.aimingSub && !b?._bombAim &&
        cooldown <= 1e-6 && !pending && !streaming && !flickActive && !sloshActive && !releaseHold
      ) {
        const hasEnoughInk = inkFrac >= st.minShotInkFrac || (st.weaponId === 's3-charger-pencil' && rounds > 0);
        if (hasEnoughInk) {
          if (mode === 'fight' && curTarget && seeTimer > 1 + EPS && (b.react ?? 0) <= 0 && curTarget.pos && a.pos) {
            const dist = Math.hypot(curTarget.pos.x - a.pos.x, curTarget.pos.z - a.pos.z);
            if (dist <= st.effRange * 1.05 && !it?.squid) canFire = true;
          } else if (mode === 'paint' && b?._turfPaintValidated === true && !it?.squid && (b.paintPause ?? 0) <= 0) {
            canFire = true;
          }
        }
      }
      if (canFire && !it?.fire && !charging && !st.firedThisTick) {
        st.canFireNotFiringStreak++;
        if (st.canFireNotFiringStreak === 12) {
          c.canFireNotFiringEvents++;
          bk.canFireNotFiringEvents++;
          c.canFireNotFiringTicks += 12;
          bk.canFireNotFiringTicks += 12;
        } else if (st.canFireNotFiringStreak > 12) {
          c.canFireNotFiringTicks++;
          bk.canFireNotFiringTicks++;
        }
      } else {
        st.canFireNotFiringStreak = 0;
      }

      // ---- 2. Wasted charge (cancel / death / overhold) with 1-2 tick s3ReleaseHold grace
      if (st.isChargeFamily) {
        if (st.chargeReleaseGraceTicks > 0) {
          const discharged = st.firedThisTick || releaseHold || hasStored || (st.weaponId === 's3-charger-pencil' && rounds > st.prevRounds);
          if (discharged) {
            st.chargeReleaseGraceTicks = 0;
            st.pendingCancelFromCharge = 0;
          } else if (!alive) {
            c.wastedChargeDeath++;
            bk.wastedChargeDeath++;
            st.chargeReleaseGraceTicks = 0;
            st.pendingCancelFromCharge = 0;
          } else {
            st.chargeReleaseGraceTicks--;
            if (st.chargeReleaseGraceTicks === 0) {
              c.wastedChargeCancel++;
              bk.wastedChargeCancel++;
              st.pendingCancelFromCharge = 0;
            }
          }
        }

        if (st.prevCharging && !charging) {
          const dischargedImmediately = st.firedThisTick || releaseHold || hasStored || (st.weaponId === 's3-charger-pencil' && rounds > st.prevRounds);
          if (!alive) {
            if (st.prevCharge >= 0.15) {
              c.wastedChargeDeath++;
              bk.wastedChargeDeath++;
            }
            st.chargeReleaseGraceTicks = 0;
            st.pendingCancelFromCharge = 0;
          } else if (!dischargedImmediately && st.prevCharge >= 0.15) {
            st.chargeReleaseGraceTicks = 2;
            st.pendingCancelFromCharge = st.prevCharge;
          }
          st.chargeOverholdTime = 0;
          st.chargeOverholdReported = false;
        } else if (!alive && (st.prevStored || hasStored)) {
          c.wastedChargeDeath++;
          bk.wastedChargeDeath++;
        }

        if (charging && charge >= 0.99 && !st.firedThisTick) {
          st.chargeOverholdTime += step;
          if (st.chargeOverholdTime > 0.60 && !st.chargeOverholdReported) {
            c.wastedChargeOverhold++;
            bk.wastedChargeOverhold++;
            st.chargeOverholdReported = true;
          }
        } else if (!charging) {
          st.chargeOverholdTime = 0;
          st.chargeOverholdReported = false;
        }
      }

      // ---- 3. Over-painting intent auxiliary
      const cache = b?._turfMultiCache;
      if (mode === 'paint' && it?.fire && !b?._footPaint && cache && cache.effOwn >= 0.85 && cache.effEnemy < 0.04) {
        st.overPaintIntentStreak++;
        if (st.overPaintIntentStreak >= 18) {
          c.overPaintTicks++;
          bk.overPaintTicks++;
        }
      } else {
        st.overPaintIntentStreak = 0;
      }

      // ---- 4. Out-of-range firing
      if (st.firedThisTick && mode === 'fight' && curTarget?.pos && a.pos) {
        const dist = Math.hypot(curTarget.pos.x - a.pos.x, curTarget.pos.z - a.pos.z);
        const isFootClear = Boolean(b?._footPaint || a.groundTeam === 2);
        const isPathPaint = a.groundTeam !== 1 && dist > st.effRange * 1.08;
        const isBuzzer = timeLeft <= 6.5;
        if (!isFootClear && !isPathPaint && !isBuzzer && dist > st.effRange * 1.15) {
          c.outOfRangeFireCount++;
          bk.outOfRangeFireCount++;
        }
      }

      // ---- 5. Out-of-ink / refill
      if (alive && it?.fire && !charging && !streaming && cooldown <= 1e-6 && inkFrac < st.minShotInkFrac) {
        c.dryFireTicks++;
        bk.dryFireTicks++;
      }
      if (st.prevMode !== 'refill' && mode === 'refill') {
        c.refillEntries++;
        bk.refillEntries++;
        st.refillOffInkTime = 0;
        st.refillStallReported = false;
      }
      let isRefillStalled = false;
      if (mode === 'refill' && alive) {
        c.refillTicks++;
        bk.refillTicks++;
        if (a.groundTeam !== 1 && !a.submerged) {
          st.refillOffInkTime += step;
          if ((st.refillOffInkTime > 1.5 || (b?._refillElapsed || 0) >= 4.2) && !st.refillStallReported) {
            c.refillStallEvents++;
            bk.refillStallEvents++;
            st.refillStallReported = true;
          }
          if (st.refillOffInkTime > 1.5) isRefillStalled = true;
        } else {
          st.refillOffInkTime = 0;
        }
      } else {
        st.refillOffInkTime = 0;
        st.refillStallReported = false;
      }

      // ---- 6. Movement stall / wall-pin
      const moveSq = it?.move ? (it.move.x * it.move.x + it.move.z * it.move.z) : 0;
      const busySlow = charging || streaming || (wr?.lockT || 0) > 0 || flickActive || sloshActive;
      let isMoveStalled = false;
      if (alive && !inSuperJump && !a.climbing && !a.specialActive && mode !== 'refill' && moveSq > 0.04 && !busySlow && a.pos) {
        const distMoved = Math.hypot(a.pos.x - st.prevX, a.pos.z - st.prevZ);
        if (distMoved / step < 0.8) {
          st.movementStallStreak++;
          if (st.movementStallStreak === 24) {
            if (a.contacts?.wall) {
              c.wallPinEvents++;
              bk.wallPinEvents++;
            } else {
              c.ledgeStallEvents++;
              bk.ledgeStallEvents++;
            }
            c.movementStallTicks += 24;
            bk.movementStallTicks += 24;
            isMoveStalled = true;
          } else if (st.movementStallStreak > 24) {
            c.movementStallTicks++;
            bk.movementStallTicks++;
            isMoveStalled = true;
          }
        } else {
          st.movementStallStreak = 0;
        }
      } else {
        st.movementStallStreak = 0;
      }

      if (alive && !inSuperJump && !inSpawnDrop && !isMoveStalled && !isRefillStalled) {
        c.effectiveUptimeTicks++;
        bk.effectiveUptimeTicks++;
      }

      // ---- 7. Detect-to-attack latency (captures same-tick 0ms attacks too)
      const newlyVisible = Boolean(curTarget && seeTimer > 1 + EPS && (st.prevTarget !== curTarget || st.prevSeeTimer <= 1 + EPS));
      if (newlyVisible) {
        if (st.detectStartT >= 0 && !st.detectAttacked) {
          c.detectAbortedCount++;
          bk.detectAbortedCount++;
        }
        st.detectStartT = curSec;
        st.detectTarget = curTarget;
        st.detectChargeStarted = false;
        st.detectAttacked = false;
        c.detectCount++;
        bk.detectCount++;
      }
      if (st.detectStartT >= 0 && !st.detectAttacked) {
        if (!alive || !curTarget || curTarget !== st.detectTarget || curTarget.alive === false) {
          c.detectAbortedCount++;
          bk.detectAbortedCount++;
          st.detectStartT = -1;
          st.detectTarget = null;
        } else if (mode === 'fight') {
          if (st.isChargeFamily && charging && !st.detectChargeStarted) {
            st.detectChargeStarted = true;
            st.chargeStartLatenciesMs.push((curSec - st.detectStartT) * 1000);
          }
          const dist = curTarget.pos && a.pos ? Math.hypot(curTarget.pos.x - a.pos.x, curTarget.pos.z - a.pos.z) : Infinity;
          if (st.firedThisTick && dist <= st.effRange * 1.15 && !b?._footPaint) {
            st.detectAttacked = true;
            st.latenciesMs.push((curSec - st.detectStartT) * 1000);
            st.detectStartT = -1;
          }
        }
      }

      // ---- 8. Mode & Target thrashing
      if (st.prevMode !== mode) {
        const res = pushRingWindow(st.modeTimes, st.modeTimeHead, st.modeTimeCount, curSec, 2.0);
        st.modeTimeHead = res.nextHead;
        st.modeTimeCount = res.nextCount;
        if (res.inWindow >= 4 && curSec - st.lastModeThrashT >= 2.0) {
          c.modeThrashEvents++;
          bk.modeThrashEvents++;
          st.lastModeThrashT = curSec;
        }
      }
      if (st.prevTarget && curTarget && st.prevTarget !== curTarget && st.prevTarget.alive !== false && st.prevSeeTimer > 1 + EPS) {
        const res = pushRingWindow(st.targetTimes, st.targetTimeHead, st.targetTimeCount, curSec, 2.0);
        st.targetTimeHead = res.nextHead;
        st.targetTimeCount = res.nextCount;
        if (res.inWindow >= 3 && curSec - st.lastTargetThrashT >= 2.0) {
          c.targetThrashEvents++;
          bk.targetThrashEvents++;
          st.lastTargetThrashT = curSec;
        }
      }

      // ---- 9. Blind target leak audit (actual hidden-target pos read vs elevation-mismatch proxy)
      if (st.blindTargetPosReadThisTick) {
        c.blindTargetPosReadTicks++;
        bk.blindTargetPosReadTicks++;
        c.blindTargetLeakTicks++;
        bk.blindTargetLeakTicks++;
      }
      // Geometry-only proxy: counts ticks where live vs lastSeen elevation cross 0.9m while hidden
      // (does NOT imply the bot read live position; kept strictly separate from blindTargetPosReadTicks).
      if (alive && curTarget && seeTimer <= 1 + EPS && curTarget.pos && a.pos && b?.lastSeenPos) {
        const liveElevated = Math.abs(curTarget.pos.y - a.pos.y) >= 0.9;
        const lastSeenElevated = Math.abs(b.lastSeenPos.y - a.pos.y) >= 0.9;
        if (liveElevated !== lastSeenElevated) {
          c.blindTargetElevationMismatchTicks++;
          bk.blindTargetElevationMismatchTicks++;
        }
      }

      // ---- 45s intermediate snapshot
      if (tick + 1 === halfMarkTick && !st.snapshot45s) {
        st.snapshot45s = {
          sec: round2((tick + 1) * step),
          turf: round2(a.stats?.turf || 0),
          splats: a.stats?.splats || 0,
          deaths: a.stats?.deaths || 0,
          counts: cloneCounterBlock(c),
        };
      }
    }
  }

  function finalize() {
    detach();
    const perActor = stateList.map((st) => {
      const a = st.actor;
      const c = st.counts;
      const lats = st.latenciesMs;
      const cLats = st.chargeStartLatenciesMs;
      const latSum = lats.reduce((acc, v) => acc + v, 0);
      const cLatSum = cLats.reduce((acc, v) => acc + v, 0);
      const totalTicks = Math.max(1, c.aliveTicks + c.deadTicks);

      return {
        nid: a.nid ?? `${a.team}:${a.slot}`,
        team: a.team ?? 0,
        slot: a.slot ?? 0,
        weaponId: st.weaponId,
        family: st.rawFamily,
        statsTurf: round2(a.stats?.turf || 0),
        splats: a.stats?.splats || 0,
        deaths: a.stats?.deaths || 0,
        specials: a.stats?.specials || 0,
        effectiveUptimeRate: round3(c.effectiveUptimeTicks / totalTicks),
        aliveRate: round3(c.aliveTicks / totalTicks),
        events: {
          canFireNotFiringTicks: c.canFireNotFiringTicks,
          canFireNotFiringEvents: c.canFireNotFiringEvents,
          wastedChargeCancel: c.wastedChargeCancel,
          wastedChargeDeath: c.wastedChargeDeath,
          wastedChargeOverhold: c.wastedChargeOverhold,
          overPaintShots: c.overPaintShots,
          overPaintTicks: c.overPaintTicks,
          outOfRangeFireCount: c.outOfRangeFireCount,
          dryFireTicks: c.dryFireTicks,
          refillEntries: c.refillEntries,
          refillTicks: c.refillTicks,
          refillStallEvents: c.refillStallEvents,
          movementStallTicks: c.movementStallTicks,
          wallPinEvents: c.wallPinEvents,
          ledgeStallEvents: c.ledgeStallEvents,
          modeThrashEvents: c.modeThrashEvents,
          targetThrashEvents: c.targetThrashEvents,
          blindTargetLeakTicks: c.blindTargetLeakTicks,
          blindTargetPosReadTicks: c.blindTargetPosReadTicks,
          blindTargetElevationMismatchTicks: c.blindTargetElevationMismatchTicks,
        },
        detectToAttackLatency: {
          count: lats.length,
          abortedCount: c.detectAbortedCount,
          meanMs: lats.length ? round2(latSum / lats.length) : 0,
          medianMs: round2(computeMedian(lats)),
          chargeStartCount: cLats.length,
          chargeStartMeanMs: cLats.length ? round2(cLatSum / cLats.length) : 0,
        },
        timeBudgetTicks: {
          totalTicks,
          aliveTicks: c.aliveTicks,
          deadTicks: c.deadTicks,
          superJumpTicks: c.superJumpTicks,
          spawnDropTicks: c.spawnDropTicks,
          effectiveUptimeTicks: c.effectiveUptimeTicks,
        },
        paintBreakdown: {
          neutralArea: round2(c.paintNeutralArea),
          enemyArea: round2(c.paintEnemyArea),
          allyOverwrittenArea: round2(c.paintAllyOverwrittenArea),
          weaponFires: c.weaponFires,
          turfCreditSum: round2(c.turfCreditSum),
        },
        snapshot45s: st.snapshot45s,
        buckets15s: st.buckets15s.map((bk, idx) => ({
          bucketIndex: idx,
          startSec: idx * 15,
          endSec: (idx + 1) * 15,
          effectiveUptimeTicks: bk.effectiveUptimeTicks,
          canFireNotFiringEvents: bk.canFireNotFiringEvents,
          wastedChargeCancel: bk.wastedChargeCancel,
          overPaintTicks: bk.overPaintTicks,
          outOfRangeFireCount: bk.outOfRangeFireCount,
          refillStallEvents: bk.refillStallEvents,
          movementStallTicks: bk.movementStallTicks,
          modeThrashEvents: bk.modeThrashEvents,
          targetThrashEvents: bk.targetThrashEvents,
          blindTargetLeakTicks: bk.blindTargetLeakTicks,
          blindTargetPosReadTicks: bk.blindTargetPosReadTicks,
          blindTargetElevationMismatchTicks: bk.blindTargetElevationMismatchTicks,
        })),
      };
    });

    return {
      schema: 1,
      durationSec,
      stepSec: step,
      actors: perActor,
    };
  }

  return {
    attach,
    detach,
    onSplatCellStats,
    beforeTick,
    afterTick,
    finalize,
  };
}
