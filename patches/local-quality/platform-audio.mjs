import { getPlatformLifecycle } from './platform-lifecycle.mjs';
const AUDIO = Symbol.for('inkwave.platform.audio.v1');
const MUSIC = Symbol.for('inkwave.platform.music.v1');

export function installAudioPlatform(AudioEngine, env = globalThis) {
  installAudioLoopDedupe(AudioEngine);
  const P = AudioEngine.prototype;
  if (Object.hasOwn(P, AUDIO)) return;
  Object.defineProperty(P, AUDIO, { value: true });
  const lifecycle = getPlatformLifecycle(env);
  function ensure(a) {
    if (a._platformAudio) return a._platformAudio;
    const r = a._platformAudio = { pending: null, wanted: lifecycle.active, needsGesture: false, off: null, unlock: null, disposed: false, context: null, stateListener: null };
    const reconcile = (trustedGesture = false) => {
      const ctx = a.ctx;
      if (r.disposed || a._platformAudio !== r) return;
      if (!ctx || a.offline || ctx.state === 'closed') return;
      if(r.context!==ctx){
        r.context?.removeEventListener?.('statechange',r.stateListener);
        r.context=ctx;r.stateListener=()=>reconcile();
        ctx.addEventListener?.('statechange',r.stateListener);
      }
      r.wanted = lifecycle.active;
      const operation = r.wanted ? 'resume' : 'suspend';
      const pending=r.pending;
      const same=pending?.context===ctx&&pending.operation===operation;
      const gesture=trustedGesture||env.navigator?.userActivation?.isActive===true;
      if(same&&!(operation==='resume'&&ctx.state!=='running'&&gesture))return;
      // A stale, unresolved resume must never block background suspension.
      // Conversely a new foreground gesture may supersede an old suspend.
      if((!pending||same)&&ctx.state===(r.wanted?'running':'suspended'))return;
      if(typeof ctx[operation]!=='function')return;
      const token={context:ctx,operation};r.pending=token;
      let promise;
      try{promise=ctx[operation]();}
      catch{if(r.pending===token)r.pending=null;r.needsGesture=r.wanted;return;}
      Promise.resolve(promise).then(()=>{
        if(r.disposed||a._platformAudio!==r)return;
        if(r.pending===token)r.pending=null;
        r.needsGesture=lifecycle.active&&a.ctx?.state!=='running';
        if(a.ctx===ctx&&lifecycle.active!==(operation==='resume'))reconcile();
      },()=>{
        if(r.disposed||a._platformAudio!==r)return;
        if(r.pending===token)r.pending=null;
        r.needsGesture=lifecycle.active;
        if(a.ctx===ctx&&lifecycle.active!==(operation==='resume'))reconcile();
      });
    };
    r.reconcile = reconcile;
    r.off = lifecycle.subscribe({ suspend: reconcile, resume: reconcile });
    r.unlock = () => { if (lifecycle.active) reconcile(true); };
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click', 'mousedown']) env.addEventListener?.(type, r.unlock, { capture: true, passive: true });
    return r;
  }
  P._installUnlock = function () { ensure(this); };
  P.resume = function () { if (!this.offline) ensure(this).reconcile(); };
  P.disposePlatform = function () {
    const r = this._platformAudio; if (!r) return;
    r.disposed = true; r.off?.();
    r.context?.removeEventListener?.('statechange',r.stateListener);r.context=null;r.pending=null;
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click', 'mousedown']) env.removeEventListener?.(type, r.unlock, true);
    this._platformAudio = null;
  };
}

export function installMusicPlatform(MusicEngine, env = globalThis) {
  const P = MusicEngine.prototype;
  if (Object.hasOwn(P, MUSIC)) return;
  Object.defineProperty(P, MUSIC, { value: true });
  const lifecycle = getPlatformLifecycle(env), start = P._startTimer, tick = P._tick, dispose = P.dispose, play = P.play;
  function stop(m) {
    if (m.worker) { const worker = m.worker; m.worker = null; worker.onmessage = worker.onerror = null; worker.terminate(); }
    if (m.timer != null) env.clearInterval(m.timer);
    m.timer = null;
  }
  function rebase(m, r, schedulerGap = false) {
    const now = m.ctx?.currentTime;
    if (!Number.isFinite(now)) return;
    if (r.time !== null && (now - r.time > .25 || now < r.time)) {
      // StreamedTrack owns a self-scheduled HTMLMediaElement. A busy main
      // thread does not invalidate playback with paused=false (including a
      // pending play() promise). Paused/failed media keep existing recovery.
      // Keep explicit lifecycle resume/clock rollback recovery below unchanged.
      const current = m.current, media = current?.element;
      if (schedulerGap && now >= r.time && media && !current.disposed && !current.failed &&
          media.paused === false && !media.ended && !media.error) {
        r.time = now;
        return;
      }
      // A synthesized Player re-syncs to its own bar grid in pump() (steps older
      // than the scheduler clock are skipped), so a late tick under heavy load
      // needs no restart. Rebuilding here restarted the song from bar 0 on
      // every tick once a frame took longer than 250 ms.
      if (schedulerGap && now >= r.time && current && !media && !current.disposed) {
        r.time = now;
        return;
      }
      // A scheduler-only rebuild of menu music must not cancel the healthy
      // zero-gain recording primed by START for the upcoming battle.
      const pending = m._preloadedFile?.player, pendingMedia = pending?.element;
      const preservePreload = schedulerGap && now >= r.time && pendingMedia &&
        !pending.disposed && !pending.failed && pendingMedia.paused === false &&
        !pendingMedia.ended && !pendingMedia.error;
      const id = m.current?.id;
      for (const player of m.players) player.dispose();
      m.players.length = 0; m.current = null; r.restarts++;
      r.time = now;
      if (id) {
        // Scope this token to the synchronous replay. Music-idle retains play
        // options for later toggles; preservation must never leak into them.
        const previous = m._platformPreloadReplay;
        m._platformPreloadReplay = preservePreload ? { track: id, pending: m._preloadedFile } : null;
        try { m.play(id, { fade: .05 }); }
        finally { m._platformPreloadReplay = previous; }
      }
    }
    r.time = now;
  }
  function bindContext(m,r){
    const ctx=m.ctx&&!m.offline?m.ctx:null;
    if(r.context===ctx)return;
    r.context?.removeEventListener?.('statechange',r.stateListener);
    r.context=ctx;
    r.context?.addEventListener?.('statechange',r.stateListener);
  }
  function rearm(m,r,trusted=false){
    bindContext(m,r);
    const current=m.current,media=current?.element,ctx=m.ctx;
    // A retiring recording can leave an unresolved play() while fading out.
    // It must not keep a different player or context from recovering.
    const pending=r.mediaPending;
    if(pending&&(pending.player!==current||pending.context!==ctx))r.mediaPending=null;
    if(trusted)r.mediaBlocked=false;
    const ctxState=ctx?.state;
    const ctxReady=ctxState==='running'||(trusted&&!!m.ctx&&ctxState!=='closed');
    if(r.mediaBlocked||r.mediaPending||!lifecycle.active||m.offline||!ctxReady||
       m._desiredTrack!==current?.id||!media||current.disposed||current.failed||current.stopAt!==Infinity||
       media.paused!==true||media.ended||media.error)return;
    if(trusted&&ctxState!=='running'&&typeof m.ctx.resume==='function'){
      try { Promise.resolve(m.ctx.resume()).catch(()=>{}); } catch {}
    }
    const attempt={player:current,context:ctx};
    const clear=()=>{if(r.mediaPending===attempt)r.mediaPending=null;};
    const failed=error=>{
      if(m._platformMusic!==r||r.mediaPending!==attempt||m.current!==current||m.ctx!==ctx||current.disposed)return;
      if(error?.name==='NotAllowedError')r.mediaBlocked=true;
      else current._fail?.(error);
    };
    r.mediaPending=attempt;
    try { Promise.resolve(media.play()).catch(failed).finally(clear); }
    catch(error) {try {failed(error);} finally {clear();}}
  }
  function ensure(m) {
    if (m._platformMusic) return m._platformMusic;
    const r = m._platformMusic = { off: null, time: null, restarts: 0, mediaPending:null,mediaBlocked:false,unlock:null,context:null,stateListener:null };
    r.unlock=()=>rearm(m,r,true);
    r.stateListener=()=>{ if(m._platformMusic===r&&m.ctx?.state==='running')rearm(m,r); };
    bindContext(m,r);
    for(const type of ['pointerdown','keydown','touchend','click'])env.addEventListener?.(type,r.unlock,{capture:true,passive:true});
    r.off = lifecycle.subscribe({
      suspend() { r.time = m.ctx?.currentTime ?? null; stop(m); },
      resume() { bindContext(m,r); rebase(m, r); rearm(m,r); if (m.ctx && !m.offline) m._startTimer(); },
    });
    return r;
  }
  if(typeof play==='function')P.play=function(...args){const result=play.apply(this,args);if(this.ctx&&!this.offline)rearm(this,ensure(this));return result;};
  P._startTimer = function () {
    if (this.offline || !this.ctx) return;
    ensure(this);
    if (!lifecycle.active || this.worker || this.timer != null) return;
    return start.call(this);
  };
  P._tick = function () {
    if (!this.ctx) return;
    if (this.offline) return tick.call(this);
    const r = ensure(this);
    if (!lifecycle.active || !this.ctx) return;
    rebase(this, r, true);
    return tick.call(this);
  };
  P.dispose = function (...args) {
    const r=this._platformMusic;r?.off?.();
    r?.context?.removeEventListener?.('statechange',r.stateListener);
    if(r){r.context=null;for(const type of ['pointerdown','keydown','touchend','click'])env.removeEventListener?.(type,r.unlock,true);}
    this._platformMusic = null;
    stop(this); return dispose.apply(this, args);
  };
}


// Preserve the exact hypot boundary while avoiding its normalization for ordinary deltas.
export function audioLoopPositionChanged(dx,dy,dz){
  if(dx===0&&dy===0&&dz===0)return false;
  const d2=dx*dx+dy*dy+dz*dz,low=1e-6*(1-16*Number.EPSILON),high=1e-6*(1+16*Number.EPSILON);
  return d2>high||(d2>=low&&Math.hypot(dx,dy,dz)>1e-3);
}
const LOOP_DEDUPE = Symbol.for('inkwave.audio.loop-parameter-dedupe.v1');
// Compare to the last scheduled target (not the last request), so a sequence of
// sub-epsilon changes eventually moves the sound instead of permanently sticking.
export function installAudioLoopDedupe(AudioEngine) {
  const P=AudioEngine.prototype;
  if(Object.hasOwn(P,LOOP_DEDUPE))return;
  Object.defineProperty(P,LOOP_DEDUPE,{value:true});
  const loop=P.loop;
  if(typeof loop!=='function')return;
  P.loop=function(name,options={}){
    const h=loop.call(this,name,options),o=options||{};
    if((!h?.playing&&!h?._sfxDeferred)||typeof h.set!=='function')return h;
    const set=h.set;
    // Spinner premixes follow funded charge progress. Their explicit zero
    // target pauses the recording; ordinary loops retain the historical floor.
    const pitchFloor=typeof name==='string'&&name.startsWith('spinnerClip:')?0:.05;
    let volume=Math.max(0,+(o.volume??1)||0),pitch=Math.max(pitchFloor,+(o.pitch??1));
    let x=o.pos?.x,y=o.pos?.y,z=o.pos?.z;
    h.set=function(p={}){
      if((!h.playing&&!h._sfxDeferred)||!p)return;
      let changes=null,nextVolume=volume,nextPitch=pitch;
      if(p.volume!=null&&Number.isFinite(+p.volume)){
        nextVolume=Math.max(0,+p.volume);
        if(Math.abs(nextVolume-volume)>1e-5||!Number.isFinite(volume))(changes||={}).volume=nextVolume;
      }
      if(p.pitch!=null&&Number.isFinite(+p.pitch)){
        nextPitch=Math.max(pitchFloor,+p.pitch);
        if(Math.abs(nextPitch-pitch)>1e-4||!Number.isFinite(pitch))(changes||={}).pitch=nextPitch;
      }
      const pos=p.pos;
      if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.y)&&Number.isFinite(pos.z)&&
        (!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||audioLoopPositionChanged(pos.x-x,pos.y-y,pos.z-z)))
        (changes||={}).pos=pos;
      if(!changes)return;
      const result=set.call(h,changes);
      if('volume'in changes)volume=nextVolume;
      if('pitch'in changes)pitch=nextPitch;
      if(changes.pos){x=pos.x;y=pos.y;z=pos.z;}
      return result;
    };
    return h;
  };
}
