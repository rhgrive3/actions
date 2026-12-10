# ワイドローラー (`s3-roller-wide`) 対 スプラシューター (`shooter`) 1v1 実戦観測調査レポート

## 1. 調査条件・再現性検証

| 項目 | 実測値 |
|---|---|
| リポジトリ / 固定SHA | `rhgrive3/actions` @ `7a502bf9a17aa3f3db3566200d01812b4e440ed3` |
| 調査ブランチ | `investigation/wide-roller-1v1-20261211`（`main`無変更・PR #2103/#2104/#2105無干渉・製品AIバランス無変更） |
| ステージ | `depot`（Inkbox Depot (インクボックス倉庫) / 既存1v1・2v2専用ステージ） |
| 対戦カード | ワイドローラー (`s3-roller-wide` / `WeaponRollerWide`, サブ: `splashWall`, SP: `inkVac`) vs スプラシューター (`shooter`, サブ: `suction`, SP: `trizooka`) |
| ルール・環境 | 通常難易度Bot (`normal`) / 60Hz (`dt=1/60`) / リスポーン込み / 相手への5キル先取（環境死別計上） / 実ゲームproduction composed runtime |
| 試合構成 | 3シード (`101, 202, 303`) × 陣営反転 = **全6試合完走**（タイムアウト0試合 / 上限300秒） / 各試合独立VM (Worker thread) |
| 無摂動検証 (Bare VM比較) | **PASS**（`m01_seed101_w0`で観測フック完全OFFのBare VMと最終tick・スコア・座標・HP・インク完全一致） |
| 同シード再現性検証 (独立VM再実行) | **PASS**（`m01_seed101_w0`全tick JSONL SHA-256完全一致: `d88d46262a8975f9a9962c5a177a9700b2ab56879325afc5a0e7fa2dc66e4a9f`） |

## 2. 全6試合の対戦結果

ワイドローラーは **2勝4敗**、対相手キル数は **23 - 24**（K/D = **0.96**）、環境死はワイド **0**・スプラシューター **1** でした。全6試合がタイムアウトせず5キル先取で完走しています。

| 試合ID | Seed | ワイド陣営 | 勝者 | 対相手キル (W-S) | 環境死 (W/S) | 試合時間 | Ticks | ワイド縦振り (発射/命中/キル) | ワイド横振り (戦闘発射/命中/キル) | 塗り面積 (W/S) | SP回数 (W/S) |
|---|---:|---:|---|---|---|---:|---:|---|---|---:|---|
| `m01_seed101_w0` | 101 | Team 0 | **ワイド** | 5 - 4 | 0 / 0 | 102.75s | 6165 | 8 / 4 / 4 | 4 / 3 / 0 | 1510 / 1565 | 3 / 1 |
| `m02_seed101_w1` | 101 | Team 1 | **ワイド** | 5 - 0 | 0 / 1 | 82.10s | 4926 | 8 / 2 / 2 | 5 / 3 / 1 | 1502 / 786 | 2 / 0 |
| `m03_seed202_w0` | 202 | Team 0 | **スシ** | 3 - 5 | 0 / 0 | 125.22s | 7513 | 12 / 1 / 1 | 4 / 3 / 1 | 1687 / 2145 | 3 / 2 |
| `m04_seed202_w1` | 202 | Team 1 | **スシ** | 2 - 5 | 0 / 0 | 86.45s | 5187 | 7 / 2 / 2 | 4 / 3 / 0 | 1326 / 1587 | 3 / 3 |
| `m05_seed303_w0` | 303 | Team 0 | **スシ** | 4 - 5 | 0 / 0 | 106.72s | 6403 | 7 / 4 / 3 | 4 / 4 / 0 | 1668 / 1559 | 2 / 2 |
| `m06_seed303_w1` | 303 | Team 1 | **スシ** | 4 - 5 | 0 / 0 | 132.23s | 7934 | 9 / 4 / 3 | 2 / 0 / 0 | 1973 / 2299 | 4 / 2 |
| **合計** | - | - | **W 2勝 - S 4勝** | **23 - 24** | **0 / 1** | **635.47s** | **38128** | **51 / 17 / 15** | **23 / 16 / 2** | - | **17 / 10** |

## 3. ワイドローラー攻撃ファネル（指示 vs 武器受理 vs 実発射 vs 命中・キル）

AIの攻撃指示（`intendedMode`）と武器ランナーの実受理（`actualMode = s3SwingMode`）・実発射（`emitUnits`）を攻撃ID単位で追跡した結果です。

| 指標 | 縦振り指示 (`intended=vertical`) | 横振り指示 (`intended=horizontal`) | 実縦振り (`actual=vertical`) | 実横振り (`actual=horizontal`) |
|---|---:|---:|---:|---:|
| 総試行（攻撃ID数） | 85 | 240 | 51 | 364 |
| うち戦闘時 / 塗り時 | 76 / 9 | 58 / 182 | 36 / 15 | 26 / 338 |
| ジャンプ開始 (`jump_vert`) | 27 | 0 | 6 | 0 |
| 離陸確認 (`!grounded`) | 26 | 0 | 6 | 0 |
| **80ms離陸失敗中断** | **0** (0.0%) | 0 | 0 | 0 |
| その他ジャンプ中断 | 1 | 0 | 0 | 0 |
| ジャンプ/受理前死亡 | 5 | 2 | 0 | 0 |
| 未受理でidle復帰 | 27 | 20 | 0 | 0 |
| 武器受理 (`swingCount++`) | 45 (実縦:44 / 実横:1) | 208 (実縦:1 / 実横:207) | 51 | 364 |
| **振りかぶり中死亡 (`died_in_windup`)** | **1** | **2** | **0** | **3** |
| 実発射 (`emitUnits`) | 44 (戦闘:35) | 206 (戦闘:24) | **51** (戦闘:36) | **361** (戦闘:23) |
| インク不足減衰発射 (`depleted`) | 0 | 0 | 0 | 0 |
| 生成飛沫数 (`projSpawned`) | 264 | 3286 | 306 | 5776 |
| 命中攻撃数（1発以上ヒット） | 17 | 16 | **17** (戦闘命中率 **47.2%**) | **16** (戦闘命中率 **69.6%**) |
| 空振り攻撃数 (`whiff`) | 27 (戦闘:18) | 190 (戦闘:8) | 34 (戦闘:19) | 345 (戦闘:7) |
| キル獲得攻撃数 | 15 | 2 | **15** | **2** |
| 累計ダメージ / 命中時平均ダメージ | 1966.2 / 115.7 | 1031.2 / 64.4 | **1966.2** / **115.7** | **1031.2** / **64.4** |
| 戦闘時平均照準誤差 (`aimErr`) | 0.169 rad | 0.497 rad | 0.232 rad | 0.575 rad |

- **指示と実発射の不一致（`intendedMode !== actualMode`）**: **2件**
- **ローラー轢き接触**: 命中 2回 / ダメージ 140.0 / キル 0
- **ワイドサブ（スプラッシュシールド）**: 発射 1 / 命中 0 / キル 0
- **ワイドスペシャル（キューインキ）**: 命中 6 / ダメージ 1320.0 / キル **6**

### スプラシューター攻撃・命中サマリー

| 武器種別 | 総発射 (戦闘 / 塗り) | 命中弾数 (戦闘命中率) | 累計ダメージ (1発平均) | キル数 |
|---|---:|---:|---:|---:|
| メイン (`shooter`) | 2282 (202 / 2080) | 98 (**48.0%**) | 3528.0 (36.0) | **17** |
| サブ (`suction`) | 10 | 0 | 0.0 | 0 |
| スペシャル (`trizooka`) | - | 11 | 1658.0 | **7** |

## 4. 距離帯別の戦闘命中率とダメージ（ワイド縦・ワイド横・スシメイン）

| 距離帯 | ワイド縦: 発射 / 命中 (命中率) / 平均ダメ / キル | ワイド横: 発射 / 命中 (命中率) / 平均ダメ / キル | スシメイン: 発射 / 命中 (命中率) / 平均ダメ / キル |
|---|---|---|---|
| **0.0-3.2m** | 5 / 2 (40.0%) / 120.0 / 2 | 3 / 2 (66.7%) / 70.0 / 1 | 24 / 14 (58.3%) / 36.0 / 3 |
| **3.2-5.0m** | 11 / 7 (63.6%) / 120.0 / 7 | 6 / 5 (83.3%) / 70.0 / 1 | 51 / 36 (70.6%) / 36.0 / 6 |
| **5.0-7.2m** | 5 / 4 (80.0%) / 120.0 / 4 | 4 / 4 (100.0%) / 70.0 / 0 | 53 / 24 (45.3%) / 36.0 / 6 |
| **7.2-10.0m** | 8 / 2 (25.0%) / 102.1 / 1 | 2 / 1 (50.0%) / 70.0 / 0 | 51 / 16 (31.4%) / 36.0 / 2 |
| **10.0-15.5m** | 7 / 2 (28.6%) / 101.0 / 1 | 6 / 4 (66.7%) / 47.8 / 0 | 20 / 7 (35.0%) / 36.0 / 0 |
| **15.5m+** | 0 / 0 (0.0%) / 0.0 / 0 | 2 / 0 (0.0%) / 0.0 / 0 | 3 / 0 (0.0%) / 0.0 / 0 |

## 5. 死因・先制攻撃・退避/独自回避の実行分析

### 5.1 ワイドローラーのデス内訳（全24デス）

| 項目 | 件数 / 割合 |
|---|---|
| 死因内訳 | スシメイン: **17** / ウルトラショット: **7** / キューバンボム: **0** |
| 振りかぶり中死亡 (`pending=true`) | **7 / 24** (29.2%) — うち縦振り中: **4**, 横振り中: **3** |
| ジャンプ準備中 (`jump_vert`) / コミット中 (`commit_flick`) 死亡 | `jump_vert`: **1** / `commit_flick`: **7** |
| 先制攻撃（ワイド死亡の3秒窓） | スシ先制: **17** / ワイド先制: **7** |
| 先制攻撃（スシ対相手死亡の3秒窓・全23デス） | ワイド先制: **10** / スシ先制: **13**（致死内訳: 縦振り **15**, 横振り **2**, キューインキ **6**, その他 **0**） |
| ワイド死亡前3秒の退避・回避 | 通常`retreat`移行あり: **14/24** / 42%回避条件成立あり: **17/24** (実発動あり: **5**) |
| 局面分類（戦い続けるべき vs 早期退避すべき） | **戦い続けるべき局面: 2件** / **早期退避すべき局面: 22件** |

### 5.2 HP20%未満通常撤退 (`bots.js`) vs HP42%未満独自回避 (`bot-ai-roller.mjs`) の全tick実測

| 指標 | ワイドローラー (`s3-roller-wide`) | スプラシューター (`shooter`) |
|---|---:|---:|
| 生存総tick / `fight`モードtick | 27944 / 7111 | 27016 / 5659 |
| `retreat`モード滞在tick | 147 (0.5%) | 838 (3.1%) |
| 通常`retreat`切替回数 (HP<20% / HP<34%非ローラー) | **14** (ローラーは34%枠除外) | **18** (34%枠: 9 / 20%枠: 9) |
| `retreat`移行後3秒生存 / 3秒以内死亡 | 0 / 14 (生存率 0.0%) | 3 / 15 (生存率 16.7%) |
| ローラー独自`HP<42% & 視認 & 距離>4.2m & fight`条件成立tick | **385** | (非対象) |
| うち独自42%回避が**実際に実行されたtick** | **44** (**11.4%**) | - |
| うち攻撃優先で**抑止されたtick**（`pending` / `jump_vert` / `commit`） | **341** (88.6%) — pending:51, jump_vert:3, commit:103 | - |
| `HP<42% & 視認 & fight`時の足場内訳 (敵インク / 自インク / 無塗装) | 106 / 339 / 47 (うち距離≤4.2m: 107tick) | - |

## 6. ワイドローラー全24デスの局面分類・詳細サマリー

（全48デスの1イベント単位タイムラインは [`timelines.md`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/timelines.md) に完全収録しています）

| 試合 / ID | 時刻 | 死因 | 距離 | 先制 | 相手残HP | 振りかぶり/準備中 | 42%回避(成立/発動) | 20%退避 | 足場(被弾時→死亡時) | 局面判定と理由 |
|---|---:|---|---:|---|---:|---|---|---|---|---|
| `m01_seed101_w0` D-002 | 19.9s | `shooter` | 5.1m | shooter | 77 | なし | 7/0 | あり | enemy→enemy | **早期退避すべき局面** (敵インク上で先制被弾(距離4.6m)・相手残HP=77) |
| `m01_seed101_w0` D-004 | 41.6s | `shooter` | 2.7m | shooter | 94 | commit | 0/0 | あり | own→enemy | **早期退避すべき局面** (スシ先制(距離2.5m)・相手残HP=94で不利継続) |
| `m01_seed101_w0` D-005 | 54.6s | `trizooka` | 9.9m | wide | 60 | なし | 2/2 | なし | none→none | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離9.9mで被弾) |
| `m01_seed101_w0` D-007 | 75.2s | `shooter` | 7.9m | shooter | 100 | なし | 8/0 | なし | own→own | **早期退避すべき局面** (スシ有利レンジ(7.9m)で先制被弾・相手残HP=100) |
| `m03_seed202_w0` D-001 | 11.7s | `shooter` | 4.9m | shooter | 100 | pending(horizontal) | 8/1 | なし | own→own | **早期退避すべき局面** (スシ先制(距離4.6m)・相手残HP=100で不利継続) |
| `m03_seed202_w0` D-004 | 66.3s | `shooter` | 7.0m | shooter | 67 | commit | 5/0 | あり | enemy→own | **早期退避すべき局面** (スシ有利レンジ(10.1m)で先制被弾・相手残HP=67) |
| `m03_seed202_w0` D-006 | 90.3s | `shooter` | 7.0m | shooter | 100 | commit | 45/0 | なし | enemy→own | **早期退避すべき局面** (スシ有利レンジ(11.6m)で先制被弾・相手残HP=100) |
| `m03_seed202_w0` D-007 | 101.7s | `trizooka` | 13.0m | shooter | 100 | なし | 1/0 | あり | none→enemy | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離13.0mで被弾) |
| `m03_seed202_w0` D-008 | 125.2s | `shooter` | 6.9m | wide | 97 | pending(vertical) | 31/11 | あり | own→own | **早期退避すべき局面** (スシ有利レンジ(10.4m)で先制被弾・相手残HP=97) |
| `m04_seed202_w1` D-001 | 11.0s | `trizooka` | 3.5m | shooter | 100 | commit | 0/0 | なし | enemy→enemy | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離3.5mで被弾) |
| `m04_seed202_w1` D-003 | 32.4s | `shooter` | 4.7m | shooter | 100 | commit | 52/0 | あり | own→own | **早期退避すべき局面** (スシ先制(距離4.9m)・相手残HP=100で不利継続) |
| `m04_seed202_w1` D-004 | 52.9s | `trizooka` | 8.6m | shooter | 100 | なし | 2/0 | なし | own→own | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離8.6mで被弾) |
| `m04_seed202_w1` D-005 | 64.6s | `shooter` | 6.3m | shooter | 59 | pending(horizontal) | 2/0 | あり | own→none | **早期退避すべき局面** (スシ有利レンジ(10.4m)で先制被弾・相手残HP=59) |
| `m04_seed202_w1` D-007 | 86.4s | `shooter` | 3.5m | shooter | 100 | なし | 0/0 | なし | enemy→own | **早期退避すべき局面** (敵インク上で先制被弾(距離3.6m)・相手残HP=100) |
| `m05_seed303_w0` D-002 | 15.9s | `shooter` | 8.3m | shooter | 100 | なし | 19/0 | あり | own→enemy | **早期退避すべき局面** (スシ有利レンジ(8.3m)で先制被弾・相手残HP=100) |
| `m05_seed303_w0` D-003 | 31.8s | `trizooka` | 9.7m | wide | 60 | pending(vertical) | 0/0 | なし | none→none | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離9.7mで被弾) |
| `m05_seed303_w0` D-006 | 69.3s | `shooter` | 2.8m | wide | 100 | pending(horizontal) | 0/0 | あり | enemy→enemy | **戦い続けるべき局面** (ワイド先制かつ近中距離(2.8m)で押し切るべき局面) |
| `m05_seed303_w0` D-007 | 86.6s | `trizooka` | 7.5m | wide | 7 | pending(vertical) | 1/0 | あり | none→none | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離7.5mで被弾) |
| `m05_seed303_w0` D-009 | 106.7s | `shooter` | 3.2m | wide | 100 | なし | 1/1 | あり | none→enemy | **戦い続けるべき局面** (ワイド先制かつ近中距離(3.2m)で押し切るべき局面) |
| `m06_seed303_w1` D-001 | 26.7s | `shooter` | 5.4m | shooter | 74 | jump_vert | 53/29 | なし | enemy→none | **早期退避すべき局面** (スシ有利レンジ(8.6m)で先制被弾・相手残HP=74) |
| `m06_seed303_w1` D-002 | 41.3s | `trizooka` | 7.2m | wide | 9 | pending(vertical) | 1/0 | あり | none→none | **早期退避すべき局面** (相手のウルトラショット(Trizooka)発動中に距離7.2mで被弾) |
| `m06_seed303_w1` D-004 | 62.9s | `shooter` | 5.7m | shooter | 100 | なし | 8/0 | あり | enemy→own | **早期退避すべき局面** (スシ有利レンジ(11.2m)で先制被弾・相手残HP=100) |
| `m06_seed303_w1` D-007 | 102.9s | `shooter` | 3.1m | shooter | 100 | なし | 0/0 | あり | own→none | **早期退避すべき局面** (スシ有利レンジ(9.6m)で先制被弾・相手残HP=100) |
| `m06_seed303_w1` D-009 | 132.2s | `shooter` | 4.0m | shooter | 100 | なし | 0/0 | なし | enemy→enemy | **早期退避すべき局面** (敵インク上で先制被弾(距離3.9m)・相手残HP=100) |

## 7. ワイドローラー低K/Dの根本原因特定（実測根拠）

1. **縦振りの発動自体は機能しているが、戦闘命中率と距離帯効率に明確なボトルネックがある**
   - 縦振り指示 85回に対し、ジャンプ開始 27回 → 離陸 26回 → 80ms中断 0回 (0.0%) → 武器受理 45回 → 実発射 51回（指示と実発射の不一致は 2件）。
   - 実縦振りの戦闘命中率は **47.2%**（17/36）、キルは **15件**（命中時平均ダメージ **115.7**）。一方、横振りの戦闘命中率は **69.6%**（16/23）、キルは **2件**。
   - 特に距離帯 `7.2-10.0m`・`10.0-15.5m` では、縦振りが細幅・長い硬直（前隙+後隙）を背負うのに対し、スプラシューターは同距離帯で継続射撃による安定した削りを行うため、縦振りを1回外した時点でHP不利が一気に拡大します。
2. **HP42%未満のローラー独自回避（`bot-ai-roller.mjs:1285`）は攻撃分岐の後ろにあるため、実戦では攻撃優先で高頻度に抑止されている**
   - `HP<42% & 視認 & 距離>4.2m & fight` が成立した全 **385 tick** のうち、独自回避が実際に実行されたのは **44 tick (11.4%)** に留まり、残り **341 tick (88.6%)** は `wantAttack`（`jump_vert` / `commit_flick`）や `pending` 振りかぶり中により抑止されていました。
   - さらに `bots.js:119` では `family !== 'roller'` の条件により、スプラシューターが享受する「HP34%未満＋直近0.8秒被弾での即時`retreat`」がローラーのみ除外されており、ワイドはHP20%未満まで通常撤退に入りません（スシの`retreat`切替 18回に対し、ワイドは 14回、うち3秒以内死亡が 14回）。
3. **先制被弾と振りかぶり中・準備中デス、および「早期退避すべき局面」での居座り**
   - ワイドの全24デスのうち、スシ先制が **17件**、振りかぶり中（`pending`）死亡が **7件**（縦:4 / 横:3）、`jump_vert`/`commit_flick`中死亡が **8件**。
   - 全24デスを客観基準で分類すると、**戦い続けるべき局面が 2件**、**早期退避すべき局面が 22件** となり、中遠距離（>7.2m）や敵インク上での先制被弾・相手ウルトラショット発動時に、HP42%回避が発火せず縦振りを振りにいって撃ち負けるパターンが主因です。

## 8. 保存ファイル・再現手順

### 再現コマンド
```bash
GIT_LFS_SKIP_SMUDGE=1 /home/spark/node22/bin/node --experimental-vm-modules scripts/investigations/wide-roller-1v1-runner.mjs --workers=3
GIT_LFS_SKIP_SMUDGE=1 /home/spark/node22/bin/node --experimental-vm-modules scripts/investigations/wide-roller-1v1-analyze.mjs
```

### 保存済み成果物一覧（ブランチ: `investigation/wide-roller-1v1-20261211`）

- 詳細日本語レポート: [`reports/wide-roller-1v1-20261211/REPORT.md`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/REPORT.md)
- 全48デス詳細タイムライン: [`reports/wide-roller-1v1-20261211/timelines.md`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/timelines.md)
- 集計JSON / 実行マニフェスト: [`analysis.json`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/analysis.json) / [`manifest.json`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/manifest.json)
- 再現ランナー / 解析スクリプト: [`wide-roller-1v1-runner.mjs`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/scripts/investigations/wide-roller-1v1-runner.mjs) / [`wide-roller-1v1-analyze.mjs`](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/scripts/investigations/wide-roller-1v1-analyze.mjs)
- 各試合生ログ（全tick `ticks.jsonl.gz`・`attacks.csv`・`hits.csv`・`deaths.csv`・`mode_switches.csv`・`summary.json`）:
  - `m01_seed101_w0`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m01_seed101_w0/summary.json)
  - `m02_seed101_w1`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m02_seed101_w1/summary.json)
  - `m03_seed202_w0`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m03_seed202_w0/summary.json)
  - `m04_seed202_w1`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m04_seed202_w1/summary.json)
  - `m05_seed303_w0`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m05_seed303_w0/summary.json)
  - `m06_seed303_w1`: [ticks.jsonl.gz](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/ticks.jsonl.gz) | [attacks.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/attacks.csv) | [hits.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/hits.csv) | [deaths.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/deaths.csv) | [mode_switches.csv](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/mode_switches.csv) | [summary.json](https://github.com/rhgrive3/actions/blob/investigation/wide-roller-1v1-20261211/reports/wide-roller-1v1-20261211/matches/m06_seed303_w1/summary.json)
