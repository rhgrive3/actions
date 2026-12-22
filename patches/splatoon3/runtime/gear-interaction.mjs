// The native 3x4 select form remains the only equipped-loadout and persistence
// owner. Browsing cards is deliberately read-only; an explicit acceptance
// dispatches the original select's change event once, with its original ID.
import { createGearDetails, gearAbilityMarker } from './gear-ui-details.mjs';
import { renderGearAbilityIcon } from './gear-ability-icon.mjs';

const remembered = new WeakMap();
const PIECES = ['アタマ', 'フク', 'クツ'];
const within = (i, n) => Number.isInteger(i) && i >= 0 && i < n;
const make = (doc, tag, cls, value) => {
  const el = doc.createElement(tag);
  el.className = cls;
  if (value !== undefined) el.textContent = value;
  return el;
};
const slotLabel = slot => slot === 0 ? 'メイン' : '追加 ' + slot;

export function bindGearInteraction(layout, { menus, screen, abilityPoints } = {}) {
  const { root, choices, detail, status } = layout;
  const tabs = [...layout.tabs], fields = [...layout.fields];
  const doc = root.ownerDocument || globalThis.document;
  const selects = Array.from(fields, field => [...field.querySelectorAll('select')]);
  if (tabs.length !== 3 || selects.length !== 3 || selects.some(row => row.length !== 4))
    throw Error('gear interaction: expected three pieces and four slots per piece');

  const options = select => [...select.options].filter(o => !o.disabled);
  const names = {};
  for (const select of selects.flat()) {
    for (const option of options(select)) names[option.value] = option.textContent;
  }

  // Remember the category/slot, not an uncommitted candidate. Reopening always
  // starts with the actual persisted native form's values.
  const memory = menus ? remembered.get(menus) : null;
  let piece = within(memory?.piece, 3) ? memory.piece : 0;
  let slot = within(memory?.slot, 4) ? memory.slot : 0;
  let preview = null, disposed = false, cards = [];
  const saveMemory = () => { if (menus) remembered.set(menus, { piece, slot }); };
  const screenActive = () => !disposed && (!menus || !screen || menus._scr === screen) && !menus?._modal;
  const selected = () => selects[piece][slot];
  const owner = root.closest('details.s3-gear');
  const summary = owner?.querySelector('summary');
  const active = () => {
    if (!screenActive()) return false;
    if (owner && !owner.open) {
      if (preview !== null) cancelPreview();
      return false;
    }
    return true;
  };
  const belongs = el => !!el && (root.contains(el) || fields.some(field => field.contains(el)) || el === summary);
  const focus = (el, native = false) => {
    if (!el || !(el === summary ? screenActive() : active())) return;
    menus?._setFocus?.(el, { snap: true });
    if (native) el.focus?.({ preventScroll: true });
  };
  const resetStatus = text => { status.textContent = text || 'スロットと候補を選んで、変更を確定'; };

  const detailContent = make(doc, 'div', 's3-gear__detail-content');
  const previewLine = make(doc, 'div', 's3-gear__preview');
  const previewName = make(doc, 'strong', 's3-gear__detail-name');
  const previewAP = make(doc, 'small', 's3-gear__detail-ap');
  previewLine.append(previewName, previewAP);
  const actions = make(doc, 'div', 's3-gear__actions');
  const confirm = make(doc, 'button', 's3-gear__confirm', '装備する');
  const cancel = make(doc, 'button', 's3-gear__cancel', '取り消し');
  confirm.type = cancel.type = 'button';
  actions.append(confirm, cancel);
  detail.replaceChildren(detailContent, previewLine, actions);

  // Use the existing spatial gamepad cursor and binding map when available.
  // Do not attach the menu's own click handler on top of native touch/click.
  function bindNav(el, id, accept, { nativeTab = true } = {}) {
    if (!menus?._bind) return;
    menus._bind(el, { id, accept: () => { if (el === summary ? screenActive() : active()) return accept(); }, click: false });
    if (nativeTab) el.tabIndex = 0;
  }
  function wire(el, id, accept) {
    bindNav(el, id, accept);
    el.addEventListener('click', event => {
      event.stopPropagation();
      if (!active()) return;
      focus(el);
      accept();
    });
  }
  function currentLoadout() {
    return selects.map((group, p) => ({
      ...(p === 1 && group[0].value === 'abilityDoubler' ? { item: 'splatfestTee' } : {}),
      main: group[0].value,
      subs: group.slice(1).map(select => select.value),
    }));
  }
  function renderDetail() {
    const loadout = currentLoadout();
    const previous = doc.activeElement;
    const cursor = menus?._focus;
    const preserveNative = detailContent.contains(previous);
    const preserveCursor = detailContent.contains(cursor);
    detailContent.replaceChildren(createGearDetails(doc, {
      piece, part: loadout[piece], activeSlot: slot, abilityNames: names,
      abilityPoints: abilityPoints?.(loadout),
      onSlot: i => {
        if (!active()) return;
        selectSlot(i);
        const target = detailContent.querySelector('[data-gear-slot="' + i + '"]');
        focus(target, true);
      },
    }));
    for (const button of detailContent.querySelectorAll('button[data-gear-slot]')) {
      const i = Number(button.dataset.gearSlot);
      bindNav(button, 'gear-slot-' + piece + '-' + i, () => {
        if (!active()) return;
        selectSlot(i);
        focus(detailContent.querySelector('[data-gear-slot="' + i + '"]'));
      });
    }
    if (preserveNative || preserveCursor) {
      const target = detailContent.querySelector('[data-gear-slot="' + slot + '"]');
      focus(target, preserveNative);
    }
  }
  function renderPreview() {
    const native = selected();
    const id = preview === null ? native.value : preview;
    const pending = preview !== null && preview !== native.value;
    for (const button of cards) {
      const equipped = button.dataset.ability === native.value;
      const current = button.dataset.ability === id;
      button.classList.toggle('is-equipped', equipped);
      button.classList.toggle('is-preview', current && pending);
      button.setAttribute('aria-pressed', String(current));
      // Selected preview and the currently equipped slot are distinct states.
      // Screen readers must not infer equipment merely from the preview cursor.
      button.setAttribute('aria-label', names[button.dataset.ability] + '、' +
        (equipped ? 'この枠に装備中' : current && pending ? '候補・未装備' : '未装備'));
    }
    previewName.textContent = names[id] || 'なし';
    // The already-supported ability arithmetic is read from the canonical
    // gear function; do not invent ability effects during preview.
    const prospective = currentLoadout();
    if (slot === 0) {
      prospective[piece].main = id;
      if (piece === 1 && id === 'abilityDoubler') prospective[piece].item = 'splatfestTee';
    } else prospective[piece].subs[slot - 1] = id;
    const total = gearAbilityMarker(id, names[id]).group === 'fixed' ? null : abilityPoints?.(prospective)?.[id];
    const state = pending ? '候補（未装備）' : '装備中';
    previewAP.textContent = PIECES[piece] + ' / ' + slotLabel(slot) + ' / ' + state
      + (Number.isFinite(total) && total > 0 ? ' / 合計 ' + total + ' AP' : '');
    detail.classList.toggle('has-preview', pending);
    confirm.disabled = cancel.disabled = !pending;
  }
  function browse(id) {
    preview = selected().value === id ? null : id;
    renderPreview();
    resetStatus(preview === null ? '' : '候補を選びました。装備するか、もう一度押してください。');
  }
  function renderChoices() {
    cards = options(selected()).map(option => {
      const id = option.value;
      const card = make(doc, 'button', 's3-gear__choice');
      card.type = 'button';
      card.dataset.ability = id;
      card.title = option.textContent;
      card.setAttribute('aria-label', option.textContent);
      const marker = gearAbilityMarker(id, option.textContent);
      const icon = make(doc, 'span', 's3-gear__choice-icon');
      renderGearAbilityIcon(icon, id, marker.text);
      icon.dataset.ability = id;
      icon.dataset.group = marker.group;
      icon.setAttribute('aria-hidden', 'true');
      const text = make(doc, 'span', 's3-gear__choice-label', option.textContent);
      card.append(icon, text);
      bindNav(card, 'gear-ability-' + piece + '-' + slot + '-' + id, () => {
        if (!active()) return;
        if (selected().value === id) cancelPreview();
        else { preview = id; commit(); }
      });
      card.addEventListener('click', event => {
        event.stopPropagation();
        if (!active()) return;
        focus(card);
        if (selected().value === id) cancelPreview();
        else if (preview === id) commit();
        else browse(id);
      });
      return card;
    });
    choices.replaceChildren(...cards);
    choices.scrollTop = 0;
    renderPreview();
  }
  function renderCategory() {
    root.dataset.piece = String(piece);
    tabs.forEach((tab, i) => {
      const current = i === piece;
      tab.setAttribute('aria-selected', String(current));
      tab.classList.toggle('is-sel', current);
      tab.tabIndex = current ? 0 : -1;
      fields[i].hidden = !current;
      for (const [j, select] of selects[i].entries())
        select.closest('label')?.classList.toggle('is-active-slot', current && j === slot);
    });
    renderDetail();
    renderChoices();
    saveMemory();
  }
  function selectPiece(i) {
    if (!within(i, 3) || i === piece) return;
    piece = i;
    preview = null;
    renderCategory();
    resetStatus('');
  }
  function selectSlot(i) {
    if (!within(i, 4) || i === slot) return;
    slot = i;
    preview = null;
    renderCategory();
    resetStatus('');
  }
  function cancelPreview() {
    preview = null;
    renderPreview();
    resetStatus('');
  }
  function commit() {
    if (!active() || preview === null || preview === selected().value) return false;
    const native = selected(), option = options(native).find(o => o.value === preview);
    if (!option) { cancelPreview(); return false; }
    const id = option.value;
    const confirmHadFocus = doc.activeElement === confirm;
    preview = null;
    native.value = id;
    // Dispatch only the existing mutation owner's ordinary event, never
    // write storage or call equip here independently of the native change.
    const EventClass = doc.defaultView?.Event || Event;
    native.dispatchEvent(new EventClass('change', { bubbles: true }));
    resetStatus((names[id] || id) + ' を装備しました。');
    // Confirmation becomes disabled when no preview is pending. Leave neither
    // DOM focus nor the menu cursor pointing at this disabled button.
    if (menus?._focus === confirm || confirmHadFocus)
      focus(cards.find(c => c.dataset.ability === id), confirmHadFocus);
    return true;
  }

  for (const [i, tab] of tabs.entries()) {
    wire(tab, 'gear-tab-' + i, () => selectPiece(i));
    tab.addEventListener('keydown', event => {
      if (!active()) return;
      const key = event.key;
      const next = key === 'ArrowRight' ? (i + 1) % 3 : key === 'ArrowLeft' ? (i + 2) % 3 : key === 'Home' ? 0 : key === 'End' ? 2 : null;
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      selectPiece(next);
      focus(tabs[next], true);
    });
  }
  for (const [p, group] of selects.entries()) for (const [i, select] of group.entries()) {
    const activate = () => {
      if (!active()) return;
      if (p !== piece) selectPiece(p);
      selectSlot(i);
    };
    select.addEventListener('focus', activate);
    select.closest('label')?.addEventListener('click', activate);
    select.addEventListener('change', () => {
      // Native setters still own saved equipment, even when this view is folded.
      if (!screenActive()) return;
      preview = null;
      renderDetail();
      renderPreview();
      resetStatus((names[select.value] || select.value) + ' を装備しました。');
    });
  }
  wire(confirm, 'gear-confirm', commit);
  wire(cancel, 'gear-cancel', () => {
    cancelPreview();
    focus(cards.find(c => c.dataset.ability === selected().value), true);
  });

  function back() {
    if (preview !== null) { cancelPreview(); return true; }
    if (owner?.open) {
      owner.open = false;
      focus(summary, true);
      return true;
    }
    return false;
  }
  // Native keyboard activation and browser Tab must not fall through to the
  // global weapon menu and equip the weapon behind this gear workspace.
  root.addEventListener('keydown', event => {
    if (!active()) return;
    const key = event.key;
    if (key === 'Escape') {
      if (back()) { event.preventDefault(); event.stopPropagation(); }
      return;
    }
    if (['Enter', ' ', 'Tab', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'q', 'e', 'Q', 'E', 'PageUp', 'PageDown'].includes(key)) {
      event.stopPropagation();
      // The native button owns Enter/Space, and Tab is ordinary DOM focus.
      // Directions on candidate buttons travel inside the currently visible grid.
      const index = cards.indexOf(event.target);
      if (index >= 0 && key.startsWith('Arrow')) {
        const rowCount = cards.filter(c => Math.abs(c.offsetTop - cards[0].offsetTop) < 2).length || 1;
        const delta = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -rowCount : rowCount;
        const target = cards[index + delta];
        event.preventDefault();
        if (target) { focus(target, true); browse(target.dataset.ability); target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
      }
    }
  });
  // Native toggle events are asynchronous/coalesced, so invalidate the
  // pending card before the summary click's default close action also.
  // Every card/candidate accept path independently refuses a closed panel.
  owner?.addEventListener('toggle', () => {
    if (!disposed && !owner.open && preview !== null) cancelPreview();
  });
  if (summary) {
    let openGesture = 0;
    bindNav(summary, 'gear-open', () => {
      openGesture++;
      if (owner.open && preview !== null) cancelPreview();
      owner.open = !owner.open;
    });
    summary.addEventListener('click', event => {
      if (!screenActive()) return;
      const gesture = ++openGesture;
      if (owner.open && preview !== null) cancelPreview();
      // A portrait touch layout can place the expanded workbench below the
      // visible weapon detail. Only a user's opening gesture asks for reveal;
      // native/programmatic toggles and desktop/gamepad never move the page.
      const window = doc.defaultView;
      const touch = event.pointerType ? ['touch', 'pen'].includes(event.pointerType) : menus?._input === 'touch';
      if (!owner.open && event.isTrusted && touch && window?.matchMedia?.('(orientation: portrait)').matches) {
        window.requestAnimationFrame?.(() => {
          if (gesture !== openGesture || !active() || root.isConnected === false || owner.isConnected === false) return;
          root.scrollIntoView?.({ block: 'start', inline: 'nearest', behavior: 'auto' });
        });
      }
      focus(summary);
    });
    summary.addEventListener('keydown', event => {
      if (['Enter', ' ', 'Tab'].includes(event.key)) event.stopPropagation();
    });
  }
  root.addEventListener('focusin', event => {
    if (!active() || !event.target?.matches?.('button')) return;
    focus(event.target);
  });

  if (menus && screen) {
    screen._openGearPiece = index => {
      if (!active()) return;
      if (preview !== null) cancelPreview();
      if (within(index, 3)) selectPiece(index);
    };
    const onFocus = screen.onFocus, onNav = screen.onNav, destroy = screen.destroy;
    screen.onFocus = el => {
      onFocus?.(el);
      if (active() && cards.includes(el) && menus._navFocus) {
        browse(el.dataset.ability);
      }
    };
    screen.onNav = dir => {
      if (screenActive() && belongs(menus._focus)) {
        // A cursor retained on a candidate when folded must not activate it
        // (or turn an acceptance into an accidental summary click).
        if (owner && !owner.open && menus._focus !== summary) {
          active();
          focus(summary);
          if (dir !== 'back') return true;
          return onNav?.(dir) || false;
        }
        if (dir === 'back' && back()) return true;
        if (dir === 'tab_prev' || dir === 'tab_next') {
          if (owner) owner.open = true;
          const next = (piece + (dir === 'tab_next' ? 1 : 2)) % 3;
          selectPiece(next);
          focus(tabs[next]);
          return true;
        }
        // Let the native spatial nav and _bind accept paths own D-pad/A.
        return false;
      }
      return onNav?.(dir) || false;
    };
    screen.destroy = (...args) => { disposed = true; preview = null; return destroy?.apply(screen, args); };
  }

  renderCategory();
  return { getState: () => { active(); return { piece, slot, preview }; }, dispose: () => { disposed = true; preview = null; } };
}
