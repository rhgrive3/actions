// ZEVANT menu design refresh (2026-12-21). Build-time only.
// 1. Appends the "ink print" menu layer to patches/splatoon3/ui.css, the last menu stylesheet in
//    the cascade. Its rules are scoped under #ui-root so they outrank earlier class chains
//    without !important. Layout, focus order and input handling are unchanged.
// 2. Weapon screen: hydrates grid tiles with per-weapon model renders and shows the player's
//    squidkid holding the weapon under focus. Home: the same squidkid with the equipped weapon,
//    and the equipped weapon's render on the current-weapon card (runtime: menu-weapon-art.mjs).
const MARKER = '/* ZEVANT menu refresh */';
const DESIGN_CSS = String.raw`/* ZEVANT menu refresh — "ink print" layer.
   Last in the cascade (appended to patches/splatoon3/ui.css). Every rule is scoped under #ui-root
   so one ID outranks the class chains of earlier layers without !important.
   Material: opaque squid-ink stickers, black print outline, hard offset shadow. No glass, no blur.
   Focus: the focused control is flooded with the player's team ink (--a) — the one loud gesture. */

@font-face {
  font-family: 'IW JP Round';
  src: url('../local-quality/fonts/iw-jp-round.woff2') format('woff2');
  font-weight: 400 900; font-style: normal; font-display: swap;
  unicode-range: U+3000-301F,U+3030-3035,U+303B-303D,U+3041-3096,U+309B-30FE,U+4E00-4E01,U+4E07,U+4E0A-4E0B,U+4E0D-4E0E,U+4E18,U+4E21,U+4E26,U+4E2D,U+4E45,U+4E57,U+4E59,U+4E71,U+4E7E,U+4E86,U+4E88,U+4E8C,U+4E92,U+4EA4,U+4EAD,U+4EBA,U+4ECA,U+4ED5-4ED6,U+4ED8,U+4EE3,U+4EE5,U+4EF2,U+4EF6,U+4EFB,U+4F11,U+4F1D,U+4F38,U+4F4D-4F4F,U+4F53,U+4F5C,U+4F75,U+4F7F,U+4FDD,U+4FE1,U+4FEE,U+5009,U+500B,U+500D,U+5012,U+5024,U+505C,U+5074,U+5098-5099,U+50BE,U+50CF,U+512A,U+5143,U+5145-5146,U+5148-5149,U+5165,U+5168,U+516C,U+5171,U+5178,U+5185-5186,U+518D,U+51A5,U+51E6,U+51FA,U+5206-5207,U+521D,U+5225,U+5229,U+5236,U+524A,U+524D,U+5263,U+5272,U+529B,U+52A0,U+52A3,U+52A9,U+52B9,U+52D5,U+52DD,U+52E2,U+5316,U+533A,U+5341,U+534A,U+5354,U+5358,U+539F,U+53C2,U+53CD-53CE,U+53D6-53D7,U+53E4,U+53E9,U+53EF-53F0,U+53F3,U+53F7,U+5404,U+5408,U+540C-540D,U+5411,U+5426,U+542B,U+5438,U+5468,U+5473,U+547D,U+54E1,U+55B6,U+5668,U+56DE,U+56E3,U+56F2-56F3,U+56FA,U+5727-5728,U+5730,U+5742,U+5747,U+578B,U+57E0,U+57FA,U+5831,U+5834,U+5857,U+587E,U+5883,U+5897,U+58C1,U+58CA,U+58F0,U+5909,U+5915-5916,U+591A,U+5927,U+592A,U+592E,U+5931,U+5947-5948,U+5965,U+5973,U+597D,U+59A8,U+59CB,U+59FF,U+5B57-5B58,U+5B66,U+5B88-5B89,U+5B8C,U+5B9A,U+5B9F,U+5BB3,U+5BB6,U+5BFE,U+5C01-5C02,U+5C04,U+5C0F,U+5C11,U+5C4A-5C4B,U+5C5E,U+5C64,U+5C71,U+5CE1,U+5DE5-5DE6,U+5DE8,U+5DEE,U+5DFB,U+5E02,U+5E2F,U+5E38,U+5E3D,U+5E73-5E74,U+5E83,U+5E8A,U+5E8F,U+5E95,U+5EA6-5EA7,U+5EAB,U+5EF6,U+5F0F,U+5F15,U+5F31,U+5F35,U+5F37,U+5F3E,U+5F53,U+5F57,U+5F62,U+5F69,U+5F70-5F71,U+5F79,U+5F84-5F85,U+5F8C,U+5F93,U+5F97,U+5FA9,U+5FAE,U+5FB4,U+5FC5,U+5FDC,U+6012,U+6027,U+60C5,U+60D1,U+60F3,U+610F,U+611F,U+614B,U+6163,U+6210,U+6226,U+623B,U+6240,U+624B,U+6253,U+6280,U+6291,U+6295,U+6298,U+629E,U+62BC,U+62C5,U+62D2,U+62E1,U+62F3,U+62FE,U+6301,U+6307,U+6311,U+6319,U+632F,U+634C,U+63A2,U+63A5,U+63A8,U+63CF,U+63DA-63DB,U+63F4,U+63FA,U+643A,U+6483,U+64CD,U+6539,U+653B,U+653E,U+6557,U+6559,U+6563,U+6570,U+6574-6575,U+6587,U+6589,U+65AC-65AD,U+65B0,U+65B9,U+65BD,U+65CB,U+65E5,U+65E7,U+65E9,U+6607,U+660E,U+6620,U+663C,U+6642,U+66AB,U+66F2,U+66F4,U+66F8,U+66FF-6700,U+6709,U+671F,U+672A-672C,U+6761,U+6765,U+677F,U+679C,U+67A0,U+67B6,U+6821,U+683C,U+685F,U+691C,U+697D,U+69CB,U+69D8,U+6A19,U+6A29-6A2A,U+6A4B,U+6A5F,U+6B21,U+6B62-6B63,U+6B66,U+6B69,U+6B8B,U+6BB5,U+6BBB,U+6BD4,U+6C17,U+6C34,U+6C42,U+6C60,U+6C7A,U+6C88,U+6CAB,U+6CBB,U+6CC1,U+6CC9,U+6CD5,U+6CE2,U+6CE8,U+6CF3,U+6D3B,U+6D41,U+6D6E,U+6D77,U+6D88,U+6DF1,U+6E08,U+6E13,U+6E1B,U+6E29,U+6E2C,U+6E2F,U+6E80,U+6E90,U+6E96,U+6E9C-6E9D,U+6EC5,U+6F14,U+6F6E,U+6FC3,U+706F,U+70AD,U+70B9,U+70C8,U+7121,U+714C,U+7167,U+71B1,U+71C8,U+7206,U+722A,U+7248,U+7269,U+7279,U+727D,U+72B6,U+72D9,U+7372,U+7387,U+73FE,U+7403,U+7406,U+74B0,U+751F,U+7528,U+7531-7532,U+753B,U+754C,U+756A,U+7570,U+767A-767B,U+7684,U+76DB,U+76E4,U+76EE,U+76F4,U+76F8,U+771F,U+7740,U+77E2,U+77E5,U+77ED,U+7832,U+7834,U+786C,U+78BA,U+793A,U+7981,U+79D2,U+79F0,U+79FB,U+7A0B,U+7A2E,U+7A4D,U+7A7A,U+7A81,U+7A93,U+7ACB,U+7ADC,U+7AEF,U+7AF9,U+7B2C,U+7B46,U+7B49,U+7B52,U+7B54,U+7B94,U+7BA1,U+7BC4,U+7CBE,U+7CFB,U+7D04,U+7D30,U+7D42,U+7D4C,U+7D50,U+7D66,U+7D71,U+7D99-7D9A,U+7DAD,U+7DB2,U+7DBA,U+7DCF,U+7DDA,U+7DE8,U+7DF4,U+7E26,U+7E2E,U+7E3E,U+7E5A,U+7F6E,U+7F8E,U+7FD2,U+8000,U+8005,U+8010,U+805E,U+808C,U+80FD,U+8155,U+8179,U+81EA,U+81F4,U+8239,U+8272,U+8276,U+82F1,U+8377,U+843D,U+8457,U+84BC,U+853D,U+884C,U+8853,U+885B,U+885D,U+8861,U+8868,U+88AB,U+88C5,U+88CF,U+88DC,U+8972,U+8981,U+898B,U+8996,U+899A,U+89A7,U+89AA,U+89D2,U+89E3,U+89E6,U+8A00,U+8A08,U+8A18,U+8A2D,U+8A31,U+8A3A,U+8A3C,U+8A66,U+8A73,U+8A8D,U+8A9E,U+8AAC-8AAD,U+8AB0,U+8ABF,U+8C37,U+8C61,U+8CA0,U+8CAB,U+8CBB-8CBC,U+8CDE,U+8CEA,U+8D70,U+8D77,U+8D85,U+8D8A,U+8DB3,U+8DDD,U+8DE1,U+8DEF,U+8DF3,U+8E0F,U+8E44,U+8E8D,U+8EAB,U+8EE2,U+8EFD,U+8F03,U+8FBC,U+8FD1,U+8FD4,U+8FF7,U+8FFD,U+9000-9001,U+9003,U+9006,U+900F,U+901A,U+901F-9020,U+9023,U+9032,U+9045,U+904A-904B,U+904E,U+9053-9054,U+9060,U+9069,U+906E,U+9078,U+907A,U+907F,U+90E8,U+914D,U+91CD-91CF,U+91D1,U+9244,U+9271,U+9283,U+9332,U+9375,U+9577,U+9589,U+958B,U+9593,U+95D8,U+9632,U+963B,U+964D,U+9650,U+9663-9664,U+9670,U+9678,U+967D,U+968E,U+9694,U+9699,U+969B-969C,U+96A0,U+96A3,U+96BB,U+96C6,U+96E2-96E3,U+96E8,U+96F2,U+96FB,U+9752,U+9759,U+975E,U+9762,U+97F3,U+97FF,U+9806,U+982D,U+98A8,U+98DB,U+9928,U+9AA8,U+9AD8,U+9AEA,U+9E97,U+9EC4,U+FF01-FF5E;
}

#ui-root .iw-ui {
  --z-ink: #1b1526;        /* squid ink: panel fill */
  --z-well: #2a2238;       /* recessed well / idle tile */
  --z-well2: #352c46;      /* raised row on a well */
  --z-line: #000;          /* print outline + hard shadow */
  --z-chalk: #fff;
  --z-mute: #c3bad6;       /* secondary text on ink */
  --z-ol: max(2px, calc(var(--u) * .2));
  --z-sh: calc(var(--u) * .34) calc(var(--u) * .42) 0 var(--z-line);
  --z-sh-lg: calc(var(--u) * .5) calc(var(--u) * .62) 0 var(--z-line);
  --z-r: calc(var(--u) * 1.1);    /* panels */
  --z-r-s: calc(var(--u) * .75);  /* tiles, rows, buttons */
  --z-dots: radial-gradient(rgba(255, 255, 255, .075) 1.2px, transparent 1.6px) 0 0 / 7px 7px;
  --z-body: 'Rubik', 'IW JP Round', 'IW JP Body', sans-serif;
  --z-disp: 'Titan One', 'IW JP Display', sans-serif;
  font-family: var(--z-body);
  /* the display faces ship one weight; synthetic bold smears them at small sizes */
  font-synthesis-weight: none;
}

/* ---------------------------------------------------------------- material: panels */
#ui-root .iw-ui .iw-panel {
  background: var(--z-ink);
  border-radius: var(--z-r);
  box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh-lg);
  -webkit-backdrop-filter: none; backdrop-filter: none;
}
#ui-root .iw-ui .iw-panel::before {
  background: var(--z-dots);
  -webkit-mask-image: linear-gradient(150deg, #000 0%, transparent 42%); mask-image: linear-gradient(150deg, #000 0%, transparent 42%);
}

/* ---------------------------------------------------------------- buttons */
#ui-root .iw-ui .iw-btn {
  --bg: var(--z-ink);
  border-radius: var(--z-r-s);
  box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh);
}
#ui-root .iw-ui .iw-btn.is-focus { color: var(--fill-ink); }
/* primary actions (Done, Ready, Retry …) stay painted with the player's ink, as before the layer */
#ui-root .iw-ui .iw-btn--primary { --bg: var(--a); --fill: var(--a); --fill-ink: var(--a-ink); color: var(--a-ink); }
#ui-root .iw-ui .iw-results .iw-btn--primary { --bg: var(--ta); --fill: var(--ta); --fill-ink: var(--ta-ink); color: var(--ta-ink); }
#ui-root .iw-ui .iw-btn--primary::before { opacity: .12; }
#ui-root .iw-ui .iw-btn.is-focus {
  box-shadow: 0 0 0 var(--z-ol) var(--z-line), 0 0 0 calc(var(--z-ol) + max(2px, calc(var(--u) * .2))) #fff, var(--z-sh-lg);
}
#ui-root .iw-ui .iw-btn__sub { font-family: var(--z-body); font-weight: 700; letter-spacing: .02em; }

/* the springing focus ring: crisp print outline instead of a pulsing glow */
#ui-root .iw-ui .iw-cursor__ring {
  border: max(2px, calc(var(--u) * .2)) solid #fff;
  box-shadow: 0 0 0 max(2px, calc(var(--u) * .2)) var(--z-line);
  animation: none;
}
#ui-root .iw-ui .iw-cursor__glow { display: none; }

/* ---------------------------------------------------------------- header */
#ui-root .iw-ui .iw-head__title .iw-display {
  color: #fff;
  text-shadow: 0 0 0 #000, calc(var(--u) * .12) 0 0 #000, calc(var(--u) * -.12) 0 0 #000, 0 calc(var(--u) * .12) 0 #000, 0 calc(var(--u) * -.12) 0 #000,
               calc(var(--u) * .3) calc(var(--u) * .38) 0 #000;
}
#ui-root .iw-ui .iw-head__sub {
  font-family: var(--z-body); font-weight: 700; color: var(--z-chalk);
  display: inline-block; width: max-content; max-width: 100%;
  padding: .3em .7em; margin-top: .55em; border-radius: .35em;
  background: var(--z-line); text-shadow: none; rotate: -1.2deg;
}
#ui-root .iw-ui .iw-backbtn { box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh); background: var(--z-ink); }

/* ---------------------------------------------------------------- prompts + keys */
#ui-root .iw-ui .iw-prompts {
  background: var(--z-line); -webkit-backdrop-filter: none; backdrop-filter: none;
  border-radius: var(--z-r-s); box-shadow: none;
  font-family: var(--z-body);
}
#ui-root .iw-ui .iw-key { font-family: 'Rubik', sans-serif; }

/* ---------------------------------------------------------------- small type: chips, section labels */
#ui-root .iw-ui .iw-chip { background: var(--z-well); font-family: var(--z-body); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .06); }
#ui-root .iw-ui .iw-seclabel {
  font-family: var(--z-body); letter-spacing: .04em; text-shadow: none;
}
#ui-root .iw-ui .iw-seclabel__count { background: var(--z-line); opacity: 1; font-family: 'Rubik', sans-serif; letter-spacing: .04em; }

/* ================================================================ HOME */
#ui-root .iw-main .iw-scrim-left {
  background:
    linear-gradient(90deg, rgba(13, 9, 20, .82) 0%, rgba(13, 9, 20, .55) 40%, rgba(13, 9, 20, .1) 62%, rgba(13, 9, 20, .35) 100%),
    linear-gradient(0deg, rgba(13, 9, 20, .6), rgba(13, 9, 20, 0) 30%);
}
#ui-root .iw-main .iw-btn--menu { --bg: var(--z-ink); }
#ui-root .iw-main .iw-btn--menu .iw-btn__label { font-family: var(--z-disp); }

/* Desktop home: one left-aligned column anchored to the lower left. Battle is the widest row;
   every tile is a black sticker until focus paints it with team ink. */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu {
  top: auto; bottom: calc(var(--u) * 8.4 + var(--sab)); left: calc(var(--u) * 3.4 + var(--sal)); transform: none;
  width: calc(var(--u) * 46); gap: calc(var(--u) * 1.05);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="play"] {
  grid-column: 1 / 13; grid-row: 1; min-height: calc(var(--u) * 11.5);
  flex-direction: row-reverse; align-items: center; justify-content: space-between;
  padding: calc(var(--u) * 1.4) calc(var(--u) * 2.6) calc(var(--u) * 1.4) calc(var(--u) * 2.4); font-size: calc(var(--u) * 5.2);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="play"] .iw-btn__icon { width: 1.05em; height: 1.05em; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="play"] .iw-btn__sub { font-size: max(13px, calc(var(--u) * 1.25)); margin-top: .5em; opacity: .9; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="online"] { grid-column: 1 / 7; grid-row: 2; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="loadout"] { grid-column: 7 / 13; grid-row: 2; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > :is([data-id="online"], [data-id="loadout"]) {
  min-height: calc(var(--u) * 5.8); padding: calc(var(--u) * .8) calc(var(--u) * 1.4); font-size: calc(var(--u) * 2.1);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="online"] { padding-bottom: calc(var(--u) * .8); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="online"] .iw-btn__live { position: absolute; top: calc(var(--u) * .55); right: calc(var(--u) * .6); bottom: auto; translate: none; margin: 0; padding: calc(var(--u) * .3); gap: 0; font-size: 0; background: var(--z-line); box-shadow: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > [data-id="online"] .iw-btn__live i { width: max(8px, calc(var(--u) * .7)); height: max(8px, calc(var(--u) * .7)); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > :is([data-id="locker"], [data-id="settings"], [data-id="howto"], [data-id="credits"]) {
  grid-row: 3; min-height: calc(var(--u) * 6.6); flex-direction: column; justify-content: center; align-items: center;
  gap: calc(var(--u) * .5); padding: calc(var(--u) * .7) calc(var(--u) * .4); font-size: calc(var(--u) * 1.4);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-main__menu > :is([data-id="locker"], [data-id="settings"], [data-id="howto"], [data-id="credits"]) .iw-btn__icon { width: 1.7em; height: 1.7em; }
#ui-root .iw-ui .iw-main .iw-main__menu > .iw-btn.is-focus { transform: rotate(-1.2deg) translate(calc(var(--u) * .25), calc(var(--u) * -.25)) scale(1.02); }
#ui-root .iw-ui .iw-main .iw-main__menu > .iw-btn:not(.is-focus) { transform: none; }

#ui-root .iw-main .iw-main__menu > [data-id="play"] { --bg: var(--z-ink); --fill: var(--a); --fill-ink: var(--a-ink); color: #fff; }
#ui-root .iw-main .iw-main__menu > [data-id="play"]:not(.is-focus) .iw-btn__label { color: var(--a-light, var(--a)); }
/* Battle: printed ink. Halftone and a darker splat sit over the fill, under the label. */
#ui-root .iw-main .iw-main__menu > [data-id="play"] .iw-btn__blob { z-index: -3; }
#ui-root .iw-main .iw-main__menu > [data-id="play"]::before {
  content: ''; position: absolute; inset: 0; z-index: -2; border-radius: inherit; opacity: .2; animation: none;
  background: radial-gradient(circle, #000 0 32%, transparent 36%) 0 0 / calc(var(--u) * .9) calc(var(--u) * .9);
  -webkit-mask-image: linear-gradient(105deg, transparent 38%, #000 100%); mask-image: linear-gradient(105deg, transparent 38%, #000 100%);
}
#ui-root .iw-main .iw-main__menu > [data-id="play"]::after {
  content: ''; position: absolute; z-index: -1; right: calc(var(--u) * -3.2); top: 50%; width: calc(var(--u) * 19); aspect-ratio: 1;
  translate: 0 -50%; rotate: 24deg; background: var(--a); opacity: .3;
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Cpath d='M91.6 50.0 L91.9 52.7 L91.6 55.5 L92.7 58.5 L95.7 62.2 L94.7 65.2 L88.7 66.0 L84.0 66.8 L81.3 68.1 L79.2 69.5 L77.7 71.2 L76.7 73.4 L76.0 76.0 L75.1 78.6 L73.5 80.7 L71.5 82.2 L69.9 84.5 L68.9 88.3 L66.5 89.9 L63.1 88.7 L60.5 89.0 L58.1 90.9 L55.5 92.1 L52.7 91.8 L50.0 90.3 L47.5 88.3 L45.2 86.5 L43.0 85.3 L40.6 85.0 L37.5 86.9 L33.2 90.7 L30.4 89.8 L30.2 84.4 L29.2 81.1 L26.8 80.2 L24.0 79.7 L21.6 78.4 L20.0 76.3 L19.1 73.7 L18.4 71.1 L17.2 68.9 L15.3 67.1 L12.5 65.6 L8.3 64.2 L4.5 62.2 L5.9 58.8 L10.6 55.2 L14.0 52.4 L15.6 50.0 L16.1 47.8 L15.7 45.5 L15.1 43.1 L14.8 40.6 L14.7 38.0 L14.4 35.3 L12.2 31.4 L8.5 26.0 L9.2 22.7 L14.5 22.8 L19.0 22.9 L22.2 22.2 L25.0 21.5 L27.3 20.4 L29.1 18.7 L30.7 16.5 L32.6 14.6 L34.9 13.7 L37.7 13.9 L40.4 14.3 L42.5 12.4 L44.6 9.1 L47.3 9.6 L50.0 12.1 L52.5 12.1 L55.1 11.2 L57.8 10.7 L60.5 11.0 L63.0 11.6 L65.6 12.4 L68.0 13.4 L70.2 15.0 L72.0 17.1 L73.8 19.0 L77.0 19.2 L80.3 19.7 L80.7 23.1 L80.5 26.6 L81.7 28.8 L83.1 30.9 L83.5 33.5 L83.2 36.2 L83.0 38.8 L83.5 41.0 L85.2 43.0 L87.7 45.0 L90.1 47.4Z M97.5 73.1 A3.2 3.2 0 1 0 91.1 73.1 A3.2 3.2 0 1 0 97.5 73.1Z M63.8 96.6 A2.4 2.4 0 1 0 59.0 96.6 A2.4 2.4 0 1 0 63.8 96.6Z M23.2 92.6 A3.0 3.0 0 1 0 17.2 92.6 A3.0 3.0 0 1 0 23.2 92.6Z M5.1 52.9 A2.0 2.0 0 1 0 1.1 52.9 A2.0 2.0 0 1 0 5.1 52.9Z M56.0 0.1 A2.6 2.6 0 1 0 50.8 0.1 A2.6 2.6 0 1 0 56.0 0.1Z M91.2 23.1 A2.1 2.1 0 1 0 87.0 23.1 A2.1 2.1 0 1 0 91.2 23.1Z'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Cpath d='M91.6 50.0 L91.9 52.7 L91.6 55.5 L92.7 58.5 L95.7 62.2 L94.7 65.2 L88.7 66.0 L84.0 66.8 L81.3 68.1 L79.2 69.5 L77.7 71.2 L76.7 73.4 L76.0 76.0 L75.1 78.6 L73.5 80.7 L71.5 82.2 L69.9 84.5 L68.9 88.3 L66.5 89.9 L63.1 88.7 L60.5 89.0 L58.1 90.9 L55.5 92.1 L52.7 91.8 L50.0 90.3 L47.5 88.3 L45.2 86.5 L43.0 85.3 L40.6 85.0 L37.5 86.9 L33.2 90.7 L30.4 89.8 L30.2 84.4 L29.2 81.1 L26.8 80.2 L24.0 79.7 L21.6 78.4 L20.0 76.3 L19.1 73.7 L18.4 71.1 L17.2 68.9 L15.3 67.1 L12.5 65.6 L8.3 64.2 L4.5 62.2 L5.9 58.8 L10.6 55.2 L14.0 52.4 L15.6 50.0 L16.1 47.8 L15.7 45.5 L15.1 43.1 L14.8 40.6 L14.7 38.0 L14.4 35.3 L12.2 31.4 L8.5 26.0 L9.2 22.7 L14.5 22.8 L19.0 22.9 L22.2 22.2 L25.0 21.5 L27.3 20.4 L29.1 18.7 L30.7 16.5 L32.6 14.6 L34.9 13.7 L37.7 13.9 L40.4 14.3 L42.5 12.4 L44.6 9.1 L47.3 9.6 L50.0 12.1 L52.5 12.1 L55.1 11.2 L57.8 10.7 L60.5 11.0 L63.0 11.6 L65.6 12.4 L68.0 13.4 L70.2 15.0 L72.0 17.1 L73.8 19.0 L77.0 19.2 L80.3 19.7 L80.7 23.1 L80.5 26.6 L81.7 28.8 L83.1 30.9 L83.5 33.5 L83.2 36.2 L83.0 38.8 L83.5 41.0 L85.2 43.0 L87.7 45.0 L90.1 47.4Z M97.5 73.1 A3.2 3.2 0 1 0 91.1 73.1 A3.2 3.2 0 1 0 97.5 73.1Z M63.8 96.6 A2.4 2.4 0 1 0 59.0 96.6 A2.4 2.4 0 1 0 63.8 96.6Z M23.2 92.6 A3.0 3.0 0 1 0 17.2 92.6 A3.0 3.0 0 1 0 23.2 92.6Z M5.1 52.9 A2.0 2.0 0 1 0 1.1 52.9 A2.0 2.0 0 1 0 5.1 52.9Z M56.0 0.1 A2.6 2.6 0 1 0 50.8 0.1 A2.6 2.6 0 1 0 56.0 0.1Z M91.2 23.1 A2.1 2.1 0 1 0 87.0 23.1 A2.1 2.1 0 1 0 91.2 23.1Z'/%3E%3C/svg%3E") center / contain no-repeat;
}
#ui-root .iw-main .iw-main__menu > [data-id="play"].is-focus::after { background: var(--a-dark, #000); opacity: .62; }
#ui-root .iw-main .iw-main__menu > [data-id="online"] { --bg: var(--z-ink); --fill: var(--a); --fill-ink: var(--a-ink); color: #fff; }
#ui-root .iw-main .iw-main__menu > [data-id="online"]::before { display: none; }
/* painted when focused: the label and icon switch to the readable ink for that team colour */
#ui-root .iw-main .iw-main__menu > :is([data-id="play"], [data-id="online"]).is-focus { color: var(--a-ink); }
#ui-root .iw-main .iw-main__menu > :is([data-id="play"], [data-id="online"]).is-focus .iw-btn__sub { color: var(--a-ink); opacity: .8; }

/* profile plate */
#ui-root .iw-main .iw-profile__name { font-family: var(--z-disp); }
#ui-root .iw-main .iw-profile__stats > div { background: var(--z-well); box-shadow: none; }
#ui-root .iw-main .iw-profile__stats span,
#ui-root .iw-main .iw-profile__xpnum,
#ui-root .iw-main .iw-kitcard__label,
#ui-root .iw-main .iw-kitcard__kind { font-family: var(--z-body); }

/* the equipped weapon's own render on the kit card */
#ui-root .iw-kitcard__icon { position: relative; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main .iw-kitcard__icon { width: calc(var(--u) * 8.4); height: calc(var(--u) * 5.6); }
#ui-root .iw-kitcard__icon .iw-wthumb { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; filter: drop-shadow(0 calc(var(--u) * .2) 0 rgba(0, 0, 0, .55)); }
#ui-root .iw-kitcard__icon.has-thumb > svg { visibility: hidden; }
/* the player's squidkid stands in the plaza, between the menu and the side cards */
#ui-root .iw-main__hero { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-main__hero {
  display: block; position: absolute; pointer-events: none; left: 50.5%; bottom: calc(var(--u) * 3.2 + var(--sab));
  width: min(76vh, calc(var(--u) * 43)); aspect-ratio: 1; margin-left: calc(var(--u) * -10.3);
}
#ui-root .iw-main__hero::before {
  content: ''; position: absolute; left: 24%; right: 24%; bottom: 3%; height: 9%; border-radius: 50%;
  background: radial-gradient(closest-side, rgba(0, 0, 0, .6), transparent);
}
#ui-root .iw-main__herocv { position: absolute; left: 50%; bottom: -18%; width: 161%; height: 161%; margin-left: -80.5%; max-width: none; animation: z-hero-in .32s cubic-bezier(.2, .9, .3, 1.2) both; }
@media (prefers-reduced-motion: reduce) { #ui-root .iw-main__herocv { animation: none; } }

/* ================================================================ WEAPONS */
/* desktop: a wider five-column grid | detail panel; the squidkid stands at the right */
#ui-root .iw-loadout .iw-wcard {
  background: var(--z-ink);
  border-radius: var(--z-r-s);
  box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh);
  transform: none;
}
#ui-root .iw-loadout .s3-wgrid .iw-wcard { min-height: calc(var(--u) * 9.6); padding: calc(var(--u) * .5) calc(var(--u) * .35) calc(var(--u) * .55); gap: calc(var(--u) * .25); }
#ui-root .iw-loadout .s3-wgrid .iw-wcard__icon { height: calc(var(--u) * 5.4); width: 100%; translate: none; }
#ui-root .iw-loadout .s3-wgrid .iw-wcard__icon svg { height: calc(var(--u) * 4.2); }
#ui-root .iw-loadout .iw-wcard__new,
#ui-root .iw-loadout .iw-wcard__blob,
#ui-root .iw-loadout .iw-wcard__glare,
#ui-root .iw-loadout .iw-wcard__ink,
#ui-root .iw-loadout .s3-wgrid .s3-wkit { display: none; }
#ui-root .iw-loadout .s3-wgrid .iw-wcard__name {
  font: 700 max(12px, calc(var(--u) * .98)) / 1.22 var(--z-body); -webkit-text-stroke: 0; color: var(--z-chalk);
  min-height: 2.44em; letter-spacing: 0;
}
#ui-root .iw-loadout .iw-wcard.is-hover:not(.is-focus) { background: var(--z-well); }
/* focus: a white card, so the weapon's own team-ink parts stay readable */
#ui-root .iw-loadout .iw-wcard.is-focus {
  background: #fff; transform: translateY(calc(var(--u) * -.25));
  box-shadow: 0 0 0 var(--z-ol) var(--z-line), var(--z-sh-lg);
}
#ui-root .iw-loadout .iw-wcard.is-focus .iw-wcard__name { color: var(--z-line); }
#ui-root .iw-loadout .iw-wcard.is-focus .iw-wcard__icon { transform: none; }
#ui-root .iw-loadout .iw-wcard.is-focus .iw-wcard__icon > svg { color: var(--z-ink); }
/* equipped: a team-ink check tab in the corner and an ink underline */
#ui-root .iw-loadout .iw-wcard__eq {
  top: calc(var(--u) * .35); right: calc(var(--u) * .35); width: calc(var(--u) * 1.9); height: calc(var(--u) * 1.9);
  background: var(--a); color: var(--a-ink); box-shadow: 0 0 0 max(2px, calc(var(--u) * .16)) var(--z-line);
}
#ui-root .iw-loadout .iw-wcard.is-equipped::after {
  content: ''; position: absolute; left: 14%; right: 14%; bottom: calc(var(--u) * .3); height: calc(var(--u) * .3);
  border-radius: 999px; background: var(--a);
}
#ui-root .iw-loadout .iw-wd__blurb { font-family: var(--z-body); }
#ui-root .iw-loadout .iw-wd__name { font-family: var(--z-disp); }
#ui-root .iw-loadout .iw-wd__kind { font-family: var(--z-body); letter-spacing: .04em; }
/* class filter tabs: black stickers; the active class is painted */
#ui-root .iw-loadout .s3-wfilter__tab { background: var(--z-ink); box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .14)) var(--z-line); font-family: var(--z-body); letter-spacing: .02em; }
#ui-root .iw-loadout .s3-wfilter__tab.is-sel { background: var(--a); color: var(--a-ink); box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .14)) var(--z-line), 0 calc(var(--u) * .25) 0 var(--z-line); }
#ui-root .iw-loadout .s3-wfilter__tab small { background: rgba(0, 0, 0, .28); }

/* per-weapon model renders replace the class glyph once they arrive */
#ui-root .iw-wcard__icon { position: relative; }
#ui-root .iw-wcard__icon .iw-wthumb {
  position: absolute; left: 50%; top: 50%; width: auto; height: 136%; max-width: 100%; aspect-ratio: 3 / 2; translate: -50% -50%;
  object-fit: contain; pointer-events: none; opacity: 0; transition: opacity .18s;
  filter: drop-shadow(0 calc(var(--u) * .2) 0 rgba(0, 0, 0, .55));
}
#ui-root .iw-wcard__icon.has-thumb .iw-wthumb { opacity: 1; }
#ui-root .iw-wcard__icon.has-thumb > svg { visibility: hidden; }

/* gauges: thick painted bars on a dark well, three per weapon, no figures */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd .iw-stat { grid-template-columns: calc(var(--u) * 8.4) minmax(0, 1fr); }
#ui-root .iw-loadout .iw-stat[hidden], #ui-root .iw-ldr .iw-stat[hidden] { display: none; }
#ui-root .iw-loadout .iw-stat__num, #ui-root .iw-loadout .iw-stat__delta, #ui-root .iw-loadout .iw-wd__cmp,
#ui-root .iw-loadout .iw-stat__ghost, #ui-root .iw-loadout .iw-stat__ticks { display: none; }
#ui-root .iw-loadout .iw-stat__label, #ui-root .iw-ldr .iw-stat__label { font-family: var(--z-body); letter-spacing: 0; opacity: 1; }
#ui-root .iw-loadout .iw-stat__bar { height: calc(var(--u) * 1.15); background: var(--z-line); box-shadow: none; }
#ui-root .iw-loadout .iw-stat__bar .iw-stat__fill,
#ui-root .iw-loadout .iw-stat__bar.is-up .iw-stat__fill, #ui-root .iw-loadout .iw-stat__bar.is-down .iw-stat__fill { background: var(--a); }

#ui-root .iw-loadout .s3-wfilter[hidden] { display: none; }
/* sort order: a joined switch at the end of the section label */
#ui-root .iw-loadout .s3-wsort { display: flex; align-items: center; gap: calc(var(--u) * .3); margin-left: auto; }
#ui-root .iw-loadout .s3-wsort__btn {
  padding: .5em .85em; border: 0; border-radius: 999px; cursor: pointer; background: transparent; color: rgba(255, 255, 255, .72);
  font: 800 max(11px, calc(var(--u) * .95)) / 1 var(--z-body);
}
#ui-root .iw-loadout .s3-wsort__btn:hover { color: #fff; }
#ui-root .iw-loadout .s3-wsort__btn.is-sel { background: var(--z-chalk); color: var(--z-line); }
/* sub / special tabs are icons; the chosen one adds its name */
#ui-root .iw-loadout .s3-wfilter__tab.has-icon { display: inline-flex; align-items: center; gap: .35em; padding-inline: .5em; }
#ui-root .iw-loadout .s3-wfilter__tab.has-icon i { display: block; width: calc(var(--u) * 1.7); height: calc(var(--u) * 1.7); }
#ui-root .iw-loadout .s3-wfilter__tab.has-icon i svg { display: block; width: 100%; height: 100%; }
#ui-root .iw-loadout .s3-wfilter__tab.has-icon:not(.is-sel) :is(span, small) { display: none; }

/* the player's squidkid holding the weapon under focus */
#ui-root .iw-loadout__hero {
  position: absolute; z-index: 0; pointer-events: none;
  right: calc(var(--u) * -6.5 + var(--sar)); bottom: calc(var(--u) * 3.4 + var(--sab));
  width: min(68vh, calc(var(--u) * 38)); aspect-ratio: 1;
}
#ui-root .iw-loadout__hero::before {
  content: ''; position: absolute; left: 22%; right: 22%; bottom: 3%; height: 9%; border-radius: 50%;
  background: radial-gradient(closest-side, rgba(0, 0, 0, .55), transparent);
}
/* the render frames 2.8 m around the kid so big weapons fit; the box is sized to the kid */
#ui-root .iw-loadout__herocv {
  position: absolute; left: 50%; bottom: -18%; width: 161%; height: 161%; margin-left: -80.5%; max-width: none;
  animation: z-hero-in .32s cubic-bezier(.2, .9, .3, 1.2) both;
}
#ui-root .iw-loadout__herocv.is-out { animation: z-hero-out .24s ease-in both; }
@keyframes z-hero-in { from { opacity: 0; translate: calc(var(--u) * 1.2) 0; } }
@keyframes z-hero-out { to { opacity: 0; translate: calc(var(--u) * -.8) 0; } }
@media (prefers-reduced-motion: reduce) { #ui-root .iw-loadout__herocv { animation: none; } }

/* ================================================================ MODE SELECT */
/* desktop: taller cards whose stage art fills most of the card; the title tape sits on its edge */
@media (min-width: 901px) {
  html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-modesel__row { top: calc(var(--u) * 9.6); }
  html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-mode { height: clamp(200px, 33vh, 300px); }
  html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-mode__art { height: 60%; }
  html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-mode__tape { top: calc(60% - 2.6em); }
  /* the VS pair clears the title tape */
  html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-mode__hero.is-turf { margin-bottom: calc(var(--u) * 2.4); }
}
#ui-root .iw-mode__chips .iw-chip { font-family: var(--z-body); }
#ui-root .iw-mode__kicker { font-family: var(--z-body); letter-spacing: .04em; }

/* ================================================================ STAGE SELECT */
/* more tickets in view: slimmer photo strips */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-ss__list.is-many { gap: calc(var(--u) * .8); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-ss__list.is-many .iw-ticket { height: calc(var(--u) * 4.4); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-ticket__name { font-family: var(--z-disp); }
/* Start is the one loud thing on this screen: always painted with the player's ink */
#ui-root .iw-ui .iw-btn--start { --bg: var(--a); --fill: var(--a); --fill-ink: var(--a-ink); color: var(--a-ink); }
#ui-root .iw-ui .iw-btn--start .iw-btn__label { color: var(--a-ink); text-shadow: none; -webkit-text-stroke: 0; }
#ui-root .iw-ui .iw-btn--start .iw-btn__sub { color: var(--a-ink); opacity: .78; }
#ui-root .iw-ui .iw-btn--start:not(.is-focus) .iw-start__charge i { background: var(--z-line); }
/* day / dusk: a flat printed sky, not a glossy switch */
#ui-root .iw-daytgl { box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .16)) var(--z-line), 0 calc(var(--u) * .28) 0 var(--z-line); }
#ui-root .iw-daytgl__sky { background: #45b4ee; }
#ui-root .iw-daytgl__thumb { background: #fff; box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .14)) var(--z-line); }
#ui-root .iw-daytgl__opt { font-family: var(--z-body); font-weight: 800; }
#ui-root .iw-ss__timehead small { font-family: var(--z-body); letter-spacing: .06em; }
#ui-root .iw-ui .iw-btn--start .iw-start__chev { display: none; }

/* ================================================================ ONLINE HUB */
#ui-root .iw-hubcard__title { font-family: var(--z-disp); letter-spacing: .01em; }
#ui-root .iw-hubcard__sub, #ui-root .iw-join__hint, #ui-root .iw-hubstep span { font-family: var(--z-body); font-weight: 700; }
#ui-root .iw-minibtn { font-family: var(--z-body); font-weight: 800; box-shadow: 0 0 0 max(1.5px, calc(var(--u) * .16)) var(--z-line), 0 calc(var(--u) * .28) 0 var(--z-line); }
#ui-root .iw-hubcard--join .iw-hubcard__ink { background: var(--z-ink); }

/* ================================================================ WEAPON SCREEN, DESKTOP LAYOUT
   A torn black card holding pages of weapon packs, the squidkid under a name tape on a floor of packaging
   scraps, and the equipment row along the bottom. --x is the left edge of a centred 100u stage. */
#ui-root .iw-loadout :is(.iw-wboard__flip, .iw-wboard__dots, .iw-wsplat, .iw-wtape, .iw-eqrow, .iw-wside, .iw-wback) { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout { --x: calc(50% - var(--u) * 50); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout > .iw-scrim-left {
  display: block; inset: 0; width: auto; opacity: 1; -webkit-mask-image: none; mask-image: none;
  background: linear-gradient(0deg, #1d1b21 calc(var(--u) * 10.4), transparent calc(var(--u) * 10.4 + 1px)), url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1600 720' preserveAspectRatio='xMidYMin slice'%3E%3Cg transform='translate(690 60) rotate(-14)'%3E%3Crect width='250' height='120' fill='%23d9d7d1'/%3E%3Crect x='14' y='18' width='143' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='35' width='160' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='52' width='109' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='69' width='184' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='86' width='205' height='7' fill='%23b9b7b1'/%3E%3C/g%3E%3Cg transform='translate(1190 250) rotate(-24)'%3E%3Crect x='-14' y='-12' width='204' height='104' fill='%23dedcd7'/%3E%3Cg fill='%23a9a7a2'%3E%3Crect x='0' width='3' height='70'/%3E%3Crect x='6' width='2' height='70'/%3E%3Crect x='11' width='8' height='70'/%3E%3Crect x='25' width='5' height='70'/%3E%3Crect x='33' width='3' height='70'/%3E%3Crect x='42' width='5' height='70'/%3E%3Crect x='51' width='3' height='70'/%3E%3Crect x='57' width='5' height='70'/%3E%3Crect x='65' width='2' height='70'/%3E%3Crect x='73' width='5' height='70'/%3E%3Crect x='82' width='3' height='70'/%3E%3Crect x='88' width='5' height='70'/%3E%3Crect x='97' width='5' height='70'/%3E%3Crect x='105' width='5' height='70'/%3E%3Crect x='116' width='8' height='70'/%3E%3Crect x='130' width='3' height='70'/%3E%3Crect x='136' width='3' height='70'/%3E%3Crect x='143' width='5' height='70'/%3E%3Crect x='151' width='5' height='70'/%3E%3Crect x='159' width='5' height='70'/%3E%3C/g%3E%3C/g%3E%3Cg transform='translate(980 330) rotate(11)'%3E%3Crect width='190' height='150' fill='%23c3c1bb'/%3E%3Crect x='14' y='18' width='153' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='35' width='102' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='52' width='160' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='69' width='128' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='86' width='87' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='103' width='115' height='7' fill='%23adaba5'/%3E%3Crect x='14' y='120' width='117' height='7' fill='%23adaba5'/%3E%3C/g%3E%3Cg transform='translate(560 520) rotate(8)'%3E%3Crect x='-14' y='-12' width='254' height='94' fill='%23dedcd7'/%3E%3Cg fill='%23a9a7a2'%3E%3Crect x='0' width='5' height='60'/%3E%3Crect x='9' width='8' height='60'/%3E%3Crect x='20' width='3' height='60'/%3E%3Crect x='27' width='5' height='60'/%3E%3Crect x='35' width='2' height='60'/%3E%3Crect x='40' width='8' height='60'/%3E%3Crect x='54' width='5' height='60'/%3E%3Crect x='65' width='8' height='60'/%3E%3Crect x='79' width='5' height='60'/%3E%3Crect x='87' width='3' height='60'/%3E%3Crect x='93' width='8' height='60'/%3E%3Crect x='104' width='8' height='60'/%3E%3Crect x='116' width='3' height='60'/%3E%3Crect x='123' width='8' height='60'/%3E%3Crect x='137' width='5' height='60'/%3E%3Crect x='148' width='3' height='60'/%3E%3Crect x='155' width='2' height='60'/%3E%3Crect x='160' width='3' height='60'/%3E%3Crect x='167' width='3' height='60'/%3E%3Crect x='173' width='5' height='60'/%3E%3Crect x='181' width='5' height='60'/%3E%3Crect x='190' width='2' height='60'/%3E%3Crect x='195' width='5' height='60'/%3E%3Crect x='206' width='2' height='60'/%3E%3Crect x='212' width='5' height='60'/%3E%3C/g%3E%3C/g%3E%3Cg transform='translate(1290 70) rotate(18)'%3E%3Crect width='200' height='240' fill='%23d6d4ce'/%3E%3Crect x='14' y='18' width='107' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='35' width='102' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='52' width='107' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='69' width='85' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='86' width='165' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='103' width='149' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='120' width='118' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='137' width='145' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='154' width='153' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='171' width='170' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='188' width='75' height='7' fill='%23b9b7b1'/%3E%3Crect x='14' y='205' width='103' height='7' fill='%23b9b7b1'/%3E%3C/g%3E%3Cg transform='translate(1440 330) rotate(14)'%3E%3Crect width='150' height='90' fill='%23d98b86' opacity='.55'/%3E%3Cpath d='M20 25h110M20 45h70M20 65h95' stroke='%23a85a56' stroke-width='9' opacity='.5'/%3E%3C/g%3E%3Cg transform='translate(610 250) rotate(-7)'%3E%3Crect width='150' height='190' fill='%23c6c4be'/%3E%3Crect x='14' y='18' width='74' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='35' width='106' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='52' width='87' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='69' width='67' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='86' width='82' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='103' width='98' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='120' width='70' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='137' width='92' height='7' fill='%23b2b0aa'/%3E%3Crect x='14' y='154' width='51' height='7' fill='%23b2b0aa'/%3E%3C/g%3E%3Cg transform='translate(20 380) rotate(20)'%3E%3Crect x='-14' y='-12' width='184' height='94' fill='%23dedcd7'/%3E%3Cg fill='%23a9a7a2'%3E%3Crect x='0' width='5' height='60'/%3E%3Crect x='8' width='8' height='60'/%3E%3Crect x='19' width='5' height='60'/%3E%3Crect x='28' width='5' height='60'/%3E%3Crect x='39' width='2' height='60'/%3E%3Crect x='45' width='3' height='60'/%3E%3Crect x='52' width='3' height='60'/%3E%3Crect x='58' width='2' height='60'/%3E%3Crect x='63' width='2' height='60'/%3E%3Crect x='71' width='3' height='60'/%3E%3Crect x='80' width='3' height='60'/%3E%3Crect x='89' width='2' height='60'/%3E%3Crect x='97' width='8' height='60'/%3E%3Crect x='111' width='3' height='60'/%3E%3Crect x='118' width='2' height='60'/%3E%3Crect x='123' width='5' height='60'/%3E%3Crect x='132' width='3' height='60'/%3E%3Crect x='139' width='3' height='60'/%3E%3Crect x='145' width='8' height='60'/%3E%3C/g%3E%3C/g%3E%3Cpath d='M860 0 1130 0 640 640 370 640Z' fill='%23fff' opacity='.12'/%3E%3Ccircle cx='1130' cy='150' r='52' fill='none' stroke='%23b9b7b1' stroke-width='11'/%3E%3Cpath d='M1094 187 1167 113' stroke='%23b9b7b1' stroke-width='11'/%3E%3C/svg%3E") 50% 0 / cover no-repeat, #cbc9c4;
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-prompts { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-head { position: absolute; z-index: 4; left: calc(var(--x) + var(--u) * 2); top: auto; bottom: calc(var(--u) * 15.2); margin: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-head__titles { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-backbtn { display: flex; align-items: center; gap: calc(var(--u) * .6); height: calc(var(--u) * 3.3); padding: 0 calc(var(--u) * 1.5) 0 calc(var(--u) * .7); border-radius: 0; background: #2b2930; color: #fff; box-shadow: none; clip-path: polygon(0 8%, 100% 0, 96% 100%, 3% 94%); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wback { display: block; font: 400 calc(var(--u) * 1.35) / 1 var(--z-disp); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body { position: absolute; inset: 0; width: auto; height: auto; display: block; padding: 0; pointer-events: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > * { pointer-events: auto; }

/* the board */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body::before {
  content: ''; position: absolute; left: calc(var(--x) + var(--u) * 3.6); top: calc(var(--u) * .7); width: calc(var(--u) * 46.6); height: calc(var(--u) * 38.2);
  background: radial-gradient(circle, rgba(255, 255, 255, .035) 28%, transparent 31%) 0 0 / calc(var(--u) * .55) calc(var(--u) * .55),
    linear-gradient(118deg, transparent 38%, rgba(255, 255, 255, .06) 39%, transparent 44%), linear-gradient(72deg, transparent 61%, rgba(255, 255, 255, .05) 62%, transparent 68%), #131217;
  clip-path: polygon(0.0% 0.6%,4.2% 0.5%,7.7% 0.6%,11.3% 0.6%,15.5% 0.9%,18.9% 0.3%,22.7% 0.9%,27.1% 0.0%,31.2% 1.1%,34.7% 0.7%,38.2% 0.0%,42.3% 0.1%,45.9% 0.3%,49.6% 0.5%,53.8% 0.9%,57.7% 0.7%,61.5% 0.7%,65.4% 0.3%,69.6% 1.1%,73.3% 0.8%,76.8% 0.3%,80.6% 0.1%,84.8% 0.4%,88.7% 0.4%,92.7% 0.9%,95.8% 0.2%,99.0% 0.0%,98.9% 3.8%,99.9% 7.8%,99.1% 11.4%,99.9% 15.3%,98.9% 19.4%,99.9% 22.9%,99.9% 26.6%,99.1% 30.5%,99.4% 34.6%,99.8% 38.6%,99.9% 42.4%,99.9% 46.1%,99.8% 49.8%,98.9% 54.1%,99.7% 58.0%,99.8% 61.5%,99.1% 65.5%,99.9% 69.6%,99.8% 72.9%,99.2% 76.8%,99.7% 80.4%,99.9% 84.7%,99.7% 88.5%,99.6% 92.3%,98.9% 96.1%,100.0% 98.7%,95.9% 99.8%,92.6% 98.7%,88.3% 99.7%,84.8% 98.6%,80.5% 98.5%,77.2% 99.1%,73.0% 99.8%,68.9% 98.5%,65.2% 98.9%,61.3% 98.7%,57.8% 99.5%,53.6% 98.9%,49.7% 99.6%,46.2% 98.7%,42.4% 99.6%,38.8% 99.7%,34.2% 99.6%,30.7% 99.9%,26.7% 99.4%,23.1% 99.8%,19.1% 98.6%,15.8% 99.0%,11.7% 99.1%,7.4% 99.9%,3.5% 98.6%,0.8% 100.0%,0.0% 96.3%,0.5% 92.5%,0.4% 88.9%,0.1% 84.7%,0.8% 81.1%,0.8% 77.1%,0.9% 73.4%,0.4% 69.4%,1.0% 65.7%,0.5% 61.8%,0.9% 57.8%,0.7% 53.8%,0.6% 50.1%,0.1% 46.3%,1.1% 42.6%,0.8% 38.4%,0.8% 34.7%,0.5% 31.0%,0.1% 27.1%,0.0% 23.2%,0.5% 19.0%,0.8% 15.4%,0.7% 11.9%,0.3% 7.3%,0.3% 4.0%);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body::after { content: ''; position: absolute; left: calc(var(--x) + var(--u) * 24.4); top: calc(var(--u) * 1.5); width: calc(var(--u) * 5); height: calc(var(--u) * .8); border-radius: 999px; background: #cbc9c4; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > .iw-seclabel { position: absolute; z-index: 3; left: calc(var(--x) + var(--u) * 31.4); top: calc(var(--u) * 2.7); width: calc(var(--u) * 16.6); margin: 0; font-size: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > .iw-seclabel > :is(i, .iw-seclabel__count) { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wsort { width: 100%; font-size: calc(var(--u) * 1); justify-content: flex-end; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wsort__btn { padding: .45em .6em; white-space: nowrap; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > .s3-wfilter {
  z-index: 3;
  position: absolute; left: calc(var(--x) + var(--u) * 5.6); top: calc(var(--u) * 2.5); width: calc(var(--u) * 25.8); margin: 0; padding: calc(var(--u) * .3); box-sizing: border-box;
  -webkit-mask-image: linear-gradient(90deg, #000 93%, transparent); mask-image: linear-gradient(90deg, #000 93%, transparent);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wfilter__tab { background: #2b2930; box-shadow: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wfilter__tab.is-sel { background: var(--a); box-shadow: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > .iw-wgrid.s3-wgrid {
  position: absolute; left: calc(var(--x) + var(--u) * 6.4); top: calc(var(--u) * 6); width: calc(var(--u) * 41); height: calc(var(--u) * 30.9); max-height: none; margin: 0; padding: 0; box-sizing: border-box;
  display: grid; grid-template: repeat(3, calc(var(--u) * 9.7)) / repeat(4, minmax(0, 1fr)); gap: calc(var(--u) * .7) calc(var(--u) * 1); align-content: start;
  overflow: visible; -webkit-mask-image: none; mask-image: none;
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__dots { position: absolute; left: calc(var(--x) + var(--u) * 6.4); top: calc(var(--u) * 37); width: calc(var(--u) * 41); display: flex; justify-content: center; gap: calc(var(--u) * .5); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__dots i { width: calc(var(--u) * .62); height: calc(var(--u) * .62); border-radius: 50%; background: #6d6b73; cursor: pointer; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__dots i.is-on { background: #fff; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip {
  position: absolute; z-index: 3; display: grid; place-items: center; top: calc(var(--u) * 18.6); width: calc(var(--u) * 3.6); height: calc(var(--u) * 2.5); padding: 0; border: 0; cursor: pointer;
  background: #3a3840; color: #fff; clip-path: polygon(0 12%, 100% 0, 95% 100%, 5% 90%);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip::before { content: ''; width: calc(var(--u) * .75); height: calc(var(--u) * .75); border: solid currentColor; border-width: 0 0 max(2px, calc(var(--u) * .26)) max(2px, calc(var(--u) * .26)); rotate: 45deg; translate: 18% 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip.is-next::before { rotate: 225deg; translate: -18% 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip.is-prev { left: calc(var(--x) + var(--u) * 1.4); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip.is-next { left: calc(var(--x) + var(--u) * 48.8); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip:hover { background: var(--a); color: var(--a-ink); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wboard__flip:disabled { opacity: .35; pointer-events: none; }

/* a weapon pack: printed card, window with the weapon, ink band with the kit */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard {
  display: block; width: auto; height: 100%; min-height: 0; padding: 0; overflow: visible; isolation: isolate; border-radius: calc(var(--u) * .3);
  background: linear-gradient(0deg, var(--a) calc(var(--u) * 2.9), #c9c7c1 calc(var(--u) * 2.9)); color: #1d1b21;
  box-shadow: 0 0 0 max(1px, calc(var(--u) * .1)) #8d8b86, inset 0 0 0 max(1px, calc(var(--u) * .12)) rgba(255, 255, 255, .28);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard.is-offpage { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard::before { content: ''; position: absolute; z-index: -1; left: 7%; right: 7%; top: calc(var(--u) * .65); height: calc(var(--u) * 5.6); border-radius: calc(var(--u) * 2.2) calc(var(--u) * 2.2) calc(var(--u) * .4) calc(var(--u) * .4); background: #edece7; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard::after { content: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard__icon { position: absolute; left: 2%; right: 2%; top: calc(var(--u) * .2); width: auto; height: calc(var(--u) * 6.5); color: #1d1b21; transform: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard__icon .iw-wthumb { width: 100%; height: 100%; aspect-ratio: auto; filter: drop-shadow(0 calc(var(--u) * .15) calc(var(--u) * .1) rgba(0, 0, 0, .35)); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard__name { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; overflow: hidden; clip-path: inset(50%); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .s3-wkit { position: absolute; left: 0; right: 0; bottom: calc(var(--u) * .3); display: flex; justify-content: center; gap: calc(var(--u) * .7); margin: 0; }
#ui-root .iw-loadout .s3-wkit i { width: calc(var(--u) * 2.3); height: calc(var(--u) * 2.3); border-radius: 36%; background: #17151b; color: #fff; }
#ui-root .iw-loadout .s3-wkit i.s3-wkit__sp { color: var(--a-light); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard.is-hover:not(.is-focus) { background: linear-gradient(0deg, var(--a) calc(var(--u) * 2.9), #dddbd5 calc(var(--u) * 2.9)); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid .iw-wcard.is-focus { z-index: 2; transform: rotate(-2.5deg) scale(1.07); box-shadow: 0 0 0 max(2px, calc(var(--u) * .22)) #fff, 0 calc(var(--u) * .5) calc(var(--u) * .9) rgba(0, 0, 0, .6); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wsplat { display: block; position: absolute; z-index: 0; left: 50%; top: calc(var(--u) * 2.9); width: calc(var(--u) * 12); translate: -50% -50%; pointer-events: none; animation: z-splat .22s cubic-bezier(.2, 1.4, .4, 1) both; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wsplat svg { display: block; width: 100%; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wcard > :is(.iw-wcard__icon, .s3-wkit, .iw-wcard__eq) { z-index: 1; }
@keyframes z-splat { from { scale: .3; opacity: 0; } }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wcard__eq { top: calc(var(--u) * -.5); right: calc(var(--u) * -.5); background: #17151b; color: var(--a); }

/* the squidkid and the name tape */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wtape {
  position: absolute; z-index: 1; left: calc(var(--x) + var(--u) * 59); top: calc(var(--u) * 2.9); width: calc(var(--u) * 28); height: calc(var(--u) * 4); display: flex; align-items: center; justify-content: center;
  rotate: -2deg; background: #17151b; color: #fff; clip-path: polygon(0 6%, 99.2% 0, 100% 92%, 98.4% 100%, .5% 95%);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wtape b { font: 400 min(calc(var(--u) * 2.05), calc(var(--u) * 21.5 / var(--len, 9))) / 1 var(--z-disp); white-space: nowrap; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wtape i { position: absolute; right: calc(var(--u) * .8); width: calc(var(--u) * 2.4); height: calc(var(--u) * 2.4); opacity: .45; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wtape i svg { width: 100%; height: 100%; }
#ui-root .iw-loadout__hero { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__hero { display: block; right: auto; left: calc(var(--x) + var(--u) * 55.5); bottom: calc(var(--u) * 15.4); width: calc(var(--u) * 35); transition: translate .25s ease-out; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__hero.is-wide { left: calc(var(--x) + var(--u) * 50.5); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__hero::before { left: 26%; right: 26%; bottom: 2%; height: 7%; background: radial-gradient(closest-side, rgba(0, 0, 0, .38), transparent); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout.has-stats .iw-loadout__hero { translate: calc(var(--u) * -8.5) 0; }

/* equipment row */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqrow { display: contents; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout :is(.iw-eqcard, .iw-lchip) {
  position: absolute; z-index: 3; bottom: calc(var(--u) * 2.4); width: calc(var(--u) * 9.8); height: calc(var(--u) * 12.6); box-sizing: border-box; margin: 0; padding: calc(var(--u) * 2.4) 0 0; border: 0; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; gap: 0; border-radius: calc(var(--u) * .3); overflow: visible; transform: none; rotate: none; color: #e9e7e1; text-align: center;
  background: linear-gradient(0deg, rgba(0, 0, 0, .3) calc(var(--u) * 2.6), transparent calc(var(--u) * 2.6)), #5d5b60; box-shadow: 0 0 0 max(1px, calc(var(--u) * .1)) #85838a; transition: translate .14s, background-color .14s;
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard__name, html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip .iw-wchip__text small {
  position: absolute; left: calc(var(--u) * -.25); right: calc(var(--u) * -.25); top: 0; height: calc(var(--u) * 2.3); display: grid; place-items: center; margin: 0; padding: 0; opacity: 1; letter-spacing: 0; text-transform: none;
  background: #3a3840; color: #d8d6d0; font: 400 calc(var(--u) * 1.25) / 1 var(--z-disp); clip-path: polygon(0 8%, 100% 0, 99% 94%, 1% 100%);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard__pic { flex: 1; display: grid; place-items: center; width: 100%; min-height: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard__pic svg { width: 62%; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard__foot, html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip .iw-wchip__text b {
  flex: none; display: flex; align-items: center; justify-content: center; width: 100%; height: calc(var(--u) * 2.6); box-sizing: border-box; padding: 0 .3em; overflow: hidden; white-space: nowrap; font: 800 max(10px, calc(var(--u) * .86)) / 1.1 var(--z-body); color: #fff;
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout :is(.iw-eqcard, .iw-lchip):is(.is-focus, .is-open) { translate: 0 calc(var(--u) * -.7); background-color: #77757b; transform: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout :is(.iw-eqcard, .iw-lchip):is(.is-focus, .is-open) :is(.iw-eqcard__name, .iw-wchip__text small) { background: var(--a); color: var(--a-ink); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main { left: calc(var(--x) + var(--u) * 15.2); width: calc(var(--u) * 12); height: calc(var(--u) * 15.4); bottom: calc(var(--u) * 2); padding-top: calc(var(--u) * 2.9); rotate: -1.2deg; background: linear-gradient(0deg, #3a3840 calc(var(--u) * 3.6), transparent calc(var(--u) * 3.6)), #c9c7c1; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main .iw-eqcard__name { height: calc(var(--u) * 2.9); font-size: calc(var(--u) * 1.6); background: #17151b; color: #fff; box-shadow: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main .iw-eqcard__pic { margin: calc(var(--u) * .5) auto; width: 84%; border-radius: calc(var(--u) * 2.4) calc(var(--u) * 2.4) calc(var(--u) * .4) calc(var(--u) * .4); background: repeating-linear-gradient(90deg, rgba(0, 0, 0, .1) 0 calc(var(--u) * .18), transparent calc(var(--u) * .18) calc(var(--u) * .5)) 0 100% / 100% 34% no-repeat, var(--a); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard__pic img { display: block; width: 106%; max-width: none; margin-left: -3%; max-height: calc(var(--u) * 7.6); object-fit: contain; filter: drop-shadow(0 calc(var(--u) * .2) 0 rgba(0, 0, 0, .4)); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main .iw-eqcard__foot { height: calc(var(--u) * 3.6); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main .s3-wkit { position: static; display: flex; gap: calc(var(--u) * 1); margin: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-main .s3-wkit i { width: calc(var(--u) * 2.8); height: calc(var(--u) * 2.8); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-head { left: calc(var(--x) + var(--u) * 29); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-clothes { left: calc(var(--x) + var(--u) * 40.3); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-shoes { left: calc(var(--x) + var(--u) * 51.6); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-eqcard.is-kit { left: calc(var(--x) + var(--u) * 62.9); }
/* the locker chip is the last card of the row */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__look { display: contents; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip { left: calc(var(--x) + var(--u) * 74.2); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip .iw-wchip__text { display: contents; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip .iw-wchip__edit, html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip__blob { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-lchip__av { flex: 1; order: -1; width: calc(var(--u) * 7); height: auto; min-height: 0; margin: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__look > .iw-btn { position: absolute; z-index: 5; left: calc(var(--x) + var(--u) * 85.4); bottom: calc(var(--u) * 11); width: calc(var(--u) * 13); }

/* right-hand switches */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wside { position: absolute; z-index: 3; left: calc(var(--x) + var(--u) * 85.8); bottom: calc(var(--u) * 2.4); width: calc(var(--u) * 12.6); display: grid; gap: calc(var(--u) * .7); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout :is(.iw-wside__btn, .iw-wside__hint) {
  display: flex; align-items: center; gap: calc(var(--u) * .7); height: calc(var(--u) * 3.1); box-sizing: border-box; padding: 0 calc(var(--u) * .9); border: 0; background: #4a484f; color: #fff; text-align: left;
  font: 400 calc(var(--u) * 1.15) / 1 var(--z-disp); clip-path: polygon(1% 8%, 100% 0, 98.5% 94%, 0 100%);
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wside__btn { cursor: pointer; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wside__hint .iw-hint { gap: calc(var(--u) * .7); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wside__hint .iw-hint__label { font: inherit; color: inherit; opacity: 1; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wside__btn:is(.is-focus, :hover, [aria-pressed="true"]) { background: var(--a); color: var(--a-ink); }

/* stats panel, on request */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body > .iw-wd { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout.has-stats .iw-loadout__body > .iw-wd {
  position: absolute; z-index: 2; display: grid; left: calc(var(--x) + var(--u) * 75.5); top: calc(var(--u) * 8.4); width: calc(var(--u) * 23); height: auto; max-height: calc(var(--u) * 30.5); box-sizing: border-box;
  align-content: start; gap: calc(var(--u) * .7); padding: calc(var(--u) * 1.2); border-radius: calc(var(--u) * .5); background: #17151b; box-shadow: none; rotate: .6deg;
}
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__name { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__head { flex-wrap: nowrap; align-items: center; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__kind { margin: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__eq { white-space: nowrap; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__kits { order: 1; gap: calc(var(--u) * .4); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit { align-items: center; padding: calc(var(--u) * .35) calc(var(--u) * .6); background: #2b2930; border-radius: calc(var(--u) * .4); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit > div { min-width: 0; flex: 1; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit > div > span { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit small { font-size: max(10px, calc(var(--u) * .8)); letter-spacing: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit b { margin-bottom: 0; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-kit__row { justify-content: space-between; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__stats { order: 2; gap: calc(var(--u) * .7); padding: calc(var(--u) * .8) calc(var(--u) * .9); background: #2b2930; border-radius: calc(var(--u) * .4); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd__blurb { order: 3; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body .iw-wd [data-id="weapon-appearance"] { order: 4; min-height: calc(var(--u) * 2.8); padding: 0 1em; font: 800 max(11px, calc(var(--u) * .95)) / 1.1 var(--z-body); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-wd > small { order: 5; margin-top: calc(var(--u) * .3); }

/* gear drawer: opened from the row, one piece at a time */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-gear:not([open]) { display: none; }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-gear { position: absolute; z-index: 6; inset: auto; left: calc(var(--x) + var(--u) * 66); right: auto; top: auto; bottom: calc(var(--u) * 16.4); width: calc(var(--u) * 32); max-height: calc(var(--u) * 37); margin: 0; background: #17151b; border-radius: calc(var(--u) * .5); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-gear fieldset.is-otherpiece { display: none; }
@media (prefers-reduced-motion: reduce) { #ui-root .iw-loadout .iw-wsplat { animation: none; } #ui-root .iw-loadout .iw-loadout__hero { transition: none; } }
`;

export function adaptDesignRefresh(rel, code, replaceOnce) {
  if (rel === 'patches/splatoon3/ui.css') {
    if (code.includes(MARKER)) throw new Error('ZEVANT design refresh: CSS applied twice');
    return code + '\n' + MARKER + '\n' + DESIGN_CSS;
  }
  if (rel === 'src/game/showcase.js') {
    // 'hero' portraits: the whole kid plus the whole weapon. The long lens keeps a roller head that
    // points at the camera from ballooning, and the wide frame keeps it off the canvas edge. Rollers
    // stand on the floor and are seen from the side (pose: portrait-work.mjs).
    code = replaceOnce(code,
      "    const fov = 18;\n    if (kind === 'body') {",
      "    const fov = kind.startsWith('hero') ? 9 : 18;\n    if (kind.startsWith('hero')) { fy = 0.98; span = 2.8; yaw = kind === 'heroRoller' ? -0.9 : -0.3; pitch = -0.05; }\n    else if (kind === 'body') {",
      'design refresh: full-figure portrait framing');
    return replaceOnce(code,
      "Math.max(32, Math.min(512, req.size | 0 || 128)), kind = req.kind || 'head';",
      "Math.max(32, Math.min(req.kind?.startsWith('hero') ? 1024 : 512, req.size | 0 || 128)), kind = req.kind || 'head';",
      'design refresh: full-figure portrait size');
  }
  if (rel !== 'src/ui/menus.js') return code;
  if (code.includes('zevantLoadoutHero')) throw new Error('ZEVANT design refresh: menus applied twice');
  code = "import { mountWeaponScreen as zevantMountWeapons, showLoadoutHero as zevantLoadoutHero, showHomeHero as zevantHomeHero, kitWeaponThumb as zevantKitThumb, refreshWeaponArt as zevantAppearance } from '../../patches/local-quality/menu-weapon-art.mjs';\nimport { weaponGauges as zevantGauges } from '../../patches/local-quality/weapon-gauges.mjs';\n" + code;
  code = replaceOnce(code,
    "      if (!first) restartAnim(detail, 'is-swap');\n      markSeen(id);",
    "      if (!first) restartAnim(detail, 'is-swap');\n      zevantLoadoutHero(this, id);\n      markSeen(id);",
    'design refresh: weapon screen hero follows focus');
  code = replaceOnce(code,
    "      afterMount: () => {\n        if (lazyWeaponArt) {",
    "      afterMount: () => {\n        zevantMountWeapons(this, cards, Ws, shown);\n        if (lazyWeaponArt) {",
    'design refresh: weapon pictures and sort order');
  code = replaceOnce(code,
    "      h('div', { class: 'iw-kitcard__main' },\n        h('span', { class: 'iw-kitcard__icon', html: weaponIcon(W.id || lo.weapon) }),",
    "      h('div', { class: 'iw-kitcard__main' },\n        zevantKitIcon,",
    'design refresh: current weapon render on the home card');
  code = replaceOnce(code,
    "    const kit = this._panel('iw-kitcard iw-in iw-in--right',",
    "    const zevantKitIcon = h('span', { class: 'iw-kitcard__icon', html: weaponIcon(W.id || lo.weapon) });\n    zevantKitThumb(zevantKitIcon, W.id || lo.weapon);\n    const zevantKitSub = (W.sub && (this.api.subs || SUB)[W.sub]) || sub;\n    const kit = this._panel('iw-kitcard iw-in iw-in--right',",
    'design refresh: current weapon render source');
  code = replaceOnce(code,
    "      this._prompts([['Enter', 'A', 'Select'], ['Esc', 'B', 'Title']]));\n    return {\n      el, wrap: true, initial: btns[0],",
    "      this._prompts([['Enter', 'A', 'Select'], ['Esc', 'B', 'Title']]));\n    zevantHomeHero(this, el, W.id || lo.weapon);\n    return {\n      el, wrap: true, initial: btns[0],",
    'design refresh: home squidkid');
  // The card named the default sub weapon whatever was equipped.
  code = replaceOnce(code,
    "      h('div', { class: 'iw-kitcard__chips' },\n        h('span', { class: 'iw-chip' }, h('i', { html: SUB_ICONS.bomb }), sub.name),",
    "      h('div', { class: 'iw-kitcard__chips' },\n        h('span', { class: 'iw-chip' }, h('i', { html: SUB_ICONS[zevantKitSub.id] || SUB_ICONS.bomb }), zevantKitSub.name),",
    'design refresh: home card names the equipped sub weapon');
  code = replaceOnce(code,
    "      refreshAppearance(); this._sfx('ui_toggle');",
    "      refreshAppearance(); zevantAppearance(this, shown); this._sfx('ui_toggle');",
    'design refresh: pictures follow the appearance choice');
  // Gauges: three per weapon class, as Splatoon 3 lists them, in place of five shared ones.
  code = replaceOnce(code,
    "    const statKeys = [...STAT_LABELS.map(([k]) => k), ...Object.keys((Ws[order[0]] && Ws[order[0]].stats) || {}).filter((k) => !STAT_LABELS.some(([x]) => x === k))].slice(0, 6);",
    "    const statKeys = [0, 1, 2];",
    'design refresh: three gauges');
  code = replaceOnce(code,
    "      const label = (STAT_LABELS.find(([x]) => x === k) || [k, k[0].toUpperCase() + k.slice(1)])[1];\n      const bar = ",
    "      const label = h('span', { class: 'iw-stat__label' });\n      const bar = ",
    'design refresh: gauge label follows the weapon class');
  code = replaceOnce(code,
    "h('span', { class: 'iw-stat__label' }, h('i', { html: STAT_ICONS[k] || GLYPHS.star }), label), bar, num, delta);\n      return { k, row, bar,",
    "label, bar, num, delta);\n      return { k, row, label, bar,",
    'design refresh: gauge row');
  code = replaceOnce(code,
    "      for (const s of statEls) {\n        const v = clamp((w.stats && w.stats[s.k]) || 0);\n        const g = clamp((eqW.stats && eqW.stats[s.k]) || 0);\n        s.target",
    "      const gauges = zevantGauges(id), eqGauges = zevantGauges(equipped);\n      for (const s of statEls) {\n        const gauge = gauges[s.k], v = gauge ? gauge.value : 0;\n        const g = eqGauges.find((x) => x.key === gauge?.key)?.value || 0;\n        s.row.hidden = !gauge; s.label.textContent = gauge ? gauge.label : '';\n        s.target",
    'design refresh: gauge values');
  code = replaceOnce(code,
    "      const statEls = STAT_LABELS.map(([k, label], i) => {\n        const bar",
    "      const statEls = [0, 1, 2].map((k, i) => {\n        const label = h('span', { class: 'iw-stat__label' });\n        const bar",
    'design refresh: lobby gauges');
  code = replaceOnce(code,
    "        return { k, bar, row: h('div', { class: 'iw-stat', style: { '--i': i } }, h('span', { class: 'iw-stat__label' }, h('i', { html: STAT_ICONS[k] || GLYPHS.star }), label), bar) };",
    "        return { k, label, bar, row: h('div', { class: 'iw-stat', style: { '--i': i } }, label, bar) };",
    'design refresh: lobby gauge row');
  code = replaceOnce(code,
    "        for (const s of statEls) {\n          const v = clamp((w.stats && w.stats[s.k]) || 0), g = clamp((eqW.stats && eqW.stats[s.k]) || 0);\n",
    "        const gauges = zevantGauges(id), eqGauges = zevantGauges(equipped);\n        for (const s of statEls) {\n          const gauge = gauges[s.k], v = gauge ? gauge.value : 0, g = eqGauges.find((x) => x.key === gauge?.key)?.value || 0;\n          s.row.hidden = !gauge; s.label.textContent = gauge ? gauge.label : '';\n",
    'design refresh: lobby gauge values');
  return code;
}
