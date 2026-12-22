// Build-only: the look of the match screens - 「しゅうりょう！」, the judgement, the results, the pause
// menus (battle and practice range) and the stage map. Same language as the home screen: ink slabs cut on
// a slant, halftone, one heavy display face, no floating cards. Markup, timing and rules stay as they are;
// only the finish word is printed a second time as a data attribute, and the results camera learns where
// the free half of the screen is now that the scoreboard stands on the right.
const U = '#ui-root .iw-ui .iw-screen';
const R = U + '.iw-results.iw-results';
const P = U + '.iw-pause.iw-pause';
const DOTS = 'radial-gradient(rgba(0, 0, 0, .16) 1.1px, transparent 1.5px) 0 0 / 8px 8px';
const DOTSW = 'radial-gradient(rgba(255, 255, 255, .06) 1.1px, transparent 1.5px) 0 0 / 8px 8px';

export const MATCH_UI_CSS = `

/* ================================================================ match screens: results */
${R} { --v: min(1vh, .56vw); --split: 37vw; --cut: calc(var(--v) * 9); --ink: #15111d; display: block; padding: 0; overflow: hidden; }
${R} .s3-results-scroll { display: contents; }
${R} > .iw-res__scrim, ${R} .iw-res__scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(10, 8, 18, .5) 0, rgba(10, 8, 18, 0) 34%, rgba(10, 8, 18, 0) 58%, rgba(10, 8, 18, .8) 100%); }
${R} .iw-res__scrim::before { display: none; }
${R}.is-lose .iw-res__scrim { background-color: rgba(18, 16, 40, .38); }

/* the call, painted over the team's podium */
${R} .iw-res__head { position: absolute; inset: 0 auto auto 0; z-index: 3; width: var(--split); margin: 0; padding: calc(var(--sat) + var(--v) * 4) 0 0 calc(var(--sal) + var(--v) * 5); box-sizing: border-box; display: block; rotate: none; }
${R} .iw-res__title { display: block; width: max-content; font: 400 calc(var(--v) * 17) / .95 var(--z-disp); letter-spacing: -.02em; color: var(--self); -webkit-text-stroke: calc(var(--v) * 1.9) var(--ink); paint-order: stroke fill; text-shadow: 0 calc(var(--v) * 1) 0 var(--ink); rotate: -5deg; transform-origin: left bottom; }
${R}.is-lose .iw-res__title { color: #cfcbe0; font-size: calc(var(--v) * 13.5); rotate: 3deg; }
${R} .iw-res__splat { display: none; }
${R} .iw-res__metarow { display: flex; flex-wrap: wrap; gap: calc(var(--v) * 1); margin: calc(var(--v) * 2.6) 0 0; max-width: calc(var(--split) - var(--v) * 9); }
${R} .iw-res__meta { margin: 0; padding: .5em .9em .5em .7em; border-radius: 0; background: var(--ink); color: #fff; font: 800 max(11px, calc(var(--v) * 2.1)) / 1.2 var(--z-body); clip-path: polygon(0 0, 100% 0, calc(100% - .5em) 100%, .3em 100%); }
${R} .iw-res__meta i { color: var(--self); }
${R} .iw-res__tag { padding: .5em 1em .5em .7em; border-radius: 0; background: #fff; color: var(--ink); box-shadow: none; rotate: none; font: 900 max(11px, calc(var(--v) * 2.1)) / 1.2 var(--z-body); clip-path: polygon(.3em 0, 100% 0, calc(100% - .5em) 100%, 0 100%); animation-name: none; opacity: 1; scale: 1; }
${R} .s3-result-tags { display: none; }

/* the scoreboard: one tall sheet cut on a slant, its edge dipped in the winner's ink */
${R} .iw-res__body { position: absolute; left: var(--split); right: 0; top: 0; bottom: 0; z-index: 2; margin: 0; display: flex; flex-direction: column; gap: calc(var(--v) * 1.5); padding: calc(var(--sat) + var(--v) * 3) calc(var(--sar) + var(--v) * 4) calc(var(--sab) + var(--v) * 15) calc(var(--v) * 8.5); box-sizing: border-box; translate: none; opacity: 1; transition: translate .55s cubic-bezier(.16, 1.1, .3, 1), opacity .2s; }
${R}.is-intro .iw-res__body { translate: 70vw 0; opacity: 0; transition: none; }
${R} .iw-res__body::before, ${R} .iw-res__body::after { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none; }
${R} .iw-res__body::before { background: ${DOTSW}, var(--ink); clip-path: polygon(var(--cut) 0, 100% 0, 100% 100%, 0 100%); }
${R} .iw-res__body::after { background: ${DOTS}, var(--win, var(--ta)); clip-path: polygon(calc(var(--cut) - var(--v) * 2.6) 0, var(--cut) 0, 0 100%, calc(var(--v) * -2.6) 100%); inset: 0 0 0 calc(var(--v) * -2.6); clip-path: polygon(var(--cut) 0, calc(var(--cut) + var(--v) * 2.7) 0, calc(var(--v) * 2.7) 100%, 0 100%); }

/* coverage: the two inks meet inside one bar, with the figures on them */
${R} .iw-res__cover:not(.iw-res__boss) { flex: none; display: grid; margin-left: calc(var(--v) * 3.2); }
${R} .iw-res__cover:not(.iw-res__boss) > * { grid-area: 1 / 1; }
${R} .iw-cover { height: calc(var(--v) * 11); border-radius: 0; box-shadow: none; background: repeating-linear-gradient(115deg, #2b2637 0 6px, #231e2e 6px 12px); clip-path: polygon(calc(var(--v) * 1.3) 0, 100% 0, 100% 100%, 0 100%); }
${R} .iw-cover::after { display: none; }
${R} .iw-cover__a { background: ${DOTS}, var(--ta); clip-path: polygon(0 0, 100% 0, calc(100% - var(--v) * 1.6) 100%, 0 100%); }
${R} .iw-cover__b { background: ${DOTS}, var(--tb); clip-path: polygon(calc(var(--v) * 1.6) 0, 100% 0, 100% 100%, 0 100%); }
${R} .iw-cover__mid { width: 2px; background: rgba(255, 255, 255, .5); box-shadow: none; rotate: 8deg; }
${R} .iw-cover__names { z-index: 1; align-self: stretch; align-items: center; margin: 0; padding: 0 calc(var(--v) * 2.4) 0 calc(var(--v) * 2.8); font-size: calc(var(--v) * 2.6); -webkit-text-stroke: 0; }
${R} .iw-cover__names span { align-items: baseline; gap: .5em; color: #fff; -webkit-text-stroke: calc(var(--v) * .7) var(--ink); paint-order: stroke fill; }
${R} .iw-cover__names b { margin: 0; font: 400 calc(var(--v) * 7) / 1 var(--z-disp); letter-spacing: -.02em; -webkit-text-stroke: calc(var(--v) * 1.1) var(--ink); paint-order: stroke fill; }
${R} .iw-cover__names i { display: none; }
${R} .iw-cover__names span:not(.is-win) b { font-size: calc(var(--v) * 5.4); }

/* ranked: the two counts take the same bar */
${R} .iw-ranked-result { flex: none; position: relative; display: grid; grid-template-columns: 1fr 1fr; width: auto; min-height: 0; margin: 0 0 0 calc(var(--v) * 3.2); padding: 0; gap: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
${R} .iw-ranked-result__team { display: flex; align-items: center; justify-content: flex-start; gap: calc(var(--v) * 1.6); height: calc(var(--v) * 8.4); padding: 0 calc(var(--v) * 2.6); border: 0; background: ${DOTS}, var(--team); color: #fff; clip-path: polygon(calc(var(--v) * 1) 0, 100% 0, calc(100% - var(--v) * 1.2) 100%, 0 100%); }
${R} .iw-ranked-result__team:nth-child(2) { flex-direction: row-reverse; margin-left: calc(var(--v) * -1); clip-path: polygon(calc(var(--v) * 1.2) 0, 100% 0, 100% 100%, 0 100%); }
${R} .iw-ranked-result__team b { flex: none; font: 400 calc(var(--v) * 2.6) / 1 var(--z-disp); color: #fff; -webkit-text-stroke: calc(var(--v) * .7) var(--ink); paint-order: stroke fill; }
${R} .iw-ranked-result__team strong { font: 400 calc(var(--v) * 6.4) / 1 var(--z-disp); color: #fff; -webkit-text-stroke: calc(var(--v) * 1.1) var(--ink); paint-order: stroke fill; }
${R} .iw-ranked-result__team small { font: 800 max(9px, calc(var(--v) * 1.6)) / 1 var(--z-body); color: #fff; opacity: 1; text-shadow: 0 1px 2px #000; }
${R} .iw-ranked-result__call { grid-column: 1 / -1; margin: 0; padding: calc(var(--v) * .7) 0 0; text-align: center; background: none; color: #fff; font: 800 max(10px, calc(var(--v) * 1.8)) / 1 var(--z-body); }

/* the two teams */
${R} .iw-res__teams { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(var(--v) * 1.6); margin: 0; }
${R} .iw-ttable { --cols: calc(var(--v) * 8) minmax(0, 1fr) calc(var(--v) * 15) repeat(3, calc(var(--v) * 9)); min-width: 0; }
${R} .iw-ttable:first-child { margin-left: calc(var(--v) * 1.6); }
${R} .iw-ttable--boss { --cols: calc(var(--v) * 8) minmax(0, 1fr) calc(var(--v) * 13) repeat(3, calc(var(--v) * 7.4)) calc(var(--v) * 11); }
${R} .iw-ttable :is(.iw-ttable__head, .iw-prow) { display: grid; grid-template-columns: var(--cols); grid-template-rows: none; gap: 0; align-items: center; box-sizing: border-box; padding: 0 calc(var(--v) * 1.4) 0 0; }
${R} .iw-ttable .iw-ttable__head { height: calc(var(--v) * 5.2); margin: 0; background: ${DOTS}, var(--tc); color: var(--ink); opacity: 1; letter-spacing: 0; clip-path: polygon(calc(var(--v) * .7) 0, 100% 0, 100% 100%, 0 100%); }
${R} .iw-ttable.is-lose .iw-ttable__head { height: calc(var(--v) * 4.4); }
${R} .iw-ttable--a .iw-ttable__head { color: var(--ta-ink); }
${R} .iw-ttable--b .iw-ttable__head { color: var(--tb-ink); }
${R} .iw-ttable .iw-ttable__team { grid-column: 1 / 3; grid-row: 1; padding-left: calc(var(--v) * 2); font: 400 calc(var(--v) * 2.9) / 1 var(--z-disp); text-transform: none; }
${R} .iw-ttable__dot { display: none; }
${R} .iw-ttable__win { margin-left: .7em; padding: .2em .55em; border-radius: 0; background: var(--ink); color: #fff; box-shadow: none; rotate: -3deg; font: 400 .86em / 1 var(--z-disp); letter-spacing: 0; }
${R} .iw-ttable__win i { color: #ffd54a; }
${R} .iw-ttable .iw-ttable__head .iw-ttable__col { display: flex; grid-row: 1; justify-content: center; font: 900 max(9px, calc(var(--v) * 1.7)) / 1 var(--z-body); letter-spacing: 0; }
${R} .iw-ttable .iw-ttable__col i { display: block; width: calc(var(--v) * 2.6); height: calc(var(--v) * 2.6); color: inherit; }
${R} .iw-ttable .iw-ttable__col::after { display: none; }
${R} .iw-ttable .iw-prow { position: relative; height: calc(var(--v) * 6.5); min-height: 0; margin: calc(var(--v) * .5) 0 0; border-radius: 0; background: #262130; box-shadow: none; color: #fff; overflow: hidden; isolation: isolate; }
${R} .iw-ttable.is-lose .iw-prow { height: calc(var(--v) * 5.7); }
${R} .iw-ttable .iw-prow__w { position: static; grid-column: 1; grid-row: 1; justify-self: center; width: calc(var(--v) * 5.4); height: calc(var(--v) * 5.4); color: var(--tc); }
${R} .iw-ttable .iw-prow__name { grid-column: 2; grid-row: 1; padding: 0; font: 700 calc(var(--v) * 2.9) / 1.2 var(--z-body); }
${R} .iw-prow__name em { margin-left: .5em; padding: .22em .5em; border-radius: 0; background: #fff; color: var(--ink); font: 900 max(8px, .58em) / 1 var(--z-body); letter-spacing: 0; }
${R} .iw-ttable .iw-prow :is(.iw-prow__turf, .iw-prow__n) { position: static; grid-row: 1; display: flex; flex-direction: row; align-items: baseline; justify-content: center; gap: .1em; font: 400 calc(var(--v) * 3.2) / 1 var(--z-disp); text-align: center; }
${R} .iw-ttable .iw-prow [data-stat-label]::before { display: none; }
${R} .iw-ttable .iw-prow__turf { font-size: calc(var(--v) * 3.8); }
${R} .iw-ttable .iw-prow small { display: inline; font: 800 .5em / 1 var(--z-body); }
/* how much each player painted is the row itself filling up */
${R} .iw-ttable .iw-prow__turfbar { position: absolute; z-index: -1; left: 0; right: auto; top: 0; bottom: 0; width: 100%; height: 100%; border-radius: 0; background: ${DOTS}, rgba(var(--tc-rgb), .34); transform-origin: left; opacity: 1; }
${R} .iw-prow__aw { display: inline-flex; margin-left: .5em; }
${R} .iw-ttable .iw-prow.is-self { background: #3a3348; box-shadow: inset 0 0 0 max(2px, calc(var(--v) * .45)) #fff; }
${R} .iw-ttable .iw-prow.is-self .iw-prow__turfbar { background: ${DOTS}, rgba(var(--tc-rgb), .8); }
${R} .iw-prow.is-mvp:not(.is-self) { box-shadow: none; }
${R} .iw-ttable .iw-prow.is-mvp .iw-prow__name::after { display: none; }

/* what you earned: under the podium, on the left */
${R} .iw-res__medals { --ox: 0px; position: absolute; z-index: 3; left: calc(var(--ox) + var(--sal) + var(--v) * 5); right: auto; top: auto; bottom: calc(var(--sab) + var(--v) * 19); width: calc(var(--split) - var(--v) * 8); margin: 0; display: flex; flex-direction: column; align-items: flex-start; gap: calc(var(--v) * 1); pointer-events: none; }
${R} .iw-res__body .iw-res__medals { --ox: calc(var(--split) * -1); }
${R} .iw-res__head .iw-res__medals { position: fixed; }
${R} .iw-res__medalcap { display: none; }
${R} .iw-res__medallist { display: flex; flex-direction: column; align-items: flex-start; gap: calc(var(--v) * .8); }
${R} .iw-xp { --ox: calc(var(--split) * -1); position: absolute; z-index: 3; left: calc(var(--ox) + var(--sal) + var(--v) * 5); bottom: calc(var(--sab) + var(--v) * 4); top: auto; width: calc(var(--split) - var(--v) * 8); min-height: 0; max-width: none; box-sizing: border-box; margin: 0; padding: 0; flex-wrap: nowrap; align-items: center; gap: calc(var(--v) * 1.8); background: none; box-shadow: none; border-radius: 0; animation: none; overflow: visible; }
${R} .iw-xp::before { display: none; }
${R} .iw-xp .iw-lvl { flex: none; font-size: calc(var(--v) * 5); border-radius: 0; background: #fff; color: var(--ink); box-shadow: none; clip-path: polygon(8% 0, 100% 0, 92% 100%, 0 100%); }
${R} .iw-xp .iw-lvl :is(small, .iw-lvl__n) { color: var(--ink); text-shadow: none; -webkit-text-stroke: 0; }
${R} .iw-xp__row { margin-bottom: calc(var(--v) * 1); flex-wrap: wrap; gap: 0 1em; text-shadow: 0 1px 4px #000; }
${R} .iw-xp__gain { font: 400 calc(var(--v) * 3.6) / 1 var(--z-disp); }
${R} .iw-xp__next { font: 700 max(10px, calc(var(--v) * 1.7)) / 1.2 var(--z-body); opacity: 1; }
${R} .iw-xp__bd { display: none; }
${R} .iw-xpbar--big { height: calc(var(--v) * 1.7); border-radius: 0; background: rgba(0, 0, 0, .7); box-shadow: 0 0 0 max(1px, calc(var(--v) * .25)) rgba(255, 255, 255, .85); }
${R} .iw-xpbar i { border-radius: 0; background: var(--self); clip-path: inset(0 calc((1 - var(--t, 0)) * 100%) 0 0); }

/* next: three slabs on the bottom edge */
${R} .iw-res__foot { display: contents; }
${R} .iw-res__btns { position: absolute; z-index: 4; left: calc(var(--split) + var(--v) * 5); right: 0; bottom: 0; max-width: none; margin: 0; padding: 0; display: flex; align-items: stretch; gap: 0; width: auto; height: calc(var(--sab) + max(44px, var(--v) * 12)); }
${R} .iw-res__body .iw-res__btns { left: calc(var(--v) * 5); }
${R} .iw-res__btns > .iw-btn, ${R} .iw-res__btns > .iw-btn--wide { --face: #2c2738; flex: 1 1 0; width: auto; min-width: 0; min-height: 0; height: auto; margin: 0 0 0 calc(var(--v) * -1.6); padding: 0 calc(var(--v) * 3) var(--sab) calc(var(--v) * 4); border-radius: 0; background: var(--face); color: #fff; box-shadow: none; transform: none; rotate: none; scale: 1; clip-path: polygon(calc(var(--v) * 2.2) 0, 100% 0, calc(100% - var(--v) * 2.2) 100%, 0 100%); justify-content: center; font: 400 calc(var(--v) * 3) / 1.1 var(--z-disp); order: 0; grid-column: auto; }
${R} .iw-res__btns > .iw-btn:last-child { clip-path: polygon(calc(var(--v) * 2.2) 0, 100% 0, 100% 100%, 0 100%); padding-right: calc(var(--sar) + var(--v) * 2); }
${R} .iw-res__btns > .iw-btn--primary { --face: var(--self); color: var(--self-ink); flex-grow: 1.35; font-size: calc(var(--v) * 4.2); }
${R} .iw-res__btns > .iw-btn::before, ${R} .iw-res__btns > .iw-btn::after { display: none; }
${R} .iw-res__btns > .iw-btn.is-focus { --face: #fff; color: var(--ink); }
${R} .iw-res__btns > .iw-btn--primary.is-focus { background: ${DOTS}, var(--self); color: var(--self-ink); }
${R} .iw-res__btns .iw-btn__label { white-space: normal; font: inherit; color: inherit; text-shadow: none; -webkit-text-stroke: 0; }
${R} .iw-res__btns .iw-btn__icon { width: 1.25em; height: 1.25em; }
${R} .iw-res__btns > .iw-res__lobby { flex: 1 1 0; height: auto; margin: 0; border-radius: 0; box-shadow: none; background: #fff; color: var(--ink); rotate: none; clip-path: polygon(calc(var(--v) * 2.2) 0, 100% 0, calc(100% - var(--v) * 2.2) 100%, 0 100%); padding: 0 calc(var(--v) * 3) var(--sab) calc(var(--v) * 4); }
html:not(.iw-touch) ${R} > .iw-prompts { top: auto; bottom: calc(var(--v) * 12.6); right: calc(var(--v) * 4); left: auto; }

/* the smallest phones held sideways: text has a floor in px, so the left column gives up its small print */
@media (orientation: landscape) and (max-height: 345px) {
  ${R} .iw-res__meta { display: flex; align-items: center; gap: .5em; font-size: 10px; white-space: nowrap; }
  ${R} .iw-res__meta i { flex: none; }
  ${R} .iw-medal__val { display: none; }
  ${R} .iw-res__medals { bottom: calc(var(--sab) + 72px); }
}
@media (orientation: portrait) {
  ${R} { --v: min(1vh, 2.1vw); --split: 100vw; display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr); }
  ${R} .s3-results-scroll { display: block; overflow: hidden auto; padding: 0; }
  ${R} .iw-res__head { position: relative; width: 100%; height: calc(var(--sat) + 34vh); padding-left: 18px; }
  ${R} .iw-res__metarow { max-width: none; }
  ${R} .iw-res__body { position: relative; left: 0; gap: calc(var(--v) * 1.8); padding: calc(var(--v) * 5) 14px 22px; min-height: 60vh; }
  ${R}.is-intro .iw-res__body { translate: 0 60vh; }
  ${R} .iw-res__body::before { clip-path: polygon(0 calc(var(--v) * 2.4), 100% 0, 100% 100%, 0 100%); }
  ${R} .iw-res__body::after { inset: 0; clip-path: polygon(0 calc(var(--v) * 1.2), 100% 0, 100% calc(var(--v) * 1.4), 0 calc(var(--v) * 3.2)); }
  ${R} :is(.iw-res__cover:not(.iw-res__boss), .iw-ttable:first-child, .iw-ranked-result) { margin-left: 0; }
  ${R} .iw-cover { height: calc(var(--v) * 7.4); }
  ${R} .iw-cover__names { font-size: calc(var(--v) * 1.4); padding: 0 calc(var(--v) * 1.2); }
  ${R} .iw-cover__names b, ${R} .iw-cover__names span:not(.is-win) b { font-size: calc(var(--v) * 3.3); }
  ${R} .iw-ttable { --cols: calc(var(--v) * 6) minmax(0, 1fr) calc(var(--v) * 8.4) repeat(3, calc(var(--v) * 5)); }
  ${R} .iw-ttable--boss { --cols: calc(var(--v) * 5.4) minmax(0, 1fr) calc(var(--v) * 7) repeat(3, calc(var(--v) * 4)) calc(var(--v) * 7); }
  ${R} .iw-ttable .iw-ttable__team { font-size: calc(var(--v) * 1.9); white-space: nowrap; padding-left: calc(var(--v) * 1.4); }
  ${R} .iw-ttable .iw-prow, ${R} .iw-ttable.is-lose .iw-prow { height: calc(var(--v) * 5.4); }
  ${R} .iw-ttable .iw-prow__w { width: calc(var(--v) * 4.4); height: calc(var(--v) * 4.4); }
  ${R} .iw-ttable .iw-prow__name { font-size: calc(var(--v) * 1.9); }
  ${R} .iw-ttable .iw-prow :is(.iw-prow__turf, .iw-prow__n) { font-size: calc(var(--v) * 2.1); }
  ${R} .iw-prow__aw { display: none; }
  ${R} :is(.iw-res__medals, .iw-res__body .iw-res__medals, .iw-xp) { --ox: 0px; position: relative; inset: auto; width: auto; }
  ${R} .iw-res__btns { position: relative; left: 0; height: auto; display: flex; flex-wrap: wrap; background: var(--ink); padding-bottom: var(--sab); }
  ${R} .iw-res__btns > .iw-btn { flex: 1 1 30%; min-height: max(44px, calc(var(--v) * 7.4)); margin: 0; padding: 0 12px; font-size: calc(var(--v) * 2); }
  ${R} .iw-res__btns > .iw-btn, ${R} .iw-res__btns > .iw-btn:last-child { clip-path: none; }
  ${R} .iw-res__btns > :is(.iw-btn--primary, .iw-res__lobby) { flex: 1 0 100%; order: -1; font-size: calc(var(--v) * 2.8); min-height: calc(var(--v) * 8); }
}

/* ================================================================ match screens: pause (battle and practice range) */
${P} { --v: min(1vh, .56vw); --split: 35vw; --cut: calc(var(--v) * 8); --ink: #15111d; --c: var(--self, var(--a)); display: block; padding: 0; overflow: hidden; }
${P} :is(.iw-pause__dim, .iw-dimbg) { position: absolute; inset: 0; background: ${DOTSW}, rgba(10, 8, 18, .74); -webkit-backdrop-filter: none; backdrop-filter: none; }
/* left: a sheet of your ink with the choices printed on it */
${P} > :is(.iw-pause__dim, .iw-dimbg)::before { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: calc(var(--split) + var(--v) * 5); background: ${DOTS}, var(--a); clip-path: polygon(0 0, 100% 0, calc(100% - var(--v) * 9) 100%, 0 100%); animation: iw-pz-in .34s cubic-bezier(.16, 1, .3, 1) both; }
@keyframes iw-pz-in { from { translate: -100% 0; } }
${P} .iw-pause__col { position: absolute; left: 0; top: 0; bottom: 0; transform: none; width: calc(var(--split) - var(--v) * 1); display: block; }
${P} :is(.iw-pause__title, .iw-head) { position: absolute; left: calc(var(--sal) + var(--v) * 5); top: calc(var(--sat) + var(--v) * 6); inset-inline-end: auto; margin: 0; padding: 0; width: max-content; max-width: calc(var(--split) - var(--v) * 6); font-size: calc(var(--v) * 11); line-height: 1; rotate: -4deg; transform-origin: left center; background: none; z-index: 1; display: block; }
${P} :is(.iw-pause__title .iw-display, .iw-head__title) { display: block; font: 400 calc(var(--v) * 11) / 1 var(--z-disp); color: var(--a-ink, var(--ink)); -webkit-text-stroke: 0; text-shadow: none; letter-spacing: -.02em; white-space: nowrap; background: none; padding: 0; clip-path: none; }
${P} .iw-head .iw-head__title, ${P} .iw-head .iw-head__title * { font-size: calc(var(--v) * 8.4); color: var(--a-ink, var(--ink)); -webkit-text-stroke: 0; text-shadow: none; }
${P} .iw-head .iw-head__blob { display: none; }
${P} :is(.iw-pause__blob, .iw-head__sub, .iw-head__blob, .iw-head::before, .iw-head::after) { display: none; }
${P} .iw-pause__live { position: absolute; left: 0; top: 108%; margin: 0; translate: none; border-radius: 0; background: var(--ink); color: #fff; font: 800 max(11px, calc(var(--v) * 1.9)) / 1.2 var(--z-body); }
${P} .iw-pause__menu { position: absolute; left: 0; top: calc(var(--sat) + var(--v) * 26); bottom: auto; width: calc(var(--split) - var(--v) * 1); margin: 0; display: flex; flex-direction: column; flex-wrap: nowrap; gap: calc(var(--v) * 1.7); z-index: 1; }
${P} .iw-pause__menu > .iw-btn .iw-btn__blob, ${R} .iw-res__btns > .iw-btn .iw-btn__blob { display: none; }
${P} .iw-pause__menu > .iw-btn { flex: none; width: calc(100% - var(--i, 0) * var(--v) * 1.2); height: calc(var(--v) * 13); min-height: 44px; margin: 0; padding: 0 calc(var(--v) * 4) 0 calc(var(--sal) + var(--v) * 5); gap: calc(var(--v) * 2.4); border-radius: 0; background: var(--ink); color: #fff; box-shadow: none; transform: none; rotate: none; scale: 1; translate: none; justify-content: flex-start; clip-path: polygon(0 0, 100% 0, calc(100% - var(--v) * 1.9) 100%, 0 100%); transition: translate .14s cubic-bezier(.2, 1.4, .4, 1), background .1s; }
${P} .iw-pause__menu > .iw-btn:nth-child(2) { --i: 1; } ${P} .iw-pause__menu > .iw-btn:nth-child(3) { --i: 2; } ${P} .iw-pause__menu > .iw-btn:nth-child(4) { --i: 3; }
${P} .iw-pause__menu > .iw-btn--primary { height: calc(var(--v) * 16); }
${P} .iw-pause__menu > .iw-btn::before, ${P} .iw-pause__menu > .iw-btn::after { display: none; }
${P} .iw-pause__menu > .iw-btn.is-focus, ${P} .iw-pause__menu > .iw-btn:active { background: #fff; color: var(--ink); }
${P} .iw-pause__menu .iw-btn__label { font: 400 calc(var(--v) * 4.4) / 1.1 var(--z-disp); color: inherit; text-shadow: none; -webkit-text-stroke: 0; white-space: nowrap; }
${P} .iw-pause__menu .iw-btn--primary .iw-btn__label { font-size: calc(var(--v) * 6); }
${P} .iw-pause__menu .iw-btn__icon { flex: none; width: calc(var(--v) * 4.8); height: calc(var(--v) * 4.8); color: inherit; }
${P} .iw-pause__menu .iw-btn--danger .iw-btn__icon { color: #ff5470; }

#ui-root .iw-ui:has(:is(.iw-pause, .iw-results):not(.is-leaving)):not(:has(.iw-modal)) .iw-cursor { visibility: hidden; }

/* right: the match as it stands */
${P} :is(.iw-pmatch, .iwr-pause).iw-panel { position: absolute; left: calc(var(--split) + var(--v) * 7); right: 0; top: 0; bottom: 0; width: auto; max-width: none; max-height: none; margin: 0; transform: none; display: flex; flex-direction: column; justify-content: center; gap: calc(var(--v) * 2.4); padding: calc(var(--sat) + var(--v) * 4) calc(var(--sar) + var(--v) * 5) calc(var(--sab) + var(--v) * 4) 0; box-sizing: border-box; background: none; box-shadow: none; border-radius: 0; overflow: visible; color: #fff; }
${P} :is(.iw-pmatch, .iwr-pause).iw-panel::before { display: none; }
${P} .iw-pmatch__top { flex: none; display: flex; flex-wrap: nowrap; align-items: center; gap: calc(var(--v) * 2); }
${P} .iw-pmatch__info { flex: 1; min-width: 0; gap: calc(var(--v) * 1.2); }
${P} .iw-pmatch__tag { padding: .3em .8em; border-radius: 0; background: #fff; color: var(--ink); box-shadow: none; rotate: none; font: 400 calc(var(--v) * 2.9) / 1.1 var(--z-disp); letter-spacing: 0; clip-path: polygon(.3em 0, 100% 0, calc(100% - .3em) 100%, 0 100%); }
${P} .iw-pmatch__diff { font: 700 max(10px, calc(var(--v) * 2)) / 1 var(--z-body); letter-spacing: 0; opacity: 1; }
${P} .iw-pmatch__map { font: 400 calc(var(--v) * 5) / 1.15 var(--z-disp); }
${P} .iw-pmatch__map i { display: none; }
${P} .iw-pclock { width: auto; height: auto; }
${P} .iw-pclock__ring { display: none; }
${P} .iw-pclock__txt { position: static; flex-direction: row-reverse; align-items: baseline; gap: calc(var(--v) * 1.4); }
${P} .iw-pclock__num { font: 400 calc(var(--v) * 11) / 1 var(--z-disp); letter-spacing: -.02em; }
${P} .iw-pclock__txt small { font: 800 max(10px, calc(var(--v) * 2)) / 1 var(--z-body); letter-spacing: 0; opacity: 1; }
/* your own numbers, big */
${P} .iw-pyou { flex: none; display: block; padding: 0; border-radius: 0; background: none; box-shadow: none; }
${P} :is(.iw-pyou__av, .iw-pyou__id) { display: none; }
${P} .iw-pyou__stats { display: grid; grid-template-columns: 1.35fr 1fr 1fr 1.15fr; gap: 0; }
${P} .iw-pstat { display: grid; grid-template-columns: auto auto; justify-content: center; align-content: center; column-gap: calc(var(--v) * 1); row-gap: calc(var(--v) * .7); min-width: 0; height: calc(var(--v) * 14.5); margin-left: calc(var(--v) * -1); padding: 0 calc(var(--v) * 2); box-sizing: border-box; border-radius: 0; background: #2c2738; clip-path: polygon(calc(var(--v) * 2) 0, 100% 0, calc(100% - var(--v) * 2) 100%, 0 100%); }
${P} .iw-pstat:first-child { background: ${DOTS}, var(--self); color: var(--self-ink); margin-left: 0; }
${P} .iw-pstat:first-child > i { color: inherit; }
${P} .iw-pstat > i { grid-row: 2; width: calc(var(--v) * 2.4); height: calc(var(--v) * 2.4); align-self: center; }
${P} .iw-pstat > b { grid-column: 1 / -1; grid-row: 1; justify-self: center; font: 400 calc(var(--v) * 6.2) / 1 var(--z-disp); }
${P} .iw-pstat > small { grid-row: 2; align-self: center; font: 800 max(10px, calc(var(--v) * 1.9)) / 1 var(--z-body); letter-spacing: 0; opacity: 1; }
${P} .iw-pstat--sp::after { height: calc(var(--v) * .9); }
/* both teams */
${P} .iw-pteams { flex: none; gap: calc(var(--v) * 2.4); }
${P} .iw-roster__head { flex-wrap: nowrap; margin: 0; padding: calc(var(--v) * .9) calc(var(--v) * 1.6); background: ${DOTS}, var(--tc); color: var(--ink); font: 400 calc(var(--v) * 2.7) / 1.1 var(--z-disp); letter-spacing: 0; clip-path: polygon(calc(var(--v) * .6) 0, 100% 0, 100% 100%, 0 100%); }
${P} .iw-roster--a .iw-roster__head { color: var(--ta-ink); } ${P} .iw-roster--b .iw-roster__head { color: var(--tb-ink); }
${P} .iw-roster__dot { display: none; }
${P} .iw-roster__head em { padding: 0; background: none; opacity: 1; font: 800 max(9px, .66em) / 1 var(--z-body); }
${P} .iw-rrow { grid-template-columns: calc(var(--v) * 6.4) minmax(0, 1fr) auto; gap: calc(var(--v) * .8); height: calc(var(--v) * 7); min-height: 0; margin: calc(var(--v) * .6) 0 0; padding: 0 calc(var(--v) * 1.4) 0 calc(var(--v) * .6); border-radius: 0; background: #262130; box-shadow: none; font: 700 calc(var(--v) * 2.7) / 1.2 var(--z-body); }
${P} .iw-rrow__w { height: calc(var(--v) * 5.4); }
${P} .iw-rrow.is-self { background: #3a3348; box-shadow: inset 0 0 0 max(2px, calc(var(--v) * .4)) #fff; }
${P} .iw-rrow.is-sp { background: rgba(var(--tc-rgb), .42); }
${P} .iw-rrow.is-dead { opacity: 1; color: #8c869b; background: #1c1825; }
${P} .iw-rrow__name em { border-radius: 0; font: 900 max(8px, .58em) / 1 var(--z-body); letter-spacing: 0; }
${P} .iw-rrow .iw-st--sp, ${P} .iw-rrow .iw-st--sp i { color: #fff; }
${P} .iw-rrow .iw-st { font: 800 max(10px, calc(var(--v) * 1.9)) / 1 var(--z-body); }
${P} .iw-pctl { flex: 0 1 auto; min-height: 0; overflow: hidden; }
${P} .iw-pctl .iw-seclabel { display: none; }
${P} .iw-pctl .iw-ctl { display: flex; flex-wrap: wrap; gap: calc(var(--v) * .8) calc(var(--v) * 2.4); }
${P} .iw-pctl .iw-ctl__row { display: inline-flex; align-items: center; gap: .6em; min-height: 0; padding: 0; border: 0; }
:is(html.iw-touch) ${P} .iw-pctl { display: none; }
html:not(.iw-touch) ${P} > .iw-prompts { left: calc(var(--v) * 5); right: auto; bottom: calc(var(--v) * 3); }

/* practice range: the same sheet; tabs, then big slabs to press */
${P}.iwr-pausescr :is(.iwr-pause).iw-panel { justify-content: flex-start; gap: calc(var(--v) * 2); }
${P} .iwr-pause__top { flex: none; flex-wrap: nowrap; gap: calc(var(--v) * 2); }
${P} .iwr-cur { flex: 1 1 0; gap: calc(var(--v) * 1.6); }
${P} .iwr-cur__icon { width: calc(var(--v) * 11); height: calc(var(--v) * 11); border-radius: 0; background: ${DOTS}, var(--a); box-shadow: none; clip-path: polygon(12% 0, 100% 0, 88% 100%, 0 100%); }
${P} .iwr-cur__txt small { display: none; }
${P} .iwr-cur__txt b { font: 400 calc(var(--v) * 4.6) / 1.15 var(--z-disp); }
${P} .iwr-cur__kit { font: 700 max(10px, calc(var(--v) * 1.9)) / 1.2 var(--z-body); color: #fff; }
${P} .iwr-tabs { flex: none; width: auto; gap: 0; padding: 0; border-radius: 0; background: none; box-shadow: none; }
${P} .iwr-tab { flex: none; min-height: calc(var(--v) * 9); height: calc(var(--v) * 9); margin-left: calc(var(--v) * -1); padding: 0 calc(var(--v) * 3.4); border-radius: 0; background: #2c2738; color: #fff; box-shadow: none; font: 400 calc(var(--v) * 2.7) / 1 var(--z-disp); letter-spacing: 0; clip-path: polygon(calc(var(--v) * 1.6) 0, 100% 0, calc(100% - var(--v) * 1.6) 100%, 0 100%); }
${P} .iwr-tab:is(.is-hover, .is-focus) { background: #4a4360; }
${P} .iwr-tab.is-on { background: ${DOTS}, var(--a); color: var(--a-ink); box-shadow: none; }
${P} .iwr-tab.is-on.is-focus { background: #fff; color: var(--ink); }
${P} .iwr-tab small { display: none; }
${P} .iwr-pause__body { flex: 1 1 0; min-height: 0; margin: 0; padding: calc(var(--v) * .6) calc(var(--v) * 1) calc(var(--v) * 2) 0; overflow: hidden auto; overscroll-behavior: contain; touch-action: pan-y; -webkit-mask-image: none; mask-image: none; }
${P} .iwr-pause__sec { gap: calc(var(--v) * 1.6); }
${P} :is(.iwr-pause__hint, .iwr-pause__foot) { display: none; }
${P} .iwr-rbtns { grid-template-columns: repeat(auto-fill, minmax(calc(var(--v) * 30), 1fr)); gap: calc(var(--v) * 1); }
${P} .iwr-zbtns { grid-template-columns: repeat(auto-fill, minmax(calc(var(--v) * 34), 1fr)); gap: calc(var(--v) * 1); }
${P} .iwr-wchips { grid-template-columns: repeat(auto-fill, minmax(calc(var(--v) * 17), 1fr)); gap: calc(var(--v) * .8); }
${P} :is(.iwr-wchip, .iwr-rbtn, .iwr-zbtn) { border-radius: 0; background: #2c2738; box-shadow: none; scale: 1; }
${P} .iwr-rbtn { min-height: calc(var(--v) * 11); padding: 0 calc(var(--v) * 2.6); clip-path: polygon(calc(var(--v) * 1.2) 0, 100% 0, calc(100% - var(--v) * 1.2) 100%, 0 100%); }
${P} .iwr-rbtn b { font: 400 calc(var(--v) * 2.7) / 1.15 var(--z-disp); letter-spacing: -.02em; white-space: nowrap; }
${P} .iwr-toggle__v { font: 800 calc(var(--v) * 2.4) / 1 var(--z-body); }
${P} .iwr-toggle.is-on { background: ${DOTS}, var(--a); color: var(--a-ink); }
${P} .iwr-zbtn { min-height: calc(var(--v) * 12); gap: calc(var(--v) * 2); padding: 0 calc(var(--v) * 2) 0 0; align-items: stretch; clip-path: polygon(calc(var(--v) * 1.2) 0, 100% 0, calc(100% - var(--v) * 1.2) 100%, 0 100%); }
${P} .iwr-zbtn::before { display: none; }
${P} .iwr-zbtn__l { width: calc(var(--v) * 11); height: auto; border-radius: 0; background: ${DOTS}, var(--zc); font: 400 calc(var(--v) * 6.6) / 1 var(--z-disp); clip-path: polygon(0 0, 100% 0, calc(100% - var(--v) * 1.2) 100%, 0 100%); }
${P} .iwr-zbtn__t { justify-content: center; gap: calc(var(--v) * .7); }
${P} .iwr-zbtn__t b { font: 400 calc(var(--v) * 3) / 1.15 var(--z-disp); }
${P} .iwr-zbtn__t small { font: 600 max(10px, calc(var(--v) * 1.8)) / 1.25 var(--z-body); color: #cfcbdc; }
${P} .iwr-wchip__icon { width: calc(var(--v) * 9); height: calc(var(--v) * 9); }
${P} .iwr-wchip b { font: 700 max(10px, calc(var(--v) * 1.9)) / 1.2 var(--z-body); text-wrap: balance; }
${P} .iwr-wchip small { display: none; }
${P} .iwr-wchip.is-on { background: ${DOTS}, var(--a); }
${P} .iwr-filter { border-radius: 0; box-shadow: none; background: #2c2738; font: 700 max(11px, calc(var(--v) * 2)) / 1 var(--z-body); }
${P} .iwr-filter.is-on { background: #fff; }
${P} :is(.iwr-wchip, .iwr-rbtn, .iwr-zbtn, .iwr-filter):is(.is-focus, .is-hover) { background: #fff; color: var(--ink); box-shadow: none; scale: 1; }
${P} :is(.iwr-wchip, .iwr-zbtn):is(.is-focus, .is-hover) small { color: #4b455a; }

@media (orientation: portrait) {
  ${P} { --v: min(1vh, 2.1vw); --split: 100vw; display: grid; grid-template: auto auto minmax(0, 1fr) / minmax(0, 1fr); gap: 0; }
  ${P}:not(.iwr-pausescr) { grid-template-rows: auto minmax(0, 1fr); }
  ${P} > :is(.iw-pause__dim, .iw-dimbg)::before { width: 100%; height: 47vh; bottom: auto; clip-path: polygon(0 0, 100% 0, 100% 92%, 0 100%); }
  ${P}.iwr-pausescr > .iw-dimbg::before { height: 40vh; }
  ${P} .iw-pause__col { position: relative; width: 100%; }
  ${P} :is(.iw-pause__title, .iw-head) { position: relative; left: 0; top: 0; margin: calc(var(--sat) + var(--v) * 3) 0 calc(var(--v) * 2.4) 18px; max-width: calc(100% - 36px); }
  ${P} :is(.iw-pause__title .iw-display, .iw-head__title) { font-size: calc(var(--v) * 6.6); }
  ${P} .iw-head .iw-head__title, ${P} .iw-head .iw-head__title * { font-size: calc(var(--v) * 5.6); }
  ${P} .iw-pause__menu { position: relative; top: 0; width: 92%; gap: calc(var(--v) * 1); }
  ${P} .iw-pause__menu > .iw-btn, ${P} .iw-pause__menu > .iw-btn--primary { height: calc(var(--v) * 7); padding-left: 20px; }
  ${P} .iw-pause__menu .iw-btn__label, ${P} .iw-pause__menu .iw-btn--primary .iw-btn__label { font-size: calc(var(--v) * 2.9); }
  ${P} .iw-pause__menu .iw-btn__icon { width: calc(var(--v) * 3); height: calc(var(--v) * 3); }
  ${P} :is(.iw-pmatch, .iwr-pause).iw-panel { position: relative; left: 0; justify-content: flex-start; padding: calc(var(--v) * 7) 14px calc(var(--sab) + 12px); min-height: 0; overflow: hidden auto; gap: calc(var(--v) * 1.8); }
  ${P}.iwr-pausescr .iwr-pause.iw-panel { overflow: hidden; padding-top: calc(var(--v) * 5); }
  ${P} .iw-pmatch__map { font-size: calc(var(--v) * 2.3); white-space: nowrap; } ${P} .iw-pmatch__tag { font-size: calc(var(--v) * 1.6); }
  ${P} :is(.iw-pmatch__tag, .iw-pmatch__diff) { white-space: nowrap; }
  ${P} .iw-pclock__txt small { display: none; }
  ${P} .iw-pclock__num { font-size: calc(var(--v) * 5.4); }
  ${P} .iw-pstat { height: calc(var(--v) * 8.4); padding: 0 calc(var(--v) * 1); } ${P} .iw-pstat > b { font-size: calc(var(--v) * 3.4); }
  ${P} .iw-pstat > i { display: none; } ${P} .iw-pstat > small { grid-column: 1 / -1; justify-self: center; white-space: nowrap; }
  ${P} .iw-pteams { gap: 8px; }
  ${P} .iw-roster__head { font-size: calc(var(--v) * 1.7); }
  ${P} .iw-rrow { grid-template-columns: calc(var(--v) * 4) minmax(0, 1fr) auto; height: calc(var(--v) * 5); font-size: calc(var(--v) * 1.6); } ${P} .iw-rrow__w { height: calc(var(--v) * 3.8); }
  ${P} .iwr-pause__top { flex-direction: column; align-items: stretch; }
  ${P} .iwr-cur { flex: none; } ${P} .iwr-cur__icon { width: calc(var(--v) * 6); height: calc(var(--v) * 6); } ${P} .iwr-cur__txt b { font-size: calc(var(--v) * 2.6); }
  ${P} .iwr-tab { flex: 1 1 0; height: calc(var(--v) * 5.6); min-height: 44px; padding: 0 10px; font-size: calc(var(--v) * 1.9); }
  ${P} .iwr-rbtn b, ${P} .iwr-zbtn__t b { font-size: calc(var(--v) * 1.9); } ${P} .iwr-toggle__v { font-size: calc(var(--v) * 1.7); }
  ${P} :is(.iwr-rbtn, .iwr-zbtn) { min-height: calc(var(--v) * 7); }
  ${P} .iwr-rbtns, ${P} .iwr-zbtns { grid-template-columns: 1fr 1fr; }
  ${P} .iwr-zbtn__l { width: calc(var(--v) * 5); font-size: calc(var(--v) * 3.4); }
  ${P} .iwr-wchips { grid-template-columns: repeat(auto-fill, minmax(calc(var(--v) * 10), 1fr)); }
  ${P} .iwr-wchip__icon { width: calc(var(--v) * 6); height: calc(var(--v) * 6); }
}
@media (prefers-reduced-motion: reduce) {
  ${P} > :is(.iw-pause__dim, .iw-dimbg)::before { animation: none; }
  ${R} .iw-res__body { transition: none; }
}
`;

const O = '#ui-root .iw-hud-over';
export const MATCH_HUD_CSS = `

/* ================================================================ 「しゅうりょう！」: two printed tapes cross the screen and lock it */
#ui-root .iw-bn--finish { left: 0; top: 0; width: 100%; height: 100%; translate: none; overflow: hidden; animation: none; --f: min(1vh, .56vw); }
#ui-root .iw-bn--finish .iw-bn__tape { inset: auto -8vw; top: 50%; height: calc(var(--f) * 33); translate: 0 -50%; rotate: -4.5deg; display: grid; place-items: center; padding: 0; overflow: visible; background: none; box-shadow: none; isolation: isolate; animation: iw-fin-a .36s cubic-bezier(.16, 1, .3, 1) both; }
#ui-root .iw-bn--finish .iw-bn__tape::before { content: attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word) '\\2003' attr(data-word); position: absolute; z-index: -2; left: -10vw; right: -10vw; top: 50%; translate: 0 -50%; rotate: 15deg; padding: calc(var(--f) * 2) 0; background: #fff; color: #15111d; white-space: nowrap; overflow: hidden; font: 400 calc(var(--f) * 5.4) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; animation: iw-fin-b .5s .08s cubic-bezier(.16, 1, .3, 1) both; }
#ui-root .iw-bn--finish .iw-bn__tape::after { content: ''; position: absolute; z-index: -1; inset: 0; background: radial-gradient(rgba(255, 255, 255, .07) 1.2px, transparent 1.7px) 0 0 / 9px 9px, #15111d; box-shadow: 0 calc(var(--f) * -1.5) 0 #fff, 0 calc(var(--f) * 1.5) 0 #fff; }
/* the thumbs are done: no controls over the call */
body:has(#ui-root :is(.iw-bn--finish, .iw-jd)) #iw-mobile-controls { opacity: 0 !important; pointer-events: none !important; transition: opacity .15s; }
#ui-root :has(> .iw-bn--finish) > .iw-bn:not(.iw-bn--finish) { opacity: 0 !important; }
#ui-root .iw-bn--finish .iw-bn__fin-text { font-size: min(calc(var(--f) * 25), 15.5vw); line-height: 1; letter-spacing: -.03em; color: #fff; -webkit-text-stroke: 0; white-space: nowrap; text-shadow: none; animation: iw-fin-w .42s .16s cubic-bezier(.2, 1.5, .4, 1) both; }
@keyframes iw-fin-a { from { translate: -110vw -50%; } }
@keyframes iw-fin-b { from { translate: 110vw -50%; } }
@keyframes iw-fin-w { from { scale: 1.9; opacity: 0; } }

/* ================================================================ the judgement: the screen itself is the bar */
${O} .iw-jd { --v: min(1vh, .56vw); --ink: #15111d; --edge: 50%; overflow: hidden; }
${O} .iw-jd__bg { inset: 0 -1vw; background: var(--ink); }
${O} .iw-jd__bg::before, ${O} .iw-jd__bg::after { content: ''; position: absolute; inset: 0; transition: clip-path .5s cubic-bezier(.2, 1.3, .4, 1), filter .3s; }
${O} .iw-jd__bg::before { background: ${DOTS}, var(--ja); clip-path: polygon(0 0, calc(var(--edge) + 5vw) 0, calc(var(--edge) - 5vw) 100%, 0 100%); }
${O} .iw-jd__bg::after { background: ${DOTS}, var(--jb); clip-path: polygon(calc(var(--edge) + 5vw + var(--v) * 1.2) 0, 100% 0, 100% 100%, calc(var(--edge) - 5vw + var(--v) * 1.2) 100%); }
${O} .iw-jd.is-drum .iw-jd__bg { animation: iw-jd-shiver .09s linear infinite alternate; }
@keyframes iw-jd-shiver { from { translate: -.35vw 0; } to { translate: .35vw 0; } }
${O} .iw-jd.is-win-a { --edge: 72%; } ${O} .iw-jd.is-win-b { --edge: 28%; }
${O} .iw-jd.is-win-a .iw-jd__bg::after, ${O} .iw-jd.is-win-b .iw-jd__bg::before { filter: saturate(.45) brightness(.5); }
${O} .iw-jd .iw-jd__title { left: 50%; top: calc(var(--sat, 0px) + var(--v) * 4); padding: .3em 1.1em .34em; background: var(--ink); color: #fff; font: 400 calc(var(--v) * 5) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; -webkit-text-stroke: 0; text-shadow: none; rotate: -2deg; z-index: 3; clip-path: polygon(.35em 0, 100% 6%, calc(100% - .4em) 100%, 0 94%); }
/* the stage from above, pinned in the middle like a photograph */
${O} .iw-jd .iw-jd__stage { left: 50%; right: auto; top: 51%; width: min(34vw, calc(var(--v) * 56)); height: calc(var(--v) * 66); min-height: 0; translate: -50% -50%; rotate: 2deg; padding: 0; border: 0; border-radius: 0; background: ${DOTSW}, var(--ink); box-shadow: 0 0 0 calc(var(--v) * 1.1) #fff, calc(var(--v) * 1.6) calc(var(--v) * 2) 0 calc(var(--v) * 1.1) rgba(0, 0, 0, .4); overflow: visible; }
${O} .iw-jd .iw-jd__map-snapshot { opacity: 1; inset: calc(var(--v) * 1.6); width: calc(100% - var(--v) * 3.2); height: calc(100% - var(--v) * 3.2); }
${O} .iw-jd .iw-jd__arena { position: absolute; inset: 0; display: block; padding: 0; translate: none; rotate: -2deg; }
${O} .iw-jd .iw-jd__labels { position: absolute; inset: 0; display: block; }
${O} .iw-jd .iw-jd__side { position: absolute; top: 58%; display: flex; flex-direction: column; align-items: center; gap: calc(var(--v) * 1.4); width: 31vw; padding: 0; background: none; border-radius: 0; opacity: 1; }
${O} .iw-jd .iw-jd__side.a { right: calc(100% + 1vw); } ${O} .iw-jd .iw-jd__side.b { left: calc(100% + 1vw); flex-direction: column-reverse; }
${O} .iw-jd .iw-jd__side .iw-jd__name { padding: .24em .8em .28em; border-radius: 0; background: var(--ink); color: #fff; font: 400 calc(var(--v) * 4) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; letter-spacing: 0; clip-path: polygon(.25em 0, 100% 0, calc(100% - .25em) 100%, 0 100%); }
${O} .iw-jd .iw-jd__side .iw-jd__num { min-width: 0; min-height: 1em; font: 400 min(calc(var(--v) * 15), 8.6vw) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; letter-spacing: -.03em; color: #fff; text-align: center; -webkit-text-stroke: calc(var(--v) * 2) var(--ink); paint-order: stroke fill; text-shadow: 0 calc(var(--v) * .9) 0 var(--ink); }
${O} .iw-jd.is-winner .iw-jd__side { transition: scale .35s cubic-bezier(.2, 1.7, .4, 1); transform-origin: center; }
${O} .iw-jd.is-win-a .iw-jd__side.a, ${O} .iw-jd.is-win-b .iw-jd__side.b { scale: 1.16; }
${O} .iw-jd.is-win-a .iw-jd__side.b, ${O} .iw-jd.is-win-b .iw-jd__side.a { scale: .82; opacity: 1; }
/* the two referees stand on their team's ink */
${O} .iw-jd .iw-jd__ref { top: 37%; width: 31vw; gap: calc(var(--v) * 1); } ${O} .iw-jd .iw-jd__ref.a { left: calc(50% - min(17vw, var(--v) * 28) - 32vw); } ${O} .iw-jd .iw-jd__ref.b { right: calc(50% - min(17vw, var(--v) * 28) - 32vw); }
${O} .iw-jd .iw-jd__figure { width: calc(var(--v) * 27); }
${O} .iw-jd .iw-jd__refname { display: none; }
${O} .iw-jd .iw-jd__flag { left: calc(50% - var(--v) * 17); scale: -1 1; top: calc(var(--v) * -3); width: calc(var(--v) * 12); height: calc(var(--v) * 20); }
${O} .iw-jd .iw-jd__ref.b .iw-jd__flag { left: calc(50% + var(--v) * 14); scale: 1; }
${O} .iw-jd .iw-jd__pole { width: calc(var(--v) * 1.1); box-shadow: 0 0 0 calc(var(--v) * .5) var(--ink); background: #fff; }
${O} .iw-jd .iw-jd__cloth { width: 90%; height: 38%; border-radius: 0; box-shadow: 0 0 0 calc(var(--v) * .5) var(--ink); clip-path: none; background: #fff; }
/* pole and cloth move as one flag: raised outwards for the winner, dropped for the loser */
${O} .iw-jd .iw-jd__flag { transition: rotate .22s cubic-bezier(.2, 1.6, .4, 1); }
${O} .iw-jd .iw-jd__flag:is(.is-up, .is-down) .iw-jd__cloth { rotate: -4deg; translate: 0 0; }
${O} .iw-jd .iw-jd__ref.a .iw-jd__flag.is-up { rotate: -14deg; } ${O} .iw-jd .iw-jd__ref.b .iw-jd__flag.is-up { rotate: 14deg; }
${O} .iw-jd .iw-jd__ref.a .iw-jd__flag.is-down { rotate: -74deg; } ${O} .iw-jd .iw-jd__ref.b .iw-jd__flag.is-down { rotate: 74deg; }
/* the call */
${O} .iw-jd .iw-jd__win, ${O} .iw-jd .iw-jd__win:is(.is-a, .is-b) { left: 50%; top: 88%; z-index: 4; }
${O} .iw-jd .iw-jd__winsplat { display: none; }
${O} .iw-jd .iw-jd__wintext { padding: .22em 1em .28em; background: var(--ink); color: var(--jw); font: 400 min(calc(var(--v) * 11), 8vw) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; letter-spacing: -.02em; -webkit-text-stroke: 0; text-shadow: none; rotate: -3deg; clip-path: polygon(.3em 0, 100% 5%, calc(100% - .35em) 100%, 0 95%); }
${O} .iw-jd .iw-jd__win.is-tie .iw-jd__wintext { color: #fff; }
@media (orientation: portrait) {
  ${O} .iw-jd { --v: min(1vh, 2.1vw); }
  ${O} .iw-jd .iw-jd__stage { width: 58vw; height: 42vh; top: 50%; }
  ${O} .iw-jd .iw-jd__side { top: calc(100% + var(--v) * 5); width: 46vw; } ${O} .iw-jd .iw-jd__side.a { right: 50%; } ${O} .iw-jd .iw-jd__side.b { left: 50%; }
  ${O} .iw-jd .iw-jd__side .iw-jd__num { font-size: calc(var(--v) * 7); } ${O} .iw-jd .iw-jd__side .iw-jd__name { font-size: calc(var(--v) * 2.4); }
  ${O} .iw-jd .iw-jd__ref { top: 19%; width: 46vw; } ${O} .iw-jd .iw-jd__ref.a { left: 2vw; } ${O} .iw-jd .iw-jd__ref.b { right: 2vw; }
  ${O} .iw-jd .iw-jd__figure { width: calc(var(--v) * 13); } ${O} .iw-jd .iw-jd__flag { left: calc(50% - var(--v) * 9); width: calc(var(--v) * 7); height: calc(var(--v) * 11); }
  ${O} .iw-jd .iw-jd__ref.b .iw-jd__flag { left: calc(50% + var(--v) * 7); }
  ${O} .iw-jd .iw-jd__win, ${O} .iw-jd .iw-jd__win:is(.is-a, .is-b) { top: 91%; } ${O} .iw-jd .iw-jd__wintext { font-size: min(calc(var(--v) * 6), 8.4vw); }
}
/* ================================================================ the stage map (seen from above) and its super-jump pins */
#ui-root .iw-dio { --v: min(1vh, .56vw); --ink: #15111d; }
#ui-root .iw-dio .iw-dio__vig { background: radial-gradient(ellipse 72% 78% at 50% 52%, transparent 58%, rgba(10, 8, 18, .72) 100%); }
#ui-root .iw-dio .iw-dio__head { left: 0; top: calc(var(--sat, 0px) + var(--v) * 15); gap: 0; translate: calc((1 - var(--pinK)) * -40vw) 0; opacity: 1; }
#ui-root .iw-dio .iw-dio__kicker { display: none; }
#ui-root .iw-dio .iw-dio__name { padding: .34em 1.3em .4em calc(var(--sal, 0px) + var(--v) * 4); background: linear-gradient(90deg, var(--c, #ff8a14) calc(var(--sal, 0px) + var(--v) * 2.2), var(--ink) 0); color: #fff; font: 400 calc(var(--v) * 5) / 1 'ZV Display', 'Titan One', 'IW JP Display', sans-serif; letter-spacing: 0; -webkit-text-stroke: 0; text-shadow: none; rotate: none; clip-path: polygon(0 0, 100% 0, calc(100% - .5em) 100%, 0 100%); }
#ui-root .iw-dio .iw-dio__when { margin: calc(var(--v) * -.2) 0 0 0; padding: .4em 1.4em .45em calc(var(--sal, 0px) + var(--v) * 4); border-radius: 0; background: #fff; color: var(--ink); box-shadow: none; font: 800 max(10px, calc(var(--v) * 2.1)) / 1.1 'Rubik', 'IW JP Body', sans-serif; letter-spacing: 0; clip-path: polygon(0 0, 100% 0, calc(100% - .5em) 100%, 0 100%); }
#ui-root .iw-dio .iw-dio__foot { bottom: calc(var(--sab, 0px) + var(--v) * 3.4); padding: .6em 1.6em .66em; border-radius: 0; background: var(--ink); box-shadow: none; font: 800 max(11px, calc(var(--v) * 2.4)) / 1.1 'Rubik', 'IW JP Body', sans-serif; clip-path: polygon(.6em 0, 100% 0, calc(100% - .6em) 100%, 0 100%); }
#ui-root .iw-dio .iw-pin { --s: max(38px, calc(var(--v) * 8.6)); --st: calc(var(--v) * 4); }
#ui-root .iw-dio .iw-pin__badge { bottom: var(--st); background: radial-gradient(rgba(0, 0, 0, .16) 1px, transparent 1.4px) 0 0 / 6px 6px, var(--c); box-shadow: 0 0 0 calc(var(--v) * .7) #fff, 0 0 0 calc(var(--v) * 1.25) var(--ink); }
#ui-root .iw-dio .iw-pin__icon { width: 76%; height: 76%; }
/* the badge is a map drop: its foot is part of the ring */
#ui-root .iw-dio .iw-pin__stem { left: calc(var(--v) * -1.6); width: calc(var(--v) * 3.2); height: calc(var(--st) * var(--pinK)); border-radius: 0; box-shadow: none; background: var(--ink); clip-path: polygon(0 0, 100% 0, 50% 100%); }
#ui-root .iw-dio .iw-pin__ground { left: calc(var(--v) * -2); top: calc(var(--v) * -.9); width: calc(var(--v) * 4); height: calc(var(--v) * 1.8); background: none; border: calc(var(--v) * .45) solid #fff; box-sizing: border-box; opacity: .95; }
#ui-root .iw-dio .iw-pin__name { bottom: calc(var(--st) + var(--s) + var(--v) * 1.5); padding: .28em .75em .32em; background: var(--ink); color: #fff; font: 700 max(10px, calc(var(--v) * 2.1)) / 1.15 'Rubik', 'IW JP Body', sans-serif; letter-spacing: 0; text-shadow: none; clip-path: polygon(.25em 0, 100% 0, calc(100% - .25em) 100%, 0 100%); }
#ui-root .iw-dio .iw-pin__key { left: calc(var(--s) * .4); bottom: calc(var(--st) + var(--s) * .62); }
#ui-root .iw-dio .iw-pin__state { bottom: calc(var(--st) + var(--s) * .5); }
#ui-root .iw-dio .iw-pin--home { --s: max(34px, calc(var(--v) * 7.4)); }
#ui-root .iw-dio .iw-pin--home .iw-pin__badge { background: var(--ink); box-shadow: 0 0 0 calc(var(--v) * .7) #fff, 0 0 0 calc(var(--v) * 1.25) var(--ink); }
#ui-root .iw-dio .iw-pin--home .iw-pin__icon { color: var(--c); }
#ui-root .iw-dio .iw-pin--self { --s: max(42px, calc(var(--v) * 9.6)); z-index: 2; }
#ui-root .iw-dio .iw-pin--self .iw-pin__badge { background: #fff; color: var(--ink); box-shadow: 0 0 0 calc(var(--v) * .8) var(--ink), 0 0 0 calc(var(--v) * 1.5) var(--c); }
#ui-root .iw-dio .iw-pin--self .iw-pin__name { background: #fff; color: var(--ink); }
#ui-root .iw-dio .iw-pin.is-hover:not(.iw-pin--self) .iw-pin__name { background: var(--c); color: var(--ink); }
/* the flat map (kept for the lighter mode) */
#ui-root .iw-hud .iw-map.is-expanded .iw-map__frame { border-radius: 0; box-shadow: 0 0 0 calc(var(--u) * .4) #fff, 0 0 0 calc(var(--u) * .75) #15111d; }
#ui-root .iw-hud .iw-map.is-expanded .iw-map__legend { border-radius: 0; background: #15111d; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; clip-path: polygon(0 0, 100% 0, 97% 100%, 0 100%); }
#ui-root .iw-hud .iw-lg__title { rotate: none; -webkit-text-stroke: 0; }
#ui-root .iw-hud .iw-lg__row { border-radius: 0; box-shadow: none; background: #2c2738; }
#ui-root .iw-hud .iw-lg__row.is-hover { background: #fff; color: #15111d; box-shadow: none; }

@media (prefers-reduced-motion: reduce) {
  #ui-root .iw-bn--finish .iw-bn__tape, #ui-root .iw-bn--finish .iw-bn__tape::before, #ui-root .iw-bn--finish .iw-bn__fin-text { animation: none; }
  ${O} .iw-jd__bg::before, ${O} .iw-jd__bg::after { transition: none; } ${O} .iw-jd.is-drum .iw-jd__bg { animation: none; }
}
`;

export function adaptMatchUi(rel, code, replaceOnce) {
  if (rel === 'styles/ui.css') return code + MATCH_UI_CSS;
  if (rel === 'styles/hud.css') return code + MATCH_HUD_CSS;
  if (rel === 'src/ui/hud.js') {
    return replaceOnce(code, "h('div', { class: 'iw-bn__tape' },", "h('div', { class: 'iw-bn__tape', 'data-word': label },");
  }
  if (rel === 'src/ui/menus.js') {
    code = replaceOnce(code, "· ${boss ? 'Boss Battle' : ranked ? ruleName : 'Turf War'}`", '· ${ruleName}`');   // was left in English
    return replaceOnce(code, "    colorVars(el, 'tw', boss && !win ? colors[1] : colors[0]);",
      "    el.style.setProperty('--win', colors[winTeam]);   // the edge of the scoreboard is dipped in the winner's ink\n    colorVars(el, 'tw', boss && !win ? colors[1] : colors[0]);");
  }
  if (rel === 'src/game/showcase.js') {
    // The scoreboard stands on the right: once it is in, the team moves into the free left part.
    code = replaceOnce(code, '        if (bd && bd.t > H * 0.25) U.bandB = bd.t;',
      "        if (bd && bd.t > H * 0.25) U.bandB = bd.t;\n        U.splitL = bd && bd.l > W * 0.25 && !document.querySelector('.iw-results.is-intro:not(.is-leaving)') ? bd.l : 0;");
    code = replaceOnce(code, '    U.s.titleB += (U.titleB - U.s.titleB) * k;',
      '    if (U.splitL) U.s.splitL = U.splitL;\n    U.s.split = (U.s.split || 0) + ((U.splitL ? 1 : 0) - (U.s.split || 0)) * k * 0.7;\n    U.s.titleB += (U.titleB - U.s.titleB) * k;');
    return replaceOnce(code, '    const fy = yFeet + 0.55;\n    const sy = feetPx - (fy - yFeet) * k;',
      '    let feet = feetPx;\n    if (U.split > 0.002) {\n      const r = U.splitL * 1.06, b = H * 0.74, q = U.split;\n      const kk = Math.min((b - H * 0.3) / (yHead - yFeet), (r - W * 0.01) / (xR - xL));\n      sx0 = lerp(sx0, r * 0.5 - (xL + xR) * 0.5 * kk, q); feet = lerp(feet, b, q); k = lerp(k, kk, q);\n    }\n    const fy = yFeet + 0.55;\n    const sy = feet - (fy - yFeet) * k;');
  }
  return code;
}
