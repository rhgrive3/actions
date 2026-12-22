import { checkResultContinuation } from './check-inkwave-result-continuation.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';

// Runs the existing menu actions against the caller's fixture API. It tests
// layout and UI state; it does not simulate gameplay or attest a real device.
export async function checkCoreMenus({ page, entry, config, engineName, evidence, show, settle, geometry, tap, audit, testTitleStart = !audit, testContinuation = !audit, touchCameraReset = false, titlePresentationInstalled = false, onStageComplete = () => {}, onOperation = () => {} }) {
  const capture = async (name, selector) => {
    // A finished exit animation can retain its translated panel until the
    // menu's 340ms removal timer. Measure only after that owner is gone.
    await page.waitForFunction(() => !document.querySelector('.iw-screen.is-leaving'));
    entry.screens[name] = selector ? await geometry(page, selector, name) : 'display';
    if (!audit) assert(await page.locator('.iw-ss__frame, .iw-prev__stage, .iw-wd, .iw-howto__ctl, .iw-lpanel, .iw-lfoot, .iw-pmatch').evaluateAll((els) => els.every((el) => {
      const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1;
    })), `${name}: content panels must fit the viewport`);
    await page.screenshot({ path: path.join(evidence, `${engineName}-${entry.name}-${name}.png`) });
    onStageComplete(name);
  };
  await show(page, 'loading');
  await page.evaluate(() => menus.setLoading(0.65, 'Loading the harbour'));
  await capture('loading');
  await show(page, 'title');
  const titleControl = titlePresentationInstalled ? '.iw-title.iw-launch button.iw-launch__start[data-title-start="1"]' : '.iw-title__press';
  if (titlePresentationInstalled) {
    assert.equal(await page.locator(titleControl).count(), 1, 'published title has exactly one native Start button');
    assert(await page.locator(titleControl).evaluate(el => el.tagName === 'BUTTON' && el.type === 'button' && !el.disabled), 'published title Start is an enabled native button');
  }
  await capture('title', titleControl);
  if (testTitleStart) { await tap(page, titlePresentationInstalled ? titleControl : '.iw-title__presstext'); await page.waitForFunction(() => menus.current === 'main'); }
  await show(page, 'main');
  await capture('main', '.iw-main__menu button');
  if (!audit) {
    assert(await page.locator('.iw-btn--online').evaluate((el) => {
      const text = el.querySelector('.iw-btn__text'), live = el.querySelector('.iw-btn__live');
      // The existing ink tickets are tilted; compare local layout coordinates.
      return text.offsetTop + text.offsetHeight <= live.offsetTop + 1 || text.offsetLeft + text.offsetWidth <= live.offsetLeft + 1;
    }), 'online description and live badge must have separate space');
    await tap(page, '.iw-main__menu [data-id="settings"]');
    await page.waitForFunction(() => menus.current === 'settings');
  }
  await show(page, 'settings');
  await capture('settings', '.iw-settings .iw-tab, .iw-settings .iw-row, .iw-settings .iw-seg__opt, .iw-settings .iw-toggle, .iw-settings__foot button, .iw-settings .iw-backbtn');
  if (!audit) {
    const scale = page.locator('[data-id="set-touchScale"] .iw-slider__track');
    await scale.scrollIntoViewIfNeeded();
    const box = await scale.boundingBox();
    const before = await page.evaluate(() => menuState().settings.touchScale);
    await page.touchscreen.tap(box.x + box.width * 0.9, box.y + box.height / 2);
    assert.notEqual(await page.evaluate(() => menuState().settings.touchScale), before, 'touch slider changes the existing setting');
    for (const tab of ['controls', 'video', 'audio', 'gameplay']) {
      const button = page.locator(`.iw-settings [data-id="tab-${tab}"]`);
      assert.equal(await button.count(), 1, `settings tab ${tab} must exist`);
      await tap(page, `.iw-settings [data-id="tab-${tab}"]`);
      entry.screens['settings-' + tab] = await geometry(page, '.iw-settings .iw-tab, .iw-settings .iw-row, .iw-settings .iw-seg__opt, .iw-settings .iw-toggle', 'settings-' + tab);
    }
    await tap(page, '.iw-settings [data-id="reset"]');
    assert(await page.locator('.iw-settings [data-id="reset"]').evaluate((el) => el.classList.contains('is-armed')));
    await tap(page, '.iw-settings [data-id="reset"]');
    assert.equal(await page.evaluate(() => menuState().settings.touchScale), 1, 'confirmed reset uses the existing defaults');
    await tap(page, '.iw-settings .iw-backbtn');
  }
  await show(page, 'setup');
  await capture('setup', '.iw-ticket, .iw-ticket__time, .iw-daytgl__opt, .iw-ss__match .iw-seg__opt, .iw-ss__foot button, .iw-setup .iw-backbtn');
  if (!audit) {
    onOperation('setup-stage-count', 'before');
    for (let i = 0; i < await page.locator('.iw-ticket').count(); i++) {
      onOperation('setup-stage-count', 'after');
      const candidate = page.locator('.iw-ticket').nth(i);
      onOperation('setup-stage-read-id', 'before');
      const id = await candidate.evaluate((el) => el._mid);
      onOperation('setup-stage-read-id', 'after');
      onOperation('setup-stage-scroll', 'before');
      await candidate.scrollIntoViewIfNeeded();
      onOperation('setup-stage-scroll', 'after');
      onOperation('setup-stage-tap', 'before');
      await candidate.tap();
      onOperation('setup-stage-tap', 'after');
      onOperation('setup-stage-verify-id', 'before');
      assert.equal(await page.evaluate(() => menus._setup.mapId), id, 'every stage remains reachable');
      onOperation('setup-stage-verify-id', 'after');
      onOperation('setup-stage-settle', 'before');
      // Scrolling stage tickets can leave a native finished notification stale,
      // just as in loadout continuation. Confirm the same original animation
      // cohort; elapsed time or a replacement animation never counts as success.
      await settle(page, true);
      onOperation('setup-stage-settle', 'after');
      onOperation('setup-stage-name', 'before');
      assert(await page.locator('.iw-ss__name').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'every stage caption must fit its ink ticket');
      onOperation('setup-stage-name', 'after');
      onOperation('setup-stage-caption', 'before');
      assert(await page.locator('.iw-ss__caption').evaluate((el) => {
        const a=el.getBoundingClientRect(), b=el.parentElement.querySelector('.iw-ss__time').getBoundingClientRect();
        return a.bottom<=b.top+1||b.bottom<=a.top+1||a.right<=b.left+1||b.right<=a.left+1;
      }), 'time controls must not cover the stage name and description');
      onOperation('setup-stage-caption', 'after');
      onStageComplete('setup-stage:' + id);
      onOperation('setup-stage-count', 'before');
    }
    onOperation('setup-stage-count', 'after');
    const ticket = page.locator('.iw-ticket').nth(1);
    onOperation('setup-repeat-read-id', 'before');
    const stage = await ticket.evaluate((el) => el._mid);
    onOperation('setup-repeat-read-id', 'after');
    onOperation('setup-repeat-scroll', 'before');
    await ticket.scrollIntoViewIfNeeded();
    onOperation('setup-repeat-scroll', 'after');
    onOperation('setup-repeat-tap', 'before');
    await ticket.tap();
    onOperation('setup-repeat-tap', 'after');
    onOperation('setup-repeat-verify-id', 'before');
    assert.equal(await page.evaluate(() => menus._setup.mapId), stage);
    onOperation('setup-repeat-verify-id', 'after');
    onOperation('setup-dusk-tap', 'before');
    await tap(page, '.iw-daytgl__opt.is-dusk');
    onOperation('setup-dusk-tap', 'after');
    onOperation('setup-dusk-verify', 'before');
    assert.equal(await page.evaluate(() => menus._setup.times[menus._setup.mapId]), 'dusk');
    onOperation('setup-dusk-verify', 'after');
    onOperation('setup-loadout-tap', 'before');
    await tap(page, '.iw-ss__foot [data-id="weapon"]');
    onOperation('setup-loadout-tap', 'after');
    onOperation('setup-loadout-wait', 'before');
    await page.waitForFunction(() => menus.current === 'loadout');
    onOperation('setup-loadout-wait', 'after');
  }
  onOperation('setup-loadout-show', 'before');
  await show(page, 'loadout');
  onOperation('setup-loadout-show', 'after');
  onOperation('setup-loadout-capture', 'before');
  await capture('loadout', '.iw-loadout .iw-wcard:visible, .iw-loadout__look button, .iw-loadout .iw-backbtn');
  onOperation('setup-loadout-capture', 'after');
  if (!audit) {
    // Exercise actual native selects/storage, rather than only inspecting the
    // ABILITIES object. Only head-main may offer the three conditional powers.
    const board = await page.locator('[data-id="cosmetic-abilities"]').count() > 0;
    const openPowers = async () => {
      if (!board) return tap(page, '.s3-gear summary');
      await tap(page, '[data-id="eq-head"]');
      await tap(page, '[data-id="cosmetic-abilities"]');
    };
    await tap(page, board ? '[data-id="eq-kit"]' : '.s3-gear summary');
    const selects = page.locator('.s3-gear > fieldset:not(.s3-catalogue) select');
    assert.equal(await selects.count(), 12);
    const catalogue = page.locator('.s3-catalogue select');
    assert.equal(await catalogue.count(), 2);
    assert.equal(await catalogue.nth(0).locator('option').count(), 14);
    assert.equal(await catalogue.nth(1).locator('option').count(), 19);
    await catalogue.nth(0).selectOption('torpedo');
    await catalogue.nth(1).selectOption('krakenRoyale');
    const kit = await page.evaluate(() => JSON.parse(localStorage.getItem('inkwave.catalogue-kit.v1'))[menuState().loadout.weapon]);
    assert.deepEqual(kit, {sub:'torpedo',special:'krakenRoyale'});
    await geometry(page, '.s3-catalogue select, .s3-catalogue button', 'catalogue-controls');
    await tap(page, '.s3-catalogue button');
    if (board) {
      if (await page.locator('.s3-gear').evaluate(el=>el.open)) {
        // On touch the panel is a sheet over the whole screen, so it closes with its own header.
        const covered = await page.locator('[data-id="eq-kit"]').first().evaluate(el=>{const r=el.getBoundingClientRect();return !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
        await tap(page, covered ? '.s3-gear > summary' : '[data-id="eq-kit"]');
        assert(!await page.locator('.s3-gear').evaluate(el=>el.open), 'the kit panel closes again');
      }
      await openPowers();
    }
    for (const id of ['lastDitchEffort', 'comeback', 'openingGambit']) {
      assert.equal(await selects.nth(0).locator(`option[value="${id}"]`).count(), 1);
      for (let i = 1; i < 12; i++) assert.equal(await selects.nth(i).locator(`option[value="${id}"]`).count(), 0);
      await selects.nth(0).selectOption(id);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('inkwave.splatoon3.gear.v1'))[0].main), id);
    }
    for (let i = 0; i < 12; i++) assert.equal(await selects.nth(i).locator('option[value="subResistance"]').count(), 1);
    await selects.nth(1).selectOption('subResistance');
    await show(page, 'setup'); await show(page, 'loadout');
    assert.equal(await page.locator('.s3-gear > fieldset:not(.s3-catalogue) select').nth(0).inputValue(), 'openingGambit');
    assert.equal(await page.locator('.s3-gear > fieldset:not(.s3-catalogue) select').nth(1).inputValue(), 'subResistance');
    if (!await page.locator('.s3-gear').evaluate(el => el.open)) await openPowers();
    await page.locator('.s3-gear > fieldset:not(.s3-catalogue) select').nth(0).selectOption('none');
    await page.locator('.s3-gear > fieldset:not(.s3-catalogue) select').nth(1).selectOption('none');
    // The expanded native details panel is an overlay. Close it with the same
    // summary action as a player before tapping a weapon behind that panel.
    await tap(page, '.s3-gear summary');
    assert.equal(await page.locator('.s3-gear').evaluate(el => el.open), false, 'gear panel closes before returning to weapon selection');
    if (board) {
      // Hold the card itself: "the first one not worn" is another card once this one is equipped.
      const pickedId = await page.locator('[data-id^="cosmetic-head-"]:not(.is-equipped)').first().getAttribute('data-id');
      const picked = page.locator(`[data-id="${pickedId}"]`);
      const old = await page.evaluate(() => JSON.stringify(menuState().profile.style ?? null));
      await picked.tap();
      assert.equal(await page.evaluate(() => JSON.stringify(menuState().profile.style ?? null)), old, 'cosmetic preview does not save');
      await tap(page, '[data-id="cosmetic-equip"]');
      assert(await picked.evaluate(el=>el.classList.contains('is-equipped')), 'explicit equipment is saved');
      await tap(page, '[data-id="eq-main"]');
      assert.equal(await page.locator('.iw-loadout .iw-wcard:visible').count(),12);
    }
    const card = page.locator('.iw-loadout .iw-wcard:visible').last();
    const weapon = await card.evaluate((el) => el._wid);
    await card.scrollIntoViewIfNeeded(); await card.tap();
    assert.equal(await page.evaluate(() => menuState().loadout.weapon), weapon);
    assert(await card.evaluate((el) => el.classList.contains('is-equipped')));
    await tap(page, '.iw-loadout__look button');
    await page.waitForFunction(() => menus.current === 'locker');
  }
  await show(page, 'locker');
  await capture('locker', '.iw-locker .iw-tab, .iw-locker .iw-ltile, .iw-lfoot button, .iw-locker .iw-name__input, .iw-locker .iw-backbtn');
  if (!audit) {
    assert(await page.locator('.iw-lsaved').evaluate((el) => el.getBoundingClientRect().width >= 120), 'locker save status must remain a readable line');
    for (let i = 0; i < await page.locator('.iw-locker .iw-tab').count(); i++) {
      const tab = page.locator('.iw-locker .iw-tab').nth(i);
      await tab.scrollIntoViewIfNeeded(); await tab.tap();
      entry.screens['locker-tab-' + i] = await geometry(page, '.iw-locker .iw-ltile', 'locker-tab-' + i);
      const tile = page.locator('.iw-locker .iw-ltile').last();
      await tile.scrollIntoViewIfNeeded(); await tile.tap();
      assert(await tile.evaluate((el) => el.classList.contains('is-on')));
    }
    await page.locator('.iw-locker .iw-name__input').fill('Mobile Squidkid');
    await page.locator('.iw-locker .iw-name__input').blur();
    assert.equal(await page.evaluate(() => menuState().profile.name), 'Mobile Squidkid');
  }
  await show(page, 'howto');
  await capture('howto', '.iw-howto .iw-seg__opt, .iw-howto .iw-backbtn');
  if (!audit) {
    assert.equal(await page.locator('.iw-ctl--touch .iw-ctl__row').count(), touchCameraReset ? 10 : 9);
    if (touchCameraReset) assert.match(await page.locator('.iw-ctl--touch .iw-ctl__act').last().textContent(), /Camera reset|カメラリセット/);
    await tap(page, '.iw-howto .iw-seg__opt:last-child');
    assert.equal(await page.locator('.iw-ctl--touch').count(), 0);
    await tap(page, '.iw-howto .iw-seg__opt');
    assert.equal(await page.locator('.iw-ctl--touch .iw-ctl__row').count(), touchCameraReset ? 10 : 9);
    if (touchCameraReset) assert.match(await page.locator('.iw-ctl--touch .iw-ctl__act').last().textContent(), /Camera reset|カメラリセット/);
  }
  await show(page, 'credits');
  await capture('credits', '.iw-credits .iw-backbtn');
  if (!audit) {
    const view = page.locator('.iw-cred__view');
    const scrollable = await view.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto');
    assert(scrollable, 'touch credits must support reading by scrolling');
    await view.evaluate((el) => { el.scrollTop = 120; });
    await page.waitForTimeout(180);
    assert(await view.evaluate((el) => el.scrollTop >= 100), 'credits must retain the reader’s scroll position');
    if (engineName === 'chromium' && config.viewport.width < 700) {
      await view.evaluate((el) => { el.scrollTop = 0; });
      const box = await view.boundingBox(), x = box.x + box.width / 2, from = box.y + box.height - 30;
      const session = await page.context().newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] });
      for (let i = 1; i <= 8; i++) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from - i * Math.min(24, box.height / 12) }] });
        await page.waitForTimeout(20);
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
      assert(await view.evaluate((el) => el.scrollTop > 20), 'a browser touch swipe must scroll the credits');
      entry.nativeCreditsSwipe = 'passed';
    }
  }
  await show(page, 'pause');
  await capture('pause', '.iw-pause__menu button');
  if (!audit) {
    await tap(page, '.iw-pause__menu [data-id="quit"]');
    entry.screens.quit = await geometry(page, '.iw-modal__btns button', 'quit');
    await page.screenshot({ path: path.join(evidence, `${engineName}-${entry.name}-quit.png`) });
    await tap(page, '.iw-modal__btns button:first-child');
    await page.waitForFunction(() => !menus._modal);
    assert.equal(await page.evaluate(() => menus.current), 'pause');
  }
  for (const boss of [false, true]) {
    await page.evaluate((boss) => {
      menus._results = menus._demoResults();
      if (boss) {
        menus._results.mode = 'boss';
        menus._results.boss = { defeated: true, time: 142, hpLeft: 0, phase: 3 };
        menus._results.players = menus._results.players.map((p, i) => ({ ...p, team: 0, damage: 5000 - i * 340, specials: 3, bombs: 8 }));
      }
    }, boss);
    await show(page, 'results');
    const name = boss ? 'boss-results' : 'results';
    if (!audit) {
      await tap(page, '.iw-res__title');
      await page.waitForFunction(() => document.querySelector('.iw-results')?.classList.contains('is-done'));
      assert.equal(await page.evaluate(() => menus.current), 'results', 'skipping count-ups must stay on the result screen');
      await settle(page);
    }
    entry.resultLayout ??= {};
    entry.resultLayout[name] = await page.locator('.iw-res__head, .iw-res__body').evaluateAll((els) => els.map((el) => {
      const s = getComputedStyle(el), r = el.getBoundingClientRect(); return { class: el.className, position: s.position, top: s.top, translate: s.translate, height: r.height, y: r.y };
    }));
    await capture(name, '.iw-res__foot button');
    if (!audit) {
      assert.equal(await page.locator('.iw-prow').count(), 8);
      assert(await page.locator('.iw-prow').evaluateAll((rows) => rows.every((el) => {
        const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1;
      })), 'result rows must fit the viewport without losing statistics');
      await tap(page, '.iw-res__foot button:last-child');
    }
  }
  if (testContinuation) await checkResultContinuation({ page, tap, settle, capture, entry, onOperation });
  await page.evaluate(() => { menus._results = null; });
  await settle(page);
  entry.coreMenus = audit ? 'audited' : 'passed';
}
