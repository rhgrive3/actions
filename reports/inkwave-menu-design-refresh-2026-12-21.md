# ZEVANT メニューのデザイン刷新（2026-12-21）

依頼：「スプラトゥーン3のデザイン・配色・配置・フォントを参考に、安っぽいブラウザゲームに見えるメニューを良くする」。対象は公開版 `inkwave-public/` のメニュー表示。ゲームの挙動、入力処理、画面遷移は変えていない。

本家の画面やロゴ、フォント、アートは使っていない。参考にしたのはジャンルの語彙だけで、具体的には次の3点。

- 不透明な「ステッカー」状のパネル
- 太い縁取りと、ぼかしのない影
- 選択中の項目を自分のチームのインク色で塗る

## 方針（"ink print"）

| 役割 | 値 |
| --- | --- |
| パネル・ボタンの地 | `--z-ink #1b1526`（イカスミ色の不透明な地）と `--z-well #2a2238` |
| 縁取り・影 | 黒い縁取り `--z-ol` と、ずらした硬い影 `--z-sh` / `--z-sh-lg`。すりガラス（backdrop-filter）は使わない |
| 選択・主要操作 | チームインク `--a` で塗り、文字は `--a-ink`（`ui-util.js inkOn` の輝度計算）。ブキの札だけは、ブキ自体のインク色を読ませるため白い札にしてインク色の線を付ける |
| 本文フォント | Rubik → `IW JP Round`（M PLUS Rounded 1c Bold の943字サブセット、150 KB、OFL。`fonts/OFL-RoundedMplus1c.txt`）。以前は端末ごとに違うシステム書体に落ちていた |
| 見出しフォント | Titan One → `IW JP Display`（既存）。1ウェイトしかないため `font-synthesis-weight: none` で疑似太字のにじみを止めた |

## 画面ごとの変更

- **ホーム**
  - 左下に1列でまとめた。
  - 「バトル」を最大の札にし、フォーカス時はチームインクで塗る。
  - オンライン・ブキは中段、システム4項目は下段の縦型タイルに置いた。
  - オンラインの「接続中」表示は、文字に重ならない赤い点にした。
- **ブキ**
  - 5列の札にした。各札は、そのブキのモデルをチームインク色で描いた横長のサムネイル（3:2）。
    - 長いブキは傾けて大きく見せる。
    - 描画は `patches/local-quality/menu-weapon-art.mjs`。画面外の描画先に1枚ずつ描き、1フレームに1件だけ処理する。結果はキャッシュし、画面に入った札だけを要求する。
  - 右側には、フォーカス中のブキを持つプレイヤーの全身を表示する。既存の `showcase.portrait()` で1枚描くだけで、常時描画はしない。
  - タッチ端末ではこの全身表示も要求しない。
  - 全札に付いていた NEW! シールを外した。
- **ルール選択**：PC幅でカードを高くし、ステージ絵がカードの約6割を占めるようにした。
- **ステージ選択**
  - 「スタート！」を常にチームインクで塗り、画面で最も目立つ操作にした。
  - 昼／夕方の切替を、光沢のあるスイッチから平らな絵に変えた。
  - ステージ札を細くした。
- **オンライン・ロッカー・オプション・結果・ポーズ**
  - 書体と縁取りを共通化した。
  - 主要ボタン（完了・もう一度など）がチームインクの塗りを保つように修正した。
- **タイトル**：試作した変更は所有者の指摘（「ダサくなってる」）で撤回し、元のデザインのまま。

## 実装

- `patches/local-quality/design-refresh-adapter.mjs`（ビルド専用）
  - `patches/splatoon3/ui.css` の末尾に CSS 層を追加する。
  - `src/ui/menus.js` に3か所の呼び出しを差し込む。対象はブキ画面の `afterMount`・`destroy` と、フォーカス変更時の処理。
  - 適用済みのコードに再適用すると例外を投げる。
- CSS はすべて `#ui-root` 配下に限定した。PC専用の配置は `html:not(.iw-touch) #ui-root .iw-ui:not(.is-touch)` に限定し、タッチ端末の既存配置には入れない。
- ビルド入力は SHA で追跡する（`adapter.mjs` の `IDENTITY_FILES`）。対象は上記アダプタと、`menu-weapon-art.mjs`、`fonts/iw-jp-round.woff2` の3ファイル。

## 確認（コミット 55fc5a90 の作業ツリー、2026-12-21、Chromium）

| 確認 | 結果 |
| --- | --- |
| `node --test`：build-input-coverage・build-packaging・direct-source-ownership・static-menu-art・landscape-weapon-drawer・ui-feedback-20261104 | 47件中 42 成功、5 スキップ、失敗 0 |
| `npm run test:quality` | 629 件すべて成功（失敗 0、スキップ 0） |
| `node scripts/check-inkwave-patches.mjs --quick` | OK（upstream compatible, reference 11.3.0） |
| `node scripts/check-inkwave-startup-budget.mjs _site` | passed |
| `CHROMIUM_PATH=/opt/pw-browsers/chromium node scripts/check-inkwave-mobile-menus.mjs --source _site --engine chromium` | 9ケースすべて成功（small-phone 54、phone 117、android 54、standard 54、landscape 54、browser-bars 51、notched 54、tablet 45、desktop 20 checks） |
| 画面確認（1280×720、iPhone 13 横、568×320、iPad） | ホーム、ブキ、ルール、ステージ、オンライン、ロッカー、オプション、遊び方、クレジット、ポーズ、結果、お知らせ。サムネイルは161種すべての描画を一覧で確認 |

途中の確認では、PC用の配置がタッチ端末（`html.iw-touch` だけが付く端末）にも効き、small-phone で「最後のステージを選べる」検査が失敗した。セレクタを上記のとおり限定して解消した。

WebKit の検査と実機での確認はしていない。

## 本家との挙動比較

メニューの見た目だけの変更で、操作時の挙動やゲームロジックは変えていない。以下はいずれも変更していない。

- 歩行、泳ぎ、射撃、塗り、カメラ
- メニューの入力、フォーカス移動、決定と取消、画面遷移の順序

本家の UI とは別物のため、`reports/inkwave-splatoon3-behavior-2026-10-02.md` には比較対象外として1行だけ記録した。
