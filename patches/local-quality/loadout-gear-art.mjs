import { isJa } from '../../src/i18n.js';

// Scope: static native-catalog snapshots. All 31 paths must be present before release.
const NONE = '<circle cx="32" cy="25" r="17" fill="none"/><path d="M20 37l24-24" fill="none"/>';
const names = { clothes:[["Apple Ringer","リンガーT アップル"],["Coral Bloom Aloha","オーシャンリゾートアロハ"],["Zekko Baseball LS","エゾッコラグラン"],["White Layered LS","レイヤード ホワイト"],["Navy Striped LS","ボーダーネイビー"],["Dark Splash Shirt","スミコボシシャツ"],["Dustcloud Hoodie","カモパーカー ドトン"],["Duskwave Tee","サンセットグラデT"],["Barrelfish Baseball Uni","イシダイストライプスユニ"],["Takoroka Nineties Nylon","ヤコナイロン ノスタルジア"]], shoes:[["Orange Lo-Tops","グリッチョ オレンジ"],["Blue Slip-Ons","スリッポン ブルー"],["Black Trainers","ブラックビーンズ"],["Zebrafish Hi-Tops","ウノアシHi"],["Red Slip-Ons","スリッポン レッド"],["Buckle-Down Boots","エンジニアブーツ"],["Blue Moto Boots","モトクロス ソリッドブルー"],["Blue Lo-Tops","グリッチョ ブルー"],["Mako Bucket Hi-Tops","フカヒレニマイバ"],["Pink Trainers","ピンクビーンズ"]] };
const prefix = {head:'h', clothes:'c', shoes:'s'};
const figures = new WeakMap();
export function gearPhotoName(category,index) {
  return names[category]?.[index]?.[isJa ? 1 : 0] || '';
}
export function setGearArt(host,category,index,selected=false,retry=null) {
  const key = category + ':' + index;
  const previous = figures.get(host);
  const same = previous?.key === key;
  if (same && (previous.phase !== 'failed' || (retry !== 'reopen' &&
      (retry !== 'activate' || previous.retried)))) return;
  // Only an explicit reopen or one activation after an error can request the same asset again.
  // Each mount owns its own record, even when the item/URL is unchanged.
  const mount = { key, phase:'loading', retried:same };
  figures.set(host,mount);
  if (category === 'head' && index === 0) {
    host.innerHTML = '<svg viewBox="0 0 64 50" aria-hidden="true" fill="#343740" stroke="#151819" stroke-width="2.5" stroke-linejoin="round">' + NONE + '</svg>';
    mount.phase = 'ready';
    return;
  }
  const status = document.createElement('span');
  status.className = 'iw-gear-photo-status';
  const unavailable = isJa ? '画像を表示できません' : 'Image unavailable';
  if (!Object.hasOwn(prefix,category) || !Number.isInteger(index) ||
      index < (category === 'head' ? 1 : 0) || index >= (category === 'head' ? 12 : 10)) {
    status.textContent = unavailable;
    mount.phase = 'unsupported';
    host.replaceChildren(status);
    return;
  }
  status.textContent = isJa ? '読み込み中' : 'Loading';
  const image = new Image(320,320);
  image.className = 'iw-gear-photo';
  image.alt = '';
  image.draggable = false;
  image.decoding = 'async';
  image.loading = selected ? 'eager' : 'lazy';
  image.dataset.loading = '';
  const isCurrent = () => image.parentNode === host && figures.get(host) === mount;
  image.addEventListener('load', () => {
    if (!isCurrent()) return;
    mount.phase = 'ready';
    delete image.dataset.loading;
    status.remove();
  },{once:true});
  image.addEventListener('error', () => {
    if (!isCurrent()) return;
    mount.phase = 'failed';
    image.remove();
    status.textContent = unavailable;
  },{once:true});
  host.replaceChildren(image,status);
  image.src = new URL('../../assets/gp/' + prefix[category] + String(index).padStart(2,'0') + '.png',import.meta.url).href;
}
