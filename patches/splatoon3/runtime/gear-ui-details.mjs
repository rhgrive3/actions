// Presentation only: the canonical loadout / AP owner stays in gear.mjs.
// Reference: Nintendo beginner gear guide illustrations (2024-08-25), one
// large primary ability disk followed by three smaller secondary disks.
// Original typographic markers are used rather than Nintendo game art;
// an unset slot is editable here, not a locked/unrevealed XP slot.
import { SPLATFEST_TEE, CLOTHING_ABILITIES } from './clothing-gear.mjs';
import { HEAD_ABILITIES } from './conditional-gear.mjs';
import { renderGearAbilityIcon } from './gear-ability-icon.mjs';

const PIECES = ['アタマ', 'フク', 'クツ'];
const FIXED = new Set([...CLOTHING_ABILITIES, ...HEAD_ABILITIES,
  'ninjaSquid', 'stealthJump', 'dropRoller', 'objectShredder']);
const MARKERS = Object.freeze({
  none: ['–', 'empty'],
  runSpeed: ['ヒト', 'move'], swimSpeed: ['イカ', 'move'],
  inkSaverMain: ['メ効', 'ink'], inkSaverSub: ['サ効', 'ink'],
  inkRecovery: ['回復', 'ink'], inkResistance: ['耐性', 'ink'],
  actionIntensify: ['動作', 'move'], specialCharge: ['S＋', 'special'],
  specialPower: ['S力', 'special'], specialSaver: ['S減', 'special'],
  quickRespawn: ['復活', 'move'], quickSuperJump: ['SJ', 'move'],
  subPower: ['サ力', 'ink'], subResistance: ['サ耐', 'ink'],
  haunt: ['復讐', 'fixed'], thermalInk: ['追跡', 'fixed'],
  respawnPunisher: ['罰', 'fixed'], abilityDoubler: ['×2', 'fixed'],
  objectShredder: ['対物', 'fixed'], ninjaSquid: ['忍', 'fixed'],
  tenacity: ['逆境', 'fixed'], lastDitchEffort: ['終盤', 'fixed'],
  comeback: ['復帰', 'fixed'], openingGambit: ['初動', 'fixed'],
  stealthJump: ['隠密', 'fixed'], dropRoller: ['回転', 'fixed'],
});

const styles = `
.s3-gear-detail-card{min-width:0;container-type:inline-size;box-sizing:border-box;display:grid;gap:.45rem;text-align:left;color:#fff;background:#323238;border:2px solid #d0cdd0;border-radius:6px;padding:.38rem;line-height:1.3}
.s3-gear-detail-card__heading{display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;min-width:0;background:#171719;border:1px solid #e9e985;border-radius:3px;padding:.25rem .5rem;color:#fff}
.s3-gear-detail-card__heading strong{font-weight:900;min-width:0;overflow-wrap:anywhere}
.s3-gear-detail-card__heading small{font-weight:800;color:#e7e7b5;font-size:.7rem}
.s3-gear-detail-card__metadata{display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;background:#dedcda;color:#242429;padding:.25rem .5rem;border-radius:3px;font-size:.75rem;font-weight:700}
.s3-gear-detail-card__slots{background:#d3d1d1;color:#202026;border-radius:3px;padding:.3rem;display:grid;grid-template-columns:minmax(0,1.22fr) repeat(3,minmax(0,1fr));gap:.2rem;align-items:start;min-width:0}
.s3-gear-detail-card__slot{font:inherit;min-width:0;min-height:44px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;text-align:center;gap:.22rem;padding:.18rem .08rem;background:transparent;color:#242429;border:2px solid transparent;border-radius:6px;box-sizing:border-box}
button.s3-gear-detail-card__slot{cursor:pointer;touch-action:manipulation}
.s3-gear-detail-card__slot[aria-pressed="true"]{background:#fbf2b0;border-color:#333138}
.s3-gear-detail-card__slot:focus-visible{outline:3px solid #171719;outline-offset:1px}
.s3-gear-detail-card__disk{display:grid;place-items:center;box-sizing:border-box;width:min(100%,2.55rem);aspect-ratio:1;flex:none;border:2px solid #27272a;border-radius:50%;background:#15151a;color:#fff;font-size:.72rem;font-weight:900;line-height:1;box-shadow:inset 0 0 0 1px #ffffff26;overflow:hidden}
.s3-gear-detail-card__slot.is-primary .s3-gear-detail-card__disk{width:min(100%,3.1rem);font-size:.86rem;box-shadow:inset 0 0 0 2px #ffffff26}
.s3-gear-detail-card__disk[data-group="ink"]{color:#e9e779}
.s3-gear-detail-card__disk[data-group="move"]{color:#ff81c2}
.s3-gear-detail-card__disk[data-group="special"]{color:#c4f37d}
.s3-gear-detail-card__disk[data-group="fixed"]{color:#70e4ed}
.s3-gear-detail-card__disk[data-group="empty"]{background:#55565a;color:#f4f4f4}
.s3-gear-detail-card__name{font-size:.68rem;line-height:1.25;min-width:0;max-width:100%;overflow-wrap:anywhere;white-space:normal;font-weight:850}
.s3-gear-detail-card__weight{font-size:.64rem;font-weight:700;line-height:1.15;color:#505057}
.s3-gear-detail-card__focus{font-size:.78rem;overflow-wrap:anywhere;padding:.15rem .25rem;font-weight:800;color:#f7f7d2}
.s3-gear-detail-card__focus small{display:block;font-size:.68rem;font-weight:600;color:#ececec;margin-top:.2rem}
@container (max-width:235px){.s3-gear-detail-card__slots{grid-template-columns:repeat(2,minmax(0,1fr))}}
@supports not (container-type:inline-size){.s3-gear-detail-card__slots{grid-template-columns:repeat(auto-fit,minmax(44px,1fr))}}
`;
const installed = new WeakSet();
function ensureStyles(document) {
  if (!document.head || installed.has(document)) return;
  const style = document.createElement('style');
  style.textContent = styles;
  style.setAttribute('data-gear-details-style', '');
  document.head.append(style);
  installed.add(document);
}
function node(document, tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text != null) el.textContent = String(text);
  return el;
}
const textValue = value => typeof value === 'string' && value.trim() ? value.trim() : '';
// Shared by equipment shelf, ability chooser and detail slots; callers own
// their surrounding button and accessible full name.
export function gearAbilityMarker(id, name = '') {
  const [text, group] = Object.hasOwn(MARKERS, id) ? MARKERS[id] : [textValue(name).slice(0, 2) || '–', 'fixed'];
  return { text, group };
}

function slotWeight(id, slot, doubled) {
  if (id === 'none') return '未設定';
  if (slot === 0 && id === 'abilityDoubler') return '倍化';
  if (slot === 0 && FIXED.has(id)) return '専用';
  return `${slot === 0 ? 10 : doubled ? 6 : 3} AP`;
}

/** Build the view for the equipped piece. Optional cosmetic fields must be
 * resolved by the caller from actual equipment data, never guessed from IDs.
 * onSlot selects an editing slot; only the owner can commit an ability.
 */
export function createGearDetails(document, { piece, part, abilityNames = {},
  abilityPoints = {}, cosmetic, activeSlot = 0, onSlot } = {}) {
  ensureStyles(document);
  const label = PIECES[piece] || 'ギア';
  const slotIndex = Number.isInteger(activeSlot) && activeSlot >= 0 && activeSlot <= 3 ? activeSlot : 0;
  const doubled = piece === 1 && part?.item === SPLATFEST_TEE && part?.main === 'abilityDoubler';
  const ids = [part?.main, ...Array.from({length:3}, (_, i) => part?.subs?.[i])]
    .map(id => typeof id === 'string' && Object.hasOwn(abilityNames, id) ? id : 'none');
  const names = ids.map(id => textValue(abilityNames[id]) || (id === 'none' ? 'なし' : id));
  const section = node(document, 'section', 's3-gear-detail-card');
  section.setAttribute('aria-label', label + 'のギアパワー');
  const heading = node(document, 'div', 's3-gear-detail-card__heading');
  // A fest tee is explicit in the canonical record only when doubling is active.
  const itemName = textValue(cosmetic?.name) || (doubled ? 'フェスT' : '');
  heading.append(node(document, 'small', '', label), node(document, 'strong', '', itemName || 'ギアパワー'));
  section.append(heading);
  const metadata = node(document, 'div', 's3-gear-detail-card__metadata');
  const brand = textValue(cosmetic?.brand);
  const style = textValue(cosmetic?.style);
  if (brand) metadata.append(node(document, 'span', '', brand));
  if (Number.isInteger(cosmetic?.rarity) && cosmetic.rarity >= 0 && cosmetic.rarity <= 5) {
    const stars = node(document, 'span', '', '★'.repeat(cosmetic.rarity) + '☆'.repeat(5 - cosmetic.rarity));
    stars.setAttribute('aria-label', 'レア度 ' + cosmetic.rarity);
    metadata.append(stars);
  }
  if (style) metadata.append(node(document, 'span', '', style));
  if (metadata.children.length) section.append(metadata);
  const slots = node(document, 'div', 's3-gear-detail-card__slots');
  slots.setAttribute('role', 'group');
  slots.setAttribute('aria-label', '基本ギアパワー 1枠、追加ギアパワー 3枠');
  for (const [slot, id] of ids.entries()) {
    const clickable = typeof onSlot === 'function';
    const ctl = node(document, clickable ? 'button' : 'span',
      's3-gear-detail-card__slot' + (slot === 0 ? ' is-primary' : ''));
    const slotLabel = slot === 0 ? 'メイン' : `追加 ${slot}`;
    const weight = slotWeight(id, slot, doubled);
    ctl.setAttribute('data-gear-slot', String(slot));
    ctl.setAttribute('data-ability', id);
    ctl.setAttribute('aria-label', `${label} ${slotLabel}：${names[slot]}（${weight}）`);
    if (clickable) {
      ctl.type = 'button';
      ctl.setAttribute('aria-pressed', String(slot === slotIndex));
      ctl.addEventListener('click', () => onSlot(slot));
    }
    const { text: mark, group } = gearAbilityMarker(id, names[slot]);
    const disk = node(document, 'span', 's3-gear-detail-card__disk', mark);
    renderGearAbilityIcon(disk, id, mark);
    disk.setAttribute('data-group', group);
    disk.setAttribute('aria-hidden', 'true');
    ctl.append(disk, node(document, 'span', 's3-gear-detail-card__name', names[slot]),
      node(document, 'span', 's3-gear-detail-card__weight', weight));
    slots.append(ctl);
  }
  section.append(slots);
  const selected = ids[slotIndex];
  const focus = node(document, 'div', 's3-gear-detail-card__focus',
    `${slotIndex === 0 ? 'メイン' : '追加 ' + slotIndex}：${names[slotIndex]}`);
  const ap = Object.hasOwn(abilityPoints, selected) ? abilityPoints[selected] : undefined;
  if (!FIXED.has(selected) && selected !== 'none' && Number.isFinite(ap) && ap >= 0)
    focus.append(node(document, 'small', '', `装備全体の合計：${ap} AP`));
  else if (doubled)
    focus.append(node(document, 'small', '', 'このフクの追加ギアパワーは2倍になります。'));
  section.append(focus);
  return section;
}
