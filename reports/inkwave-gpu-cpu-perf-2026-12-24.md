# INKWAVE GPU/CPU 無駄削減レポート（2026-12-24）

対象: iPad Safari（高画質・ネイティブステージ・8人対戦）  
制約: `inkwave-public/` 非改変、解像度低下なし、サイドバイサイドで視覚差ほぼなし、入力遅延・判定・塗り結果不変、PR #2249 非競合。

## 採用した変更と計測結果

### 1. キャラクターマテリアルの clearcoat IBL 分岐ガード（GPU）
- **ファイル**: `patches/local-quality/char-clearcoat-ibl-adapter.mjs`, `scripts/inkwave-source-composition.mjs`
- **内容**: `src/game/character-mats.js` の `lights_fragment_maps` で `clearcoatRadiance += getIBLRadiance(...)` を `if ( material.clearcoat > 0.0 )` でガード（`levelMaterial.js` で実績のある手法と同一）。`clearcoat == 0` の衣類・マット部位で不要な PMREM cubeUV サンプルをスキップ。
- **計測（SwiftShader / iPad High / paired A/B）**:
  - `tidewater` `close`: `5699.5 ms -> 4948.3 ms` (**-13.2%**), `differing: 7 px, max: 6/255`
  - `tidewater` `spawn`: `5004.8 ms -> 4833.1 ms` (**-3.4%**), `differing: 7 px, max: 13/255`
  - `halyard` `close`: `4069.4 ms -> 3982.6 ms` (**-2.1%**), `differing: 0 px, max: 0`
- **ロールバック**: `?iwGpuWasteDisable=charClearcoatIBL`

### 2. ネイティブ詳細インク乾燥パスの 4×4 サブタイル境界（GPU）
- **ファイル**: `patches/native-stages/runtime/native-paint-detail.mjs`
- **内容**: 各 256×256 詳細スロットを 4×4（64×64 px）サブタイルで乾燥期限管理（`wetSubUntil`、1px 安全マージン付き）し、Step A の単一バッチ乾燥クワッドを濡れているサブタイルの最小 AABB に縮小。古いサブタイルが乾くと自動縮小し、濡れサブタイル 0 のスロットはスキップ。ドローコール数・クワッド数は不変。
- **計測（16ページ・12秒戦闘シミュレーション）**:
  - 乾燥パス総ラスタライズピクセル: `115,998,720 -> 86,118,400 px` (**-25.8%**, 平均 `974,779 -> 723,684 px/draw`)
  - 局所スプラッシュ時: 最大 **-93.75%**（64×64 vs 256×256）、視覚差 0 px。
- **ロールバック**: `?nativePerfDisable=detail-dry-grid`

### 3. Match Worker 表示同期の一時オブジェクト割り当て削減（CPU）
- **ファイル**: `patches/splatoon3/runtime/match-bridge.mjs`, `patches/splatoon3/runtime/match-view.mjs`, `patches/splatoon3/runtime/match-smooth.mjs`
- **内容**: `restore()` の `Object.entries` を `for..in` 化、`actors()` の配列リテラル展開、`projectiles()`/`bombs()` の `Map` 再利用、`deferHiddenPoses()` の 32bit ビットマスク化、`createSmoother().record()` のリングバッファ内 `Map`/`Vector3`/ショット記録プール再利用。
- **計測（5ラウンド交互マイクロベンチ中央値）**:
  - `restore()` 20万回（`Object.hasOwn` 付き）: `44.31 ms -> 42.48 ms` (**-4.1%**)
  - `createSmoother().record()+draw()` 1.5万フレーム（8人・40弾・6ボム）: `209.91 ms -> 196.16 ms` (**-6.6%**)
  - 視覚差・挙動差: 0（ビット同一）。

## 不採用とした案
- **海面・FX・泳ぎシェーダの早期抜出（`seaFragEarlyOut` 等）**: `tidewater` `spawn` -0.4% / `mid` -2.4% / `close` -0.3%、`halyard` `mid` +0.6% と 4 視点中 3 視点で誤差範囲（既存の `uDeckBounds` / マリーナ早期 discard が既に効いていた）。
- **`ShadowCache._blitDepth` の事前 `gl.invalidateFramebuffer`**: TBDR 実機専用で SwiftShader 検証不可のため不採用。
- **`match-load-shader-warm.mjs` の `detail.scene` 同期 `compile` 削除**: 既存回帰テストがエラー復元契約として依存しており、かつ試合中毎フレーム処理ではないため不採用。
- **`createMailbox` バッチ上限縮小（15→4）**: 定常 24–31 ms フレームでは発動しないため不採用。

## 実機未確認事項
- iPad Safari 実機（Apple Silicon TBDR）での実フレーム間隔・GPU ms・CPU ms・GC ポーズ削減幅はすべて**未確認**（SwiftShader と Node 計測のみ）。
