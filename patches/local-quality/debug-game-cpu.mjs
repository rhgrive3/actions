// Opt-in only. A synchronous scope measures elapsed main-realm wall time,
// including browser/OS interruption; it is not thread CPU time. The common
// timeline subtracts the union of direct child intervals, not their sum.
const CAP_PER_FRAME = 192, CAP_PER_KIND = 12, MAX_OWNED_ASYNC = 8;
const LEGACY = {
  simulation:'game.simulation.match', projectiles:'game.projectile.update',
  'projectile-step':'game.projectile.integrate', 'shooter-fire':'game.projectile.fire',
  'ink-detached-drops':'game.projectile.drops', paint:'game.paint.flush',
  'paint-stamp':'game.paint.stamp', 'paint-cpu-grid':'game.paint.ownership',
  'paint-atlas-submit':'game.paint.submit', 'paint-simulation':'game.paint.advance',
  environment:'game.world.environment', fx:'game.effects.update',
  'fx-droplets':'game.effects.drops', camera:'game.camera.update',
  render:'game.render.entry', showcase:'game.showcase.render', menus:'game.menu.update',
  hud:'game.hud.prepare', 'hud-dom':'game.hud.update', 'audio-voice':'game.audio.schedule',
  'source-ray':'game.physics.bvh-ray', 'source-sweep':'game.physics.bvh-sweep',
  'native-contact':'game.physics.native-contacts', 'body-collision':'game.physics.body',
  'ground-ring':'game.physics.ground', 'route-search':'game.ai.path',
};
function legacyScope(name) {
  if (name.startsWith('actor-')) return 'game.actor.update';
  if (name.startsWith('brain-')) return 'game.ai.bot';
  if (name.startsWith('character-')) return 'game.animation.character';
  return LEGACY[name];
}

export function createGameCpuSpans(readTimeline) {
  let top=null, frameCache=null, outsideEpoch=null, outsideGeneration=null, outsideCalls=0, asyncEpoch=null, asyncGeneration=null, asyncInUse=0;
  function clock(sink) { try { return sink.now(); } catch { return NaN; } }
  function id(sink, prefix) { try { return sink.nextId(prefix); } catch { return null; } }
  function emit(sink,row) { try { sink.record(row); } catch { /* instrumentation cannot change game outcome */ } }
  function start(sink,kind,ctx,parent,stepId=parent?.stepId) {
    const start=clock(sink), key=id(sink,'main-cpu');
    if (!Number.isFinite(start) || !key) return null;
    return (top={
      sink,generation:sink.captureEpoch,kind,ctx,parent,previous:top,start,id:key,stepId,
      parentId:parent?.id??sink.frameSpanId??undefined,evidence:'',
    });
  }
  function beginFrame(kind) {
    const sink=readTimeline();
    if (!sink?.sampled || sink.frameId==null) return null;
    const parent=top?.sink===sink && top.generation===sink.captureEpoch && top.ctx.frameId===sink.frameId ? top : null;
    if (!frameCache || frameCache.sink!==sink || frameCache.generation!==sink.captureEpoch || frameCache.frameId!==sink.frameId)
      frameCache={sink,generation:sink.captureEpoch,frameId:sink.frameId,total:0,omitted:0,kinds:new Map(),hudObjects:0,padCopies:0};
    const ctx=parent?.ctx??frameCache;
    // Frame/pre-frame roots share the platform callback parent. Nested
    // re-entry shares the real current parent and the same event budgets.
    const token=start(sink,kind,ctx,parent);
    if(token&&!parent) token.root=[ctx.omitted,ctx.hudObjects,ctx.padCopies];
    return token;
  }
  function begin(kind,stepId) {
    if (!top || !kind || top.generation!==top.sink.captureEpoch) return null;
    const parent=top, ctx=parent.ctx, count=ctx.kinds.get(kind)??0;
    if (ctx.total>=CAP_PER_FRAME || count>=CAP_PER_KIND) {ctx.omitted++;return null;}
    const token=start(parent.sink,kind,ctx,parent,stepId);
    if (token) {ctx.kinds.set(kind,count+1);ctx.total++;}
    return token;
  }
  function end(token, details='') {
    if (!token || top!==token) return;
    top=token.previous;
    if (readTimeline()!==token.sink || token.generation!==token.sink.captureEpoch) return;
    const end=clock(token.sink);
    if (!Number.isFinite(end) || end<token.start) return;
    const ctx=token.ctx;
    const suffix=token.root?[
      ctx.omitted>token.root[0]&&'omittedSpans='+(ctx.omitted-token.root[0]),
      ctx.hudObjects>token.root[1]&&'knownHudObjects='+(ctx.hudObjects-token.root[1]),
      ctx.padCopies>token.root[2]&&'copiedPadEntries='+(ctx.padCopies-token.root[2]),
      details,
    ].filter(Boolean).join('; '):[token.evidence,details].filter(Boolean).join('; ');
    emit(token.sink,{id:token.id,domain:'main',track:'main',kind:token.kind,start:token.start,end,
      clock:'main',frameId:ctx.frameId,stepId:token.stepId,parentId:token.parentId,
      basis:'measured',partition:'frame',evidence:('js-wall'+(suffix?'; '+suffix:'')).slice(0,160)});
  }
  function runTick(tick,self,args,n) {
    if (!top) return tick.apply(self,args);
    const stepId=Number.isSafeInteger(n)?'main-step:'+top.ctx.frameId+':'+n:undefined;
    const token=begin('game.simulation.fixed-tick',stepId);
    try { return tick.apply(self,args); }
    finally { end(token); }
  }
  // These methods are only called at source-verified allocation/copy sites,
  // never infer heap activity from process.memory or the size of reused pools.
  function noteHudObjects(n) { if (top && Number.isSafeInteger(n) && n>=0) top.ctx.hudObjects+=n; }
  function notePadCopies(n) { if (top && Number.isSafeInteger(n) && n>=0) top.ctx.padCopies+=n; }
  function beginAsync(kind) {
    // Call only at an existing owned await; no Promise wrapping or extra
    // microtasks. Lifecycle elapsed can overlap other work and is NOT CPU.
    const sink=readTimeline();
    if (!sink) return null;
    const generation=sink.captureEpoch;
    if (asyncEpoch!==sink||asyncGeneration!==generation) {asyncEpoch=sink;asyncGeneration=generation;asyncInUse=0;}
    if (asyncInUse>=MAX_OWNED_ASYNC) return null;
    const key=id(sink,'main-async'), start=clock(sink);
    if (!key || !Number.isFinite(start)) return null;
    asyncInUse++;
    let live=true;
    return {
      finish(fulfilled) {
        if (!live) return;
        live=false;
        if (asyncEpoch===sink && asyncGeneration===generation) asyncInUse--;
        if (readTimeline()!==sink || generation!==sink.captureEpoch) return;
        const end=clock(sink);
        if (!Number.isFinite(end) || end<start) return;
        emit(sink,{id:key,taskId:key,domain:'main',track:'game-async',kind,start,end,
          clock:'main',basis:'measured',execution:false,
          evidence:fulfilled?'await-elapsed; returned':'await-elapsed; threw'});
      }
    };
  }
  function outsideAudio(fn,self,args) {
    const sink=readTimeline();
    if (!sink) return fn.apply(self,args);
    const generation=sink.captureEpoch;
    if (outsideEpoch!==sink || outsideGeneration!==generation) {outsideEpoch=sink;outsideGeneration=generation;outsideCalls=0;}
    if (outsideCalls++%16!==0) return fn.apply(self,args);
    const key=id(sink,'main-cpu'), start=clock(sink);
    try { return fn.apply(self,args); }
    finally {
      if (key && readTimeline()===sink && generation===sink.captureEpoch && Number.isFinite(start)) {
        const end=clock(sink);
        if (Number.isFinite(end) && end>=start)
          emit(sink,{id:key,domain:'main',track:'main',kind:'game.audio.schedule',
            start,end,clock:'main',basis:'measured',partition:'outside',
            evidence:'js-wall; sampled-outside-frame; scheduling only'});
      }
    }
  }
  function clear() {top=null;frameCache=null;outsideEpoch=null;asyncEpoch=null;}
  return {beginFrame,begin,end,runTick,noteHudObjects,notePadCopies,beginAsync,outsideAudio,clear,
    legacyScope,get selected(){return top!==null && top.generation===top.sink.captureEpoch;}};
}

// Additional instance-only bindings. Existing stage methods report via the
// legacy wrapper, not a second competing wrapper on the same owner or slot.
export function gameCpuOwners(game,G) {
  const R=game.R, scene=R?.scene, camera=R?.camera, clock=game.s3Clock, physics=G.physics;
  const owners=[
    ['cpu-clock',clock,'advance','game.simulation.advance'],
    ['cpu-render-prep',R,'resize','game.render.resize'],
    ['cpu-render-scene-matrix',scene,'updateMatrixWorld','game.render.scene-matrix'],
    ['cpu-render-camera-matrix',camera,'updateMatrixWorld','game.render.camera-matrix'],
    ['cpu-anim-transport',game.minimap,'update','game.hud.minimap'],
    ['cpu-audio-listener',G.audio,'setListener','game.audio.listener'],
    ['cpu-bvh-ground',G.level?.native ? null : physics,'groundProbe','game.physics.ground'],
    ['cpu-body',G.level?.native ? null : physics,'collideBody','game.physics.body'],
    ['cpu-capsule',physics,'collideCapsule','game.physics.capsule'],
    ['cpu-path-legacy',G.level?.native ? null : G.nav,'path','game.ai.path'],
  ];
  const actors=G.match?.actors||[];
  // First 16 roster slots, not arbitrary scene traversal. Current standard
  // matches have 8 actors; debug bosses/other objects are not a skin census.
  for (let i=0;i<Math.min(16,actors.length);i++) {
    const a=actors[i], ch=a?.character;
    if (!G.level?.native) owners.push(
      ['cpu-actor-'+i,a,'update','game.actor.update'],
      ['cpu-brain-'+i,a?.bot,'update','game.ai.bot'],
      ['cpu-char-'+i,ch,'update','game.animation.character']);
    owners.push(
      ['cpu-pose-'+i,ch,'_buildPose','game.animation.build-pose'],
      ['cpu-apply-'+i,ch,'_applyPose','game.animation.apply-pose'],
      ['cpu-ik-'+i,ch,'_updateFeet','game.animation.feet'],
      ['cpu-lod-'+i,ch,'_updateLod','game.animation.lod'],
      ['cpu-skin-'+i,ch?.skeleton,'update','game.animation.bone-palette'],
      ['cpu-source-motion-'+i,ch?.sourceMotion,'advance','game.animation.source-motion']);
  }
  return owners;
}
