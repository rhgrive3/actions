import {preparePreviewRoot,clearPreviewRoot} from './menu-preview.mjs';
import {getPlatformLifecycle} from './platform-lifecycle.mjs';
// One UI animation owner. The game already drives Menus.update each frame;
// do not also dispatch a second requestAnimationFrame just to early-return.
// Independent UI labs recover their native loop after the same 80ms lease.
const INSTALLED=Symbol.for('inkwave.local-quality.menu.v1');
export function installMenuQuality(Menus, env=globalThis){
  const P=Menus.prototype;if(Object.hasOwn(P,INSTALLED))return;
  const records=new WeakMap(),retired=new WeakSet(),lifecycle=getPlatformLifecycle(env);Object.defineProperty(P,INSTALLED,{value:records});
  const update=P.update,dispose=P.dispose,settings=P._scr_settings,swap=P._swap,loop=P._loop,show=P.show,nav=P._nav;
  const active=m=>!!(m.current||m._scr);
  const focus=P._setFocus, inputMode=P.setInputMode, cursor=P._updateCursor;
  // A fading ring must not linger over the old item: hide the logically
  // off ring at once. The fade-in is fadeRing() below; the CSS pulse stays.
  const syncRingVisibility=m=>{const style=m.cursorEl.style,want=m._cur.on?'':'hidden';if(style.visibility!==want)style.visibility=want;};
  // The ring IS the selection display: its geometry is the focused item's
  // geometry, never a spring travelling toward it. Native springs (k 560,
  // c 34: under-damped, ~0.2 s to settle) made the outline trail every
  // keyboard/pad/touch move and chase rapid input from behind while the
  // item's own focus state had already changed. Each owner tick re-reads the
  // geometry (scrolling lists, entrance layout); selection changes commit it
  // in the same input task. The opacity fade-in (fadeRing) and the CSS pulse stay.
  const place=(m,dt)=>{
    if(!m._focus?.isConnected)m._cur.targetEl=null;
    m._cur.snapNext=true;
    let result;
    m._queueDeferRingGeometry=true;
    try { result=cursor.call(m,dt); } finally { m._queueDeferRingGeometry=false; }
    syncRingVisibility(m);fadeRing(m);
    if(!anchorRing(m)&&m._cur.on){
      const C=m._cur,st=m.cursorEl.style;
      const transform=`translate3d(${C.x.x.toFixed(1)}px,${C.y.x.toFixed(1)}px,0)`;
      const width=Math.max(0,C.w.x).toFixed(1)+'px',height=Math.max(0,C.h.x).toFixed(1)+'px';
      if(st.transform!==transform)st.transform=transform;
      if(st.width!==width)st.width=width;
      if(st.height!==height)st.height=height;
      if(st.clipPath!==(C.clip||''))st.clipPath=C.clip||'';
    }
    return result;
  };
  // The ring's 180 ms entrance fade is owned by the same tick that places it,
  // not by a CSS opacity transition. A composited CSS transition only gets a
  // start time once the browser presents a frame; until then it reports
  // pending with its from-value (opacity 0). With multi-second frames
  // (SwiftShader CI, a stalled low-end device) the focused item stayed
  // without a visible selection for several frames: #1432 measured 13 s per
  // frame and the ring still at opacity 0 / pending 14.7 s after is-on.
  // Here the opacity is the CSS `ease` curve of wall time since the ring came
  // on, evaluated for the frame it will be presented in (one measured owner
  // frame later). At 60 fps that is the same 180 ms fade; when one frame is
  // longer than the whole fade there is no in-between frame to show, so the
  // first presented frame has the ring fully visible.
  const RING_FADE_MS=180;
  const ease=x=>{ // cubic-bezier(.25,.1,.25,1), the CSS `ease` timing function
    if(x<=0)return 0;if(x>=1)return 1;
    const bx=t=>((t-.75)*t+.75)*t,by=t=>((-1.7*t+2.4)*t+.3)*t;
    let lo=0,hi=1,t=x;
    for(let i=0;i<24;i++){if(bx(t)<x)lo=t;else hi=t;t=(lo+hi)/2;}
    return by(t);
  };
  const now=()=>{const t=env.performance?.now?.();return Number.isFinite(t)?t:Date.now();};
  function fadeRing(m){
    const style=m.cursorEl?.style;if(!style)return;
    if(style.transition!=='none')style.transition='none';
    if(!m._cur.on){m._ringShownAt=null;if(style.opacity!=='0')style.opacity='0';return;}
    const t=now();
    if(m._ringShownAt==null)m._ringShownAt=t-Math.min(RING_FADE_MS,Math.max(0,m._ringFrameMs||0));
    const k=(t-m._ringShownAt)/RING_FADE_MS,value=k>=1?'1':ease(k).toFixed(3);
    if(style.opacity!==value)style.opacity=value;
  }
  // Owner frame cadence (wall clock) for the presentation estimate above.
  const frameTick=m=>{const t=now();m._ringFrameMs=Number.isFinite(m._ringFrameAt)?t-m._ringFrameAt:0;m._ringFrameAt=t;};
  // A ring painted in viewport coordinates trails every scroll: the
  // browser scrolls the list on its compositor at display rate, while the
  // ring only moves on the next owner tick (one frame or more behind, worse
  // while the 3D backdrop is heavy). Inside a scrolling region the ring
  // becomes a child of that scroller, in its content coordinates, so it
  // scrolls in the same composited layer as the focused item.
  const SCROLL_Y=/(auto|scroll)/;
  const scrollers=(m,f,root)=>{
    const c=m._ringHosts;
    // Responsive breakpoints and touch-layout classes can change which
    // ancestors scroll while focus remains unchanged. Read only these cheap
    // layout tokens each tick; recompute ancestor styles only when they change.
    const width=env.innerWidth,height=env.innerHeight;
    const uiClass=m.el?.className,htmlClass=env.document?.documentElement?.className;
    if(c&&c.f===f&&c.root===root&&c.input===m._input&&c.width===width&&c.height===height&&c.uiClass===uiClass&&c.htmlClass===htmlClass)return c.list;
    const list=[];
    for(let e=f.parentElement;e;e=e.parentElement){
      const cs=env.getComputedStyle?.(e);
      if(cs&&(SCROLL_Y.test(cs.overflowY)||SCROLL_Y.test(cs.overflowX)))list.push(e);
      if(e===root)break;
    }
    m._ringHosts={f,root,input:m._input,width,height,uiClass,htmlClass,list};
    return list;
  };
  const home=m=>{
    const ring=m.cursorEl,a=m._ringAnchor;
    if(!ring)return;
    if(a){m._ringAnchor=null;if(a.restore!==null)a.host.style.position=a.restore;ring.classList.remove('is-anchored');}
    if(ring.parentNode!==m.el&&m.el?.insertBefore)m.el.insertBefore(ring,m.wipeEl?.parentNode===m.el?m.wipeEl:null);
  };
  function anchorRing(m){
    const ring=m.cursorEl,f=m._focus,root=m._modal||m._scr?.el;
    if(!ring?.style||!m.el?.insertBefore)return;
    let host=null;
    if(m._cur.on&&f?.isConnected&&f.parentElement&&root?.contains?.(f))
      host=scrollers(m,f,root).find(e=>e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1)||null;
    if(!host){if(m._ringAnchor||ring.parentNode!==m.el)home(m);return;}
    if(m._ringAnchor?.host!==host){
      home(m);
      const restore=env.getComputedStyle(host).position==='static'?host.style.position:null;
      if(restore!==null)host.style.position='relative';
      m._ringAnchor={host,restore};
      ring.classList.add('is-anchored');
    }
    if(ring.parentNode!==host)host.appendChild(ring);
    // The native pass wrote viewport geometry (and a viewport clip for
    // lists). Convert to the scroller's content box; its own overflow clip
    // replaces the computed one. Keep the ring inside the host horizontally
    // so a full-width row is not cut along its sides.
    const C=m._cur,b=m._queueLayoutSample?.rect(host)||host.getBoundingClientRect();
    const ox=b.left+host.clientLeft-host.scrollLeft,oy=b.top+host.clientTop-host.scrollTop;
    let x=C.x.x-ox,w=Math.max(0,C.w.x);
    const lo=host.scrollLeft+1,hi=host.scrollLeft+host.clientWidth-1;
    if(x<lo){w-=lo-x;x=lo;}
    if(x+w>hi)w=Math.max(0,hi-x);
    const st=ring.style;
    const transform=`translate3d(${x.toFixed(1)}px,${(C.y.x-oy).toFixed(1)}px,0)`,width=w.toFixed(1)+'px';
    if(st.transform!==transform)st.transform=transform;
    if(st.width!==width)st.width=width;
    const height=Math.max(0,C.h.x).toFixed(1)+'px';
    if(st.height!==height)st.height=height;
    C.clip='';if(st.clipPath!=='')st.clipPath='';
    return true;
  }
  if(cursor)P._updateCursor=function(dt){frameTick(this);return place(this,dt);};
  // Logical selection, geometric target and the painted ring all commit in
  // this task, including touch's own-row highlight and deselection.
  // toast() inserts its stack before the ring; the ring must be home first.
  const toast=P.toast;
  if(toast&&cursor)P.toast=function(...args){home(this);return toast.apply(this,args);};
  if(focus&&cursor)P._setFocus=function(...args){
    const old=this._focus,result=focus.apply(this,args);
    if(old!==this._focus)place(this,0);
    return result;
  };
  if(inputMode&&cursor)P.setInputMode=function(...args){
    const old=this._input,result=inputMode.apply(this,args);
    // Input-mode callbacks can reflow the same focused element.
    if(old!==this._input){this._cur.targetEl=null;place(this,0);}
    return result;
  };
  // Screen ownership of input. show() changes the logical screen at once but
  // a wiped transition (results→null/main, title→main…) mounts the next one
  // only at the wipe's midpoint, and the following screen mounts while its
  // items are still invisible (entrance animation). Taps kept landing on
  // both: the closed results screen stayed live for ~0.4 s (a second tap
  // could REMATCH after MAIN MENU), and a tap begun there — or an impatient
  // tap on the not-yet-visible next screen — activated whatever item ended
  // up under the finger (LOADOUT, ONLINE…). A pending screen is inert; a
  // click needs a press that began on the same live screen, on a visible item.
  const pending=m=>!!(m._scr&&m.current!==m._scr.name);
  const closing=m=>{const el=m._scr?.el;if(!el||!pending(m))return;el.inert=true;el.style.pointerEvents='none';el.classList.add('is-closing');};
  // Delayed title/Mode transitions are owned by the transformed native Menus
  // methods. Do not override _titleGo here: that would create a second timer
  // owner and bypass their screen-generation and timer-identity checks.
  if(show)P.show=function(...args){
    if(retired.has(this))return;
    const result=show.apply(this,args);closing(this);return result;
  };
  if(nav)P._nav=function(dir){if(pending(this))return true;return nav.call(this,dir);};
  const visibleItem=(t,root)=>{
    let k=1;
    for(let e=t.closest?.('[data-nav]')||t;e&&e!==root.parentNode;e=e.parentElement){
      const o=+env.getComputedStyle?.(e)?.opacity;if(Number.isFinite(o))k*=o;
      if(e===root)break;
    }
    return k>0.6;
  };
  const guardInput=m=>{
    if(m._qualityInputGuard||!m.el?.addEventListener)return;
    m._qualityInputGuard=true;
    m.el.addEventListener('pointerdown',e=>{m._qualityPress={screen:m._scr?.el||null,target:e.target};},{capture:true,passive:true});
    m.el.addEventListener('click',e=>{
      const scr=m._scr;if(!scr?.el?.contains?.(e.target))return;
      const press=m._qualityPress;m._qualityPress=null;
      if(!pending(m)&&!scr.el.inert&&(!press||press.screen===scr.el)&&visibleItem(e.target,scr.el))return;
      e.stopImmediatePropagation();e.preventDefault();
    },true);
  };
  if(settings)P._scr_settings=function(...args){preparePreviewRoot(this.el,env);return settings.apply(this,args);};
  if(swap)P._swap=function(...args){
    clearPreviewRoot(this.el);guardInput(this);home(this);
    const result=swap.apply(this,args),r=ensure(this);
    const nextRoot=this._modal||this._scr?.el||this.el;
    if(this._queueLayoutSample&&(!args[0]||!active(this)||this._queueLayoutSample.root!==nextRoot)){
      this._queueLayoutSample.dispose();this._queueLayoutSample=null;
    }
    if(active(this))r.arm();else stop(this,r);
    return result;
  };
  function stop(m,r){
    // A stopped owner is not a slow frame: the next tick starts a new cadence.
    m._ringFrameAt=NaN;
    if(m._raf){env.cancelAnimationFrame(m._raf);m._raf=0;}
    if(r?.timer!==null&&r?.timer!==undefined){env.clearTimeout(r.timer);r.timer=null;}
  }
  if(loop)P._loop=function(t){
    if(retired.has(this)||this._platformDriven||!lifecycle.active||env.document?.hidden||!active(this)){stop(this,records.get(this));return;}
    return loop.call(this,t);
  };
  function ensure(m){
    let r=records.get(m);if(r)return r;
    r={timer:null,off:null};records.set(m,r);
    const arm=()=>{if(r.timer===null&&!m._platformDriven&&!retired.has(m)&&active(m)&&lifecycle.active&&!env.document?.hidden)r.timer=env.setTimeout(watch,80);};
    const watch=()=>{
      r.timer=null;if(m._platformDriven||retired.has(m)||!lifecycle.active||env.document?.hidden||!active(m))return;
      const age=env.performance.now()-m._extTick;
      if(age>=80){
        // The external owner stopped. Hand animation back without a burst of
        // stale elapsed time or duplicate callbacks.
        m._lastT=Math.max(m._lastT,m._extTick);
        if(!m._raf)m._raf=env.requestAnimationFrame(m._loop);
      }else r.timer=env.setTimeout(watch,Math.max(1,80-age));
    };
    r.arm=arm;
    r.off=lifecycle.subscribe({
      suspend(){stop(m,r);},
      prepareResume(){stop(m,r);m._lastT=env.performance.now();m._extTick=-Infinity;},
      resume:arm,
    });
    return r;
  }
  P.setPlatformDriven=function(on){
    this._platformDriven=!!on;
    const r=ensure(this);stop(this,r);
    if(!on)r.arm();
  };
  P.update=function(dt){
    if(retired.has(this)||!lifecycle.active)return;
    const r=ensure(this);
    if(env.document?.hidden){stop(this,r);this._extTick=env.performance.now();return;}
    if(this._raf){env.cancelAnimationFrame(this._raf);this._raf=0;}
    if(!active(this)){stop(this,r);this._extTick=env.performance.now();return;}
    const result=update.call(this,dt);r.arm();return result;
  };
  P.dispose=function(...args){
    retired.add(this);clearPreviewRoot(this.el,true);
    this._queueLayoutSample?.dispose();this._queueLayoutSample=null;
    const r=records.get(this);
    if(r){stop(this,r);r.off?.();records.delete(this);}
    return dispose.apply(this,args);
  };
}
