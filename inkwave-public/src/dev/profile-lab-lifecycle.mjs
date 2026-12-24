// Only the disposable, same-origin Profile Lab child owns these resources.
export function watchProfileArm(doc, signal) {
  let reason=null, observedBy=null, closed=false, wake;
  const stopped=new Promise(resolve=>{wake=resolve;});
  const stop=(why,source)=>{if(!closed&&!reason){reason=why;observedBy=source;wake(why);}};
  const lost=()=>stop('webgl-context-lost','canvas-event');
  const cancelled=()=>stop(typeof signal?.reason==='string'?signal.reason:'cancelled','parent-abort');
  // WebGL's context loss does not bubble, but it still reaches capture listeners.
  doc.addEventListener('webglcontextlost',lost,true);
  signal?.addEventListener('abort',cancelled,{once:true});
  if(signal?.aborted)cancelled();
  return {
    get observedBy(){return observedBy;},
    rendererLost(){stop('webgl-context-lost','renderer-state');},
    check(){if(reason)throw Error(reason);},
    race(pending){return Promise.race([pending,stopped.then(why=>{throw Error(why);})]);},
    close(){if(closed)return;closed=true;
      doc.removeEventListener('webglcontextlost',lost,true);
      signal?.removeEventListener('abort',cancelled);
    },
  };
}

export function profileRendererLost(game, renderer) {
  if(game?.R?._contextLost||game?.platform?.rendererLost)return true;
  try{return renderer?.getContext?.()?.isContextLost?.()===true;}
  catch{return false;}
}

export function releaseProfileArm({game,renderer:earlyRenderer,barrier,worker,workerStats,raf}, cancelFrame) {
  const evidence={errors:[]};
  // Keep the original failure even if lost GL objects cannot be disposed.
  const attempt=(name,fn)=>{try{fn();evidence[name]=true;}catch{evidence.errors.push(name);}};
  if(raf!=null)attempt('frameCancelled',()=>cancelFrame(raf));
  if(barrier)attempt('ackListenerRemoved',()=>barrier.dispose());
  if(game){
    if(game.platform?.driver?.stop)attempt('driverStopped',()=>game.platform.driver.stop());
    if(game.debug?.fire)attempt('fireReleased',()=>game.debug.fire(false));
    // Late startup awaits check this owner before publishing a stage or match.
    attempt('startupInvalidated',()=>{game._matchFlow=null;});
    if(game.match?.dispose)attempt('matchDisposed',()=>game.match.dispose());
  }
  // Match.dispose is the normal owner path. The direct fallback also handles
  // losses during worker initialization before the match has settled.
  if(worker&&workerStats?.state!=='closed')attempt('workerReleaseRequested',()=>worker.terminate());
  // The platform disposer also invalidates a pending profiler import epoch.
  if(game?.platform?.disposeProfiler)attempt('profilerDisposed',()=>game.platform.disposeProfiler());
  else if(game?._rangeFrameProbe?.dispose)attempt('profilerDisposed',()=>game._rangeFrameProbe.dispose());
  const renderer=game?.R?.renderer??earlyRenderer;
  if(renderer?.dispose)attempt('rendererDisposed',()=>renderer.dispose());
  // This is NOT recovery or a game setting. The child is always removed next.
  let alreadyLost=false;
  try{alreadyLost=renderer?.getContext?.()?.isContextLost?.()===true;}catch{/* renderer was already retired */}
  if(alreadyLost)evidence.contextAlreadyLost=true;
  else if(renderer?.forceContextLoss)attempt('contextReleaseRequested',()=>renderer.forceContextLoss());
  return evidence;
}
