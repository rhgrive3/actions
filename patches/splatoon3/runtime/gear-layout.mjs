import { gearAbilityMarker } from './gear-ui-details.mjs';
import { renderGearAbilityIcon } from './gear-ability-icon.mjs';

// Presentation only. Keep the real 12 selects in their original fieldsets:
// those controls own ability restrictions, storage and actor refresh. The
// catalogue and equipment systems must not acquire a second loadout owner.
const PIECES = Object.freeze([
  { name: 'アタマ', kind: 'head' },
  { name: 'フク', kind: 'clothes' },
  { name: 'クツ', kind: 'shoes' },
]);
let layoutSerial = 0;
function node(doc, tag, className, text) {
  const e = doc.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function selectedLabel(select) {
  const option = Array.from(select?.options || select?.querySelectorAll?.('option') || [])
    .find(o => o.value === select?.value);
  return option?.textContent || select?.value || 'なし';
}

/**
 * Construct the customization workspace around three existing fieldsets
 * (head / clothing / shoes), not a fictional unlocked wardrobe. The parent
 * inserts root above the original fieldsets, preserving direct-child selectors
 * and native form controls for compatibility/accessibility.
 *
 * In-game reference: Nintendo's official customization screenshot shows a
 * left equipment shelf, right preview/name, and bottom equipped-part cards.
 * INKWAVE currently edits individual ability slots rather than an inventory
 * of physical gear, so the shelf is explicitly labelled as ability choices.
 */
export function createGearLayout(doc, { fields }) {
  if (!Array.isArray(fields) || fields.length !== PIECES.length) {
    throw new TypeError('gear layout needs the three canonical gear fields');
  }
  const idBase = 'iw-gear-panel-' + (++layoutSerial);
  const root = node(doc, 'section', 's3-gear__workspace');
  root.setAttribute('aria-label', 'ギアパワーカスタム');
  root.dataset.piece = '0';

  const workbench = node(doc, 'div', 's3-gear__workbench');
  const shelf = node(doc, 'section', 's3-gear__shelf');
  const shelfTitle = node(doc, 'h3', 's3-gear__shelf-title', 'ギアパワー');
  const choices = node(doc, 'div', 's3-gear__choices');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'ギアパワー候補');
  shelf.append(shelfTitle, choices);
  const detail = node(doc, 'aside', 's3-gear__detail');
  detail.setAttribute('aria-label', '選択中のギアパワー詳細');
  workbench.append(shelf, detail);

  const tabList = node(doc, 'div', 's3-gear__tabs');
  tabList.setAttribute('role', 'tablist');
  tabList.setAttribute('aria-label', 'ギアの部位');
  const tabs = PIECES.map(({ name, kind }, piece) => {
    const field = fields[piece], panelId = idBase + '-' + piece;
    const tabId = panelId + '-tab';
    field.classList.add('s3-gear__slot-group');
    field.dataset.piece = String(piece);
    field.id = panelId;
    field.setAttribute('role', 'tabpanel');
    field.setAttribute('aria-labelledby', tabId);
    field.hidden = piece !== 0;

    const tab = node(doc, 'button', 's3-gear__tab');
    tab.type = 'button';
    tab.id = tabId;
    tab.dataset.piece = String(piece);
    tab.dataset.pieceKind = kind;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-label', name);
    tab.setAttribute('aria-controls', panelId);
    tab.setAttribute('aria-selected', String(piece === 0));
    tab.tabIndex = piece === 0 ? 0 : -1;
    tab.classList.toggle('is-sel', piece === 0);
    const title = node(doc, 'span', 's3-gear__tab-name', name);
    const icon = node(doc, 'span', 's3-gear__piece-icon');
    icon.dataset.pieceKind = kind;
    icon.setAttribute('aria-hidden', 'true');
    const powers = node(doc, 'span', 's3-gear__tab-powers');
    powers.setAttribute('aria-hidden', 'true');
    const selects = Array.from(field.querySelectorAll('select'));
    // Keep the tiny badges synchronized even when a native select is changed.
    const describe = () => {
      const labels = selects.map(selectedLabel);
      tab.setAttribute('aria-description', '装備中：' + labels.join('、'));
    };
    selects.forEach((select, slot) => {
      const chip = node(doc, 'span', 's3-gear__tab-power');
      chip.dataset.slot = String(slot);
      const update = () => {
        const ability = select.value || 'none', label = selectedLabel(select);
        const marker = gearAbilityMarker(ability, label);
        chip.dataset.ability = ability;
        chip.dataset.group = marker.group;
        chip.title = label;
        renderGearAbilityIcon(chip, ability, marker.text);
      };
      select.addEventListener('change', () => { update(); describe(); });
      update();
      powers.append(chip);
    });
    // The accessible tab name stays stable; the description carries equipped slots.
    describe();
    tab.append(title, icon, powers);
    tabList.append(tab);
    return tab;
  });

  const status = node(doc, 'p', 's3-gear__status', 'スロットと候補を選んで、変更を確定');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  root.append(workbench, tabList, status);
  return { root, tabs, fields, choices, detail, status };
}
