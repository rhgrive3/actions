# 引き継ぎ：弱ブキ Bot 戦闘 AI 改修（2026-12-11）

対象ブランチ: `claude/bot-weapon-ai-20261211`（push 先はこのブランチのみ）
基準: main `7a502bf9a17aa3f3db3566200d01812b4e440ed3`（作業中 main は未変更）
PR: **未作成**（依頼がないため作らない。作る場合は依頼者に確認する）
HEAD: `git log --oneline -1` で確認すること（この資料を含むコミットが最新）

## 0. セッション2の中間記録（2026-12-11 15:30 CST、再起動前）

この節は途中経過。下の §2 以降は前セッションの記録で、§0 が新しい。

### 0.1 確認済み
- CI run 48707081892（ebf60e9）は全ジョブ成功。1v1 holdout 11101–11505 でワイドローラー・ブラスター系は基準と完全一致（Δ=0）、有意な悪化なし。4v4 は 4 系統とも inconclusive。
- **見落としの修正**: `perf-bots-net-range-audit.test.mjs` の CPU-4 / G5 が ebf60e9 以降このブランチでだけ失敗していた（基準 7a502bf は PASS）。原因はテストの合成 bots.js 行に、アダプタが書き換える `|| hpFrac < 0.2) && Math.random()` が無かったこと。`bot-*.test.mjs` の範囲外だったため前回は見逃した。フィクスチャを bots.js:119 に合わせて修正（059c7e68f）。`bot-*` 以外で Bot モジュールを参照する 32 ファイル: 303 件中 fail 0（skip 5）。
- canonical 全件: 8f1c018 での実行は途中で中断（統括役の `pkill -f` が同じプロセスグループに波及。無効）。中断前の失敗は既知の late-root-20261029・boss-storm-cover と、`native-turf-start-replay` の 1 件。後者は単独再実行で基準・候補とも PASS（47.6 s / 49.1 s）し、負荷 30 下の時間依存と判断。**統合版での全件完走は未実施。**
- Bot テスト 561/561（統合ブランチ 386c9ddb3 時点）。

### 0.2 採否（1v1 は depot・スシ相手・スペシャル有り、ロジックのみ）
シード台帳: 探索 13101–13808 と 101–808（Muse 可）、ゲート1 15101–15909、ゲート2 19101–19909（統括役のみ、判定に使用したので消費済み）、最終 holdout 17101–17909 と 4v4 名前空間 v4 は**未使用で予約**。

| 変更 | 結果 | 判断 |
|---|---|---|
| ホクサイのフリック開始距離を 8.6 m に（386c9ddb3） | 探索 +0.171 / 101–808 +0.201 / 別相手 +0.263 / ゲート1 +0.106 / ゲート2 −0.008 | 採用（パブロ・フィンセントは基準と同一） |
| デンタルワイパーの間合い（敵射程の外） | ゲート1 +0.089、ゲート2 −0.078、改訂版 −0.089。ブラスター相手 −0.286 | 不採用 |
| イグザミナー第 1 段階解放／準備判定 | ゲート1 −0.060、READY のみ版 −0.039 | 不採用 |
| ワイドローラー照準予測／間合い 3 案 | ゲート1 −0.058、他は探索で負 | 不採用 |
| フルイドV（描き始め・間合い） | 検証で悪化、ゲート2 −0.056 | 不採用 |
| 相手スペシャル（ウルトラショット）回避 | 死亡 221→215 のみ、300 秒膠着 1 件 | 不採用 |
| パブロの距離修正 | 101–808 で −0.143 | 不採用 |
| 補充モード中の敵視認で戦闘へ（共有） | ゲート1 で概ね非負。レビューで毎ティック振動を再現（Blocking）→ 修正版 muse/m8-explosher 19572dd12 は未ゲート | 保留 |
| エクスプロッシャー：見失った敵へ前進しない | 探索 +0.162、ゲート2 +0.075、長射程相手 101–808 +0.345 [0.058, 0.645]。レビュー修正版 muse/m7d-explosher 14a0471ac は未ゲート | 保留（有望） |
| キューインキ発動判定（振りかぶり中は発動しない） | 探索 +0.084、101–808 +0.013。muse/m4c-inkvac 9c053eca3 | 保留（スペシャル無し条件では 1v1 測定不可。4v4 で判定） |

### 0.3 測定条件の変更（依頼者指示、2026-12-11）
- ウルトラショットが死亡の 28–51% を占め、メイン同士の判断がノイズに埋もれていた。依頼者の指示で、以後の 1v1 は **相手 黒ZAP（`s3-shooter-quickmiddle`、N-ZAP85）、両サイドともサブ・スペシャル無し** で測る。計測条件のみの変更で、ゲーム本体やブキ性能は変えない。
- 上表の数値はすべて旧条件（スシ・サブ/スペシャル有り）での値。新条件で基準を取り直し、保留 3 件と採用済みのホクサイを再判定する。

### 0.3a 実装済み（6286b8791）
- `bot-duel-1v1.mjs --no-sub-special`（両サイドのスペシャルゲージを毎ティック 0、sub/special 入力を破棄。試合 ID に `_nss`）。`--bare-check` PASS。
- CI ワークフローに `opponent`（既定 `s3-shooter-quickmiddle`）と `no_sub_special`（既定 true）。push の run 48735810729 が新条件で全ブキを比較中（holdout は消費済み 11101–11505 なので回帰確認用）。

### 0.3b 再開後の手順
1. 新条件（黒ZAP・サブ/スペシャル無し）で、基準 8f1c018 の探索シード 13101–13808 とゲート用の新シード（例 21101–21909、未使用）を測り直す。
2. 保留ブランチを新条件で判定: muse/m8-explosher 19572dd12（補充離脱の振動修正、テスト e2cca7519）、muse/m7d-explosher 14a0471ac（ゴースト保持のレビュー修正）。muse/m4c-inkvac 9c053eca3 はスペシャル依存なので 4v4 で判定。採用済みのホクサイも新条件で再確認する。
3. 統合版で bot-* と関連 32 ファイル、canonical 全件（他の負荷を止め、setsid で起動）。
4. 最終 holdout 17101–17909（1v1、新条件）と 4v4 名前空間 v4 を workflow_dispatch で実行。独立レビュー 2 巡。報告書を最終化。
- 注意: `pkill -f`/`pgrep -f` のパターンが自分のコマンド行に含まれるとシェルごと落ちる（今回 3 回発生）。kill はスクリプトファイル経由で行う。

### 0.4 再開手順
- 証拠（報告・差分・結果 JSON・台帳）は `/mnt/workspace/.dev-state/claude/bwa-20261211/bwa-scratch.tgz` と `bwa-shared.tgz`（試合イベントは容量のため除外）。台帳は `bwa-shared.tgz` の `ledger.md`。
- Muse ブランチは actions リポジトリのローカル ref（push していない）: muse/m8-explosher、muse/m7d-explosher、muse/m4c-inkvac ほか。

## 1. 依頼の要点

- 対象: INKWAVE の Bot（スシ相手の 1v1 と 4v4）で、弱ブキごとに武器の特性を活かした戦闘判断にする。
- 制約（原文）:
  - 「武器性能そのものを強化して帳尻を合わせない。」
  - プレイヤーが知り得ない情報（隠れた敵の座標など）を使わない。
- 調査ブランチ `investigation/wide-roller-1v1-20261211`（7141993）の報告は鵜呑みにせず、生ログと実装で照合する。撤退閾値の単純変更ではなく、勝てる戦闘を続け不利な戦闘を早く避ける判断にする。
- リポジトリ規則: `actions/AGENTS.md`（本家比較の記録、参照版と測定条件の明記、`reports/inkwave-splatoon3-behavior-2026-10-02.md` の更新）、`hex-ida/AGENTS.md`（回帰テストは修正前に失敗すること、テストを弱めないこと、完了の証拠を示すこと）。
- 注意: 測定はロジックのみのヘッドレス。ブラウザ動作・実機比較は未確認。

## 2. 現在のコミット（この順）

| SHA | 内容 |
|---|---|
| f3a62cc | WIP（CI 成功 run 48680111366） |
| b879654 | 低 HP 撤退の判断 |
| 3485d86 | 測定で正の変更だけ残す＋holdout 検証（CI 成功 run 48687299462） |
| d124d8f | 低 HP の戦闘続行は次の一撃が準備できている時だけ（CI 成功 run 48690830386） |
| aefc0b4 | 報告書 2 件の追加 |
| （本コミット） | 最終版：ローラー・ブラスターを基準の撤退へ戻す、holdout シードを 11101… に変更、報告の訂正、この資料と根拠ファイル |

## 3. 採用中の変更（最終版）

- `patches/splatoon3/runtime/bot-engagement.mjs`
  - 敵の射程（`weaponThreatReach`、視認時の知覚ティックでのみ記録）。
  - `botLowHpRetreatWorthwhile`: 撤退は、敵が射程外・未視認・インク不足・次の一撃が準備未完了のいずれかの時だけ。
  - `RETREAT_UNCHANGED_FAMILIES = {shooter, dualies, roller, blaster}`（回帰 ID `DUEL-20261211-RETREAT-ROLLER-BLASTER`）。
  - `botNextHitReady`: チャージャー（装填・保持・チャージ 75% 以上）、ストリンガー（50% 以上）、スピナー（射撃中または 60% 以上）、その他（クールダウン 0.25 秒以内）。
- `patches/splatoon3/runtime/bot-weak-weapon-combat.mjs`: `shouldAllowCommonRetreat` の先頭でゲートを通す。アンカー型チャージャーのレーン監視を管理対象に入れる。
- `patches/splatoon3/bot-weak-weapon-combat-adapter.mjs`: `bots.js` の HP 20% 未満の撤退経路にもゲートを通す。
- `patches/splatoon3/runtime/bot-ai-charger.mjs`: アンカー型チャージャーのレーン監視（視線喪失後 2.4 秒、インク 30% 以上）。要素別アブレーションでレーン監視だけが効果ありと確認。
- テスト:
  - `tests/bot-weak-weapon-engagement.test.mjs`（新規）: 射程・ゲート・ready 判定・ローラー/ブラスターの基準維持・Proxy による隠れた敵の非参照。
  - `tests/bot-ai-charger-a3.test.mjs`、`tests/bot-weak-weapon-combat.test.mjs`: 既存の期待値に、契約変更を示す対の assertion を追加（元の期待値は残す）。
- `.github/workflows/inkwave-bot-weapon-duel.yml`: 1v1 の holdout を 11101,11202,11303,11404,11505、4v4 の名前空間を `bot-weapon-ai-20261211-v3` に変更。
- 報告: `reports/inkwave-bot-weapon-duel-20261211.md`、`reports/inkwave-splatoon3-behavior-2026-10-02.md`（2026-12-11 項を追記）。根拠ファイルは `reports/bot-weapon-duel-20261211/`。

## 4. 検証状況（証拠つき・未検証は明記）

| 項目 | 状態 | 証拠 |
|---|---|---|
| Bot テスト全体 `node --experimental-vm-modules --test patches/splatoon3/tests/bot-*.test.mjs` | **553/553 pass**（最終版のロジック変更後に実行） | 実行ログ（会話内）。その後の変更は workflow と報告のみ |
| 新規・変更テストが基準で落ちること | 確認済み（splatana 用テストは基準で fail を確認。ただし、その修正は採用せず撤回） | 会話内の実行結果 |
| 1v1 d124d8f（CI、dev / holdout） | 完了 | run 48690830386、`reports/bot-weapon-duel-20261211/ci-run-48690830386-1v1-*.md` |
| 1v1 ワイドローラー・ブラスターの悪化 | ローカルで再現（9 シード、未使用 4 シードでも） | `local-replication-9101-9909-roller-blaster.md` |
| 最終版でのワイドローラー・ブラスターの試合一致 | 基準と完全一致（8 試合のフィンガープリント） | `reports/bot-weapon-duel-20261211/diagnostics/identity-check-roller-blaster-9606-9707.txt` |
| 4v4 d124d8f | 完了。全系統 inconclusive | `ci-run-48690830386-4v4.md` |
| 最終版の CI（holdout 11101… / v3） | **push 後に実行される。未確認** | 次の担当者が確認すること |
| 完全な canonical パッチテスト `node --experimental-vm-modules scripts/check-inkwave-patches.mjs` | **未完了**（途中で停止。386 件は ok、2 件 not ok）。途中ログ: `reports/bot-weapon-duel-20261211/diagnostics/full-canonical-patches-INCOMPLETE.log.gz` | not ok の 2 件（`late-root-20261029`、`boss-storm-cover`）は基準 7a502bf でも同じく失敗（既存の失敗） |
| ブラウザ動作・実機比較 | 未実施 | — |

## 5. 結果の要点（詳細は報告書）

- 1v1 d124d8f（基準 7a502bf 比、8 シード）: リッター4K +0.27 [+0.12,+0.44] 改善、R-PEN/5H +0.22 [+0.03,+0.46] 改善。他は信頼区間が 0 をまたぐ。
- CI（holdout 9101–9505、未使用）: リッター4K・R-PEN・スプラチャージャーが改善。ワイドローラー −0.267、ラピッドブラスターエリート −0.132 が悪化（前者は最終版で撤回、後者も撤回）。
- 4v4 d124d8f: 全系統 inconclusive。K/D 合計比 0.977–0.981（基準と同程度）。CPU は増えていない。
- 撤回した変更:
  - 3485d86 の「HP 低下時は一律で戦闘続行」: CI で悪化（フルイド V、ハイドラント、ラピッドブラスター）。準備判定で置き換えた。
  - 準備判定をローラー・ブラスターに適用: 悪化を再現して撤回。
  - デンタルワイパーの 80+40 コンボ受付時間の修正（Bot の時計で管理）: 改善せず（デンタルワイパー −0.077 [−0.189, +0.013]）。差分は `reports/bot-weapon-duel-20261211/rejected-splatana-combo-window.diff`。
  - スピナーのレーン監視: 悪化（イグザミナー 0.706 → 0.526）。
  - ワイドローラーの 9 m 上限、チャージャーの B/C/D/E 変更: 効果なし、または悪化。

## 6. 残課題（優先順）

1. **最終版の CI 結果を確認する**（push で走る run。holdout 11101… / v3 の 1v1 と 4v4）。悪化があれば該当ブキを調べ、基準へ戻すか判断する。
2. **完全な canonical パッチテストを通す**。`scripts/check-inkwave-patches.mjs` を全件実行し、not ok の 2 件が基準でも失敗することを記録する。新たな失敗が出なければ完了扱いにできる。
3. **デンタルワイパー（`s3-saber-heavy`）**: 6–12 m で始まる交戦の勝率が 12%。立ち位置の判断（スシ射程外で待つか、6 m 以内へ潜伏接近するか）を作り直す必要がある。
4. **ワイドローラー・筆 3 種・フルイド V**: 相手の先制が多い（ワイドは 96/136）。接触前の移動経路と速度の制御が必要。
5. **イグザミナー（`s3-spinner-hypershort`）**: フルチャージ 120F のため、準備判定が厳しすぎる可能性。近距離の 34% チャージでの射撃を準備済みとみなすかを検討。
6. **エクスプロッシャー**: 6 m 未満の接触で 0/22。近距離の行動が未設計。
7. 4v4 は出場数が少なく、ブキ単位の判定ができない。判定に必要な出場数を増やす。

## 7. 再現手順

```sh
# 1v1（基準と候補を別ディレクトリにチェックアウトして実行）
node scripts/benchmarks/bot-duel-1v1.mjs --repo <checkout> --weapons all \
  --seeds 101,202,303,404,505,606,707,808 --workers 4 --out-json out.json --events-dir ev --resume
node scripts/benchmarks/bot-duel-compare.mjs base.json cand.json --md compare.md
# 単体回帰
node --experimental-vm-modules --test patches/splatoon3/tests/bot-*.test.mjs
# 完全な canonical パッチテスト（時間がかかる。INKWAVE_TEST_SCRATCH は作業ディレクトリに設定）
INKWAVE_TEST_SCRATCH=<dir> INKWAVE_TEST_CONCURRENCY=3 node --experimental-vm-modules scripts/check-inkwave-patches.mjs
```

- 計測器の注意: 旧版は同ティックの弾の命中を誤って対応付けていた（エクスプロッシャー等が 0% と記録された）。修正済みの計測器でのみ命中率を比較すること。
- 生のイベントファイル（gz）はスクラッチ領域にあり、リポジトリには含めていない（容量と一時性のため）。再現は上記コマンドで行う。
- holdout シードは判断に使うと「消費」される。次の検証では、これまで使っていない新しいシードを使い、名前空間を変えること（既に 7101–7505、9101–9909、11101–11505 を使用済み）。

## 8. 守るべき規則（要点）

- PR は依頼がない限り作らない。push はこのブランチのみ。force push・空コミットによる CI 再実行はしない。
- コミットメッセージに、モデル名などのモデル識別子を含めない（システム規則）。`Claude-Session` 行は付けてよい。
- 目的は「武器性能の強化で帳尻を合わせない」こと。Bot が知り得ない敵の実座標・速度・形態を参照しない。
- 完了を主張する前に、実行したコマンドと結果を示す。実行していない検査は「未実施」と書く。
