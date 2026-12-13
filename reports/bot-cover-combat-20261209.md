# INKWAVE PR #2094 後続改善検証レポート (`bot/gemini-cover-combat-20261209`)

## 1. 基準リビジョンと検証環境
- **Base (`origin/main`)**: `cfd3aebd5eb436e4b8dc03fd277c0c9ca16877ae`
- **PR #2094 原案 (`bot/ranked-cover-combat-20261208`)**: `f636adb0a0487c4a4705ee45fdfca5f2276548a8`
- **PR #2089 独立検証基盤**: `3ac75e314aff9a3487adf0783dfe1e2ca1f84355`
- **PR #2091 参照用 (読み取り専用)**: `36b919562bccaef7e7c2c4da8c34796628e556b6`
- **PR #2093 参照用 (読み取り専用)**: `1b4d655b7b4cdbc9d0f1511d707d7c160807bc58`
- **ベンチマーク計測時コード HEAD**: `6511a19e9b5e29969fc8be194db4e31c51598515`（ABBA CPU / holdout 計測実施）
- **PR #2095 レビュー修正後（Round 2 専任修正）**: `R4-15`〜`R4-27` 追加・関連テスト全件合格（下記「7. PR #2095 レビュー指摘対応」参照）。**大規模計測（ABBA CPU / holdout 32 ペア/ルール）は本修正後 HEAD では未実施**。
- **検証基盤ハッシュ (`harnessSha256`)**: `141cff166ca2e1cc687eb7f5095c594c1ca88ba67f73f0463907182ac100c422`
- **実行環境**: Node `v22.23.5`（`node --experimental-vm-modules`。README の Node.js 22.12 以上）, Linux x64, 2 vCPU

## 2. 変更スコープ（#2094 所管のみ、#2090/#2092・`inkwave-public/` 非接触）
- `patches/splatoon3/runtime/ranked/bots.mjs`
- `patches/splatoon3/runtime/bot-cover-combat.mjs`
- `patches/splatoon3/runtime/bot-cover-perception.mjs`
- `patches/splatoon3/runtime/bot-cover-ballistics.mjs`
- `patches/splatoon3/runtime/bot-cover-peek.mjs`
- `patches/splatoon3/runtime/bot-cover-terrain.mjs`
- `patches/splatoon3/tests/bot-cover-round{1,3,4}-regressions.test.mjs`
- `reports/inkwave-splatoon3-behavior-2026-10-02.md`
- `reports/bot-cover-combat-20261209.md`

## 3. 原因特定・仮説採否ログ（5並列調査＋相互批判＋敵対的レビュー）
| 仮説 / 指摘 | 判定 | 根拠・処置 |
|---|---|---|
| `towerApproachPath` の無条件 A* ループおよび毎ティック `nav.nodes.every` がヤグラ CPU 悪化の主因 | **採択** | `isStandardGraph` (`withPathMemo` かつ `Array.isArray(nav._pathMemo)`) に限定した非負グラフメモ化・`lowerScore` 昇順枝刈り、`alreadyRiding` 先行判定・デッキ端 `pathDone` 60Hz 再探索抑制を実装 |
| `botCoverTailFireGuard` による過剰な塗り射撃抑制（`aimPitch` / 経路塗り / Splatana チャージ） | **採択** | 敵インク足元クリアを `aimPitch <= -0.55` に限定し、射程外移動中の下方経路塗り・Splatana チャージホールド・Brella 展開 (`canopy?.open && !canopy.launched`) を保護 |
| `evaluateLobClearance` の仮想低速 `p2` 弾道による壁撃ち許容漏れ | **採択** | 実弾道 `p1` (`base.speed`) のみで曲射クリアランスを厳密判定するよう修正、ターゲット切替時に `_lobCache.tick = -999` を無効化 |
| ガチルール積極進行中の高台クランプ（`_terrainAnchorY`）が降りるべき前線押し上げを阻害 | **採択** | `paint`/`ride`/`carry`/`collect`/`barrier`/`throw` 時は `< 15.0m` の高台クランプを解除、長距離アンカーもリップ衝突 `1.25s` で解放 |
| `wasSuppressedRetreat` 維持による 1.5〜3.6s 無抵抗ロックアウト / 30Hz `retreat`-`duel` 振動 | **採択** | `preCanRetreat` / `_rankedRetreatBlockT = 1.5s` / スコープ付き `fireDiscipline: 0`（`finally` 復元）および更新後正規化で双方を完全解消 |
| `bot-cover-peek.mjs` 状態機械の `lockT` リセット漏れ・ブロック切替時 `hasPeek`/`hasHide` 残留・ストリンガー `OPEN->PEEK_OUT` 停滞 | **採択** | `SHOOT` での `lockT = 0` リセット撤去、`selectPeekEdge` 失敗・`occluderBlock` 変更・遠距離 `hidePos` 棄却時の `hasPeek`/`hasHide` 初期化、`needPeekOut && isLobOrBrawl` フォールバック追加 |
| 武器性能・エイム・反応速度バフや壁越し索敵による K/D 回復 | **却下** | アンチチート契約違反のため不採用（`bot-ai-anti-cheat.test.mjs` 全件合格を維持） |

## 4. 独立敵対的レビュー（スワップロール）収束履歴
- **Round 1** (on `e4a21d214`): 10+ 件指摘 → `9a8cba974` で全修正
- **Round 2** (on `9a8cba974`): 6 件指摘 → `58da22488` で全修正
- **Round 3** (on `58da22488`): R3-A 2 件, R3-B 0 件, R3-C 2 件 → `f4b69d233` / `bdebb706c` で全修正＋`R4-13`/`R4-14` 追加
- **Round 4** (on `bdebb706c`): 全 3 名 `SUBSTANTIVE_BUGS: 0`
- **Round 5** (on `bdebb706c`): R5-B 0 件, R5-C 0 件, **R5-A 1 件**（`wasSuppressedRetreat` 無抵抗ロックアウト）→ `6511a19e9` で修正＋`R4-13` 行動テスト化
- **Round 6** (on `6511a19e9`): R6-A `0`, R6-B `0`, R6-C `0`
- **Round 7** (on `6511a19e9`, 同一 HEAD で 2 ラウンド連続): R7-A `0`, R7-B `0`, R7-C `0` (**収束ゲート達成**)

## 5. 最終計測結果（#2089 検証ハーネス）

### 5.1 静穏単一ワーカー ABBA CPU 比較 (`main` vs `6511a19e9`)
- コマンド:
  ```bash
  # --repo-a: cfd3aebd5 (main) のチェックアウト、--repo-b: 6511a19e9 のチェックアウト
  node scripts/benchmarks/bot-validation-harness.mjs \
    --mode abba-cpu --cohort ranked --split dev --seconds 15 --workers 1 --abba-rounds 1 \
    --repo-a <cfd3aebd5 のチェックアウト> --repo-b <6511a19e9 のチェックアウト> \
    --out-json abba-cpu-main-vs-cand.json
  ```
- 定常状態 (`stageCold` 除外、各 70 試合):
  - **`wallMsPerTick` 平均**: `8.8436 -> 5.8465 ms/tick` (**`-2.9971 ms`, `-33.89%`**)
  - **`wallMsPerTick` 中央値**: `6.5637 -> 5.6964 ms/tick` (`-13.21%`)
  - **`wallMsPerTick` P95**: `33.1150 -> 8.2419 ms/tick`
  - **`cpuAuxMsPerTick` 平均**: `4.9484 -> 3.5228 ms/tick` (`-28.81%`)
  - **`cpuAuxMsPerTick` 中央値**: `3.5941 -> 3.3199 ms/tick` (`-7.63%`)
- ルール別 `cpuAuxMsPerTick` 平均 (`main -> 6511a19e9`):
  - `zones`: `3.816 -> 4.041 ms/tick` (`+5.89%`)
  - **`tower`**: `8.953 -> 3.804 ms/tick` (**`-57.51%`**; `wallMean 15.439 -> 6.433 ms/tick`, `wallMed 8.433 -> 6.138 ms/tick`)
  - `rainmaker`: `3.209 -> 3.227 ms/tick` (`+0.54%`)
  - `clams`: `3.250 -> 3.279 ms/tick` (`+0.91%`)

### 5.2 未使用 `holdout` 90s 4v4 ペア比較 (`main` vs `6511a19e9`)
- コマンド:
  ```bash
  # main (cfd3aebd5) のチェックアウトで holdout-main-40.json を作る
  node scripts/benchmarks/bot-validation-harness.mjs \
    --mode sweep --cohort ranked --split holdout --seconds 90 --workers 2 --trace \
    --repo <cfd3aebd5 のチェックアウト> --out-json holdout-main-40.json
  # 候補 (6511a19e9) のチェックアウトで holdout-cand-40.json を作る
  node scripts/benchmarks/bot-validation-harness.mjs \
    --mode sweep --cohort ranked --split holdout --seconds 90 --workers 2 --trace \
    --repo <6511a19e9 のチェックアウト> --out-json holdout-cand-40.json
  node scripts/benchmarks/bot-validation-ablation.mjs \
    --mode compare --base holdout-main-40.json --cand holdout-cand-40.json
  ```
- スケジュール・ショートフォール明記:
  - 全 5 ステージ (`cargo`, `halyard`, `kelpline`, `scorch`, `tidewater`) × 4 ガチルール (`zones`, `tower`, `rainmaker`, `clams`) × 2 flips = **20 ペア（40 試合/アーム、各ルール 5 ペア）**。
  - **目標 32 ペア/ルールとの差分（ショートフォール）**: `--cohort ranked` 標準スケジュールが 5 ペア/ルールであり、2 コア VM 上で 90s `--trace` 40 試合/アームに約 12〜22 分（ABBA CPU 160 試合に約 21 分）を要するため、計算時間制約上 **各ルール 5 ペア（不足 27 ペア/ルール）** で実施。よって 95% 信頼区間は `ci95_crosses_zero` (`inconclusive`)。
- 全体指標 (`main` → `6511a19e9`):
  - **塗り (`macroTurfMean`)**: `622.89 -> 629.62` (**`+6.74 pt`**, paired 95% CI `[-23.42, +37.72]`, Shooter 分母シフト `-1.52%` / `denominatorShifted=false`)
  - **K/D (`kdSumRatio`)**: `0.9368 -> 0.9260` (Splats `964 -> 939`, Deaths `1029 -> 1014`, `kdGeoMean 0.7760 -> 0.7808`, 中央値 `0.7083 -> 0.7083`)
  - **オブジェクト進行合計 (`sum(100 - count)`)**: `2558 -> 2328 (-9.0%)`（内訳: `tower 569 -> 603 (+6.0%)`、**退行あり: `zones 762 -> 577 (-24.3%)`, `rainmaker 924 -> 869 (-6.0%)`, `clams 303 -> 279 (-7.9%)`**）
  - **トレース安定性指標**: `wallPinEvents 38 -> 13 (-65.8%)`, `movementStallTicks 8273 -> 7712 (-6.8%)`, `overPaintShots 11937 -> 10496 (-12.1%)`, `wastedChargeCancel 399 -> 377`
- 武器別 塗り / K/D (`main -> 6511a19e9`):
  - `charger`: Turf `309.93 -> 415.14 (+105.21)`, ΔK/D Sum `+0.3197`
  - `s3-brush-normal`: Turf `401.60 -> 474.88 (+73.28)`, ΔK/D Sum `-0.1005`
  - `shooter`: Turf `672.69 -> 662.49 (-10.21)`, ΔK/D Sum `-0.0570`
  - `s3-stringer-short`: Turf `862.89 -> 802.76 (-60.13)`, ΔK/D Sum `-0.2731`
  - `s3-roller-wide`: Turf `867.33 -> 792.85 (-74.48)`, ΔK/D Sum `+0.1463`

## 6. テスト・品質ゲート・互換性チェック
- `npm run check:patches`: **PASS** (`INKWAVE quick checks OK: upstream compatible; reference 11.3.0`)
- 回帰・契約テスト（`node --experimental-vm-modules --test`）: **145 / 145 PASS**（`6511a19e9` 時点 139/139 PASS ＋ PR #2095 レビュー修正後 `R4-15`〜`R4-20` 追加で 145/145 PASS）
- `#2091` (`36b919562`) / `#2093` (`1b4d655b7`) 読み取り専用 `git merge-tree --write-tree` 互換性確認:
  - `#2091`: `patches/splatoon3/runtime/ranked/bots.mjs` でコンフリクト（統合時の手動マージ要）
  - `#2093`: `patches/splatoon3/runtime/ranked/bots.mjs` と `reports/inkwave-splatoon3-behavior-2026-10-02.md` でコンフリクト（統合時の手動マージ要）

## 7. PR #2095 自動レビュー指摘（Devin Review / HeyDeer）対応ログ
- **対応済（10 件）**:
  - **D1 (`bot-cover-ballistics.mjs`)**: `realRange`（`DistanceFullCharge ?? rangeMax ?? range`）を保持し、`computeRankedDuelMaxDist` で実射程上限を適用（スクイックリン等の実射程外停止を防止）。
  - **D2 (`bot-cover-combat.mjs`)**: 経路追従中（`brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target`）は `applyAntiJitterDamping` をバイパス。
  - **D4 (`bot-cover-combat.mjs` / `bot-cover-peek.mjs`)**: `opts.brellaCanopyOpen` を渡し、展開済み未射出の傘を壁クリップ抑制で閉じないよう修正。
  - **D5 / H3 (`bot-cover-combat.mjs`)**: `muzzleClear === false && canLobOverCover` 時に検証済み `lobPitch` を `outPitch` へ同期。
  - **H2 (`bot-cover-combat.mjs`)**: `_lobChargeHoldT >= 0.45` 満了でチャージ中のときは `it.squid = true` を併用し壁への誤発射を回避。
  - **H5 (`bot-cover-perception.mjs`)**: マニューバー銃口判定を次弾発射側（`hand ^ 1`）に修正。
  - **H6 (`ranked/bots.mjs`)**: `savedDodgeCd` を比較し、当フレーム発生した被弾回避ジャンプを `steerRanked` 遷移時に維持。
  - **H7 (`ranked/bots.mjs`)**: `towerApproachPath` の枝刈りを `c.lowerScore > best.score` に緩め、同点時に元の列挙順（`c.order`）を保持。
  - **H8 (`bot-cover-terrain.mjs`)**: `_terrainFlipDecayTick` により同一ティック内の `_terrainStrafeFlipCd` 二重減算を解消。
  - **H9 (`ranked/bots.mjs`)**: `preGoalNow` を 1 ティック 1 回だけ評価し `update.call` 前に `_rankedAction` / `_rankedObjectiveCarry` を先行設定。
  - **H10 (`bot-cover-ballistics.mjs`)**: `evaluateCoverBombTactic` で `isBombSegmentClear` (`skipGrates=false`) を使用し金網衝突を考慮。
- **Round 2 独立反証・追加修正（未解決 12 スレッド全件精査・対応済、回帰テスト `R4-21`〜`R4-27` 追加）**:
  - **① 視界 (`bot-cover-combat-adapter.mjs` / `bot-cover-perception.mjs`, `R4-21`)**: `BotBrain._perceive()` 実行ごとに `_coverPerceiveSeq` をインクリメントし、`updatePerceptionSnapshot()` は `_lastPerceiveSeq !== _coverPerceiveSeq` の実視認ティックでのみ `target.{pos,vel,form}` を記録。索敵間の `seeTimer > 1` ティックで遮蔽後生座標・速度・形態が漏れる問題を解消。
  - **② ボム収束 (`bot-cover-ballistics.mjs` / `bot-cover-combat.mjs`, `R4-24`)**: 1 フレーム `_bombAim`/`_releaseBomb` 依存を廃し、`_coverBomb` 状態機械で実 `aimYaw`/`aimPitch` が候補角に収束し `weaponRunner.aimingSub` が立つまで `it.sub = true` を保持してからリリース・`bombCd = 5.5` 消費、`s3SubReady.pending` 完了まで照準角を維持（キャンセル時は `bombCd` 未消費）。
  - **③ マズル実射撃方向 (`bot-cover-combat-adapter.mjs` / `bot-cover-perception.mjs`, `R4-22`)**: Hook 12（`botCoverTailFireGuard`）を `a.aimPoint.set(...)` 実行直後へ移動し、`checkLiveMuzzleWallClip(..., useAimPoint = true)` で `weapons.js` の `_aimFrom()` と同じ `muzzle -> actor.aimPoint`（距離 `>= 2.0m` かつ前方 `dot >= 0`、未満は目線平行フォールバック）を検査。
  - **④ ヤグラ搭乗中回避 (`ranked/bots.mjs`, `R4-26`)**: `dodgedThisTick` 早期 return に `!ridingTower`（`towerCombat && groundedTowerRider(...)`）を追加し、搭乗中の遠距離被弾で `holdGroundedTowerRider` がスキップされる退行を修正。
  - **⑤ カタログ曲射物理・照準収束 (`bot-cover-ballistics.mjs` / `bot-cover-combat.mjs`, `R4-23`)**: `deriveCombatBallistics()` でカタログ武器（`UnitGroupParam.Unit[0]` / `MoveParam`）の 60Hz 3 段階物理を抽出し、`testCatalogLob()`（4 ティック分割）で `proposedPitch` を優先検証。有効な武器固有照準角の上書きを防止しつつ、角度引き上げ時は実 `aimPitch` 収束まで発射を待機（上限 `0.25s`）。
  - **⑥ ストリンガー遮蔽待ち満了 (`bot-cover-combat.mjs`, `R4-25`)**: 遮蔽待ち満了時の `it.squid = true` キャンセルを `canSquidCancel`（`groundTeam !== 2 && !ground?.grate && !isTowerRider`）でガード。敵インク上では `0.75s` までホールド延長後、壁撃ちを避けて足元塗りピッチ（`-0.45`）へフォールバック。
  - **⑦ 既修正 5 件の再検証＋エッジケース補強 (`R4-17`〜`R4-20`, `R4-27`)**: 回避ジャンプ維持（`R4-20`）、ヤグラ同点順序（`R4-19`）、`_terrainStrafeFlipCd` 二重減算防止（`R4-17`＋`steerRanked` 内 `_terrainFlipDecayTick` 退避復元 `R4-27`）、金網ボム判定（`R4-18`）、`preGoalNow` 整合（`botGoal() === null` 時の残留 `_rankedAction`/`_rankedObjectiveCarry` クリア `R4-27`）を全件再現確認。
- **未実施事項の明記**: 本修正後 HEAD での大規模 ABBA CPU / holdout（32 ペア/ルール）再計測は未実施。`6511a19e9` 時点の 5 ペア/ルール holdout で確認されたエリア（`-24.3%`）・ホコ（`-6.0%`）・アサリ（`-7.9%`）の進行度退行は引き続き要追跡課題として残る。

## 8. 2026-12-11 スワーム改善・独立レビュー対応ログ（Rounds 1–8, runtime SHA `dfbf733d5`）

### 8.1 解消した欠陥・改善点および残存課題
1. **CPU オーバーヘッド削減**: `bot-cover-perception.mjs` の同一ティック銃口キャッシュ (`_coverMuzzleCache`)、`bot-cover-ballistics.mjs` の `canStringerFullChargeLob` 15Hz キャッシュ (`_strFullLobCache`)、死コード `_liveClipPass` 削除により、統制 CPU ABBA（`--workers 1`, `shooter` ミラー）で `botMs/tick` オーバーヘッドを R3 ABBA `+8.89%` → **`+7.59%`**（`tickMs/tick +2.56%`）まで削減。*残存課題*: 非シューター武器種の tick 正規化（`mean(cpuMs/ticksRun)`）対シューター相対 CPU は、ナワバリ混合（`553dbc97b`）で `stringer +18.53%`・`blaster +11.75%`、ガチエリア（`dfbf733d5`）で `dualies +40.86%`・`slosher +39.60%`・`stringer +30.94%`・`charger +22.75%`・`brush +22.17%` と大きく増加している。
2. **Blocker 修正 (`_bombDir.dot`)**: `makeScratchVec3()` に `dot(v)` を追加し、`evaluateCoverBombTactic` の `Physics.raycast` 呼び出し契約（`dir.dot(ax)`）を満たすよう修正（単体テスト検証済み）。
3. **スピナー（`splatling`）退行緩和**: `resolveWeaponFamily` 名称不一致バグ修正、射撃中（`streaming`）の `OPEN`/`SHOOT`/`PEEK_OUT` 強制横出し・射撃抑制の排除、チャージ／射撃中の `applyAntiJitterDamping` 除外、高台接近時解除およびリップ干渉 `0.30s` 横移動解除＋水没落下ガード（`gy > fallDeathY + 0.35`）を実装。`s3-spinner-hyper` の R1 `-8.50% worse` は `-5.55% ns` に、`s3-spinner-hypershort` の塗りは `-0.37% ns` に緩和された。*残存課題*: K/D（`hyper 0.94 -> 0.71`, `hypershort 0.57 -> 0.45`）・勝利数（`hypershort` bot 勝利 `12 -> 4`）・水没（`hypershort 0 -> 4`）は依然として低下が残る。
4. **チャージャー空インク連射解消・ナワバリ退行緩和**: `isChargeSpinStart`、`chargeHoldProtected`、`HIDE` 中の射撃維持（`OPEN -> HIDE` / `HIDE` 継続 / `HIDE -> PEEK_OUT`）に `actor.ink >= 2` ガードを追加し、ナワバリ `turfPeekOnly` の 2 回目逆側フリップを省略。全 66 ブキ ナワバリ混合の `inkEmptyFireTicks` を `49` → **`5`**（ベースライン `4` と同等）、チャージャー塗りを `-108.7 SIG-` → **`-58.9 ns`** に回復。
5. **ワイパー（`splatana`）の近接除外**: フデ同様に `evaluateCoverPeek`・直撃壁クリップ抑制・高台固定（`canHoldHighGround` 含む）から除外し、ナワバリ混合の有意悪化 (`-135.4 SIG-`) を `-118.8 ns` に緩和。*残存課題*: ナワバリ（`-12.58% ns`, K/D `0.76 -> 0.39`）およびガチエリア（`-10.38% ns`, K/D `0.83 -> 0.41`）ともに塗り・K/D 低下は未解消であり、引き続き要追跡。
6. **状態リセット＆テスト健全性**: `botCoverReset` の残留フィールド全初期化、`resetToOpen(st, true)` の `damagedEdgeSide/T`, `scanCooldown`, `prevCharging` 初期化、`bot-cover-round1-regressions.test.mjs` の引数順修正・正対照テスト追加・`HIDE` 空インク／水没ガード回帰テスト拡充（計 **89/89 PASS**、`test:direct-source` **23/23 PASS**）。

### 8.2 検証ベンチマーク結果（vs `origin/main` `7a502bf9a`, 全件 `taskId` 整列集計）
| スイート | 対象 SHA | 主要指標 (`base -> cand`) | 判定・残存課題の明記 |
|---|---|---|---|
| 統制 CPU ABBA (4 shooter mirror, 60s, `--workers 1`) | `107ae2542` | `botMs/tick 584.04 -> 628.37µs (+7.59%)`, `tickMs/tick 2873.85 -> 2947.28µs (+2.56%)` | R3 ABBA (`+8.89%`) から短縮。`107ae2542..dfbf733d5` は `shooter` 経路非変更。非シューター相対 CPU は別記 |
| スピナー 5 ペア (20 tasks, 90s Turf) | `dfbf733d5` | `hyper` 塗り `1449.46 -> 1369.01 (-5.55% ns)`, K/D `0.94 -> 0.71`, botWins `16 -> 12`, `waterDeaths 1 -> 2`; `hypershort` 塗り `1309.83 -> 1305.03 (-0.37% ns)`, K/D `0.57 -> 0.45`, botWins `12 -> 4`, `waterDeaths 0 -> 4`; `shooter` 塗り `+1.18%`, K/D `1.34 -> 1.74`, botWins `52 -> 64`, `waterDeaths 9 -> 3` | R1 `hyper -8.50% worse` 解消。一方 `hypershort` 勝利・水没・両スピナー K/D 低下が残存 |
| 全 66 ブキ ナワバリ混合 (24 tasks / 192 bot-games, 60s) | `553dbc97b` | 全体塗り `1041.29 -> 1048.86 (+0.73% ns)`, K/D `0.984 -> 0.984`, `inkEmptyFireTicks 4 -> 5`, `waterDeaths 7 -> 6`, `slosher +164.1`（bootstrap 95% CI `[+2.17, +331.46]` `SIG+`／t-CI `[-17.35, +345.47]` `ns` の境界） | 全 11 武器種 `SIG-` **0 件**。残存: `splatana -118.8 (-12.58% ns, K/D 0.76 -> 0.39)`、対シューター相対 `cpuMs/tick`（`stringer +18.53%`, `blaster +11.75%`） |
| 全 66 ブキ ガチエリア (24 tasks / 192 bot-games, 60s) | `dfbf733d5` | 全体塗り `818.71 -> 833.21 (+1.77% ns)`, エリア進行 `sum(100-counts) 1136 -> 1092 (-3.87%, mean/game 47.33 -> 45.50, CI [-10.21, +6.83] ns)`, `inkEmptyFireTicks 6 -> 3`, `waterDeaths 1 -> 0`, `charger +154.4 SIG+` (K/D `0.41 -> 1.32`) | 全 11 武器種 `SIG-` **0 件**。残存: エリア進行 `-3.87% ns`、K/D 低下（`shooter 1.55 -> 0.95`, `brella 0.93 -> 0.55`, `roller 1.31 -> 0.76`, `splatana 0.83 -> 0.41`）、対シューター相対 `cpuMs/tick`（`dualies +40.86%`, `slosher +39.60%`, `stringer +30.94%`, `charger +22.75%`, `brush +22.17%`） |

*計測条件の注記*:
- `553dbc97b..dfbf733d5` の実行差分はガチルール専用 `HIDE` 状態の空インクガードと未参照 `profile.canHoldHighGround` 整合のみであり、ナワバリ混合 (`turfPeekOnly=true`) の実行パスには影響しない。
- スピナー 5 ペア・全 66 ブキの base JSONL は `--workers 2`、cand JSONL は `--workers 4` で取得したため、絶対 `cpuMs` の直接比較は統制 CPU ABBA（`--workers 1`）のみを根拠とし、66 ブキでは同一実行内の対 `shooter` 相対 CPU 比率のみを比較している。

---

## Follow-Up PR 検証・改善記録（2026-12-12, `bot/gemini-cover-followup-20261212`, runtime SHA `a7c9f0bc1`, base `7318cb400`）

PR #2095 (`7318cb400`) で残存していた 3 つのトレードオフ（ガチエリア非シューター CPU、`s3-spinner-hyper` / `s3-spinner-hypershort` の K/D・水没死、`splatana` の塗り・K/D）を深掘りし、独立したフォローアップ PR として修正・検証した。

### 実施した修正（`7318cb400..a7c9f0bc1`）
1. **ガチエリア非シューター CPU 最適化**:
   - `bot-cover-perception.mjs`: マニューバー 2 丁の交互ハンド呼出による 1 スロット `_coverMuzzleCache` スラッシングを解消するため `_coverMuzzleCache0` / `_coverMuzzleCache1` の 2 スロット化、およびナワバリ／筆転がし中（`!G?.match?.ranked || brain._brushHoldKid`）の未使用 15Hz 銃口プローブを省略（ガチマッチのフデカバーボム判定は維持）。
   - `bot-cover-peek.mjs` / `bot-cover-combat.mjs`: `botCoverResetSteerState(brain, preserveCooldowns = true)` でガチ非交戦フレーム時の `scanCooldown` / `failCd` 60Hz リセットを防止（完全リセット `botCoverReset` では `false` を渡し全キャッシュを初期化）。
   - `bot-cover-ballistics.mjs`: `testCatalogLob`（72 ステップ）および `validateCoverBombArc`（180 ステップ）の二重物理積分ループを `Float64Array` ウェイポイント記録による単一パス化、`evaluateLobClearance` のストリンガー `speedKey` をフルチャージ識別付き量子化（フルチャージ時は `10000 + Math.round(speed)`、途中は `Math.round(speed * 0.25)`）、`canCatalogLobAtPitch` に 4 ティックキャッシュ（`actor._catLobAtPitchCache`）を追加。
2. **スピナー（`s3-spinner-hyper` / `s3-spinner-hypershort`）K/D・水没死改善**:
   - `bot-cover-combat.mjs` / `bot-cover-peek.mjs`: 遮蔽裏（`muzzleClear === false`）からのスピン開始 `isChargeSpinStart` / `splatlingSpinStartProtected` を保護、意図的途中リリース `splatlingIntentionalRelease`（`charge >= 0.30`）と近距離カイト `splatlingCloseKite`（`dist < effRange * 0.55`）で `PEEK_OUT` の強制横出し・射撃抑制を回避。射撃中の壁クリップ解除（`0.20s` 維持）は `verticalWallOnly = true` として床・縁かすりを除外。
   - `bot-cover-ballistics.mjs`: ハイドラント（`s3-spinner-hyper`）の 55% インク消費オートボムによるメインチャージ阻害を防ぐため `evaluateCoverBombTactic` から除外。
   - `bot-cover-terrain.mjs` / `bot-cover-peek.mjs`: 高台落下判定 `safeDrop` の `fallDeathY` 参照先を実エンジン経路 `G?.PLAYER?.fallDeathY`（`-1.45`）に修正し、`landDist = look + 1.1`・`_wet`・`_nearWater(1.5)`・解除時速度減衰（`move * 0.35`）を追加。`clampCombatMoveClearance` の壁スライド 2 方向に `_wet` チェック、`selectTacticalRetreatGoal` に 1/4 点 `_wet`・中間点 `retreatMaxDy`、`scoreCoverSpot` の `!isHide && !outSafe` を `-Infinity` 厳格拒否化。
3. **`splatana` アブレーション検証結果**:
   - Round 1 (`ce8a26141`)・Round 2 (`ae497b17c`) で `splatana` 専用の `applyAntiJitterDamping` / `lowGroundMaxDy` / 近接段差ジャンプバイパスを試行したところ、`s3-saber-normal`（`-5.08% worse` / `-3.88% worse`）と `s3-saber-lite`（`-3.49% inconclusive` / `-7.57% worse`）の被ダメ・デスが増悪。Round 3 (`63a7676cf`) でこれら `splatana` 専用バイパスを撤回した結果、`worse` 判定は 0 件となり `s3-saber-normal` / `s3-saber-heavy` ともベース比プラスに回復した。

### 回帰テスト・監査結果（`a7c9f0bc1`）
- `node --experimental-vm-modules --test patches/splatoon3/tests/bot-cover-*.test.mjs`: **94/94 PASS**（新規 `bot-cover-followup-regressions.test.mjs` 5 件追加）
- `npm run test:direct-source`: **23/23 PASS**
- `npm run check:patches` / `npm run audit:migration`: **PASS**
- `git diff origin/main...HEAD -- inkwave-public patches/splatoon3/upstream-lock.json`: **0 行**

### ペア A/B ベンチマーク結果（対 PR #2095 base `7318cb400`, 全条件 `--workers 4`・`taskId` 厳密照合）

#### 1. スピナー 5 ペア（ナワバリ 90s, 20 タスク, `7318cb400` vs `ce8a26141` — `ce8a26141..a7c9f0bc1` は `splatana` / `brush` 経路のみ変更のため `spinners5` 実行経路は同一）
| ブキ | n | 塗り (B→C) | Δ% [Δp 95% CI] | K/D (B→C) | ΔK/D CI | デス (B→C) | 水没死 (B→C) | 空撃ち (B→C) |
|---|---:|---|---:|---|---|---|---:|---:|
| `s3-spinner-hyper` | 40 | `1369.01 → 1407.65` | `+2.82%` `[-119.5, 196.78]` | **`0.71 → 1.08`** | **`[0.19, 0.61]` (有意改善)** | `3.33 → 2.53` | `2 → 1` | `0 → 0` |
| `s3-spinner-hypershort` | 40 | `1305.03 → 1312.35` | `+0.56%` `[-56.16, 98.87]` | `0.45 → 0.44` | `[-0.13, 0.11]` (ns) | `4.78 → 5.00` | **`4 → 1` (-75%)** | `0 → 0` |
| `shooter` | 80 | `1517.24 → 1500.04` | `-1.13%` `[-87.23, 53.0]` | `1.74 → 1.50` | `[-0.72, 0.19]` (ns) | `2.29 → 2.50` | `3 → 3` | `0 → 0` |

#### 2. ワイパー 4 ペア（ナワバリ 60s, 24 タスク, `7318cb400` vs `63a7676cf` — `63a7676cf..a7c9f0bc1` は `brush` 経路のみ変更のため `splatana4` 実行経路は同一）
| ブキ | n | 塗り (B→C) | Δ% [Δp 95% CI] | K/D (B→C) | ΔK/D CI | デス (B→C) | 水没死 (B→C) | 判定 |
|---|---:|---|---:|---|---|---|---:|---|
| `s3-saber-normal` | 32 | `856.23 → 862.07` | `+0.68%` `[0, 11.68]` | `0.35 → 0.42` | `[0, 0.16]` | `2.06 → 2.06` | `0 → 0` | inconclusive |
| `s3-saber-heavy` | 32 | `808.04 → 814.73` | `+0.83%` `[0, 20.07]` | `0.37 → 0.37` | `[-0.01, 0]` | `2.59 → 2.53` | `3 → 4` | inconclusive |
| `s3-saber-lite` | 32 | `932.11 → 899.99` | `-3.45%` `[-96.34, 0]` | `0.37 → 0.33` | `[-0.12, 0]` | `2.63 → 2.94` | `3 → 4` | inconclusive |
| `shooter` | 96 | `1197.55 → 1200.17` | `+0.22%` `[-11.57, 24.03]` | `2.47 → 2.48` | `[-0.31, 0.30]` | `0.96 → 0.98` | `7 → 5` | inconclusive |

#### 3. ガチエリア 24 タスク（60s, 192 bot-games, `7318cb400` vs `a7c9f0bc1`）
- **全体**: エリア進行 `sum(100-counts)` **`1092 → 1135 (+3.94%)`**、平均塗り `833.21 → 827.56 (-0.68%)`、全体 K/D `1.00 → 1.00`、水没死 `0 → 0`、空撃ち `3 → 3`、全体 CPU `806.12 → 808.95 µs/aliveTick (+0.35%)`（`565.26 → 571.39 µs/tick +1.08%`、非 ABBA）。
- **ブキ種別 CPU（`µs/aliveTick` / `µs/tick`）と戦闘成績**:
  - `brella` (`n=12`): CPU **`-5.43%`** (`829.0 → 784.0 µs/aliveTick` / `552.4 → 522.7 µs/tick -5.39%`), turf `801.9 → 826.7 (+3.1%)`, K/D `0.55 → 0.59`
  - `slosher` (`n=20`): CPU **`-4.92%`** (`961.2 → 913.9 µs/aliveTick` / `689.1 → 637.7 µs/tick -7.46%`), turf `1051.7 → 995.4 (-5.4%)`, K/D `1.23 → 0.94`
  - `dualies` (`n=18`): CPU **`-3.33%`** (`849.1 → 820.8 µs/aliveTick` / `587.6 → 572.3 µs/tick -2.60%`), turf `747.1 → 733.8 (-1.8%)`, K/D `1.00 → 0.93`
  - `splatana` (`n=8`): CPU **`-3.10%`** (`695.4 → 673.9 µs/aliveTick` / `454.9 → 466.1 µs/tick +2.46%`), turf `711.7 → 731.3 (+2.7%)`, K/D `0.41 → 0.45`
  - `stringer` (`n=12`): CPU **`-0.46%`** (`929.0 → 924.6 µs/aliveTick` / `704.3 → 656.1 µs/tick -6.85%`), turf `972.2 → 811.8 (-16.5%)`, K/D `1.39 → 0.62`
  - `splatling` (`n=18`): turf **`1083.2 → 1219.6 (+12.6%)`**, K/D **`0.86 → 1.12`**, CPU `671.0 → 703.7 µs/aliveTick (+4.87%)` / `473.7 → 514.5 µs/tick (+8.61%)`
  - `charger` (`n=24`): turf `630.3 → 622.2 (-1.3%)`, K/D `1.31 → 1.50`, CPU `869.1 → 881.2 µs/aliveTick (+1.40%)` / `653.4 → 688.1 µs/tick (+5.31%)`（`charger_scope` `n=4`: turf `587.6 → 471.9`, K/D `1.36 → 1.20`, CPU `671.7 → 685.6 µs/aliveTick +2.08%`）
  - `blaster` (`n=22`): turf `679.2 → 714.4 (+5.2%)`, K/D `1.06 → 1.26`, CPU `818.5 → 860.6 µs/aliveTick (+5.14%)`
  - `roller` (`n=12`): turf `851.5 → 804.9 (-5.5%)`, K/D `0.76 → 0.90`, CPU `707.0 → 747.8 µs/aliveTick (+5.77%)`
  - `brush` (`n=6`): turf `723.9 → 672.4 (-7.1%)`, K/D `1.27 → 1.06`, CPU `612.6 → 679.2 µs/aliveTick (+10.86%)`
  - `shooter` (`n=36`): turf `889.8 → 891.1 (+0.2%)`, K/D `0.95 → 1.02`, CPU `753.3 → 761.3 µs/aliveTick (+1.06%)`

### 残存するトレードオフと測定限界（正直な開示）
- `s3-spinner-hypershort` の水没死は `4 → 1` (-75%) と大きく改善したが、K/D は `0.45 → 0.44`（横ばい・統計的非有意）。
- `s3-saber-lite` は `splatana4` で `-3.45%`（inconclusive、`Δp 95% CI [-96.34, 0]`、4 ペア中 1 ペアの変動由来）および水没死 `3 → 4`。
- ガチエリア 24 タスクの小標本ブキ種では `stringer` (`n=12`) の塗り・K/D 低下（`972.2 → 811.8`, `1.39 → 0.62`）および `brush` (`n=6`)・`splatling` (`n=18`) の非 ABBA `µs/aliveTick` 上昇が見られる。絶対 CPU 時間の厳密検証には `--workers 1` 統制 ABBA が別途必要。


## 2026-12-12 Follow-up Round: Open-PR Compatibility Audit, Rainmaker Recovery, Charge Safety & Hotpath CPU (`64f9abfc0` + `4531e5a5c`)

### Open-PR Integration Guardrails (15 Other Open PRs Audited)
- **Competing (mutually exclusive with #2095)**: `#2100` (sibling branch), `#2104` (narrow ranked-only cover alternative).
- **Complementary PRs**: `#2103` (Draft, upstream `bots.js` restore + `ranked/bots.mjs` `clamThrowReady`/`savedDropUnsafe`/`_nvBlocked`), `#2101` (Tidewater Plaza v2), `#2105` (Wide Roller paint recovery), `#2108` (hair art), `#2119` (bot motion look-ahead), plus 8 zero-overlap PRs (`#2106`, `#2109`, `#2111`–`#2113`, `#2116`–`#2118`).
- Preserved all integration anchors: 0 edits to `inkwave-public/src/game/bots.js`, `const refill = ...` / `clamThrowReachable` / `_rankedThrowCd` / `savedDropUnsafe` / `_nvBlocked` untouched, and `bots.js` anchors for `#2105` untouched.

### Runtime Fixes
- **Rainmaker Progress & Stall Recovery**: Exempted `rainmakerCarrier` and `action === 'barrier'` from `botCoverPreTailClearance` in `steerRanked`; exempted `brain._rankedAction === 'barrier'` from `botCoverTailFireGuard`; disabled `anchorHoldOnly` stationary freeze in `engine.mode === 'rainmaker'` so backline escorts advance with the push; excluded `pickup`/`collect` from ranked duel range extension/lock and prevented `retreat -> fight -> ranked` double mode flip.
- **Splatling / Stringer Charge Safety**: Capped Ranked Splatling `HIDE` `maxHold` (`<= 1.15s`), released Splatling `HIDE` hold and `botCoverTailFireGuard` forced-hold when damaged (`hp < 55%/70%`) or under recent fire (`lastDamage < 0.35s/0.45s`), and aligned Stringer `HIDE` `readyThresh` (`0.42` Wellstring, `0.50` other Stringers) with `#2110`.
- **Hotpath CPU**: Added O(1) clean fast-path in `botCoverResetSteerState`, empty-target fast-exit in `updatePerceptionSnapshot`, flat-ground fast-exit in `evaluateElevationPosture`, `seg2_aimClip` gating in `ranked`/`paint`/`splatana`, chest-to-muzzle LOS memo in `getActorMuzzlePos`, and same-tick ray memo (`_liveClipCache`) in `checkLiveMuzzleWallClip`.

### Post-Fix Verification (`origin/main` `373079b5f` vs Pre-Fix `b187a2d0d` vs Post-Fix `4531e5a5c`)
- **Rainmaker (6 pairs / 12 matches, 60s, `--workers 2 --trace`)**:
  - Mean Total Progress: `35.25` (main) -> `26.25` (pre-fix, -25.5%) -> **`33.58`** (+27.9% recovery, -4.7% vs main)
  - Mean Max Team Progress: `26.83` (main) -> `23.75` (pre-fix, -11.5%) -> **`29.33`** (+23.5% recovery, **+9.3% above main**)
  - Splatling `wastedChargeDeath`: `3` (main) -> `7` (pre-fix) -> **`2`** (better than main; total `wastedChargeDeath` `26 -> 18`, -30.8%)
  - `dryFireTicks`: `13` (main) -> `36` (pre-fix) -> **`19`** (-47.2%); `movementStallTicks`: `8,718 -> 7,560` (-13.3%); `ledgeStallEvents`: `126 -> 111` (-11.9%); `wallPinEvents`: `1`.
- **Clam Blitz (6 pairs / 12 matches, 60s, `--workers 2 --trace`, `64f9abfc0`)**:
  - Mean Total Progress: `36.58` (main) -> `46.00` (pre-fix) -> **`44.17`** (**+20.7% above main**)
  - `movementStallTicks`: `454` (main) -> `280` (pre-fix) -> **`171`** (**-62.3% vs main**); Splatling `wastedChargeDeath`: `10 -> 6` (-40%); `wallPinEvents`: `7 -> 2` (-71.4%).
- **CPU Profile (5,400 ticks mixed Ranked Zones + Rainmaker, V8 `--cpu-prof`)**: `bot-cover-*` inclusive CPU is **`2.57%`** of total simulation CPU (`2.36%` self).
- **Tests & Audits**: 212/212 bot/ranked/anti-cheat tests PASS (including Follow-up 6–9), 23/23 `test:direct-source` PASS, `check:patches` OK, `audit:migration` 0 failures, 0 diff in `inkwave-public/` and `patches/splatoon3/upstream-lock.json`.


## 2026-12-12 Strict 3-Reviewer Loop (Strict Code / Anti-Cheat / Holistic Cross-Metric) — Final Verified HEAD `947581003`

> 注（2026-12-13）: この節の数値は `947581003` 時点のもの。その後の main 取り込み・レビュー修正・回帰修正と、`origin/main` `99fc15087` を基準にした再計測は末尾の「2026-12-13」節を参照。

### Independent 3-Reviewer Progression (Loop Until All 3 Independently Score 100/100)
- **R1 (`cc41252e0`)**: Code `50/100`, Anti-Cheat `66/100`, Holistic `62/100`
- **R2 (`2bc4a90b6`)**: Code `48/100`, Anti-Cheat `80/100`, Holistic `62/100`
- **R3 (`6d5866f85`)**: Code `71/100`, Anti-Cheat `92/100`, Holistic `74/100`
- **R4 (`e891d0ca2`)**: Code `96/100`, Anti-Cheat `92/100`, Holistic `78/100`
- **R5 (`ac82d0019`)**: Code `100/100`, Anti-Cheat `100/100`, Holistic `88/100`
- **R6 (`163666f5e`)**: Code `100/100`, Anti-Cheat `100/100`, Holistic `84/100`
- **R7 (`1e8e19f70`)**: Code `100/100`, Anti-Cheat `100/100`, Holistic (reverted `_rankedDuelReenterCdT` after benchmark showed thrash/stall regression)
- **R8a (`321edb541`)**: Code `86/100` (caught active-special/Zipcaster & Roller/Brush rolling clobber in hoisted ink-floor guard), Anti-Cheat `100/100`
- **R8b (`947581003`)**: **Code `100/100 (PASS)`**, **Anti-Cheat `100/100 (PASS)`**, **Holistic `100/100 (PASS)`**

### Key Final Fixes (`321edb541` + `947581003`)
- **Universal Non-Charge Ink-Floor Guard (`patches/splatoon3/runtime/bot-cover-combat.mjs`)**: Hoisted `botRefillPuddleMinInkFrac(actor.weapon)` guard above early returns in `botCoverTailFireGuard` so `_footPaint` and Ranked paint/barrier paths also avoid dry-firing, while cleanly preserving active specials (`!specialAllowsMain(actor)`), Zipcaster ready phase (`inkFuel`), Rainmaker carrier, active `charging`/`streaming`, Snipewriter loaded `rounds > 0`, open unlaunched Brella `canopy`, and active Roller/Brush `rolling` (suppresses only at `actor.ink <= 0.5`, matching `inkwave-public/src/game/weapons.js:206,214`).
- **Ranked Compact Exit Hysteresis & `!goal` Grace (`patches/splatoon3/runtime/ranked/bots.mjs`)**: Removed `_rankedDuelReenterCdT`, tuned `allowCompactExitHysteresis` to `0.30s` dwell / `+1.75m` exit margin / `seeTimer > 0.80` (`<= 0.20s` post-LOS flicker persistence on frozen `lastSeenPos`), and retained `!goal` active-target grace (`<= 0.40s` when `ngHidden || ngDist > 12`).
- **Tests (`patches/splatoon3/tests/bot-cover-followup-regressions.test.mjs`)**: Added Follow-up 19–20 behavioral regression coverage; **158/158** bot/cover/ranked/anti-cheat tests PASS (9/9 anti-cheat), **23/23** `test:direct-source` PASS, `check:patches` OK, `audit:migration` 0 failures, 0 diff in `inkwave-public/` and `AGENTS.md`.

### Final Uncontended Broad Multi-Mode Benchmarks (`947581003`, run ALONE, `--workers 2 --trace`)
- **All 4 Ranked Modes (`--cohort ranked --modes zones,tower,rainmaker,clams --ranked-pairs 4 --seconds 60`, 32 matches)**:
  - Objective Progress: `meanCombinedProgress` **`47.094`** (Zones `42.25`, Tower `56.00`, Rainmaker `47.88`, Clams `42.25`), `meanMaxTeamProgress` **`40.656`**, `koCount` **`2`** (Tower + Rainmaker).
  - Combat & Discipline: K/D **`0.9932`** (`583/587`, `kdGeoMean 0.8177`), `wastedChargeDeath` **`57`** (Splatling **`12`**, Charger `30`, Stringer `12`, Splatana `3`), `wastedChargeCancel` **`230`**, `canFireNotFiringEvents` **`225`** (`5,007` ticks), `wallPinEvents` **`6`**, `modeThrashEvents` **`302`** (`zones 76, tower 66, rainmaker 77, clams 83`), `blindTargetLeakTicks` **`0`**, `dryFireTicks` **`6`** (verified `bot-trace.mjs:801` windup measurement artifact on valid legacy `slosher: 5, roller: 1` shots; 0 real dry-fires across all families).
  - CPU `msPerTick` (harness mean / med / p95): **`3.670 / 2.740 / 12.270`**.
- **Turf War `weak17` (`--cohort weak17 --appearances 8 --seconds 60`, 34 matches)**:
  - Weak17 K/D **`0.9035`** (`206/228`, `kdGeoMean 0.8303`, Mean Turf **`905.88`**); Anchor (`shooter`) K/D **`1.0520`** (`283/269`, Mean Turf **`1169.99`**).
  - `dryFireTicks` **`0`**, `blindTargetLeakTicks` **`0`**, `wastedChargeCancel` **`100`**, `wastedChargeDeath` **`40`**, `modeThrashEvents` **`73`**, CPU `msPerTick` **`2.864 / 2.229 / 9.679`**.

## 2026-12-13 main 取り込み後のレビュー修正・回帰修正・軽量 A/B（runtime `5cd314221`, 基準 `origin/main` `99fc15087`）

### 修正内容
- **Turf スピナー回帰（CI `bot-splatling-charge`「turf Splatling bots paint lanes」）**: main 取り込み後の `a6511534` で平均塗り率が 0.838（下限 0.85）に落ちた。手元でも再現した（PR 63/0.838/下限割れ 16 件、main 58/0.889/5 件）。フック単位で二分探索し、`botCoverPostCombat` 内の `evaluateElevationPosture` を外すと main と同じ値（58/0.889/5）に戻ることを確認した。低い放出はすべて敵インク上の `_footPaint` だった。ナワバリのスピナーでは高所姿勢の評価を省いて修正し（`26f4cc295`）、テストは 58/0.889/5 で合格。
- **レビュー指摘（`3578d3c`〜`5cd314221`）**:
  - サブ取消は常にイカ入力で行う。グレーチング上ではイカになれないので、取消ホールドを保持する。
  - 投擲確定後はボム照準を固定する。
  - タイムアウトした PEEK_OUT が同じ遮蔽の端を再選択しない。
  - 対象を見失ったテンタミサイルは、照準プレビューが捉えている生存中の敵へ発射する。
  - ペンシルの装填済み弾は低インク時でも撃てる。
  - デュアル左右手の予測を実装に合わせた。
  - いずれも失敗→合格を確認した回帰テストを追加した。

### 軽量 A/B（ロジック単独・ヘッドレス、Node 22）
- **ナワバリ weak17**（8 出場・60 秒・`--workers 2`）:

  | 構成 | 平均塗り | K/試合 | D/試合 | main より悪いブキ |
  |---|---|---|---|---|
  | main `99fc15087` | 876.0 | 1.26 | 1.65 | — |
  | `a6511534` | 881.0 | 1.45 | 1.60 | 8/17 |
  | スピナー修正後 | 878.6 | 1.37 | 1.71 | 8/17 |

  ブキ別の標準偏差は約 200〜280 あり、差は判定不能（ノイズ範囲）。#2099 で記録した「8/17 ブキ悪化」はこの規模では解消・悪化とも確定できず、**未確定のまま残す**。
- **ガチ 4 ルール**（kelpline / tidewater / native mako / native sturgeon、各 2 ペア、60 秒、計 64 試合ずつ）:
  - 進行合計は main 3655、PR 3288。
  - 内訳はエリア 850→905、ヤグラ 1336→1109、ホコ 695→638、アサリ 774→636。
  - キルは 843→897（+6%）。
  - 動作指標はほぼ同じか、わずかに良い。
    - 反転 12.95→12.69 /分、イカ切替のチラつき 6.06→5.72 /分、平地ジャンプ 1.89→1.68 /分。
    - 迷い 1.42→1.28%、ループ 0.79→0.62%。
  - ただし PR 側はこの計測中にワークツリーが更新されており、ビルドが混在している。
- **最終ビルドでの再計測（ヤグラ・アサリのみ、各 3 ペア、48 試合ずつ）**:
  - ヤグラ: main 80.7±6.4、PR 74.3±6.1（−8%、約 0.7σ）。
  - アサリ: main 45.1±4.4、PR 42.2±5.5（−6%、約 0.4σ）。
  - キルは 622→638。
  - 有意差はないが、2 回の計測で同じ向きなので、**ヤグラ・アサリのカウント進行がわずかに下がる傾向を未解消の追跡課題として残す**（戦闘寄りの判断がオブジェクト関与を減らしている可能性。未検証）。

### 確認状態
- ロジック単独測定は上記のとおり実施済み。
- テスト:
  - bot-cover / anti-cheat / hidden-truth / bot-special / bot-turf-paint の 307/307 が合格。
  - `bot-splatling-charge` は 2/2 合格。
- ブラウザ実動作は未確認。
- 本家実機比較は対象外（Bot AI は INKWAVE 独自機能）。

