import {nativeStageBuild} from './build-config.mjs';
const IDs=nativeStageBuild?.stages.map(s=>s.id)||[];
// Original abstract menu artwork, not a screenshot or invented stage layout.
export function nativeStageArt(id,time){
 if(!nativeStageBuild||!IDs.includes(id))return null;
 const color=['#e19752','#4ac5b6','#b092db','#78b97b','#67afca'][IDs.indexOf(id)%5],dark=time==='dusk';
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><rect width="800" height="450" fill="${dark?'#161928':'#252940'}"/><path d="M0 390C150 160 260 470 430 235S660 215 800 10V450H0Z" fill="${color}" opacity=".8"/><path d="M-30 340C140 120 300 370 420 190S650 110 840 -20" fill="none" stroke="${color}" stroke-width="34"/><circle cx="400" cy="205" r="83" fill="#ffffff" opacity=".15"/><path d="M360 192L400 168L440 192L400 218Z M360 192V237L400 260V218 M440 192V237L400 260" fill="none" stroke="#ffffff" stroke-width="10" stroke-linejoin="round"/><text x="400" y="326" fill="#ffffff" font-family="sans-serif" font-size="34" font-weight="700" text-anchor="middle">ZEVANT 3D</text></svg>`;
 return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}
// Native conversion can skip steps on cache hits. These are milestones,
// not an estimate of the time remaining.
const loadingSteps = ['地形を取得しています', '地形を準備しています', '画像を読み込んでいます', '対戦を準備しています'];

export function sourceLoadingStatus(name) {
  if (nativeStageBuild?.mode !== 'browser-direct' || typeof document === 'undefined')
    return { update() {}, close() {} };

  const id = nativeStageBuild.stages.find(stage => stage.name === name)?.id;
  function part(cls, text, tag = 'div') {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  const el = part('iw-stage-load');
  el.id = 'native-stage-loading';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');

  const art = part('iw-zl__bg');
  art.append(part('iw-zl__art', '', 'i'), part('iw-stage-load__shade', '', 'i'));
  const header = part('iw-stage-load__header');
  header.setAttribute('aria-hidden', 'true');
  header.append(part('iw-stage-load__logo'), part('iw-stage-load__live', 'NOW LOADING'));
  const hero = part('iw-stage-load__hero');
  const tag = part('iw-stage-load__tag', 'NEXT STAGE');
  tag.setAttribute('aria-hidden', 'true');
  const title = part('iw-stage-load__name');
  if (name.length > 8) title.className += ' iw-stage-load__name--long';
  // Allow a line break before the suffix on narrow screens.
  for (const word of name.split(/(?=ショッピングパーク$)/))
    title.append(part('iw-stage-load__word', word, 'span'));
  hero.append(tag, title);

  const footer = part('iw-stage-load__footer');
  const row = part('iw-stage-load__row');
  const label = part('iw-stage-load__label');
  const size = part('iw-stage-load__size');
  const count = part('iw-stage-load__count');
  count.setAttribute('data-total', ' / 0' + loadingSteps.length);
  const track = part('iw-stage-load__track');
  for (const node of [size, count, track]) node.setAttribute('aria-hidden', 'true');
  const segments = loadingSteps.map(() => part('iw-stage-load__segment', '', 'i'));
  track.append(...segments);
  row.append(label, size, count);
  footer.append(row, track);
  el.append(art, header, hero, footer);

  let current = -1;
  function update(phase, bytes, total) {
    const step = phase === 'download' ? 0 : phase === 'navigation' ? 3 :
      phase === 'textures' || phase === 'ready' ? 2 : 1;
    if (step !== current) {
      current = step;
      label.textContent = loadingSteps[step];
      count.textContent = '0' + (step + 1);
      segments.forEach((segment, i) => segment.setAttribute('data-state',
        i < step ? 'done' : i === step ? 'active' : 'pending'));
    }
    const amount = step === 0 && bytes > 0 ? (bytes / 1048576).toFixed(1) +
      (total > 0 ? ' / ' + (total / 1048576).toFixed(1) : '') + ' MB' : '';
    if (size.textContent !== amount) size.textContent = amount;
  }
  const listener = ({ detail }) => {
    if (id && detail?.id === id && detail.phase !== 'failed') update(detail.phase, detail.bytes, detail.total);
  };
  update('download');
  document.body.append(el);
  globalThis.addEventListener('inkwave:native-source-progress', listener);
  return { update, close() {
    globalThis.removeEventListener('inkwave:native-source-progress', listener);
    el.remove();
  } };
}

// A failed rollback is terminal for this page instance: the game loop is frozen
// by the world owner before showing this control. Reload is an explicit user action.
export function showNativeWorldRecovery(game){
 if(typeof document==='undefined')return null;
 const existing=game.R?._contextRecoveryOverlay||game._nativeWorldRecoveryOverlay;
 if(existing)return existing;
 const overlay=document.createElement('div');
 overlay.className='iw-webgl-recovery iw-native-world-recovery';
 overlay.setAttribute('role','alertdialog');overlay.setAttribute('aria-modal','true');
 overlay.setAttribute('aria-label','Stage recovery required');
 overlay.style.cssText='position:fixed;inset:0;z-index:2147483640;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;background:rgba(12,14,28,.96);color:#fff;font:600 16px/1.5 system-ui;text-align:center';
 const message=document.createElement('p');
 message.textContent='ステージを安全な状態に戻せなかったため、ゲームを停止しました。再読み込みしてください。';
 const button=document.createElement('button');button.type='button';button.textContent='ゲームを再読み込み';
 button.style.cssText='padding:12px 24px;border-radius:10px;border:2px solid #fff;background:#333e68;color:#fff;font:inherit;cursor:pointer';
 button.addEventListener('click',()=>globalThis.location.reload());
 overlay.append(message,button);(document.body||game.R?.container||document.documentElement).appendChild(overlay);
 game._nativeWorldRecoveryOverlay=overlay;
 // Reuse the optional WebGL recovery owner's existing duplicate-dialog latch.
 // This does not mark a context as lost or change that owner's render state.
 if(game.R)game.R._contextRecoveryOverlay=overlay;
 button.focus?.();return overlay;
}
