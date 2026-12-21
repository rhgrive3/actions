// ZEVANT menu design refresh (2026-12-21). Build-time only.
// 1. Appends the "ink print" menu layer to patches/splatoon3/ui.css, the last menu stylesheet in
//    the cascade. Its rules are scoped under #ui-root so they outrank earlier class chains
//    without !important. Layout, focus order and input handling are unchanged.
// 2. Weapon screen: hydrates grid tiles with per-weapon model renders and shows the player's
//    squidkid holding the weapon under focus (runtime: menu-weapon-art.mjs).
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
#ui-root .iw-main .iw-main__menu > [data-id="play"]::before {
  content: ''; position: absolute; inset: 0; z-index: -2; border-radius: inherit; opacity: .2;
  background: repeating-linear-gradient(-45deg, #000 0 calc(var(--u) * .5), transparent calc(var(--u) * .5) calc(var(--u) * 1.4));
  -webkit-mask-image: linear-gradient(90deg, transparent 45%, #000 100%); mask-image: linear-gradient(90deg, transparent 45%, #000 100%);
}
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

/* ================================================================ WEAPONS */
/* desktop: a wider five-column grid | detail panel; the squidkid stands at the right */
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .iw-loadout__body { width: min(calc(var(--u) * 70), 70vw); }
html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch) .iw-loadout .s3-wgrid.is-compact { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: calc(var(--u) * .8); }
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
#ui-root .iw-loadout__herocv {
  position: absolute; inset: 0; width: 100%; height: 100%;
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
`;

export function adaptDesignRefresh(rel, code, replaceOnce) {
  if (rel === 'patches/splatoon3/ui.css') {
    if (code.includes(MARKER)) throw new Error('ZEVANT design refresh: CSS applied twice');
    return code + '\n' + MARKER + '\n' + DESIGN_CSS;
  }
  if (rel !== 'src/ui/menus.js') return code;
  if (code.includes('zevantLoadoutHero')) throw new Error('ZEVANT design refresh: menus applied twice');
  code = "import { attachWeaponThumbs as zevantWeaponThumbs, showLoadoutHero as zevantLoadoutHero } from '../../patches/local-quality/menu-weapon-art.mjs';\n" + code;
  code = replaceOnce(code,
    "      if (!first) restartAnim(detail, 'is-swap');\n      markSeen(id);",
    "      if (!first) restartAnim(detail, 'is-swap');\n      zevantLoadoutHero(this, id);\n      markSeen(id);",
    'design refresh: weapon screen hero follows focus');
  code = replaceOnce(code,
    "      afterMount: () => {\n        if (lazyWeaponArt) {",
    "      afterMount: () => {\n        el._zevantThumbs = zevantWeaponThumbs(null, cards);\n        zevantLoadoutHero(this, shown);\n        if (lazyWeaponArt) {",
    'design refresh: weapon model thumbnails');
  code = replaceOnce(code,
    "      destroy: () => weaponArtObserver?.disconnect(),",
    "      destroy: () => { weaponArtObserver?.disconnect(); el._zevantThumbs?.(); },",
    'design refresh: release thumbnail observer');
  return code;
}
