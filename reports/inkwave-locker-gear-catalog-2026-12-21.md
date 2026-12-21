# ロッカー装備選択の本家比較（2026-12-21）

## 比較根拠

- [任天堂公式 スプラトゥーン3 Q&A 装備変更](https://www.nintendo.com/jp/games/feature/splatoonqa/battle/setgear/index.html)、
  [実ゲーム画面](https://www.nintendo.com/jp/games/feature/splatoonqa/assets/img/Update/battle/battle_a8_2.png)。
  画面左側の黒い陳列パネルに4列×3行のアイテム、右に着用キャラ、下に装備中カテゴリのカード。記事は＋からカテゴリを選ぶ操作を説明している。
- [2024-09-04実画面](https://cdn-ak.f.st-hatena.com/images/fotolife/F/Funfunny/20240904/20240904084203.jpg)。
  頭装備のカーソル移動で右側のモデルは試着品に変わるが、装備済みを示すカード・下部装備欄は変わらない。頭カテゴリは上半身の寄り。
- 原典は比較のみに使用。画像そのものやアイテムデータを配布資産にコピーしていない。

## INKWAVE側の差分・対応

| 対象 | 現状 | 変更 |
|---|---|---|
| 頭装備 | ロッカーの HEADGEAR に12モデル（既存頭gearアダプタ含む） | 4列・最大12件のページ、黒い陳列パネル、装備中の黄印とカーソル表示を分離。実3Dモデルで試着。ポートレートロード中は既存帽子ID別の自作簡易輪郭を使う。横長で右側に十分な領域があるときだけ上半身の寄り |
| 服装 | OUTFIT の10セット（shirt/shorts/shoe/sole/sock/strap/pattern の一体セット） | 4列のカード、フク・クツ（セット）と明示。既存素材の3Dモデルと実データ名称を使用。靴IDを捏造しない |
| 操作 | 従来のカーソル移動は情報のみ、押下すると保存 | 候補のフォーカスは試着だけを更新。マウスクリック・決定キーは確定、タッチ、ペンは一回目試着・二回目または「装備する」で確定。キャンセル後の遅延clickは無効。離脱やカテゴリ切替は試着状態を戻す。新画面が静止ポインタ下に現れた場合は試着を開始しない |
| 装備済み表示 | 全外見のステッカー表示 | 装備タブに限り下部の頭/服靴セットの装備ドックに切替。試着と保存を分離 |
| 小画面 | 全ロッカーのスクロールUI | タッチに44px以上の操作目標、縦画面で選択済みタイルの実レンダー済み画像を再利用。追加GPU描画は不要 |

実装: `patches/local-quality/locker-gear-catalog-adapter.mjs`、
`patches/local-quality/locker-gear-catalog-style.mjs`。ビルド時合成のみ、`inkwave-public/` は未変更。
ギア能力の編集・永続化は別の既存機構であり、ロッカーのモデルに能力を勝手に結合しない。

## 未実装・留保

- 靴だけを選ぶ独立装備ID、衣装ごとのブランド/レア度/能力や入手状態、着こなし別モデル、マイコーデの保存等は本家にあるが現行の見た目装備カタログに裏付けがない。ここでは創作しない。
- 既存ロッカー背景を維持。本家の全画面背景、装備カード専用の商品写真、キャラの厳密なカメラ距離・アニメーション値を複製または断定していない。
- 実機Switch / Android / iPad の計測ではない。ソース合成・実ブラウザで試着と保存を確認し、端末の実操作者の体感とは分離する。

## 検証手順（ローカル）

- `node --test patches/local-quality/tests/locker-gear-catalog.test.mjs`：実ソース合成、4列/12件ページ、既存IDへの対応、候補/確定の接続、カメラ、build identityを検査（2/2）。
- `node scripts/check-inkwave-locker-gear-browser.mjs --fixture --source _site --evidence-dir .ci-scratch/locker-gear --browser <Chromium実行ファイル>`：本番出力のMenus/CSS＋保存/表示状態のfixture。desktop・縦スマホ・iPad横で実DOM操作、候補選択中の保存不変、装備確定、ペンキャンセル・二度押し、タッチ二度押し、戻る→再入場の確認。release-v2で3/3合格（実機表示・実3Dではない）。
- 同じbrowser scriptの `--component` は実出力のCharacter、Showcase、WebGL renderer と実Menusを使用し、ステージ起動と実ネット対戦から切り離して試着の3D描画を検証する。full game入口の確認にはフラグを省略する。

実3Dの証跡: release-v2（content hash 83c47a4a60081df51e67d12e581c120a56ebe006905e37c879e4c6bfa47c03a4）の実Character/Showcase componentで、帽子なし→スナップバックのモデル変更、実ポートレート2種、保存profile/localStorage・装備済ドックが帽子なしのまま、という未確定試着の表示をブラウザ画像と状態アサートで確認した。componentは実ステージ・実端末・実ネット対戦を開始しない。
