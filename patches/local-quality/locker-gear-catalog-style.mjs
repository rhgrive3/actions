// Build-only, appended to the real UI stylesheet. No external visual assets.
const MARK = '/* Locker gear catalogue: apparel-specific presentation. */';
const STYLE = `
${MARK}
.iw-locker [hidden] { display: none !important; }
.iw-locker--gear-catalogue .iw-locker__body {
  left: calc(3vw + var(--sal)); width: 45vw; top: 17vh; gap: clamp(5px,.8vh,12px);
}
.iw-locker--gear-catalogue .iw-ltabs {
  background: #242326; border: 1px solid #e3ddd2; border-radius: 5px;
  padding: 4px; gap: 4px;
}
.iw-locker--gear-catalogue .iw-ltabs .iw-tab { font-size: clamp(10px,1.05vw,15px); color: #f5f4eb; letter-spacing: 0; min-width: 0; flex: 1; }
.iw-locker--gear-catalogue .iw-ltabs .iw-tab > span { max-width: 100%; white-space: normal; min-width: 0; word-break: normal; overflow-wrap: anywhere; }
.iw-locker--gear-catalogue .iw-ltabs .iw-tabs__hl { display: none; }
.iw-locker--gear-catalogue .iw-ltabs .iw-tab.is-sel { color: #161716; background: #efe743; box-shadow: inset 0 -3px #d2c949; border-radius: 4px; }
.iw-locker--gear-catalogue .iw-lpanel {
  background-color: #171819fa;
  background-image: repeating-linear-gradient(112deg,transparent 0 16px,#ffffff08 16px 17px,transparent 17px 29px), repeating-linear-gradient(0deg,#fff0 0 4px,#0002 4px 5px);
  border: 2px solid #eee9d6; border-radius: 4px; padding: clamp(7px,1vh,13px); gap: clamp(5px,.8vh,10px); box-shadow: 3px 5px 0 #1119;
}
.iw-locker--gear-catalogue .iw-lgrids { flex: none; height: auto; gap: 0; }
.iw-locker--gear-catalogue .iw-lsec { gap: 5px; }
.iw-locker--gear-catalogue .iw-lsec__title { text-transform: none; letter-spacing: 0; font-size: clamp(10px,1.5vh,15px); }
.iw-locker--gear-catalogue .iw-lsec__title small { opacity: .8; font-size: inherit; }
.iw-locker--gear-catalogue .iw-lgrid {
  grid-template-columns: repeat(4,minmax(0,1fr)); grid-auto-rows: clamp(48px,12.15vh,125px);
  gap: clamp(4px,.6vh,8px); padding: 4px;
}
.iw-locker--gear-catalogue .iw-lgear-card {
  min-width: 0; width: 100%; height: 100%; min-height: 44px; aspect-ratio: auto;
  border-radius: 3px; background-color: #666969;
  background-image: linear-gradient(138deg,#ffffffe0 0%,#ffffff39 13%,transparent 14% 68%,#ffffff36 69% 72%,transparent 73%), linear-gradient(45deg,#353639,#7a7d7b);
  border: 1px solid #bfbfb2; box-shadow: inset 0 0 0 2px #14181866,0 2px 2px #111b;
  transform: none;
}
.iw-locker--gear-catalogue .iw-lgear-card::before { background: linear-gradient(130deg,#fff1,#0003); border-radius: 0; }
.iw-locker--gear-catalogue .iw-lgear-card .iw-ltile__art {
  inset: 0 0 1.85em; transform: none; overflow: hidden;
}
.iw-locker--gear-catalogue .iw-lgear-card .iw-ltile__pic canvas { object-fit: contain; }
.iw-locker--gear-catalogue .iw-lgear-card .iw-lgear-silhouette { width: 67%; height: 73%; }
.iw-locker--gear-catalogue .iw-lgear-card .iw-ltile__name {
  min-height: 1.2em; padding: .2em .18em; font: 800 clamp(10px,1vw,15px)/1.15 'Rubik','IW JP Body',sans-serif;
  white-space: normal; overflow-wrap: anywhere; color: white; text-align: center; letter-spacing: 0;
  background: #822c36; -webkit-text-stroke: 0; text-shadow: 0 1px #171717; z-index: 1;
}
.iw-locker--gear-catalogue .iw-lgear-card .iw-ltile__blob { display: block; color: #f3eb4b; opacity: .92; }
.iw-locker--gear-catalogue .iw-lgear-card.is-on {
  border-color: #f7ee51; box-shadow: inset 0 0 0 3px #f7ee51,0 2px 2px #111c; background-color: #a1a13d;
}
.iw-locker--gear-catalogue .iw-lgear-card.is-on .iw-ltile__eq {
  color: #171819; background: #f7ee51; width: clamp(18px,3vh,26px); height: clamp(18px,3vh,26px);
}
.iw-locker--gear-catalogue .iw-lgear-card:is(.is-focus,.is-preview) {
  z-index: 2; transform: none; outline: 2px solid #fff; outline-offset: 1px;
  box-shadow: inset 0 0 0 2px #171819,0 0 0 4px #1119;
}
.iw-locker--gear-catalogue .iw-lgear-card.is-preview::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
  background: #f6ef51; clip-path: polygon(50% 0,100% 90%,50% 64%,0 90%); pointer-events: none;
}
.iw-locker--gear-catalogue .iw-lgear-card.is-on:is(.is-focus,.is-preview) { box-shadow: inset 0 0 0 3px #f7ee51,0 0 0 4px #171819; }
.iw-locker--gear-catalogue .iw-linfo { min-height: 0; padding: 4px 8px; gap: 3px; background: #ffffff10; border-radius: 3px; }
.iw-locker--gear-catalogue .iw-linfo__names { gap: 6px; }
.iw-locker--gear-catalogue .iw-linfo__names :is(small,b) { font-size: clamp(11px,1.25vw,17px); line-height: 1.2; white-space: normal; overflow-wrap: anywhere; }
.iw-locker--gear-catalogue .iw-linfo__text { font-size: clamp(10px,1.5vh,14px); }
.iw-locker--gear-catalogue .iw-linfo__eq { background: #f7ee51; color: #111; box-shadow: none; }
.iw-lgear-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.iw-lgear-pages { display: flex; align-items: center; gap: 5px; color: #f5edd9; }
.iw-lgear-page-btn { cursor: pointer; pointer-events: auto; min-width: 44px; min-height: 44px; border: 1px solid #bfbfb2; background: #111; border-radius: 4px; color: #fff; font: 900 20px/1 sans-serif; }
.iw-lgear-page-btn:disabled { opacity: .38; cursor: default; }
.iw-lgear-page-text { font: 800 clamp(12px,1.3vw,16px)/1 'Rubik','IW JP Body',sans-serif; white-space: nowrap; }
.iw-lgear-equip { pointer-events: auto; min-height: 44px; font-size: clamp(12px,1.5vw,19px); padding: 0 .8em; background: #dfd43f; color: #171819; }
.iw-lgear-equip:disabled { opacity: .5; cursor: default; }
.iw-locker--gear-catalogue .iw-lfoot { gap: 6px; min-height: 42px; }
.iw-locker--gear-catalogue .iw-lfoot .iw-lbtn { font-size: clamp(12px,1.15vw,16px); }
.iw-locker--gear-catalogue .iw-lfoot .iw-lsaved { font-size: clamp(10px,.85vw,13px); min-width: min(120px,14vw); }
.iw-locker--gear-catalogue .iw-ltag { z-index: 4; width: min(39vw,420px); }
.iw-locker--gear-catalogue .iw-ltag .iw-lsheet { display: none; }
.iw-lgear-preview {
  position: absolute; top: 18vh; right: calc(3vw + var(--sar)); width: 41vw;
  z-index: 3; display: flex; align-items: center; gap: 7px; padding: 7px 12px;
  background: #181818f0; border: 1px solid #e3ddd1; box-shadow: 2px 4px #1119; border-radius: 3px;
}
.iw-lgear-preview-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; align-items: flex-start; }
.iw-lgear-preview-text small { font: 800 clamp(11px,1.1vw,15px)/1.15 'Rubik','IW JP Body',sans-serif; color: #f7ee51; }
.iw-lgear-preview-text strong { color: #fff; font: 800 clamp(14px,1.75vw,22px)/1.15 'Rubik','IW JP Body',sans-serif; overflow-wrap: anywhere; }
.iw-lgear-preview.is-equipped small { color: #eee; }
.iw-lgear-preview-art { display: none; width: 60px; height: 60px; flex: none; background: #6c6b63; border: 1px solid #c2c2bb; border-radius: 3px; overflow: hidden; }
.iw-lgear-preview-art :is(canvas,svg) { display: block; width: 100%; height: 100%; object-fit: contain; }
.iw-lgear-preview-art .iw-ltile__squid { margin: auto; }
.iw-lgear-dock {
  position: absolute; right: calc(3vw + var(--sar)); bottom: calc(8vh + var(--sab));
  width: 41vw; display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; align-items: stretch;
  pointer-events: auto; z-index: 3;
}
.iw-lgear-dock-title { grid-column: 1/-1; font: 900 clamp(10px,1.2vw,15px)/1.1 'Rubik','IW JP Body',sans-serif; color: #f5f4de; text-shadow: 1px 1px #111; }
.iw-lgear-dock-card {
  display: flex; align-items: center; min-width: 0; min-height: 52px; gap: 7px; padding: 6px;
  text-align: left; color: #fff; background: #252629; border: 2px solid #aaa9a1; border-radius: 4px; pointer-events: auto; cursor: pointer;
}
.iw-lgear-dock-card.is-current { border-color: #f7ee51; background: #343c61; box-shadow: 0 0 0 2px #161619,0 3px 0 #f3e63b; transform: rotate(-1.5deg); }
.iw-lgear-dock-card.is-focus { outline: 2px solid white; outline-offset: 1px; }
.iw-lgear-dock-icon { display: grid; place-items: center; width: clamp(21px,3.5vw,40px); height: clamp(22px,3.5vw,40px); flex: none; }
.iw-lgear-dock-icon svg { width: 100%; height: 100%; }
.iw-lgear-dock-copy { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.iw-lgear-dock-copy small { font: 800 clamp(10px,1vw,13px)/1.15 'Rubik','IW JP Body',sans-serif; color: #eae5b5; overflow-wrap: anywhere; }
.iw-lgear-dock-copy strong { font: 800 clamp(12px,1.2vw,16px)/1.15 'Rubik','IW JP Body',sans-serif; overflow-wrap: anywhere; }
.iw-locker--gear-catalogue .iw-lspin { bottom: calc(23vh + var(--sab)); left: 50vw; }
@media (max-aspect-ratio: 5/4) {
  .iw-locker--gear-catalogue .iw-locker__body { width: 61vw; }
  .iw-lgear-preview { width: 30vw; }
  .iw-lgear-preview-art { display: block; }
  .iw-lgear-dock { width: 30vw; grid-template-columns: 1fr; }
}
/* Native touch screens scroll; maintain readable 44px targets rather than
   forcing the 16:9 desktop composition onto a small phone in portrait. */
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-locker__body {
  position: relative; inset: auto; width: auto; gap: 12px;
}
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-ltabs .iw-tab { min-height: 44px; min-width: 44px; font-size: 12px; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgrid { grid-template-columns: repeat(4,minmax(0,1fr)); grid-auto-rows: clamp(66px,22vw,140px); gap: 8px; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgrids { height: auto; gap: 0; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-ltile__name { font-size: 11px !important; line-height: 1.12; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-preview {
  position: sticky; top: 0; right: auto; width: auto; padding: 6px 10px; margin-bottom: 10px; z-index: 5;
}
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-preview-art { display: block; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-dock {
  position: relative; inset: auto; width: auto; margin-top: 10px; grid-template-columns: repeat(2,minmax(0,1fr));
}
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-dock-card { transform: none; }
:is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lfoot .iw-lsaved { min-width: 120px; }
@media (orientation: landscape) and (min-width: 720px) and (min-height: 400px) {
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-locker__body { width: 47%; }
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgrid { grid-auto-rows: clamp(64px,15vh,105px); gap: 6px; }
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-preview { position: absolute; top: 128px; right: 4%; width: 41%; z-index: 3; }
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-preview-art { display: none; }
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-lgear-dock { position: absolute; right: 4%; bottom: 14px; width: 41%; }
  :is(html.iw-touch .iw-ui,.iw-ui.is-touch) .iw-locker--gear-catalogue .iw-ltag { position: absolute; right: 4%; top: 16px; width: 41%; margin: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .iw-locker--gear-catalogue :is(.iw-lgear-card,.iw-lgear-dock-card,.iw-lgear-preview) { animation: none !important; transition: none !important; }
}
`;

export function adaptLockerGearCatalogStyle(rel, code) {
  if (rel !== 'styles/ui.css') return code;
  if (code.includes(MARK)) throw new Error('Locker gear catalogue stylesheet applied twice');
  return code + STYLE;
}
