# ロッカー装備選択の本家比較（2026-12-21）

## 比較根拠

- [任天堂公式 スプラトゥーン3 Q&A 装備変更](https://www.nintendo.com/jp/games/feature/splatoonqa/battle/setgear/index.html)、
  [実ゲーム画面](https://www.nintendo.com/jp/games/feature/splatoonqa/assets/img/Update/battle/battle_a8_2.png)。
  画面左側の黒い陳列パネルに4列×3行のアイテム、右に着用キャラ、下に装備中カテゴリのカード。記事は＋からカテゴリを選ぶ操作を説明している。
- [2024-09-04実画面](https://cdn-ak.f.st-hatena.com/images/fotolife/F/Funfunny/20240904/20240904084203.jpg)。
  頭装備のカーソル移動で右側のモデルは試着品に変わるが、装備済みを示すカード・下部装備欄は変わらない。頭カテゴリは上半身の寄り。最新版のINKWAVEはユーザーの指定により、装備タブの3D試着を再現せず、2Dの装備カード選択として対比する。
- 原典は比較のみに使用。画像そのものやアイテムデータを配布資産にコピーしていない。

## INKWAVE側の差分・対応

| 対象 | 現状 | 変更 |
|---|---|---|
| 頭装備 | ロッカーの HEADGEAR に12モデル（既存頭gearアダプタ含む） | 4列・最大12件のページ、黒い陳列パネル、装備中の黄印とカーソル表示を分離。既存帽子ID別の自作2Dイラスト、右側の大きな2D候補、紙面風の背景と装備中ドック。装備タブでShowcaseを非表示に切り替え、ポートレート生成を要求しない |
| 服装 | OUTFIT の10セット（shirt/shorts/shoe/sole/sock/strap/pattern の一体セット） | 4列のカード、フク・クツ（セット）と明示。既存セットID/配色の自作2Dイラストと実データ名称を使用。靴IDを捏造しない |
| 操作 | 従来のカーソル移動は情報のみ、押下すると保存 | 候補のフォーカスは2D選択表示だけを更新。マウスクリック・決定キーは確定、タッチ・ペンは一回目選択・二回目または「装備する」で確定。キャンセル後の遅延clickは無効。離脱やカテゴリ切替は未確定選択を破棄する。新画面が静止ポインタ下に現れた場合は候補を切り替えない |
| 装備済み表示 | 全外見のステッカー表示 | 装備タブに限り下部の頭/服靴セットの装備ドックに切替。候補表示と保存を分離 |
| 小画面 | 全ロッカーのスクロールUI | タッチに44px以上の操作目標、縦画面で2D候補を上部に置き、横画面で陳列と候補・ドックを分ける。装備タブではポートレート用の追加GPU描画を要求しない |

実装: `patches/local-quality/locker-gear-catalog-adapter.mjs`、
`patches/local-quality/locker-gear-catalog-style.mjs`。ビルド時合成のみ、`inkwave-public/` は未変更。
ギア能力の編集・永続化は別の既存機構であり、ロッカーのモデルに能力を勝手に結合しない。

## 未実装・留保

- 靴だけを選ぶ独立装備ID、衣装ごとのブランド/レア度/能力や入手状態、着こなし別モデル、マイコーデの保存等は本家にあるが現行の見た目装備カタログに裏付けがない。ここでは創作しない。
- 装備タブのみ独自の紙面風背景・2D候補に変更。キャラ・髪型・顔のタブは従来の3Dエディターを維持する設計。本家の全画面背景、商品写真、3D試着、厳密なアニメーションを複製していない。
- 実機Switch / Android / iPad の計測ではない。ソース合成・実ブラウザで候補表示と保存を検証する。端末の実操作者の体感とは分離する。

## 検証手順（ローカル）

- `node --test patches/local-quality/tests/locker-gear-catalog.test.mjs`：実ソース合成、4列/12件ページ、既存IDへの対応、候補/確定の接続、装備タブの3D・ポートレート停止とその他タブの復帰、build identityを検査。
- `node scripts/check-inkwave-locker-gear-browser.mjs --fixture --source _site --evidence-dir .ci-scratch/locker-gear --browser <Chromium実行ファイル>`：本番出力のMenus/CSS＋保存/表示状態のfixture。候補選択中の保存不変、装備確定、ペンキャンセル・二度押し、タッチ二度押し、戻る→再入場、装備タブのShowcase非表示とキャラ/顔編集の復帰、レイアウトを検証する。
- 同じbrowser scriptの `--component` は実出力のCharacter、Showcase、WebGL renderer と実Menusを使用してコンポーネントを検証する。full game入口の確認にはフラグを省略する。構成上の違いを記録し、状態fixtureだけで実3Dや実対戦を確認したとは扱わない。Showcaseを非表示にする既存経路には短いフェードアウトがあるため、切替直後のGPU処理が完全にゼロになるとは主張しない。

2026-12-21の前版 release-v2（content hash 83c47a4a60081df51e67d12e581c120a56ebe006905e37c879e4c6bfa47c03a4）の状態fixture 3/3、実Character/Showcase componentでの3D試着確認は旧実装の証跡である。旧版の合格件数・3D試着証跡を最新版に流用しない。

今回の2D版は本番ビルド（content hash 0f7ff50abc831c751eaa2231757d4cf739e76f39d2a9b7f00807174e4ed8f486）。Chromium状態fixtureはデスクトップ・スマホ縦横・タブレット横の4/4、実Character+WebGL componentはデスクトップ1/1。装備中と候補の分離、保存、装備タブの3D停止、キャラ編集に戻ったとき確定帽子が3D側にも反映されることを確認。実端末・実対戦は未検証。
