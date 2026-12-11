# Tidewater Plaza 試験的メッシュ最適化（PR #2101 担当A）設計根拠・測定レシート

- **基準ブランチ / SHA**: `ccr-5f0d99a7-f98v9g` (`b538f536b287720a0e18b9db7d606c2f8edc2ec5`)
- **独立候補ブランチ**: `exp/tidewater-mesh-opt-pr2101`
- **対象範囲**: **Tidewater Plaza 限定**（`this.stage.id === 'tidewater'` で厳密にガード。Kelpline Terminal の出力は全バケットの index/属性 SHA-256 レベルで 100% ビット完全一致・無変更）

## 採用した最適化（Tidewater 限定）

1. **完全一致頂点統合・未参照頂点コンパクション・縮退除去・`Uint16Array` 自動降格 (`dedupCompactGeometry`)**
   - `inkwave-public/src/world/stages/map3-art.js` の `ArtBuilder.finish()` 完了後（既存本番ビルドパッチ `touch-menu-context-stability-adapter.mjs` の空間分割ループ直後）に実行。
   - `position / normal / uv / color` の全 11 Float32 を `-0.0 -> +0.0` 正規化付きビット完全一致で統合。
   - 4 属性・`itemSize (3,3,2,3)`・`Float32Array`・非インタリーブの厳格ガード、頂点数変化時の `boundingBox`/`boundingSphere` 再計算（本番パッチのフラスタム余白保持付き）、WebGL2 プリミティブリスタート `0xFFFF` を踏まない `<= 65535` 境界（最大 index `65534`）を保証。
   - 副次的改善: Tidewater 専用関数 `exteriorPlanter()` 内の毎回 `new THREE.SphereGeometry(1, 6, 4)` 生成を既存共有テンプレート `leafCluster` 再利用へ変更（出力ジオメトリ 100% 同一）。
   - **効果（Step 2 単独・High）**: 頂点数 `-29,359 (-12.435%)`、GPU バッファ `-1,291,796 B (-10.933%)`、重複/未参照頂点 `0 / 0`、展開済み三角形ストリーム SHA-256 ビット完全一致。

2. **曲率＋弦誤差ベースの適応チューブ生成 (`buildAdaptiveTubeGeometry`)**
   - `ArtBuilder.tube()` の Tidewater 呼び出しのみ適用（Kelpline は既存の `THREE.TubeGeometry(curve, Math.max(8, points.length * 3), ...)` をそのまま維持）。
   - 弧長パラメータを `minSegments = 4` から再帰二分し、中点・四分点の最大 3D 弦誤差 `maxError = 0.010 WU` (1cm) または接線角変化 `maxAngle = 15°` (`maxDepth = 6`) を超える区間のみ細分化。端点・接線・Bishop 平行移動フレーム・UV・外向きワインディング・断面分割数 `sides` を完全保持し、退化入力（点数 `<2`・全長 `<= 1e-6`・ゼロ長接線・`radius <= 0`・`sides < 3`）を安全に防御。
   - **効果（Step 3・全 62 チューブ）**: `canopy` チューブ `12,960 -> 5,760 tris (-55.6%)`、`tidal-arch` チューブ `3,264 -> 1,664 tris (-49.0%)`、チューブ合計 `18,384 -> 9,216 tris (-9,168 / -49.87%)`。全部品で実測最大 3D 弦誤差 `< 0.010 WU`、`canopy` 天幕とのクリアランス `0.01918 WU`（非貫通）。

## 累計効果（Tidewater Plaza High 品質）

| 指標 | 基準 (`b538f53`) | 候補 | 差分 |
|---|---:|---:|---:|
| Draw Calls (`map3-art`) | 7 | 7 | 0 (`<= 8` 維持) |
| Triangles | 146,708 | 137,540 | **-9,168 (-6.25%)** (`< 150,000` 維持) |
| Vertices | 236,106 | 201,417 | **-34,689 (-14.69%)** |
| Total GPU Buffer Bytes | 11,815,632 B | 10,180,452 B | **-1,635,180 B (-13.84%)** |
| 重複 / 未参照 / 縮退 | 28,179 / 1,180 / 0 | **0 / 0 / 0** | ゼロ化 |
| 5種ゲームロジック/コライダー/高さハッシュ | 一致 | **100% 一致** | 挙動変化ゼロ |

## 棄却した候補と根拠（Kelpline 担当向け参照）

- **`meshoptimizer` (`simplifyWithAttributes`)**: `/tmp` に `meshoptimizer@1.3.0` [MIT] を一時導入して実測。バケット適用は `err=1e-4` でも実測ワールド誤差 `1.8 cm`・法線不整合 45 倍悪化、個別部品適用でも `canopy` チューブ・`exteriorPlanter` 葉で `0%` 削減。さらに 67.7 KiB（うち WASM 40.9 KiB）の依存追加と同期 `createMap3Art` への非同期 WASM 初期化コストが発生するため **棄却**。
- **不要面削除・平面統合・`level.js` 地形ベベル変更**: `faceFrame` パネル裏面は地形ベベル端や `castShadow` への 1px 影響リスクがあるため棄却。`level.js` 地形メッシュは既に `5,876 tris / 860 KB / 2 draws` と軽量であり共有境界割れ・インク/AO 対応リスクを負う根拠がないため **未変更**。
- **`sag` 箱梁・`drapedNet`**: 既に低ポリ（`1,296 tris` / `248 tris`）のため **未変更**。
- **生 `map3-art.js` での空間バッチ分割（`metal` 2分割）**: 10 カメラ実測でフラスタムカリング削減 0%（BS 半径 89〜119 WU）に対し draw call のみ +1（影パス込み +2）増加。本番ビルドでは既に `touch-menu-context-stability-adapter.mjs` が 4 象限分割を行うため **棄却**。
- **動的遠距離 LOD**: `draws <= 8` 超過および見通し線上のシルエットポップイン回避のため **棄却**（既存の `low` 品質 `< 0.55 WU` 外周マイクロディテール除去を維持）。

## Kelpline 担当への引き継ぎポイント
- `dedupCompactGeometry` は `ArtBuilder.finish()` 末尾の `if (this.stage.id === 'tidewater')` ガードを `kelpline` にも拡張するだけで即座に無劣化適用可能（本番 4 象限分割サブメッシュにも自動適用）。
- `buildAdaptiveTubeGeometry` も同様に `ArtBuilder.tube()` のガード拡張で適用可能。ただし Kelpline の `tube` 呼び出し箇所（`lamp` 等）の誤差・シルエットを必ず独立計測すること。

## レシート・再現コマンド一覧
- `reports/tidewater-mesh-opt/baseline-metrics.json` — 手順① ベースライン実測
- `reports/tidewater-mesh-opt/step2-exact-match-metrics.json` — 手順② 完全一致統合実測
- `reports/tidewater-mesh-opt/meshoptimizer-eval.json` — `meshoptimizer` 比較・依存費用分析
- `reports/tidewater-mesh-opt/step3-curve-opt-metrics.json` — 手順③ 適応チューブ適用後の最新実測
- `reports/tidewater-mesh-opt/step3-4-curve-spatial-lod-eval.json` — チューブ別誤差・空間分割・LOD 評価
- `reports/tidewater-mesh-opt/step5-comparison-verification.json` — 手順⑤ 基準 vs 候補比較・PNG ロスレス差分・全テスト結果
- 再現テスト: `node --experimental-vm-modules --test scripts/tests/tidewater-mesh-opt.test.mjs`
- 再現計測: `node --experimental-vm-modules scripts/measure-tidewater-mesh-baseline.mjs --out <path>`
