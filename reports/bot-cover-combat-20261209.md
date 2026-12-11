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
- **実行環境**: Node `v22.23.5` (`/home/spark/node22/bin/node --experimental-vm-modules`), Linux x64, 2 vCPU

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
  /home/spark/node22/bin/node /tmp/inkwave-wt/pr2089/scripts/benchmarks/bot-validation-harness.mjs \
    --mode abba-cpu --cohort ranked --split dev --seconds 15 --workers 1 --abba-rounds 1 \
    --repo-a /tmp/inkwave-wt/main --repo-b /working_dir/c_34f6372f0f4f787a/actions \
    --out-json /tmp/abba-cpu-main-vs-cand.json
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
  /home/spark/node22/bin/node /tmp/inkwave-wt/pr2089/scripts/benchmarks/bot-validation-harness.mjs \
    --mode sweep --cohort ranked --split holdout --seconds 90 --workers 2 --trace \
    --repo <REPO> --out-json <OUT_JSON>
  /home/spark/node22/bin/node /tmp/inkwave-wt/pr2089/scripts/benchmarks/bot-validation-ablation.mjs \
    --mode compare --base /tmp/holdout-main-40.json --cand /tmp/holdout-cand-40.json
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
- 回帰・契約テスト（`/home/spark/node22/bin/node --experimental-vm-modules --test`）: **145 / 145 PASS**（`6511a19e9` 時点 139/139 PASS ＋ PR #2095 レビュー修正後 `R4-15`〜`R4-20` 追加で 145/145 PASS）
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
