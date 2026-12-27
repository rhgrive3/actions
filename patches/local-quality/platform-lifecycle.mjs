// One page owner. No browser/OS sniffing, permission requests, or game protocol here.
const owners = new WeakMap();
export const PLATFORM_STATES = Object.freeze({
  ACTIVE: 'ACTIVE', SUSPENDING: 'SUSPENDING', SUSPENDED: 'SUSPENDED', RESUMING: 'RESUMING',
});
export const MAX_PLATFORM_GAP = 0.25;

export class PlatformLifecycle {
  constructor(env = globalThis) {
    this.env = env;
    this.state = env.document?.hidden ? 'SUSPENDED' : 'ACTIVE';
    this.epoch = 0;
    this.disposed = false;
    this.blockers = new Set(env.document?.hidden ? ['hidden'] : []);
    this.clients = new Set();
    this.listeners = [];
    this.metrics = { suspends: 0, resumes: 0, blurs: 0, errors: 0 };
    this.lastEvent = 'initial';
    this.persisted = false;
    this.shownAt = null; // Date.now() when the page last came back to the foreground
    const shown = () => { if (!env.document?.hidden) this.shownAt = env.Date?.now?.() ?? Date.now(); };
    // Visibility and focus are independent at construction (for example, iframes).
    // Keep legacy hosts without hasFocus usable; a failed query cannot grant input.
    try { this.focused = typeof env.document?.hasFocus === 'function' ? !!env.document.hasFocus() : true; }
    catch { this.focused = false; }
    this._listen(env.document, 'visibilitychange', () => {
      shown();
      this.reconcile('visibilitychange');
      // Visibility may change while a separate blocker keeps us suspended.
      // Consumers with visibility-scoped work still need that boundary.
      this._notify('visibility');
    });
    this._listen(env, 'pagehide', e => { this.persisted = !!e.persisted; this.block('pagehide', true, 'pagehide'); });
    this._listen(env, 'pageshow', e => {
      this.persisted = !!e.persisted;
      if (e.persisted) shown();
      this.blockers.delete('pagehide'); this.blockers.delete('freeze'); this.reconcile('pageshow');
    });
    this._listen(env.document, 'freeze', () => this.block('freeze', true, 'freeze'));
    this._listen(env.document, 'resume', () => this.block('freeze', false, 'resume'));
    this._listen(env, 'blur', () => {
      this.focused = false; this.metrics.blurs++; this._notify('blur'); this.reconcile('blur');
    });
    this._listen(env, 'focus', () => {
      const wasFocused = this.focused; this.focused = true;
      if (!wasFocused) this._notify('focus');
      this.reconcile('focus');
    });
    const screen = () => this._notify('screen');
    this._listen(env.screen?.orientation, 'change', screen);
    this._listen(env, 'orientationchange', screen);
    this._listen(env.document, 'fullscreenchange', screen);
  }
  get active() { return !this.disposed && this.state === 'ACTIVE'; }
  get standalone() {
    return this.env.navigator?.standalone === true ||
      !!this.env.matchMedia?.('(display-mode: standalone)')?.matches;
  }
  _listen(target, type, callback) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, callback);
    this.listeners.push(() => target.removeEventListener(type, callback));
  }
  _call(client, method) {
    try { client[method]?.(this); }
    catch (error) { this.metrics.errors++; this.env.console?.error?.('[platform] ' + method, error); }
  }
  _notify(method) { for (const client of [...this.clients]) if (this.clients.has(client)) this._call(client, method); }
  subscribe(client) {
    if (this.disposed) return () => {};
    this.clients.add(client); if (!this.active) this._call(client, 'suspend');
    return () => this.clients.delete(client);
  }
  block(key, value, reason = key) {
    if (value) this.blockers.add(key); else this.blockers.delete(key);
    this.reconcile(reason);
  }
  reconcile(reason = 'check') {
    if (this.disposed) return;
    this.lastEvent = reason;
    if (this._transitioning) { this._reconcileAgain = true; return; }
    this._transitioning = true;
    try {
      if (this.env.document?.hidden) this.blockers.add('hidden'); else this.blockers.delete('hidden');
      if (this.blockers.size) {
        if (this.state === 'SUSPENDED' || this.state === 'SUSPENDING') return;
        this.state = 'SUSPENDING'; this.epoch++; this.metrics.suspends++;
        this._notify('suspend'); this.state = 'SUSPENDED';
      } else {
        if (this.state === 'ACTIVE' || this.state === 'RESUMING') return;
        this.state = 'RESUMING'; this.epoch++; this.metrics.resumes++;
        this._notify('prepareResume');
        if (this.blockers.size || this.env.document?.hidden) { this.state = 'SUSPENDED'; return; }
        this.state = 'ACTIVE'; this._notify('resume');
      }
    } finally {
      this._transitioning = false;
      if (this._reconcileAgain) { this._reconcileAgain = false; this.reconcile(this.lastEvent); }
    }
  }
  snapshot() {
    return { state: this.state, epoch: this.epoch, standalone: this.standalone,
      blockers: [...this.blockers], subscribers: this.clients.size,
      listeners: this.listeners.length, persisted: this.persisted,
      lastEvent: this.lastEvent, focused: this.focused, ...this.metrics };
  }
  dispose() {
    if (this.disposed) return;
    this.block('dispose', true); this.disposed = true;
    for (const remove of this.listeners.splice(0)) remove();
    this.clients.clear();
  }
}

export function getPlatformLifecycle(env = globalThis) {
  let owner = owners.get(env);
  if (!owner || owner.disposed) { owner = new PlatformLifecycle(env); owners.set(env, owner); }
  return owner;
}

// Where in the display cycle a frame runs. 'raf' (classic) runs it inside the
// requestAnimationFrame callback. After-paint runs the same whole frame in a
// task of its own right after that callback, so the browser has already
// finished its display update when the draw is submitted.
//
// On an iPad (2026-12-25, frozen inkblot scene, same picture) the classic order
// ran CPU and GPU back to back: 24.2 ms between draws. The same draw issued
// right after the display update took 16.7 ms. Why WebKit serializes the first
// case is not documented; only the frozen scene has been measured so far.
//
// Default: always on for touch iPhone/iPad, off elsewhere (not measured there).
// The image reaches the screen at the next display update, so an iPhone/iPad
// that already held its rate in the classic order can show it up to one update
// later; display latency has not been measured on a device.
//   ?iwAfterPaint=1 / 0 forces it on / off; game.afterPaint = true / false does
//   the same at run time and null returns to the query or the default.
export function afterPaintSelector(game, env = globalThis) {
  let query;
  return () => {
    if (typeof game.afterPaint === 'boolean') return game.afterPaint;
    if (query === undefined) {
      const v = new URLSearchParams(env.location?.search || '').get('iwAfterPaint');
      query = v === '1' ? true : v === '0' ? false : null;
    }
    return query ?? !!(game.mobile?.ios && game.mobile.touch);
  };
}

// Early start (experiment, off by default). When the display callback is late
// because the GPU still draws the last frame, waiting for it runs CPU and GPU one
// after the other. With `ahead` on, the next frame starts one frame interval after
// the last one began, while at most one frame is unfinished on the GPU.
//   ?iwFrameAhead=1 turns it on; game.frameAhead = true / false does so at run time.
export function frameAheadSelector(game, env = globalThis) {
  let query;
  return () => {
    if (typeof game.frameAhead === 'boolean') return game.frameAhead;
    query ??= new URLSearchParams(env.location?.search || '').get('iwFrameAhead') === '1';
    return query;
  };
}

/** Counts frames the GPU has not finished. room() is true when the next may start. */
export function createFrameFences(context, limit = 1) {
  let gl = null;
  const fences = [];
  const clear = () => {
    if (gl && !gl.isContextLost?.()) for (const fence of fences) gl.deleteSync(fence);
    fences.length = 0;
  };
  return {
    mark() {
      const current = context();
      if (current !== gl) { clear(); gl = current; }
      if (!gl?.fenceSync) return;
      if (gl.isContextLost?.()) { fences.length = 0; return; }
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (fence) {
        fences.push(fence);
        // On-time rAF may always cancel the timer before room() can run.
        // FIFO commands make the latest limit + 1 fences sufficient: if none
        // have signalled there is no room; if one has, all older ones completed.
        // Releasing a sync handle does not wait for or cancel its GPU commands.
        if (fences.length > limit + 1) gl.deleteSync(fences.shift());
      }
      gl.flush();
    },
    room() {
      if (!gl?.fenceSync || context() !== gl) return false;
      while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift());
      return fences.length <= limit;
    },
    clear,
  };
}

export class PlatformFrameDriver {
  constructor(owner, frame, rebase = () => {}, frameRate = () => 0) {
    this.owner = owner; this.env = owner.env; this.frame = frame; this.rebase = rebase;
    this.frameRate = frameRate;
    this.raf = null; this.timer = null; this.running = false; this.disposed = false;
    this.generation = 0; this.frameInterval = 0; this.nextDeadline = null;
    this.timerOvershoot = 0; this.timerExpectedAt = null;
    this.last = null; this.lastWall = null;
    this.metrics = { frames: 0, gaps: 0, maxDelta: 0, schedules: 0, cancels: 0, timerSchedules: 0, timerCancels: 0, timerWakes: 0, posted: 0, ahead: 0 };
    this.afterPaint = null; this._channel = null; this._posted = null;
    this.ahead = null; this.fences = null; this._aheadTimer = null; this._startedAt = null; this._wallTimed = false;
    this._callback = (now, generation, early = false) => {
      if (generation !== this.generation) return;
      // An early frame leaves the late display callback pending.
      if (!early) this.raf = null;
      if (!this.running || !this.owner.active || this.disposed) return;
      const ahead = !!this.fences && !!this.ahead?.();
      let time = Number.isFinite(now) ? now : this._now();
      // Early frames have no display timestamp, so the mode keeps one clock. A
      // first display timestamp after it can lie just before the last frame.
      if (ahead) time = this._startedAt = this._now();
      else if (this._wallTimed && this.last !== null) time = Math.max(time, this.last);
      if (!ahead && this._wallTimed) this.fences?.clear();
      this._wallTimed = ahead;
      const wall = this.env.Date?.now?.() ?? Date.now();
      let dt = this.last === null ? 0 : (time - this.last) / 1000;
      let elapsed = Number.isFinite(dt) && dt >= 0 ? dt : 0;
      const wallGap = this.lastWall === null ? 0 : (wall - this.lastWall) / 1000;
      const gap = !Number.isFinite(dt) || dt < 0 || dt > MAX_PLATFORM_GAP || wallGap > MAX_PLATFORM_GAP;
      this.last = time; this.lastWall = wall;
      if (gap) {
        this.metrics.gaps++;
        const foregroundStall = Number.isFinite(dt) && dt >= 0 &&
          Number.isFinite(wallGap) && wallGap >= 0 && this.owner.focused && !this.env.document?.hidden;
        this.rebase('timer-gap');
        // A visible/focused stall is not a lifecycle resume, regardless of how
        // long the main thread was blocked. Advance at most one bounded slice so
        // low-FPS devices cannot starve fixed simulation. Real hide/suspend
        // transitions stop/reset the driver separately and still resume at zero.
        dt = foregroundStall ? Math.min(dt, MAX_PLATFORM_GAP) : 0;
        if (!foregroundStall) elapsed = 0;
      }
      this.metrics.frames++; this.metrics.maxDelta = Math.max(this.metrics.maxDelta, dt); this.metrics.longest = Math.max(this.metrics.longest || 0, dt);
      try { this.frame(dt, elapsed, time); }
      finally {
        if (generation === this.generation) {
          this._scheduleNext(time);
          if (ahead) { this.fences.mark(); this._armAhead(this._startedAt + this._aheadInterval() - this._now()); }
        }
      }
    };
    this.unsubscribe = owner.subscribe({
      suspend: () => this.reset('suspend'),
      prepareResume: () => this.reset('resume'),
      resume: () => this.schedule(),
    });
  }
  _now() {
    const now = this.env.performance?.now?.();
    return Number.isFinite(now) ? now : (this.env.Date?.now?.() ?? Date.now());
  }
  _queueRAF() {
    if (!this.running || !this.owner.active || this.disposed || this.raf !== null || this.timer !== null) return;
    const generation = this.generation;
    if (this._rafGeneration !== generation) {
      this._rafGeneration = generation;
      this._rafCallback = now => this._deliver(now, generation);
    }
    this.raf = this.env.requestAnimationFrame(this._rafCallback);
    this.metrics.schedules++;
  }
  _aheadInterval() {
    const fps = Number(this.frameRate());
    return 1000 / (Number.isFinite(fps) && fps > 0 ? fps : 60);
  }
  _armAhead(delay) {
    if (this._aheadTimer !== null) this.env.clearTimeout?.(this._aheadTimer);
    this._aheadTimer = null;
    if (!this.running || !this.owner.active || this.disposed || typeof this.env.setTimeout !== 'function') return;
    const generation = this.generation;
    this._aheadTimer = this.env.setTimeout(() => {
      this._aheadTimer = null;
      if (generation !== this.generation || !this.running || !this.owner.active || this.disposed || !this.ahead?.()) return;
      // Only a display callback that is really late is overtaken.
      if (this.raf === null || this._posted) return;
      if (!this.fences.room()) {
        if (this._now() - this._startedAt < 100) this._armAhead(1);
        return;
      }
      this.metrics.ahead = (this.metrics.ahead || 0) + 1;
      this._callback(this._now(), generation, true);
    }, Math.max(0, delay));
  }
  _deliver(now, generation) {
    // The early frame already belongs to this display update: wait for the next.
    if (generation === this.generation && this._wallTimed && this.ahead?.() &&
        this._now() - this._startedAt < this._aheadInterval() * .7) {
      this.raf = null; this._queueRAF();
      return;
    }
    if (generation === this.generation && this.afterPaint?.() && this._postFrame(now, generation)) return;
    this._callback(now, generation);
  }
  // The spent RAF handle stays set until the task runs, so nothing else can be
  // scheduled in between; reset() makes the posted frame stale by generation.
  _postFrame(now, generation) {
    const Channel = this.owner.env.MessageChannel;
    if (!this._channel) {
      if (typeof Channel !== 'function') return false;
      this._channel = new Channel();
      this._channel.port1.onmessage = ({ data: postedGeneration }) => {
        const frame = this._posted;
        // A queued message from before stop/suspend must not consume either
        // turn of the new frame, even when a fresh rAF has already posted it.
        if (!frame || postedGeneration !== frame.generation || postedGeneration !== this.generation) return;
        // One more turn of the queue: a match Worker answer that arrived while
        // the browser was updating the display is applied before this frame.
        if (!frame.waited) { frame.waited = true; this._channel.port2.postMessage(postedGeneration); return; }
        this._posted = null;
        this._callback(frame.now, frame.generation);
      };
    }
    this._posted = { now, generation, waited: false };
    this.metrics.posted = (this.metrics.posted || 0) + 1;
    this._channel.port2.postMessage(generation);
    return true;
  }
  _queueTimer(delay) {
    if (!this.running || !this.owner.active || this.disposed || this.raf !== null || this.timer !== null) return;
    if (typeof this.env.setTimeout !== 'function') { this._queueRAF(); return; }
    const generation = this.generation;
    if (this._timerGeneration !== generation) {
      this._timerGeneration = generation;
      this._timerCallback = () => {
        if (generation !== this.generation) return;
        this.timer = null; this.metrics.timerWakes++;
        const late = this._now() - this.timerExpectedAt;
        if (Number.isFinite(late) && late >= 0) this.timerOvershoot = Math.max(late, this.timerOvershoot * .995);
        this.timerExpectedAt = null;
        if (this.running && this.owner.active && !this.disposed) this._queueRAF();
      };
    }
    const wait = Math.max(0, delay); this.timerExpectedAt = this._now() + wait;
    this.timer = this.env.setTimeout(this._timerCallback, wait);
    this.metrics.timerSchedules++;
  }
  _scheduleNext(frameTime) {
    if (!this.running || !this.owner.active || this.disposed) return;
    const fps = Number(this.frameRate());
    if (!Number.isFinite(fps) || fps <= 0) {
      this.frameInterval = 0; this.nextDeadline = null;
      this._queueRAF();
      return;
    }
    const interval = 1000 / fps, now = this._now();
    if (this.frameInterval !== interval || this.nextDeadline === null) {
      this.frameInterval = interval;
      this.nextDeadline = frameTime + interval;
    } else this.nextDeadline += interval; // one delivered callback consumes one target slot
    // Learn actual timeout overshoot. Advancing the absolute target must depend
    // on the presented frame, never the early wake lead: a larger lead may put
    // RAF on the preceding 90/144 Hz slot without consuming another deadline.
    const lead = Math.min(8, interval * .5, 1 + this.timerOvershoot);
    const limit = frameTime;
    while (this.nextDeadline <= limit) {
      const current = this.nextDeadline, next = current + interval;
      if (next > limit) { this.nextDeadline = next; break; }
      // Within one floating-point exponent bin, repeated additions advance
      // by the same representable increment. Skip whole runs of that exact
      // increment, leaving the exponent boundary to ordinary addition. This
      // retains legacy rounding even when the lead lands exactly on a slot.
      const increment = next - current;
      if (current > 0 && increment > 0 && Number.isFinite(limit) &&
          next + interval - next === increment) {
        const edge = 2 ** (Math.floor(Math.log2(current)) + 1);
        const room = Math.floor((edge - current) / increment) - 1;
        const wanted = Math.floor((limit - current) / increment) + 1;
        const count = Math.min(room, wanted);
        if (count > 1) { this.nextDeadline = current + count * increment; continue; }
      }
      this.nextDeadline = next;
    }
    const wait = this.nextDeadline - now - lead;
    // Long frame work has already used the sleep budget. Queue RAF directly;
    // a zero-delay timer would only add another opportunity to miss VSync.
    if (wait <= 0) this._queueRAF(); else this._queueTimer(wait);
  }
  reset(reason) {
    this.generation++; this._posted = null;
    if (this.timer !== null) { this.env.clearTimeout?.(this.timer); this.timer = null; this.metrics.timerCancels++; }
    if (this.raf !== null) { this.env.cancelAnimationFrame(this.raf); this.metrics.cancels++; }
    if (this._aheadTimer !== null) { this.env.clearTimeout?.(this._aheadTimer); this._aheadTimer = null; }
    this.fences?.clear(); this._startedAt = null; this._wallTimed = false;
    this.raf = null; this.last = this.lastWall = null;
    this.frameInterval = 0; this.nextDeadline = null; this.timerExpectedAt = null; this.timerOvershoot = 0;
    this.rebase(reason);
  }
  schedule() {
    this._queueRAF();
  }
  start() { if (this.disposed) return; this.running = true; this.schedule(); }
  stop() { this.running = false; this.reset('stop'); }
  dispose() { if (this.disposed) return; this.stop(); this.disposed = true; this.unsubscribe();
    this._posted = null; this._channel?.port1.close(); this._channel?.port2.close(); this._channel = null; }
  snapshot() { return { running: this.running, pendingRAF: this.raf === null ? 0 : 1, pendingTimer: this.timer === null ? 0 : 1, ...this.metrics }; }
}
