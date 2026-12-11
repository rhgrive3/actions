# 引き継ぎ：弱ブキ Bot 戦闘 AI 改修（2026-12-11）

対象ブランチ: `claude/bot-weapon-ai-20261211`（push 先はこのブランチのみ）
基準: main `7a502bf9a17aa3f3db3566200d01812b4e440ed3`（作業中 main は未変更）
PR: **未作成**（依頼がないため作らない。作る場合は依頼者に確認する）
HEAD: `git log --oneline -1` で確認すること（この資料を含むコミットが最新）

## 0. 第 2 セッションの最終状態（2026-12-11）

- 結果・根拠・不採用の理由・既知の制約は `reports/inkwave-bot-weapon-duel-20261211.md` の §0 にまとめた。この節は運用面の引き継ぎだけを書く。
- 最終版: このブランチの先頭（`git log --oneline -1`）。PR は未作成。
- 1v1 の測定条件は依頼者の指示で変更した。相手は黒ZAP（`s3-shooter-quickmiddle`）、両サイドともサブ・スペシャル無し（`--no-sub-special`）。CI の既定値も同じ。旧条件（スシ、サブ・スペシャル有り）の数値とは比較できない。
- シード台帳: `reports/bot-weapon-duel-20261211/seed-ledger-session2.md`。次の範囲は判断に使用済み。
  - holdout: 7101–7505、9101–9909、11101–11505、15101–15909、17101–17909、19101–19909、21101–21909、23101–23909
  - 4v4 の名前空間: v1–v4
  - 次の検証では、これらと重ならない新しい範囲を使うこと。
- 証拠ファイル（`reports/bot-weapon-duel-20261211/`）: `ci-run-48768332575-*`（最終 CI）、`final-local-*`、`gate4-*`、`gate3-*`、`p0-*`。
- 生データと Muse の報告: `/mnt/workspace/.dev-state/claude/bwa-20261211/`
  - `bwa-scratch.tgz`、`bwa-shared.tgz`、`reports/`、`gate3/`、`gate4/`、`final-local/`、`ci-48768332575/`
  - 試合イベントは容量のため一部のみ。
- Muse のブランチ（ローカル ref のみで push していない）:
  - 採用した変更の元: muse/n1-fluidv、muse/n2-examiner、muse/n2b-splatling、muse/m5-brush
  - 不採用（記録用）: muse/n3-explosher、muse/n4-saber、muse/n5-retreat、muse/m4c-inkvac ほか
- 注意:
  - `pkill -f` / `pgrep -f` のパターンが自分のコマンド行に含まれていると、自分のシェルごと落ちる。このセッションでは 3 回起きた。
  - `/tmp` は再起動で消える。長い測定の結果は NAS へ書き出すこと。
  - この CI ワークフローは同じブランチへの push で実行中の run をキャンセルする。最終 run の最中に push しないこと。
  - canonical パッチテストは、先にワークツリーで `npm ci --ignore-scripts` を実行すること。`esbuild` が無いと 9 ファイルが環境要因で失敗する（第 1 セッションの「既存の失敗」2 件もこれだった）。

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
