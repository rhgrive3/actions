import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptUiFeedback20261104 } from '../ui-feedback-20261104-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';

const ROOT = new URL('../../../', import.meta.url);
const readUpstream = (rel) => fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8');

test('styles/ui.css adds touch backdrop-filter GPU guards for results screen and hybrid in-game menus, rejecting double application', () => {
  const upstream = readUpstream('styles/ui.css');
  const composed = adaptBuildSource('styles/ui.css', upstream);

  assert.ok(
    composed.includes(':is(html.iw-touch [data-screen="results"], html.iw-touch-ui [data-screen="results"], .iw-ui.is-touch[data-screen="results"]) :is(.iw-panel, .iw-xp, .iw-prompts, .iw-modal),'),
    'results screen touch GPU guard selector must cover html.iw-touch, html.iw-touch-ui, and .iw-ui.is-touch[data-screen="results"]'
  );
  assert.ok(
    composed.includes('.iw-ui.is-touch.is-ingame :is(.iw-dimbg, .iw-pause__dim, .iw-scrim-full, .iw-modal, .iw-panel, .iw-prompts)'),
    'hybrid touch in-game menu GPU guard selector must be present'
  );
  assert.match(
    composed,
    /\[data-screen="results"\][\s\S]*?-webkit-backdrop-filter:\s*none !important;\s*backdrop-filter:\s*none !important;/
  );

  // Desktop base rules remain intact in upstream CSS.
  assert.match(upstream, /backdrop-filter: blur\(14px\) saturate\(1\.3\);/);
  assert.match(upstream, /\.iw-modal \{[^}]*backdrop-filter: blur\(5px\);/);

  // Double application must throw via MARKER guard.
  assert.throws(
    () => adaptUiFeedback20261104('styles/ui.css', composed, replaceOnce),
    /applied twice: styles\/ui\.css/
  );
});

test('styles/hud.css adds touch backdrop-filter GPU guard for diorama map tilt overlays, rejecting double application', () => {
  const upstream = readUpstream('styles/hud.css');
  const composed = adaptBuildSource('styles/hud.css', upstream);

  assert.match(
    composed,
    /html\.iw-touch \.iw-dio__tilt,\s*html\.iw-touch-ui \.iw-dio__tilt\s*\{\s*-webkit-backdrop-filter:\s*none !important;\s*backdrop-filter:\s*none !important;\s*\}/
  );

  // Upstream desktop diorama tilt blur remains unchanged.
  assert.match(
    upstream,
    /\.iw-dio__tilt \{[^}]*-webkit-backdrop-filter: blur\(6px\) saturate\(1\.12\); backdrop-filter: blur\(6px\) saturate\(1\.12\); \}/
  );

  // Double application must throw via MARKER guard.
  assert.throws(
    () => adaptUiFeedback20261104('styles/hud.css', composed, replaceOnce),
    /applied twice: styles\/hud\.css/
  );
});

test('_iwBackdropPin uses compositor-only layer.style.translate without mutating top/bottom or existing transform', () => {
  const menusCode = adaptBuildSource('src/ui/menus.js', readUpstream('src/ui/menus.js'));

  assert.match(
    menusCode,
    /for \(const layer of box\._iwBackdrops\) \{ layer\.style\.translate = y \? '0 ' \+ y \+ 'px' : ''; \}/
  );
  assert.doesNotMatch(
    menusCode,
    /layer\.style\.top\s*=\s*y\s*\+\s*'px'/,
    '_iwBackdropPin must not mutate layout property top'
  );
  assert.doesNotMatch(
    menusCode,
    /layer\.style\.bottom\s*=\s*-y\s*\+\s*'px'/,
    '_iwBackdropPin must not mutate layout property bottom'
  );

  // Extract and run the _iwBackdropPin handler against a lightweight DOM stub.
  const start = menusCode.indexOf('this._iwBackdropPin = (event) => {');
  assert.notEqual(start, -1, '_iwBackdropPin handler must exist in composed menus.js');
  const end = menusCode.indexOf('this.layer.addEventListener(\'scroll\', this._iwBackdropPin', start);
  assert.ok(end > start, 'scroll listener registration must follow _iwBackdropPin');

  class FakeHTMLElement {
    constructor({ classes = [], text = '', interactive = false, position = 'static', w = 0, h = 0, children = [], transform = '' } = {}) {
      this.classList = { contains: (c) => classes.includes(c) };
      this.textContent = text;
      this._interactive = interactive;
      this._position = position;
      this.offsetWidth = w;
      this.offsetHeight = h;
      this.clientWidth = w;
      this.clientHeight = h;
      this.children = children;
      this.scrollTop = 0;
      this.style = { top: '', bottom: '', translate: '', transform };
    }
    querySelector() {
      return this._interactive ? {} : null;
    }
  }

  const host = {};
  const snippet = menusCode.slice(start, end);
  vm.runInNewContext(
    `(function() { ${snippet} }).call(host);`,
    {
      host,
      HTMLElement: FakeHTMLElement,
      getComputedStyle: (el) => ({ position: el._position }),
    }
  );
  assert.equal(typeof host._iwBackdropPin, 'function');

  const backdrop = new FakeHTMLElement({ position: 'absolute', w: 1000, h: 600, transform: 'scale(1.05)' });
  const content = new FakeHTMLElement({ position: 'absolute', w: 1000, h: 600, interactive: true });
  const nonAbsolute = new FakeHTMLElement({ position: 'relative', w: 1000, h: 600 });
  const screen = new FakeHTMLElement({
    classes: ['iw-screen'],
    w: 1000,
    h: 600,
    children: [backdrop, content, nonAbsolute],
  });

  screen.scrollTop = 140;
  host._iwBackdropPin({ target: screen });
  assert.equal(backdrop.style.translate, '0 140px');
  assert.equal(backdrop.style.top, '');
  assert.equal(backdrop.style.bottom, '');
  assert.equal(backdrop.style.transform, 'scale(1.05)');
  assert.equal(content.style.translate, '');
  assert.equal(nonAbsolute.style.translate, '');

  screen.scrollTop = 0;
  host._iwBackdropPin({ target: screen });
  assert.equal(backdrop.style.translate, '');
  assert.equal(backdrop.style.top, '');
  assert.equal(backdrop.style.bottom, '');
});
