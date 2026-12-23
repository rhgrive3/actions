// Multiplayer screens (2026-12-22): the online hub and the private-battle lobby. Build-time only.
// 1. Lobby: the players stand in a two-team sheet (Alpha / Bravo, four seats each, free seats shown),
//    beside the 3D line-up instead of on top of it. The host's A/B buttons live on the same rows.
// 2. Lobby bar: every control has its own place; the next step (confirm teams → ready → start) is the bright one.
// 3. Phones in landscape: the whole lobby fits one screen; only the rule list scrolls.
// 4. Hub: the player's own squidkid stands beside the create / join cards.
// Presentation only: the session, the bindings and the focus order are the ones already there.
const MARKER = '/* ZEVANT multiplayer screens */';
const PC = 'html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch)';
const TOUCH = ':is(html.iw-touch #ui-root .iw-ui, #ui-root .iw-ui.is-touch)';

const CSS = `
/* ================================================================ lobby: the team sheet (all sizes) */
#ui-root .iw-lobby .iw-lob__roster { --row: calc(var(--u) * 3.35); --gap: calc(var(--u) * .42); display: grid; gap: var(--gap); align-content: start; box-sizing: border-box; }
#ui-root .iw-lobby :is(.iw-lob__teamhead, .iw-lob__member, .iw-lob__seat) { --tc: var(--ta); --tc-ink: var(--ta-ink); --tc-dark: var(--ta-dark, var(--ta)); min-width: 0; box-sizing: border-box; }
#ui-root .iw-lobby :is(.iw-lob__teamhead, .iw-lob__member, .iw-lob__seat)[data-team="1"] { --tc: var(--tb); --tc-ink: var(--tb-ink); --tc-dark: var(--tb-dark, var(--tb)); }
#ui-root .iw-lob__teamhead { position: relative; isolation: isolate; display: flex; align-items: center; gap: .45em; height: calc(var(--u) * 2.5); padding: 0 calc(var(--u) * .9) 0 calc(var(--u) * .7); color: var(--tc-ink); font: 400 calc(var(--u) * 1.4) / 1 var(--z-disp); }
#ui-root .iw-lob__teamhead::before { content: ''; position: absolute; inset: 0; z-index: -1; background: var(--tex-stripes), var(--tc); clip-path: polygon(0 0, 100% 0, calc(100% - var(--u) * 1) 100%, 0 100%); }
#ui-root .iw-lob__teamhead i { flex: none; width: 1.25em; height: 1.25em; }
#ui-root .iw-lob__teamhead i svg { display: block; width: 100%; height: 100%; }
#ui-root .iw-lob__teamhead em { margin-left: auto; padding-right: calc(var(--u) * .7); font-style: normal; font-variant-numeric: tabular-nums; }
#ui-root .iw-lob__teamhead em small { margin-left: .18em; font-size: .7em; opacity: .8; }
#ui-root .iw-lobby .iw-lob__member { position: relative; display: flex; align-items: center; gap: calc(var(--u) * .6); height: var(--row); min-height: 0; padding: 0 calc(var(--u) * .55) 0 calc(var(--u) * .5); outline: 0;
  border-radius: calc(var(--u) * .45); color: #fff; font: 700 calc(var(--u) * 1.05) / 1.1 var(--z-body);
  background: linear-gradient(90deg, color-mix(in srgb, var(--tc) 46%, transparent), transparent 62%), var(--z-ink); box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .13)) var(--z-line); }
#ui-root .iw-lobby .iw-lob__member.is-you { color: var(--tc-ink); background: var(--tc); box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .13)) var(--z-line), 0 0 0 max(3px, calc(var(--u) * .3)) #fff; }
#ui-root .iw-lobby .iw-lob__member > i { flex: none; display: grid; place-items: center; width: calc(var(--u) * 2.7); height: calc(var(--u) * 2.7); padding: calc(var(--u) * .3); border-radius: 50%; color: var(--tc); background: var(--z-line); box-sizing: border-box; }
#ui-root .iw-lobby .iw-lob__member > i svg { width: 100%; height: 100%; }
#ui-root .iw-lobby .iw-lob__membername { display: flex; flex: 1; flex-direction: column; justify-content: center; gap: calc(var(--u) * .22); min-width: 0; }
#ui-root .iw-lobby .iw-lob__membername :is(b, small) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.15; }
#ui-root .iw-lobby .iw-lob__membername b { font: 400 1.12em / 1.15 var(--z-disp); }
#ui-root .iw-lobby .iw-lob__membername small { font-size: .74em; color: inherit; opacity: .78; }
#ui-root .iw-lobby .iw-lob__memberstate { flex: none; display: grid; place-items: center; width: calc(var(--u) * 2); height: calc(var(--u) * 2); color: var(--z-mute); }
#ui-root .iw-lobby .is-you .iw-lob__memberstate { color: inherit; }
#ui-root .iw-lobby .iw-lob__memberstate svg { width: 70%; height: 70%; }
#ui-root .iw-lobby .iw-lob__member[data-host] .iw-lob__memberstate { color: #ffd54a; filter: drop-shadow(0 0 0 #000) drop-shadow(0 1px 0 #000); }
#ui-root .iw-lobby .iw-lob__member[data-ready] .iw-lob__memberstate { border-radius: 50%; color: #06351b; background: #3ddc84; box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .13)) var(--z-line); filter: none; }
#ui-root .iw-lob__seat { display: flex; align-items: center; justify-content: center; gap: .5em; height: var(--row); border-radius: calc(var(--u) * .45); color: rgba(255, 255, 255, .72); font: 700 calc(var(--u) * .95) / 1 var(--z-body);
  background: rgba(20, 15, 30, .72); box-shadow: inset 0 0 0 max(1.5px, calc(var(--u) * .13)) color-mix(in srgb, var(--tc) 45%, #0000); }
#ui-root .iw-lob__seat i { width: 1.35em; height: 1.35em; }
#ui-root .iw-lob__seat i svg { display: block; width: 100%; height: 100%; }
/* host: A / B on each row, painted with the side it puts the player on */
#ui-root .iw-lobby .iw-lob__hostteams { gap: calc(var(--u) * .35); }
#ui-root .iw-lobby .iw-lob__teamassign { min-width: 0; min-height: 0; width: calc(var(--u) * 2.4); height: calc(var(--u) * 2.4); padding: 0; border: max(1.5px, calc(var(--u) * .13)) solid var(--z-line); border-radius: calc(var(--u) * .45); color: #fff; background: #0009; font: 400 calc(var(--u) * 1.15) / 1 var(--z-disp); }
#ui-root .iw-lobby .iw-lob__teamassign.is-selected { color: var(--ta-ink); background: var(--ta); border-color: #fff; }
#ui-root .iw-lobby .iw-lob__teamassign.is-selected:last-child { color: var(--tb-ink); background: var(--tb); }
#ui-root .iw-lobby .iw-lob__teamassign.is-focus { outline: max(2px, calc(var(--u) * .25)) solid var(--hv); outline-offset: max(1px, calc(var(--u) * .1)); }
/* one squad against the boss: no second side */
#ui-root .iw-lobby.is-bossmode .iw-lob__teamhead[data-team="1"] { display: none; }

/* ---------------------------------------------------------------- lobby: buttons that say what comes next */
#ui-root .iw-ui .iw-lobby .iw-btn:is(.iw-btn--ready, .iw-btn--lobstart) { --bg: var(--hv); --fill: #fff; --fill-ink: #15121c; color: #15121c; }
#ui-root .iw-ui .iw-lobby .iw-btn--ready.is-on { --bg: #3ddc84; --fill: #7bf0ae; --fill-ink: #06351b; color: #06351b; }
#ui-root .iw-ui .iw-lobby .iw-btn--lobstart.is-blocked { --bg: #3b3352; --fill: #574b77; --fill-ink: #fff; color: #cfc6e4; }
#ui-root .iw-ui .iw-lobby .iw-btn--lobstart.is-blocked:not(.is-focus) :is(.iw-btn__label, .iw-btn__sub) { -webkit-text-stroke: 0; color: #cfc6e4; text-shadow: none; }
#ui-root .iw-ui .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__sub { opacity: .92; }
#ui-root .iw-ui .iw-lobby.is-teams-open .iw-btn--ready { --bg: #3b3352; --fill: #574b77; --fill-ink: #fff; color: #cfc6e4; animation: none; }
#ui-root .iw-ui .iw-lobby.is-teams-open .iw-btn--ready::before { opacity: .12; animation: none; }
#ui-root .iw-lobby .iw-lob__teamconfirm { flex: none; min-width: 0; min-height: 0; padding: 0 calc(var(--u) * .9); border: 0; border-radius: var(--z-r-s); color: #15121c; background: var(--hv); box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh); font: 400 calc(var(--u) * 1.35) / 1.2 var(--z-disp); word-break: keep-all; overflow-wrap: anywhere; }
#ui-root .iw-lobby:not(.is-teams-open) .iw-lob__teamconfirm { color: #3ddc84; background: var(--z-ink); }
#ui-root .iw-lobby .iw-lob__teamconfirm.is-focus { outline: max(2px, calc(var(--u) * .2)) solid #fff; outline-offset: var(--z-ol); }
/* a guest sees the side the host chose, painted in it */
#ui-root .iw-lobby .iw-lob__squadlock b { color: var(--self); }

/* ---------------------------------------------------------------- lobby: countdown over the teams */
#ui-root .iw-lobby.is-starting .iw-lob__roster { animation: iw-lob-out-u .5s var(--in) .08s forwards; pointer-events: none; }

/* ================================================================ lobby on PC */
${PC} .iw-lobby .iw-lob__status { flex-direction: row; align-items: center; gap: calc(var(--u) * 1); top: calc(var(--u) * 1.9 + var(--sat)); right: calc(var(--u) * 3 + var(--sar)); width: calc(var(--u) * 26); height: calc(var(--u) * 4.6); padding: 0 calc(var(--u) * 1) 0 calc(var(--u) * 1.2); box-sizing: border-box; border-radius: var(--z-r-s); background: var(--z-ink); rotate: 0deg; box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh); }
${PC} .iw-lobby .iw-lob__countlbl { display: none; }
${PC} .iw-lobby .iw-lob__count { flex: none; }
${PC} .iw-lobby .iw-lob__count b { font-family: var(--z-disp); }
${PC} .iw-lobby .iw-lob__statustxt { flex: 1; max-width: none; align-self: center; padding: calc(var(--u) * .65) calc(var(--u) * .6); font: 700 calc(var(--u) * 1) / 1.25 var(--z-body); background: var(--z-well); }
${PC} .iw-lobby .iw-lob__status.is-allready .iw-lob__statustxt { background: var(--hv); }
${PC} .iw-lobby:not(.is-bossmode) .iw-lob__teams, ${PC} .iw-lobby .iw-lob__bossvs { display: none; }
${PC} .iw-lobby .iw-lob__roster.iw-lob__roster { position: absolute; left: auto; right: calc(var(--u) * 3 + var(--sar)); top: calc(var(--u) * 7.5 + var(--sat)); width: calc(var(--u) * 26); max-height: none; overflow: visible; grid-template-columns: minmax(0, 1fr); }
${PC} .iw-lobby :is(.iw-lob__teamhead, .iw-lob__member, .iw-lob__seat) { grid-row: calc(var(--i, -1) + 2 + var(--t, 0) * 5); }
${PC} .iw-lobby .iw-lob__teamhead[data-team="1"] { margin-top: calc(var(--u) * .35); }
${PC} .iw-toasts { top: calc(var(--u) * 7.2 + var(--sat)); right: calc(var(--u) * 31 + var(--sar)); }
/* the host tag used to be squeezed out by a long rule name */
${PC} .iw-lobby .iw-lob__sidehead .iw-lock { position: absolute; left: calc(var(--u) * 6.8); top: calc(var(--u) * -1.3); max-width: calc(var(--u) * 8.4); rotate: 0deg; }
${PC} .iw-lobby .iw-rc__share { margin-left: calc(var(--u) * 5.2); }
${PC} .iw-lobby .iw-lob__top { top: calc(var(--u) * 2.1 + var(--sat)); }
${PC} .iw-lobby .iw-lob__side { top: calc(var(--u) * 13 + var(--sat)); }
${PC} .iw-lobby .iw-lset { padding-block: calc(var(--u) * .16) calc(var(--u) * .24); }
${PC} .iw-lobby .iw-lset__panel { rotate: 0deg; gap: calc(var(--u) * .2); padding-bottom: calc(var(--u) * .5); }
${PC} .iw-lobby .iw-lstage { height: calc(var(--u) * 5.4); }
/* bottom bar: chips · side · emote …… confirm · ready · start */
${PC} .iw-lobby .iw-lob__bar { left: calc(var(--u) * 3.2 + var(--sal)); right: calc(var(--u) * 3 + var(--sar)); bottom: calc(var(--u) * 5.2 + var(--sab)); height: calc(var(--u) * 5.2); gap: calc(var(--u) * 1.15); }
${PC} .iw-lobby .iw-lob__you { flex: none; gap: calc(var(--u) * .9); }
${PC} .iw-lobby .iw-lob__bar .iw-lob__wchip { width: calc(var(--u) * 16); rotate: 0deg; }
${PC} .iw-lobby .iw-lob__bar .iw-lob__lchip { width: calc(var(--u) * 5.2); rotate: 0deg; }
${PC} .iw-lobby .iw-lob__bar .iw-wchip__icon { flex: none; width: calc(var(--u) * 3.6); }
${PC} .iw-lobby .iw-lob__bar .iw-wchip__text { flex: 1; }
${PC} .iw-lobby .iw-lob__bar .iw-wchip__text b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; font-size: calc(var(--u) * 1.12); line-height: 1.15; }
${PC} .iw-lobby .iw-lob__bar .iw-lob__wchip .iw-wchip__edit { display: none; }
${PC} .iw-lobby .iw-lob__team { flex: 0 1 calc(var(--u) * 21); min-width: calc(var(--u) * 15); padding-inline: 0; }
${PC} .iw-lobby .iw-lob__team :is(.iw-seg, .iw-lob__squadlock) { width: 100%; box-sizing: border-box; }
${PC} .iw-lobby .iw-lob__emote { flex: none; width: calc(var(--u) * 5); padding: 0; justify-content: center; }
${PC} .iw-lobby .iw-lob__emote > span:not(.iw-lob__emotekeys) { display: none; }
${PC} .iw-lobby .iw-lob__emotekeys { position: absolute; left: 50%; bottom: calc(var(--u) * -.75); translate: -50% 0; white-space: nowrap; }
${PC} .iw-lobby .iw-lob__emoteico { width: calc(var(--u) * 3.1); height: calc(var(--u) * 3.1); }
${PC} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) { flex: none; height: calc(var(--u) * 5.2); rotate: 0deg; }
${PC} .iw-lobby .iw-btn--ready { width: calc(var(--u) * 26); }
${PC} .iw-lobby.is-host .iw-btn--lobstart { width: calc(var(--u) * 26); }
${PC} .iw-lobby.is-host-teams .iw-lob__team { flex-basis: calc(var(--u) * 15); }
${PC} .iw-lobby.is-host-teams .iw-lob__grow { flex: 0 1 calc(var(--u) * 1); }
${PC} .iw-lobby.is-host-teams .iw-lob__wchip { width: calc(var(--u) * 14); }
${PC} .iw-lobby.is-host-teams .iw-lob__bar .iw-wchip__text b { font-size: calc(var(--u) * .96); }
${PC} .iw-lobby.is-host-teams .iw-lob__teamconfirm { width: calc(var(--u) * 9.6); height: calc(var(--u) * 5.2); }
${PC} .iw-lobby.is-host-teams .iw-btn--ready { width: calc(var(--u) * 14.5); font-size: calc(var(--u) * 1.95); }
${PC} .iw-lobby.is-host-teams .iw-btn--lobstart { flex: 1 1 calc(var(--u) * 17); width: auto; font-size: calc(var(--u) * 2.2); }
${PC} .iw-lobby.is-host-teams :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__sub { max-width: calc(var(--u) * 10.5); font-size: calc(var(--u) * .78); }
${PC} .iw-lobby.is-host-teams .iw-btn--ready .iw-ready__stamp { display: none; }

/* ================================================================ lobby on touch */
${TOUCH} .iw-lobby .iw-lob__roster { --row: 48px; --gap: 6px; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 10px; }
${TOUCH} .iw-lobby :is(.iw-lob__teamhead, .iw-lob__member, .iw-lob__seat) { grid-column: calc(var(--t, 0) + 1); grid-row: calc(var(--i, -1) + 2); }
${TOUCH} .iw-lobby.is-bossmode :is(.iw-lob__member, .iw-lob__seat) { grid-column: calc(var(--k, 0) + 1); grid-row: calc(var(--j, 0) + 2); }
${TOUCH} .iw-lobby.is-bossmode .iw-lob__teamhead { grid-column: 1 / -1; }
${TOUCH} .iw-lob__teamhead { height: 26px; font-size: 14px; padding-inline: 8px; }
${TOUCH} .iw-lob__teamhead::before { clip-path: polygon(0 0, 100% 0, calc(100% - 9px) 100%, 0 100%); }
${TOUCH} .iw-lobby .iw-lob__member { gap: 6px; padding: 0 6px; font-size: 12px; border-radius: 7px; }
${TOUCH} .iw-lobby .iw-lob__member > i { width: 28px; height: 28px; padding: 3px; }
${TOUCH} .iw-lobby .iw-lob__membername { gap: 1px; }
${TOUCH} .iw-lobby .iw-lob__membername small { font-size: 10px; }
${TOUCH} .iw-lobby .iw-lob__memberstate { width: 20px; height: 20px; }
${TOUCH} .iw-lob__seat { font-size: 12px; border-radius: 7px; }
${TOUCH} .iw-lobby .iw-lob__hostteams { gap: 4px; }
${TOUCH} .iw-lobby .iw-lob__teamassign { width: 40px; height: 44px; font-size: 16px; }
${TOUCH} .iw-lobby .iw-lob__teamconfirm { min-height: 48px; font-size: 14px; }
${TOUCH} .iw-lobby.is-host-teams .iw-lob__member .iw-lob__memberstate { position: absolute; left: 24px; bottom: 2px; width: 15px; height: 15px; }
${TOUCH} .iw-lobby .iw-rc__copy { rotate: 0deg; transform: none; }
${TOUCH} .iw-lobby.is-host-teams :is(.iw-lob__team, .iw-ready__stamp) { display: none; }   /* the A / B on your own row picks your side */
${TOUCH} .iw-screen.iw-lobby { grid-template-rows: auto auto 1fr auto; }
${TOUCH} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart).is-focus { transform: none; }
${TOUCH} .iw-lobby :is(.iw-lob__top, .iw-lob__leave, .iw-rc__ticket, .iw-rc__share, .iw-lob__status, .iw-lob__mode, .iw-lset__panel, .iw-lob__wchip, .iw-lob__lchip) { rotate: 0deg; }

@media (orientation: landscape) and (max-height: 500px) {
  /* code | status  /  rules | teams  /  bar — nothing off-screen, only the rule list scrolls */
  ${TOUCH} .iw-screen.iw-lobby { --lob: 10px; grid-template-columns: minmax(230px, 34%) minmax(0, 1fr); grid-template-rows: 48px minmax(0, 1fr) auto; gap: var(--lob); height: 100%; box-sizing: border-box; overflow: hidden;
    padding: calc(var(--sat) + 8px) calc(var(--sar) + 14px) calc(var(--sab) + 8px) calc(var(--sal) + 14px); }
  ${TOUCH} .iw-lobby .iw-lob__top { grid-column: 1 / 2; grid-row: 1; align-items: center; gap: 10px; min-width: 0; width: max-content; z-index: 2; }
  ${TOUCH} .iw-lobby .iw-lob__leave { width: 44px; min-width: 44px; margin: 0; padding: 0; justify-content: center; }
  ${TOUCH} .iw-lobby :is(.iw-lob__leavetxt, .iw-rc__share, .iw-lob__countlbl, .iw-lob__teams, .iw-lob__bossvs) { display: none; }
  ${TOUCH} .iw-lobby .iw-rc__ticket { padding: 4px 12px 4px 14px; }
  ${TOUCH} .iw-lobby .iw-rc__label { display: none; }
  ${TOUCH} .iw-lobby .iw-rc__row { flex-wrap: nowrap; gap: 8px; }
  ${TOUCH} .iw-lobby .iw-rc__tiles { gap: 4px; }
  ${TOUCH} .iw-lobby .iw-rc__tile { width: 30px; height: 36px; font-size: 24px; border-radius: 7px; rotate: 0deg; transform: none; }
  ${TOUCH} .iw-lobby .iw-rc__copy { height: 44px; min-height: 44px; padding: 0 12px; font-size: 13px; }
  ${TOUCH} .iw-lobby .iw-lob__status { grid-column: 2; grid-row: 1; display: flex; flex-direction: row; align-items: center; justify-self: end; align-self: center; gap: 10px; width: auto; max-width: calc(100% - 130px); height: 40px; padding: 0 8px 0 12px; box-sizing: border-box; border-radius: 9px; background: var(--z-ink); box-shadow: 0 0 0 2px var(--z-line); }
  ${TOUCH} .iw-lobby .iw-lob__count b { font-size: 24px; }
  ${TOUCH} .iw-lobby .iw-lob__count small { font-size: 13px; }
  ${TOUCH} .iw-lobby .iw-lob__statustxt { align-self: center; min-width: 0; padding: 6px 8px; font-size: 11px; line-height: 1.25; }
  ${TOUCH} .iw-lobby .iw-lob__side { grid-column: 1; grid-row: 2; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; border-radius: 10px; background: var(--z-ink); box-shadow: 0 0 0 2px var(--z-line); }
  ${TOUCH} .iw-lobby .iw-lob__sidehead { flex: none; flex-wrap: nowrap; margin: 0; padding: 6px 8px 0; }
  ${TOUCH} .iw-lobby .iw-lob__sidehead :is(.iw-lock, .iw-lob__beta) { display: none; }
  ${TOUCH} .iw-lobby .iw-lset--mode { flex: 1; padding: 0; }
  ${TOUCH} .iw-lobby .iw-lob__modelbl { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__mode { width: 100%; box-sizing: border-box; padding: 0; font-size: 17px; }
  ${TOUCH} .iw-lobby .iw-lob__mode::before { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__modename { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  ${TOUCH} .iw-lobby .iw-lset__panel { flex: none; gap: 4px; padding: 6px 8px 10px; border-radius: 0; background: none; box-shadow: none; }
  ${TOUCH} .iw-lobby .iw-lset__panel > .iw-lset__drips { display: none; }
  ${TOUCH} .iw-lobby .iw-lstage { height: 74px; }
  ${TOUCH} .iw-lobby .iw-lob__roster { grid-column: 2; grid-row: 2; --gap: 5px; min-height: 0; align-content: stretch; overflow: hidden auto; padding: 2px; touch-action: pan-y; }
  ${TOUCH} .iw-lobby .iw-lob__roster { grid-template-rows: 24px repeat(4, minmax(34px, 48px)); }
  ${TOUCH} .iw-lobby .iw-lob__roster :is(.iw-lob__member, .iw-lob__seat) { height: auto; }
  ${TOUCH} .iw-lob__teamhead { height: 24px; }
  ${TOUCH} .iw-lobby .iw-lob__teamassign { height: 38px; }
  ${TOUCH} .iw-lobby .iw-lob__bar { position: relative; bottom: auto; grid-column: 1 / -1; grid-row: 3; flex-wrap: nowrap; align-items: stretch; gap: 8px; padding: 0; background: none; box-shadow: none; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__you { flex: 1 1 150px; min-width: 104px; gap: 8px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-wchip { height: auto; min-height: 48px; padding: 0 8px; gap: 6px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__lchip { width: 48px; padding: 0; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__lchip .iw-lchip__av { width: 40px; height: 40px; margin: 0; }
  ${TOUCH} .iw-lobby .iw-lob__bar :is(.iw-wchip__edit, .iw-lob__lbadge, .iw-lob__llbl) { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-wchip__icon { flex: none; width: 30px; height: 26px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-wchip__text b { font-size: 12px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-wchip__text small { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__team { flex: 0 1 190px; min-width: 132px; justify-content: center; padding: 0; }
  ${TOUCH} .iw-lobby .iw-lob__team .iw-lob__barlbl { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__team .iw-seg__opt { padding-inline: 0; font-size: 11px; }
  ${TOUCH} .iw-lobby .iw-lob__emote { flex: none; width: 48px; height: auto; min-height: 48px; padding: 0; justify-content: center; }
  ${TOUCH} .iw-lobby .iw-lob__emote > span { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__emoteico { width: 30px; height: 30px; }
  ${TOUCH} .iw-lobby .iw-lob__teamconfirm { flex: 0 1 92px; min-width: 76px; padding: 0 8px; font-size: 12px; }
  ${TOUCH} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) { flex: 1.2 1 150px; min-width: 0; height: auto; min-height: 50px; padding: 4px 10px; font-size: 19px; }
  ${TOUCH} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__sub { font-size: 10px; white-space: nowrap; }
  ${TOUCH} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__icon { width: 20px; height: 20px; }
  ${TOUCH} .iw-lobby .iw-btn--ready .iw-ready__stamp { display: none; }
  ${TOUCH} .iw-lobby.is-host-teams :is(.iw-btn--ready, .iw-btn--lobstart) { flex-basis: 110px; font-size: 17px; }
}

@media (orientation: landscape) and (max-height: 500px) and (max-width: 700px) {
  ${TOUCH} .iw-screen.iw-lobby { grid-template-columns: 224px minmax(0, 1fr); --lob: 8px; }
  ${TOUCH} .iw-lobby .iw-lob__mode { font-size: 14px; }
  ${TOUCH} .iw-lobby .iw-lob__mode > i { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__modearrows { gap: 2px; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__member { gap: 4px; padding: 0 4px 0 6px; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__member > i { display: none; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__member .iw-lob__memberstate { position: static; }
  ${TOUCH} .iw-lobby .iw-lob__teamassign { width: 30px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__you { min-width: 0; flex: 1 1 96px; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__wchip .iw-wchip__text { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__bar .iw-lob__wchip { justify-content: center; }
  ${TOUCH} .iw-lobby :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__icon { display: none; }
  ${TOUCH} .iw-lobby .iw-lob__squadlock small { display: none; }
}
/* tall phones: two teams side by side and a shorter dock */
@media (max-width: 480px) {
  ${TOUCH} .iw-lobby .iw-lob__bar { gap: 10px; padding: 12px; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__teamconfirm { flex: 1 1 calc(100% - 140px); }
  ${TOUCH} .iw-lobby.is-host-teams :is(.iw-btn--ready, .iw-btn--lobstart) { flex: 1 1 130px; min-width: 0; padding-inline: 10px; font-size: 18px; }
  ${TOUCH} .iw-lobby.is-host-teams :is(.iw-btn--ready, .iw-btn--lobstart) .iw-btn__sub { font-size: 10px; }
  ${TOUCH} .iw-lobby .iw-lob__teamassign { width: 30px; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__member > i { display: none; }
  ${TOUCH} .iw-lobby.is-host-teams .iw-lob__member .iw-lob__memberstate { position: static; }
}

/* ================================================================ online hub */
#ui-root .iw-hubcard__sub { word-break: auto-phrase; text-wrap: balance; }
#ui-root .iw-online .iw-wchip__icon { flex: none; }
#ui-root .iw-online .iw-wchip__icon svg { width: 100%; height: 100%; }
#ui-root .iw-online .iw-wchip__icon.has-thumb > svg { display: none; }
#ui-root .iw-online .iw-wchip__icon .iw-wthumb { width: 100%; height: 100%; object-fit: contain; }
#ui-root .iw-hub__hero { position: absolute; pointer-events: none; }
#ui-root .iw-hub__hero canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
${TOUCH} .iw-hub__hero { display: none; }

${PC} .iw-online .iw-hub__hero { left: 56%; right: 1%; top: 9%; bottom: 13%; filter: drop-shadow(calc(var(--u) * .5) calc(var(--u) * .6) 0 rgba(10, 6, 18, .55)); animation: iw-fade .35s both; }
${PC} .iw-online .iw-hub__hero::before { content: ''; position: absolute; left: 14%; right: 14%; bottom: 2%; height: 12%; border-radius: 50%; background: radial-gradient(closest-side, rgba(10, 6, 18, .6), transparent); }
${PC} .iw-online .iw-hub__body { top: calc(var(--u) * 11.4); width: calc(var(--u) * 51); gap: calc(var(--u) * 1.6); }
${PC} .iw-online .iw-hubcard { transform: none; border-radius: var(--z-r); box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh-lg); }
${PC} .iw-online .iw-hubcard.is-focus { transform: translateX(calc(var(--u) * .7)); box-shadow: 0 0 0 var(--z-ol) var(--z-line), 0 0 0 calc(var(--z-ol) + max(3px, calc(var(--u) * .28))) #fff, var(--z-sh-lg); }
/* create: a flood of team ink with one big mark, no stripes behind the words */
${PC} .iw-online .iw-hubcard--create { grid-template-columns: calc(var(--u) * 9.5) minmax(0, 1fr) auto; height: calc(var(--u) * 14.5); padding: 0 calc(var(--u) * 2) 0 calc(var(--u) * 1.6); }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__bg { background: var(--z-dots), linear-gradient(105deg, transparent 58%, #fff3 58.2% 66%, transparent 66.2% 69%, #fff2 69.2% 72%, transparent 72.2%), var(--b); }
${PC} .iw-online .iw-hubcard--create.is-focus .iw-hubcard__bg { background: var(--z-dots), linear-gradient(105deg, transparent 58%, #fff4 58.2% 66%, transparent 66.2% 69%, #fff3 69.2% 72%, transparent 72.2%), var(--a); }
${PC} .iw-online .iw-hubcard--create.is-focus .iw-hubcard__blob :is(path, circle) { fill: var(--b); }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__blob { left: calc(var(--u) * -.3); width: calc(var(--u) * 11.4); }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__icon { width: calc(var(--u) * 7.4); height: calc(var(--u) * 7.4); }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__title { font-size: calc(var(--u) * 4.4); -webkit-text-stroke: .16em var(--z-line); paint-order: stroke fill; }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__text { gap: calc(var(--u) * .35); }
${PC} .iw-online .iw-hubcard--create .iw-hubcard__sub { font-size: calc(var(--u) * 1.15); line-height: 1.4; text-shadow: 0 0 2px #0008, 0 1px 0 #0008; }
${PC} .iw-online .iw-hubcard--join .iw-hubcard__title { font-size: calc(var(--u) * 3); }
${PC} .iw-online .iw-code { gap: calc(var(--u) * 1); margin-top: calc(var(--u) * 1); }
${PC} .iw-online .iw-code__box { height: calc(var(--u) * 6.8); border-radius: calc(var(--u) * .7); }
${PC} .iw-online .iw-code__box:not(.is-filled) { transform: none; background: #0d0916; box-shadow: inset 0 0 0 max(2px, calc(var(--u) * .18)) #6b5d8c; }
${PC} .iw-online .iw-code__box:not(.is-filled)::before { display: none; }
${PC} .iw-online .iw-code__box.is-caret:not(.is-filled) { background: #1e1830; box-shadow: inset 0 0 0 max(3px, calc(var(--u) * .28)) var(--hv); }
/* the three steps read as one line under the cards, not as three more buttons */
${PC} .iw-online .iw-hub__steps { gap: calc(var(--u) * 2.2); padding: calc(var(--u) * .7) calc(var(--u) * 1.4); border-radius: var(--z-r-s); background: rgba(18, 13, 28, .86); }
${PC} .iw-online .iw-hubstep { flex: 1 1 auto; padding: 0; rotate: 0deg; transform: none; color: #fff; background: none; box-shadow: none; }
${PC} .iw-online .iw-hubstep > i { color: var(--hv); }
${PC} .iw-online .iw-hub__chips { width: calc(var(--u) * 37); }
${PC} .iw-online .iw-hub__chips .iw-wchip { rotate: 0deg; background: var(--z-ink); }
${PC} .iw-online .iw-hub__chips .iw-wchip { gap: calc(var(--u) * .7); padding: 0 calc(var(--u) * .9); }
${PC} .iw-online .iw-hub__chips .iw-wchip__icon { width: calc(var(--u) * 4.4); height: calc(var(--u) * 3.6); }
${PC} .iw-online .iw-hub__chips .iw-wchip__text { flex: 1; min-width: 0; }
${PC} .iw-online .iw-hub__chips .iw-wchip__text b { max-width: 100%; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; font-size: calc(var(--u) * 1.08); line-height: 1.15; }

@media (prefers-reduced-motion: reduce) {
  #ui-root .iw-lobby *, #ui-root .iw-online .iw-hub__hero { animation: none !important; }
}
`;

export function adaptMultiplayerDesign(rel, code, replaceOnce) {
  if (rel === 'patches/splatoon3/ui.css') {
    if (code.includes(MARKER)) throw new Error('multiplayer design: CSS applied twice');
    return code + '\n' + MARKER + CSS;
  }
  if (rel !== 'src/ui/menus.js') return code;
  if (code.includes('zevantOnlineHero')) throw new Error('multiplayer design: menus applied twice');
  code = "import { showHomeHero as zevantOnlineHero, kitWeaponThumb as zevantOnlineThumb } from '../../patches/local-quality/menu-weapon-art.mjs';\n" + code;
  const patch = (from, to, label) => { code = replaceOnce(code, from, to, 'multiplayer design: ' + label); };

  // ---- team sheet: seats per side, headings, free seats
  patch('const sig = JSON.stringify([bossMode(), isHost(), !!lob.teamsConfirmed, players()',
    'const sig = JSON.stringify([bossMode(), isHost(), !!lob.teamsConfirmed, lob.bots !== false, players()', 'free seats follow the bot switch');
  patch("role: 'listitem', data: { team: bossMode() ? 0 : teamOf(p) } },",
    "role: 'listitem', data: { team: bossMode() ? 0 : teamOf(p), ...(p.host ? { host: '1' } : {}), ...(p.ready ? { ready: '1' } : {}) } },", 'row state');
  patch("h('i', { html: p.host ? GLYPHS.crown : p.ready ? GLYPHS.check : GLYPHS.clock })));",
    "h('i', { html: p.ready ? GLYPHS.check : p.host ? GLYPHS.crown : GLYPHS.clock })));", 'a ready host shows the tick');
  patch("        return row;\n      }));\n      if (focusedTeamAction) {",
    `        return row;
      }));
      const sides = bossMode() ? 1 : 2, seats = 8 / sides, taken = [0, 0];
      const place = (el, side, i) => {
        for (const [k, v] of [['--t', side], ['--i', i], ['--k', i >> 2], ['--j', i & 3]]) el.style.setProperty(k, v);
      };
      for (const row of [...touchRoster.children]) { const side = Number(row.dataset.team); place(row, side, taken[side]++); }
      for (let side = 0; side < sides; side++) {
        const head = h('div', { class: 'iw-lob__teamhead', role: 'presentation', data: { team: side } }, h('i', { html: SQUID }), h('b', null, tu(sides > 1 ? TEAM_LABEL[side] : 'SQUAD')), h('em', null, String(taken[side]), h('small', null, '/' + seats)));
        head.style.setProperty('--t', side);
        touchRoster.appendChild(head);
        for (let i = taken[side]; i < seats; i++) {
          const seat = h('div', { class: 'iw-lob__seat', role: 'presentation', data: { team: side } }, h('i', { html: lob.bots !== false ? GLYPHS.bot : GLYPHS.plus }), h('span', null, tu(lob.bots !== false ? 'BOT' : 'OPEN')));
          place(seat, side, i);
          touchRoster.appendChild(seat);
        }
      }
      if (focusedTeamAction) {`, 'two-team sheet');
  // ---- the phase drives which button is lit
  patch("      el.classList.toggle('is-host-teams', host && !bossMode());",
    "      el.classList.toggle('is-host-teams', host && !bossMode());\n      el.classList.toggle('is-teams-open', host && !bossMode() && typeof net?.confirmTeams === 'function' && !lob.teamsConfirmed);", 'confirm phase');
  // ---- a guest in Turf read "everyone vs the boss" on the locked team row
  patch("      teamRow.classList.toggle('is-locked', bossMode() || !host);",
    "      teamRow.classList.toggle('is-locked', bossMode() || !host);\n      squadLock.children[1].textContent = tu(bossMode() ? 'SQUAD' : TEAM_LABEL[teamOf(me)]);\n      squadLock.children[2].textContent = tu(bossMode() ? 'everyone vs the boss' : 'The host picks the teams');", 'locked team text');
  // ---- online hub: your squidkid and your weapon
  patch("    const promptsIdle = this._prompts([['Enter', 'A', 'Select'], ['Esc', 'B', 'Back']]);\n    const promptsEntry",
    "    zevantOnlineThumb(wChip.children[0], W.id || lo.weapon);\n    const promptsIdle = this._prompts([['Enter', 'A', 'Select'], ['Esc', 'B', 'Back']]);\n    const promptsEntry", 'hub weapon picture');
  patch("      body, me, promptsIdle, promptsEntry, promptsBusy);",
    "      body, me, promptsIdle, promptsEntry, promptsBusy);\n    zevantOnlineHero(this, el, W.id || lo.weapon, { cls: 'iw-hub__hero', before: '.iw-head', touch: false });", 'hub squidkid');
  return code;
}
