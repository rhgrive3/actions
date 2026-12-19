# ステージ装飾の描画量比較

基準は `5543770`、ステージ変更後は `590dcf0`。Halyard で小さな面取りとタイヤ断面を簡略化し、平面文字の重なり防止用オフセットから生じた側面を省いた。Cargo でも平面文字、車輪、細い金具を整理した。MAP3 は細い円柱を12角から8角にし、屋根の骨組みの分割数を屋根に合わせた。いずれも装飾の生成時に適用する。毎フレームの判定処理は追加していない。

## 製品ビルドの装飾だけを比較

Chromium + SwiftShader でビルド済みモジュールから装飾を生成した。Halyard と Cargo は PropKit のインスタンスを含む。Tidewater と Kelpline は MAP3 の静的装飾を集計した。各セルは変更前 → 変更後の三角形数。

| ステージ | low | medium | high | high 削減率 | 当たり判定数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Halyard | 448,544 → 391,136 | 477,382 → 419,326 | 510,748 → 452,260 | 11.45% | 149 |
| Cargo | 380,118 → 327,654 | 406,138 → 350,602 | 430,938 → 373,226 | 13.39% | 428 |
| Tidewater | 133,656 → 122,232 | 145,176 → 132,600 | 145,176 → 132,600 | 8.66% | 212 |
| Kelpline | 122,656 → 109,552 | 126,088 → 112,984 | 126,088 → 112,984 | 10.39% | 84 |

12条件で装飾メッシュ数が同じで、当たり判定、Level の面定義と MAP3 の装飾記録をまとめた SHA-256 が一致した。high は固定照明と単色の地形、960×540 で俯瞰を含む各5視点を比較した。RGB のいずれかで差の絶対値が16を超えた画素の割合は最大0.686%。近くでは窓枠の角やゴム部品の丸みなどに差がある。全視点の保証はできない。

## Halyard の対戦描画

Turf、昼、easy、960×540、low、影とブルーム無効。デバッグ機能で BOT を固定し、1/60秒ずつ600回進めた。初期プレイ視点と4つの固定視点で renderer.info をリセットし、1回ずつ描画した。実行時のカウンターにはキャラや環境も含む。初期視点は演出のタイミングによって画素が変わる。

| 視点 | 変更前 | 変更後 | 描画回数（前後同じ） |
| --- | ---: | ---: | ---: |
| プレイ | 647,990 | 590,604 | 102 |
| 中央方向 | 639,766 | 582,380 | 87 |
| タグボート | 629,494 | 572,108 | 53 |
| 桟橋 | 602,870 | 545,484 | 51 |
| 俯瞰 | 600,226 | 542,840 | 58 |

両方とも地形211ブロック、259面、塗り125,338セル、ナビ3,284ノード、塗り面積3,208.096 WU²。実機のフレーム時間や FPS は未計測。高画質の対戦は基準版の起動時に WebGL bindFramebuffer エラーが発生し、比較できなかった。スプラトゥーン3の実機との同条件比較は未実施。移動や射撃の挙動は今回の変更対象外。

## Airport

基準の変換済みデータに限定した `--airport-static` を使用。静的な4部品で境界を固定し、遠景や視点による除外は行わない。表示メッシュ全体で159,365 → 154,029三角形（3.35%減）、193,296 → 189,958頂点。ほかの物体の表示データ、衝突・BVH・塗りを含む表示以外の12チャンクはバイト単位で一致した。変換後の3ファイルは別の Git LFS 保存先に再取得し、ハッシュと製品ビルドへの採用を確認した。ブラウザで元データから再変換する経路には適用されない。

テクスチャなしの nativeDisplay、low、800×450、固定照明の8視点で三角形数は各772〜3,792枚減少。透明物の見え方、テクスチャ付きのプレイ画面、全ルールでの確認は残る。他のネイティブ22ステージには適用していない。

## 再現

基準の worktree でビルドした出力を BASE_SITE に指定し、変更後のルートで実行する。Airport の再生成手順は `patches/native-stages/tools/experimental/optimize-display-mesh-v9.mjs` 冒頭にある。Airport のテストには基準の LFS 取得済みディレクトリと meshoptimizer@1.3.0 が必要。

```sh
node scripts/build-inkwave.mjs inkwave-public _site
node scripts/check-inkwave-startup-budget.mjs _site
INKWAVE_BUILT_SITE=_site node --test scripts/tests/inkwave-selected-prop-pack-contracts.test.mjs
CHROMIUM_PATH=/usr/bin/chromium node scripts/compare-stage-decoration.mjs "$BASE_SITE" _site .browser-evidence/stage-compare
INKWAVE_AIRPORT_BASE="$BASE_AIRPORT" node --test patches/native-stages/tests/{airport-static,eeltail-experiments}.test.mjs
```

比較スクリプトは装飾単体の数値を comparison.json に、固定視点を PNG に保存する。対戦および Airport の視点確認は別途実施した。既存の `scripts/check-inkwave-selected-prop-packs.mjs` は基準・変更後ともに `halyard world parity` で失敗。旧参照データにある未使用 UV が現行の一部の材質では省かれている。診断用にこの差を除くと全ステージの形状・当たり判定・アニメーションの比較を通過し、その後に公開カタログの比較で停止した。既存の判定条件は変更していない。
