# 全キル・デス詳細タイムライン（全6試合・全48デス）

- 対象SHA: `7a502bf9a17aa3f3db3566200d01812b4e440ed3`
- ステージ: `depot` (Inkbox Depot (インクボックス倉庫)) / 60Hz / 通常難易度
- 各デスについて死亡3.0秒前(-3.00s)〜死亡(0.00s)〜復活(RESPAWN)までの主要イベント（モード切替・ワイド攻撃ID・命中・死亡・復活）を時系列で記載。

## [m01_seed101_w0] D-001: SHOOTER 死亡 @ t=5.37s (tick 322) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.42m` / 致死攻撃ID `W-0007` (`wide_vertical`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `4.49m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`73%` / 3秒内退避=`true`
- **復活**: tick 831 (t=13.85s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 142 | `WINDOW_START` | dist=29.7m LOS=false | W(HP=100 ink=79 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.42s | 177 | `W_ATK(W-0004)` | intent=paint_flick actual=horizontal out=whiff dist=23.3m aimErr=0.30rad dmg=0 |
| -1.77s | 216 | `W_ATK(W-0005)` | intent=paint_flick actual=horizontal out=whiff dist=17.0m aimErr=0.39rad dmg=0 |
| -1.12s | 255 | `W_ATK(W-0006)` | intent=paint_flick actual=horizontal out=whiff dist=11.0m aimErr=0.63rad dmg=0 |
| -0.63s | 284 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=8.2m foot=own |
| -0.38s | 299 | `W_ATK(W-0007)` | intent=vertical actual=vertical out=kill dist=5.8m aimErr=0.09rad dmg=120 |
| -0.25s | 307 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=4.9m foot=own |
| -0.02s | 321 | `HIT(WIDE→SHOOTER)` | W-0007 [wide_vertical] dmg=120.0 HP:100→-20 dist=4.5m foot=own [KILL] |
| +0.00s | 322 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-20 dist=4.5m foot=own |
| +0.00s | 322 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.4m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 831 | `RESPAWN` | SHOOTER respawned at t=13.85s (+8.48s) |

## [m01_seed101_w0] D-002: WIDE 死亡 @ t=19.87s (tick 1192) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `5.06m` / 致死攻撃ID `S-0060` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `76.6`
- **被弾開始時**: `-0.12s` 距離 `4.57m` 足場 `enemy` HP `69`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`7` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 敵インク上で先制被弾(距離4.6m)・相手残HP=77
- **復活**: tick 1701 (t=28.35s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1012 | `WINDOW_START` | dist=7.5m LOS=false | W(HP=94 ink=100 mode=fight foot=own ph=idle) | S(HP=88 mode=fight) |
| -0.78s | 1145 | `MODE(SHOOTER)` | fight→paint (no_visible_target_paint) HP=70 dist=5.4m foot=none |
| -0.65s | 1153 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=74 dist=4.8m foot=enemy |
| -0.53s | 1160 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=70 dist=4.6m foot=none |
| -0.42s | 1167 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=74 dist=4.5m foot=own |
| -0.12s | 1185 | `HIT(SHOOTER→WIDE)` | S-0059 [shooter_main] dmg=36.0 HP:69→33 dist=4.6m foot=enemy |
| -0.02s | 1191 | `HIT(SHOOTER→WIDE)` | S-0060 [shooter_main] dmg=36.0 HP:33→-3 dist=5.1m foot=enemy [KILL] |
| +0.00s | 1192 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-3 dist=5.1m foot=enemy |
| +0.00s | 1192 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=5.1m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 1701 | `RESPAWN` | WIDE respawned at t=28.35s (+8.48s) |

## [m01_seed101_w0] D-003: SHOOTER 死亡 @ t=30.50s (tick 1830) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `3.75m` / 致死攻撃ID `W-0026` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-1.13s` 距離 `2.45m` 足場 `own` HP `99`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`57%` / 3秒内退避=`true`
- **復活**: tick 2339 (t=38.98s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1650 | `WINDOW_START` | dist=32.3m LOS=false | W(HP=0 ink=100 mode=paint foot=enemy ph=idle) | S(HP=100 mode=paint) |
| -2.12s | 1703 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=15.2m foot=none |
| -2.10s | 1704 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=15.0m foot=own |
| -1.87s | 1718 | `W_ATK(W-0018)` | intent=vertical actual=- out=not_admitted dist=11.9m aimErr=0.15rad dmg=0 abort=returned_idle_without_admission |
| -1.65s | 1731 | `W_ATK(W-0019)` | intent=vertical actual=- out=open_at_end dist=9.0m aimErr=0.26rad dmg=0 |
| -1.47s | 1742 | `W_ATK(W-0020)` | intent=vertical actual=- out=open_at_end dist=6.5m aimErr=0.27rad dmg=0 |
| -1.43s | 1744 | `HIT(SHOOTER→WIDE)` | S-0128 [shooter_main] dmg=36.0 HP:100→100 dist=5.9m foot=none |
| -1.33s | 1750 | `HIT(SHOOTER→WIDE)` | S-0129 [shooter_main] dmg=36.0 HP:100→100 dist=4.7m foot=none |
| -1.28s | 1753 | `W_ATK(W-0021)` | intent=horizontal actual=- out=not_admitted dist=4.3m aimErr=0.29rad dmg=0 abort=returned_idle_without_admission |
| -1.23s | 1756 | `HIT(SHOOTER→WIDE)` | S-0130 [shooter_main] dmg=36.0 HP:100→100 dist=3.5m foot=none |
| -1.13s | 1762 | `HIT(WIDE→SHOOTER)` | W-0022 [wide_s3-roller-wide] dmg=70.0 HP:99→29 dist=2.4m foot=own |
| -1.08s | 1765 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=29 dist=2.2m foot=own |
| -1.08s | 1765 | `W_ATK(W-0023)` | intent=horizontal actual=- out=not_admitted dist=2.2m aimErr=0.31rad dmg=0 abort=returned_idle_without_admission |
| -0.75s | 1785 | `W_ATK(W-0024)` | intent=vertical actual=vertical out=whiff dist=1.9m aimErr=0.32rad dmg=0 |
| -0.38s | 1807 | `W_ATK(W-0025)` | intent=vertical actual=- out=not_admitted dist=3.5m aimErr=0.27rad dmg=0 abort=returned_idle_without_admission |
| -0.03s | 1828 | `W_ATK(W-0026)` | intent=vertical actual=vertical out=kill dist=3.8m aimErr=0.11rad dmg=120 |
| -0.02s | 1829 | `HIT(WIDE→SHOOTER)` | W-0026 [wide_vertical] dmg=120.0 HP:29→-91 dist=3.8m foot=enemy [KILL] |
| +0.00s | 1830 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=3.8m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 2339 | `RESPAWN` | SHOOTER respawned at t=38.98s (+8.48s) |

## [m01_seed101_w0] D-004: WIDE 死亡 @ t=41.63s (tick 2498) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `2.67m` / 致死攻撃ID `S-0136` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `94.0`
- **被弾開始時**: `-0.22s` 距離 `2.52m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`50%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ先制(距離2.5m)・相手残HP=94で不利継続
- **復活**: tick 3007 (t=50.12s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2318 | `WINDOW_START` | dist=38.3m LOS=false | W(HP=96 ink=26 mode=paint foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.68s | 2337 | `W_ATK(W-0036)` | intent=horizontal actual=horizontal out=whiff dist=39.5m aimErr=2.82rad dmg=0 |
| -2.48s | 2349 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=6.3m foot=own |
| -2.37s | 2356 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=6.5m foot=none |
| -2.13s | 2370 | `W_ATK(W-0037)` | intent=horizontal actual=- out=died_before_admit dist=6.1m aimErr=0.60rad dmg=0 abort=splatted_before_admit |
| -2.12s | 2371 | `MODE(WIDE)` | fight→refill (low_ink_refill) HP=99 dist=6.1m foot=none |
| -1.80s | 2390 | `W_ATK(W-0038)` | intent=vertical actual=vertical out=whiff dist=7.2m aimErr=2.82rad dmg=0 |
| -0.22s | 2485 | `HIT(SHOOTER→WIDE)` | S-0134 [shooter_main] dmg=36.0 HP:100→64 dist=2.5m foot=own |
| -0.12s | 2491 | `HIT(SHOOTER→WIDE)` | S-0135 [shooter_main] dmg=36.0 HP:64→28 dist=2.5m foot=own |
| -0.02s | 2497 | `HIT(SHOOTER→WIDE)` | S-0136 [shooter_main] dmg=36.0 HP:28→-8 dist=2.7m foot=enemy [KILL] |
| +0.00s | 2498 | `MODE(WIDE)` | refill→retreat (low_hp_lt20_visible) HP=-8 dist=2.7m foot=enemy |
| +0.00s | 2498 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=2.7m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 3007 | `RESPAWN` | WIDE respawned at t=50.12s (+8.48s) |

## [m01_seed101_w0] D-005: WIDE 死亡 @ t=54.62s (tick 3277) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `9.94m` / 致死攻撃ID `S-0229` (`shooter_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `60.0`
- **被弾開始時**: `-0.02s` 距離 `9.94m` 足場 `none` HP `99`
- **死亡時状態**: mode=`fight` foot=`none` grounded=`false` form=`kid` ink=`56%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`2` (実発動 `2`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離9.9mで被弾
- **復活**: tick 3786 (t=63.10s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3097 | `WINDOW_START` | dist=19.9m LOS=false | W(HP=100 ink=91 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.50s | 3127 | `W_ATK(W-0040)` | intent=horizontal actual=horizontal out=whiff dist=19.8m aimErr=2.74rad dmg=0 |
| -1.85s | 3166 | `W_ATK(W-0041)` | intent=horizontal actual=horizontal out=whiff dist=17.9m aimErr=2.31rad dmg=0 |
| -1.20s | 3205 | `W_ATK(W-0042)` | intent=horizontal actual=horizontal out=whiff dist=15.5m aimErr=2.19rad dmg=0 |
| -1.07s | 3213 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=14.7m foot=none |
| -1.07s | 3213 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=14.7m foot=own |
| -0.63s | 3239 | `W_ATK(W-0043)` | intent=vertical actual=- out=not_admitted dist=11.8m aimErr=0.17rad dmg=0 abort=returned_idle_without_admission |
| -0.33s | 3257 | `W_ATK(W-0044)` | intent=horizontal actual=horizontal out=hit dist=11.1m aimErr=0.07rad dmg=40 |
| -0.23s | 3263 | `HIT(WIDE→SHOOTER)` | W-0044 [wide_horizontal] dmg=40.0 HP:100→60 dist=10.7m foot=own |
| -0.02s | 3276 | `HIT(SHOOTER→WIDE)` | S-0229 [shooter_blast] dmg=220.0 HP:99→-121 dist=9.9m foot=none [KILL] |
| +0.00s | 3277 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=9.9m mode=fight foot=none grounded=false windup=no jumpVert=false |
| +8.48s | 3786 | `RESPAWN` | WIDE respawned at t=63.10s (+8.48s) |

## [m01_seed101_w0] D-006: SHOOTER 死亡 @ t=65.15s (tick 3909) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.46m` / 致死攻撃ID `W-0049` (`wide_vertical`) / 先制攻撃 `wide` / 死亡時相手残HP `89.2`
- **被弾開始時**: `-0.70s` 距離 `4.33m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`squid` ink=`100%` / 3秒内退避=`true`
- **復活**: tick 4418 (t=73.63s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3729 | `WINDOW_START` | dist=9.0m LOS=false | W(HP=0 ink=56 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -1.85s | 3798 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=10.5m foot=own |
| -1.57s | 3815 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=6.7m foot=none |
| -1.35s | 3828 | `W_ATK(W-0045)` | intent=vertical actual=- out=not_admitted dist=4.5m aimErr=0.12rad dmg=0 abort=returned_idle_without_admission |
| -1.03s | 3847 | `W_ATK(W-0046)` | intent=horizontal actual=- out=not_admitted dist=5.1m aimErr=0.65rad dmg=0 abort=returned_idle_without_admission |
| -0.73s | 3865 | `W_ATK(W-0047)` | intent=horizontal actual=horizontal out=hit dist=4.5m aimErr=0.04rad dmg=70 |
| -0.70s | 3867 | `HIT(WIDE→SHOOTER)` | W-0047 [wide_horizontal] dmg=70.0 HP:100→30 dist=4.3m foot=own |
| -0.68s | 3868 | `HIT(SHOOTER→WIDE)` | S-0259 [shooter_main] dmg=36.0 HP:97→97 dist=4.2m foot=own |
| -0.67s | 3869 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=4.2m foot=own |
| -0.37s | 3887 | `W_ATK(W-0048)` | intent=vertical actual=- out=aborted_other dist=3.7m aimErr=0.13rad dmg=0 abort=jump_aborted_other |
| -0.03s | 3907 | `W_ATK(W-0049)` | intent=vertical actual=vertical out=kill dist=4.4m aimErr=0.09rad dmg=120 |
| -0.02s | 3908 | `HIT(WIDE→SHOOTER)` | W-0049 [wide_vertical] dmg=120.0 HP:30→-90 dist=4.5m foot=own [KILL] |
| +0.00s | 3909 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.5m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 4418 | `RESPAWN` | SHOOTER respawned at t=73.63s (+8.48s) |

## [m01_seed101_w0] D-007: WIDE 死亡 @ t=75.22s (tick 4513) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `7.88m` / 致死攻撃ID `S-0264` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.22s` 距離 `7.84m` 足場 `own` HP `100`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`8` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(7.9m)で先制被弾・相手残HP=100
- **復活**: tick 5022 (t=83.70s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4333 | `WINDOW_START` | dist=36.4m LOS=false | W(HP=96 ink=8 mode=refill foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.75s | 4348 | `W_ATK(W-0059)` | intent=horizontal actual=horizontal out=whiff dist=36.5m aimErr=3.00rad dmg=0 |
| -1.23s | 4439 | `MODE(WIDE)` | refill→fight (target_visible_fight) HP=100 dist=15.8m foot=own |
| -1.05s | 4450 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=12.3m foot=none |
| -0.22s | 4500 | `HIT(SHOOTER→WIDE)` | S-0262 [shooter_main] dmg=36.0 HP:100→64 dist=7.8m foot=own |
| -0.12s | 4506 | `HIT(SHOOTER→WIDE)` | S-0263 [shooter_main] dmg=36.0 HP:64→28 dist=7.8m foot=own |
| -0.02s | 4512 | `HIT(SHOOTER→WIDE)` | S-0264 [shooter_main] dmg=36.0 HP:28→-8 dist=7.9m foot=own [KILL] |
| +0.00s | 4513 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=7.9m mode=fight foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 5022 | `RESPAWN` | WIDE respawned at t=83.70s (+8.48s) |

## [m01_seed101_w0] D-008: SHOOTER 死亡 @ t=85.90s (tick 5154) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `5.65m` / 致死攻撃ID `W-0065` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `94.0`
- **被弾開始時**: `-0.83s` 距離 `4.34m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`17%` / 3秒内退避=`true`
- **復活**: tick 5663 (t=94.38s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4974 | `WINDOW_START` | dist=31.3m LOS=false | W(HP=0 ink=100 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.13s | 5026 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.4m foot=own |
| -1.63s | 5056 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=10.6m foot=none |
| -1.57s | 5060 | `HIT(SHOOTER→WIDE)` | S-0308 [shooter_main] dmg=36.0 HP:100→100 dist=9.2m foot=none |
| -1.48s | 5065 | `HIT(SHOOTER→WIDE)` | S-0309 [shooter_main] dmg=36.0 HP:100→100 dist=7.7m foot=none |
| -1.38s | 5071 | `HIT(SHOOTER→WIDE)` | S-0310 [shooter_main] dmg=36.0 HP:100→100 dist=6.0m foot=none |
| -1.35s | 5073 | `W_ATK(W-0060)` | intent=horizontal actual=- out=open_at_end dist=5.7m aimErr=0.34rad dmg=0 |
| -1.30s | 5076 | `HIT(SHOOTER→WIDE)` | S-0311 [shooter_main] dmg=36.0 HP:100→100 dist=4.8m foot=none |
| -1.17s | 5084 | `W_ATK(W-0061)` | intent=horizontal actual=- out=not_admitted dist=3.6m aimErr=0.30rad dmg=0 abort=returned_idle_without_admission |
| -1.07s | 5090 | `HIT(SHOOTER→WIDE)` | S-0313 [shooter_main] dmg=36.0 HP:98→98 dist=3.5m foot=enemy [IN_WINDUP] |
| -0.97s | 5096 | `HIT(SHOOTER→WIDE)` | S-0314 [shooter_main] dmg=36.0 HP:96→96 dist=3.9m foot=enemy [IN_WINDUP] |
| -0.87s | 5102 | `W_ATK(W-0062)` | intent=horizontal actual=horizontal out=hit dist=4.3m aimErr=0.10rad dmg=70 |
| -0.83s | 5104 | `HIT(WIDE→SHOOTER)` | W-0062 [wide_horizontal] dmg=70.0 HP:100→30 dist=4.3m foot=own |
| -0.82s | 5105 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=4.3m foot=own |
| -0.38s | 5131 | `W_ATK(W-0064)` | intent=vertical actual=- out=not_admitted dist=6.1m aimErr=0.05rad dmg=0 abort=returned_idle_without_admission |
| -0.05s | 5151 | `W_ATK(W-0065)` | intent=vertical actual=vertical out=kill dist=5.7m aimErr=0.12rad dmg=120 |
| -0.02s | 5153 | `HIT(WIDE→SHOOTER)` | W-0065 [wide_vertical] dmg=120.0 HP:30→-90 dist=5.7m foot=enemy [KILL] |
| +0.00s | 5154 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=5.7m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 5663 | `RESPAWN` | SHOOTER respawned at t=94.38s (+8.48s) |

## [m01_seed101_w0] D-009: SHOOTER 死亡 @ t=102.73s (tick 6164) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `8.51m` / 致死攻撃ID `W-0075` (`wide_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `63.4`
- **被弾開始時**: `-0.02s` 距離 `8.55m` 足場 `own` HP `93`
- **死亡時状態**: mode=`refill` foot=`own` grounded=`true` form=`squid` ink=`53%` / 3秒内退避=`false`
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5984 | `WINDOW_START` | dist=7.9m LOS=true | W(HP=57 ink=100 mode=fight foot=own ph=idle) | S(HP=100 mode=refill) |
| -0.22s | 6151 | `W_ATK(W-0076)` | intent=vertical actual=- out=not_admitted dist=8.6m aimErr=0.05rad dmg=0 abort=returned_idle_without_admission |
| -0.02s | 6163 | `HIT(WIDE→SHOOTER)` | W-0075 [wide_blast] dmg=220.0 HP:93→-127 dist=8.5m foot=own [KILL] |
| +0.00s | 6164 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=8.5m mode=refill foot=own grounded=true windup=no jumpVert=false |

## [m02_seed101_w1] D-001: SHOOTER 死亡 @ t=5.72s (tick 343) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `1.13m` / 致死攻撃ID `W-0008` (`wide_horizontal`) / 先制攻撃 `wide` / 死亡時相手残HP `99.7`
- **被弾開始時**: `-0.67s` 距離 `3.45m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`squid` ink=`89%` / 3秒内退避=`true`
- **復活**: tick 852 (t=14.20s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 163 | `WINDOW_START` | dist=24.9m LOS=false | W(HP=100 ink=86 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -2.97s | 165 | `W_ATK(W-0004)` | intent=paint_flick actual=horizontal out=whiff dist=24.6m aimErr=0.23rad dmg=0 |
| -2.32s | 204 | `W_ATK(W-0005)` | intent=paint_flick actual=horizontal out=whiff dist=17.6m aimErr=0.44rad dmg=0 |
| -1.67s | 243 | `W_ATK(W-0006)` | intent=paint_flick actual=horizontal out=whiff dist=12.2m aimErr=0.83rad dmg=0 |
| -1.22s | 270 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=8.5m foot=own |
| -0.98s | 284 | `W_ATK(W-0007)` | intent=horizontal actual=horizontal out=hit dist=6.2m aimErr=0.34rad dmg=70 |
| -0.83s | 293 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=5.1m foot=own |
| -0.67s | 303 | `HIT(WIDE→SHOOTER)` | W-0007 [wide_horizontal] dmg=70.0 HP:100→30 dist=3.4m foot=own |
| -0.65s | 304 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=3.4m foot=own |
| -0.32s | 324 | `W_ATK(W-0008)` | intent=horizontal actual=horizontal out=kill dist=0.2m aimErr=0.82rad dmg=70 |
| -0.02s | 342 | `HIT(WIDE→SHOOTER)` | W-0008 [wide_horizontal] dmg=70.0 HP:30→-40 dist=1.1m foot=own [KILL] |
| +0.00s | 343 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=1.1m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 852 | `RESPAWN` | SHOOTER respawned at t=14.20s (+8.48s) |

## [m02_seed101_w1] D-002: SHOOTER 死亡 @ t=22.68s (tick 1361) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `2.76m` / 致死攻撃ID `W-0016` (`wide_blast`) / 先制攻撃 `shooter` / 死亡時相手残HP `56.5`
- **被弾開始時**: `-0.02s` 距離 `2.76m` 足場 `none` HP `100`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`false` form=`kid` ink=`87%` / 3秒内退避=`true`
- **復活**: tick 1870 (t=31.17s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1181 | `WINDOW_START` | dist=6.4m LOS=false | W(HP=100 ink=100 mode=fight foot=own ph=idle) | S(HP=61 mode=refill) |
| -1.77s | 1255 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=100 dist=3.1m foot=none |
| -1.43s | 1275 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=99 dist=2.3m foot=enemy |
| -0.77s | 1315 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=98 dist=2.9m foot=none |
| -0.35s | 1340 | `MODE(SHOOTER)` | refill→fight (target_visible_fight) HP=100 dist=2.3m foot=own |
| -0.33s | 1341 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=94 dist=2.3m foot=enemy |
| -0.08s | 1356 | `HIT(SHOOTER→WIDE)` | S-0045 [shooter_main] dmg=36.0 HP:93→57 dist=2.5m foot=own |
| -0.05s | 1358 | `W_ATK(W-0017)` | intent=horizontal actual=horizontal out=whiff dist=2.6m aimErr=0.18rad dmg=0 |
| -0.02s | 1360 | `HIT(WIDE→SHOOTER)` | W-0016 [wide_blast] dmg=220.0 HP:100→-120 dist=2.8m foot=none [KILL] |
| +0.00s | 1361 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-120 dist=2.8m foot=none |
| +0.00s | 1361 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=2.8m mode=retreat foot=none grounded=false windup=no jumpVert=false |
| +8.48s | 1870 | `RESPAWN` | SHOOTER respawned at t=31.17s (+8.48s) |

## [m02_seed101_w1] D-003: SHOOTER 死亡 @ t=35.73s (tick 2144) — 環境死

- **基本情報**: 距離 `46.16m` / 致死攻撃ID `-` (`water`) / 先制攻撃 `none` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-` 距離 `-m` 足場 `-` HP `-`
- **死亡時状態**: mode=`paint` foot=`none` grounded=`false` form=`kid` ink=`68%` / 3秒内退避=`false`
- **復活**: tick 2565 (t=42.75s, +7.02s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1964 | `WINDOW_START` | dist=30.5m LOS=false | W(HP=100 ink=54 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -2.40s | 2000 | `W_ATK(W-0029)` | intent=paint_flick actual=horizontal out=whiff dist=35.6m aimErr=3.13rad dmg=0 |
| -0.93s | 2088 | `W_ATK(W-0030)` | intent=paint_flick actual=horizontal out=whiff dist=45.7m aimErr=1.64rad dmg=0 |
| -0.28s | 2127 | `W_ATK(W-0031)` | intent=paint_flick actual=horizontal out=whiff dist=45.2m aimErr=1.71rad dmg=0 |
| +0.00s | 2144 | `ENV_DEATH` | SHOOTER splatted by ENV (water) dist=46.2m mode=paint foot=none grounded=false windup=no jumpVert=false |
| +7.02s | 2565 | `RESPAWN` | SHOOTER respawned at t=42.75s (+7.02s) |

## [m02_seed101_w1] D-004: SHOOTER 死亡 @ t=50.62s (tick 3037) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `5.68m` / 致死攻撃ID `W-0046` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `56.2`
- **被弾開始時**: `-0.73s` 距離 `5.38m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`50%` / 3秒内退避=`true`
- **復活**: tick 3546 (t=59.10s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2857 | `WINDOW_START` | dist=19.4m LOS=false | W(HP=99 ink=58 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.42s | 2892 | `W_ATK(W-0043)` | intent=paint_flick actual=horizontal out=whiff dist=15.2m aimErr=0.64rad dmg=0 |
| -1.77s | 2931 | `W_ATK(W-0044)` | intent=paint_flick actual=horizontal out=whiff dist=9.8m aimErr=1.02rad dmg=0 |
| -1.18s | 2966 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=6.9m foot=own |
| -1.17s | 2967 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=93 dist=6.9m foot=own |
| -1.07s | 2973 | `W_ATK(W-0045)` | intent=horizontal actual=horizontal out=hit dist=6.3m aimErr=0.56rad dmg=70 |
| -0.78s | 2990 | `HIT(SHOOTER→WIDE)` | S-0139 [shooter_main] dmg=36.0 HP:92→56 dist=5.3m foot=none [IN_WINDUP] |
| -0.73s | 2993 | `HIT(WIDE→SHOOTER)` | W-0045 [wide_horizontal] dmg=70.0 HP:100→30 dist=5.4m foot=own |
| -0.70s | 2995 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=5.4m foot=none |
| -0.40s | 3013 | `W_ATK(W-0046)` | intent=vertical actual=vertical out=kill dist=5.9m aimErr=0.10rad dmg=120 |
| -0.02s | 3036 | `HIT(WIDE→SHOOTER)` | W-0046 [wide_vertical] dmg=120.0 HP:30→-90 dist=5.7m foot=enemy [KILL] |
| +0.00s | 3037 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=5.7m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 3546 | `RESPAWN` | SHOOTER respawned at t=59.10s (+8.48s) |

## [m02_seed101_w1] D-005: SHOOTER 死亡 @ t=66.22s (tick 3973) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `4.55m` / 致死攻撃ID `W-0054` (`wide_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `4.55m` 足場 `own` HP `100`
- **死亡時状態**: mode=`refill` foot=`own` grounded=`true` form=`squid` ink=`51%` / 3秒内退避=`false`
- **復活**: tick 4482 (t=74.70s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3793 | `WINDOW_START` | dist=6.7m LOS=true | W(HP=100 ink=100 mode=fight foot=own ph=idle) | S(HP=96 mode=refill) |
| -0.08s | 3968 | `W_ATK(W-0055)` | intent=vertical actual=vertical out=whiff dist=3.9m aimErr=0.06rad dmg=0 |
| -0.02s | 3972 | `HIT(WIDE→SHOOTER)` | W-0054 [wide_blast] dmg=220.0 HP:100→-120 dist=4.5m foot=own [KILL] |
| +0.00s | 3973 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=4.5m mode=refill foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 4482 | `RESPAWN` | SHOOTER respawned at t=74.70s (+8.48s) |

## [m02_seed101_w1] D-006: SHOOTER 死亡 @ t=82.08s (tick 4925) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `6.78m` / 致死攻撃ID `W-0071` (`wide_vertical`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `6.78m` 足場 `none` HP `98`
- **死亡時状態**: mode=`fight` foot=`none` grounded=`false` form=`kid` ink=`60%` / 3秒内退避=`false`
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4745 | `WINDOW_START` | dist=19.7m LOS=false | W(HP=100 ink=91 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.53s | 4773 | `W_ATK(W-0068)` | intent=paint_flick actual=horizontal out=whiff dist=18.8m aimErr=1.10rad dmg=0 |
| -1.88s | 4812 | `W_ATK(W-0069)` | intent=paint_flick actual=horizontal out=whiff dist=13.8m aimErr=0.22rad dmg=0 |
| -1.23s | 4851 | `W_ATK(W-0070)` | intent=paint_flick actual=horizontal out=whiff dist=10.8m aimErr=1.15rad dmg=0 |
| -0.77s | 4879 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=10.1m foot=own |
| -0.62s | 4888 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=10.0m foot=own |
| -0.38s | 4902 | `W_ATK(W-0071)` | intent=vertical actual=vertical out=kill dist=8.9m aimErr=0.22rad dmg=111 |
| -0.02s | 4924 | `HIT(WIDE→SHOOTER)` | W-0071 [wide_vertical] dmg=111.3 HP:98→-14 dist=6.8m foot=none [KILL] |
| +0.00s | 4925 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=6.8m mode=fight foot=none grounded=false windup=no jumpVert=false |

## [m03_seed202_w0] D-001: WIDE 死亡 @ t=11.70s (tick 702) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `4.87m` / 致死攻撃ID `S-0067` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.22s` 距離 `4.65m` 足場 `own` HP `98`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`58%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(horizontal)` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`8` (実発動 `1`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ先制(距離4.6m)・相手残HP=100で不利継続
- **復活**: tick 1211 (t=20.18s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 522 | `WINDOW_START` | dist=7.9m LOS=false | W(HP=100 ink=36 mode=refill foot=own ph=commit_flick) | S(HP=100 mode=fight) |
| -1.67s | 602 | `MODE(SHOOTER)` | fight→paint (no_visible_target_paint) HP=100 dist=2.8m foot=own |
| -1.55s | 609 | `MODE(WIDE)` | refill→fight (target_recently_seen_fight) HP=100 dist=2.6m foot=own |
| -1.47s | 614 | `W_ATK(W-0012)` | intent=horizontal actual=vertical out=whiff dist=2.5m aimErr=1.38rad dmg=0 |
| -0.93s | 646 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=98 dist=4.2m foot=own |
| -0.78s | 655 | `W_ATK(W-0013)` | intent=paint_flick actual=horizontal out=whiff dist=4.8m aimErr=0.95rad dmg=0 |
| -0.65s | 663 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=5.1m foot=own |
| -0.52s | 671 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=98 dist=5.0m foot=own |
| -0.22s | 689 | `HIT(SHOOTER→WIDE)` | S-0065 [shooter_main] dmg=36.0 HP:98→62 dist=4.6m foot=own |
| -0.13s | 694 | `W_ATK(W-0014)` | intent=horizontal actual=horizontal out=died_in_windup dist=4.8m aimErr=0.06rad dmg=0 abort=splatted_during_windup |
| -0.12s | 695 | `HIT(SHOOTER→WIDE)` | S-0066 [shooter_main] dmg=36.0 HP:62→26 dist=4.8m foot=own [IN_WINDUP] |
| -0.02s | 701 | `HIT(SHOOTER→WIDE)` | S-0067 [shooter_main] dmg=36.0 HP:26→-10 dist=4.9m foot=own [IN_WINDUP] [KILL] |
| +0.00s | 702 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=4.9m mode=fight foot=own grounded=true windup=horizontal jumpVert=false |
| +8.48s | 1211 | `RESPAWN` | WIDE respawned at t=20.18s (+8.48s) |

## [m03_seed202_w0] D-002: SHOOTER 死亡 @ t=23.22s (tick 1393) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.25m` / 致死攻撃ID `W-0024` (`wide_horizontal`) / 先制攻撃 `shooter` / 死亡時相手残HP `21.4`
- **被弾開始時**: `-0.88s` 距離 `1.57m` 足場 `enemy` HP `99`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`squid` ink=`65%` / 3秒内退避=`true`
- **復活**: tick 1902 (t=31.70s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1213 | `WINDOW_START` | dist=12.7m LOS=true | W(HP=100 ink=100 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -2.97s | 1215 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=12.5m foot=own |
| -2.95s | 1216 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=12.3m foot=none |
| -2.75s | 1228 | `W_ATK(W-0015)` | intent=horizontal actual=- out=open_at_end dist=9.6m aimErr=0.16rad dmg=0 |
| -2.57s | 1239 | `W_ATK(W-0016)` | intent=horizontal actual=- out=open_at_end dist=10.9m aimErr=0.23rad dmg=0 |
| -2.48s | 1244 | `HIT(SHOOTER→WIDE)` | S-0129 [shooter_main] dmg=36.0 HP:100→100 dist=6.0m foot=none |
| -2.38s | 1250 | `W_ATK(W-0017)` | intent=horizontal actual=- out=open_at_end dist=4.7m aimErr=0.05rad dmg=0 |
| -2.32s | 1254 | `HIT(SHOOTER→WIDE)` | S-0131 [shooter_main] dmg=36.0 HP:100→100 dist=3.3m foot=none |
| -2.22s | 1260 | `HIT(SHOOTER→WIDE)` | S-0132 [shooter_main] dmg=36.0 HP:100→100 dist=1.8m foot=none |
| -2.20s | 1261 | `W_ATK(W-0018)` | intent=horizontal actual=- out=not_admitted dist=1.8m aimErr=0.88rad dmg=0 abort=returned_idle_without_admission |
| -1.88s | 1280 | `W_ATK(W-0019)` | intent=horizontal actual=- out=not_admitted dist=2.5m aimErr=0.33rad dmg=0 abort=returned_idle_without_admission |
| -1.85s | 1282 | `HIT(SHOOTER→WIDE)` | S-0133 [shooter_main] dmg=36.0 HP:100→100 dist=2.6m foot=enemy [IN_WINDUP] |
| -1.75s | 1288 | `HIT(SHOOTER→WIDE)` | S-0134 [shooter_main] dmg=36.0 HP:99→99 dist=2.7m foot=none [IN_WINDUP] |
| -1.55s | 1300 | `W_ATK(W-0020)` | intent=vertical actual=vertical out=whiff dist=2.8m aimErr=0.13rad dmg=0 |
| -1.18s | 1322 | `W_ATK(W-0021)` | intent=horizontal actual=- out=not_admitted dist=1.9m aimErr=0.63rad dmg=0 abort=returned_idle_without_admission |
| -1.05s | 1330 | `HIT(SHOOTER→WIDE)` | S-0141 [shooter_main] dmg=36.0 HP:93→57 dist=1.7m foot=enemy [IN_WINDUP] |
| -0.95s | 1336 | `HIT(SHOOTER→WIDE)` | S-0142 [shooter_main] dmg=36.0 HP:57→21 dist=1.6m foot=enemy [IN_WINDUP] |
| -0.88s | 1340 | `W_ATK(W-0022)` | intent=horizontal actual=horizontal out=hit dist=1.6m aimErr=0.18rad dmg=70 |
| -0.88s | 1340 | `HIT(WIDE→SHOOTER)` | W-0022 [wide_horizontal] dmg=70.0 HP:99→29 dist=1.6m foot=enemy |
| -0.87s | 1341 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=29 dist=1.6m foot=enemy |
| -0.35s | 1372 | `W_ATK(W-0023)` | intent=horizontal actual=- out=not_admitted dist=3.3m aimErr=0.33rad dmg=0 abort=returned_idle_without_admission |
| -0.05s | 1390 | `W_ATK(W-0024)` | intent=horizontal actual=horizontal out=kill dist=4.0m aimErr=0.11rad dmg=70 |
| -0.02s | 1392 | `HIT(WIDE→SHOOTER)` | W-0024 [wide_horizontal] dmg=66.6 HP:29→-37 dist=4.3m foot=own [KILL] |
| -0.02s | 1392 | `HIT(WIDE→SHOOTER)` | W-0024 [wide_horizontal] dmg=3.4 HP:-37→-37 dist=4.3m foot=own |
| +0.00s | 1393 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.2m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 1902 | `RESPAWN` | SHOOTER respawned at t=31.70s (+8.48s) |

## [m03_seed202_w0] D-003: SHOOTER 死亡 @ t=39.27s (tick 2356) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `2.98m` / 致死攻撃ID `W-0034` (`wide_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `60.0`
- **被弾開始時**: `-0.02s` 距離 `3.00m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`squid` ink=`48%` / 3秒内退避=`true`
- **復活**: tick 2865 (t=47.75s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2176 | `WINDOW_START` | dist=6.6m LOS=true | W(HP=52 ink=100 mode=fight foot=own ph=idle) | S(HP=68 mode=refill) |
| -0.62s | 2319 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=62 dist=3.7m foot=enemy |
| -0.02s | 2355 | `HIT(WIDE→SHOOTER)` | W-0034 [wide_blast] dmg=220.0 HP:100→-120 dist=3.0m foot=own [KILL] |
| +0.00s | 2356 | `MODE(SHOOTER)` | refill→retreat (low_hp_lt20_visible) HP=-120 dist=3.0m foot=own |
| +0.00s | 2356 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=3.0m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 2865 | `RESPAWN` | SHOOTER respawned at t=47.75s (+8.48s) |

## [m03_seed202_w0] D-004: WIDE 死亡 @ t=66.25s (tick 3975) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `6.97m` / 致死攻撃ID `S-0259` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `67.0`
- **被弾開始時**: `-1.12s` 距離 `10.13m` 足場 `enemy` HP `73`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`5` (実発動 `0`) / 20%退避条件tick=`64`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(10.1m)で先制被弾・相手残HP=67
- **復活**: tick 4484 (t=74.73s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3795 | `WINDOW_START` | dist=6.8m LOS=false | W(HP=90 ink=100 mode=fight foot=enemy ph=commit_flick) | S(HP=60 mode=fight) |
| -1.12s | 3908 | `HIT(SHOOTER→WIDE)` | S-0256 [shooter_trizooka] dmg=35.0 HP:73→38 dist=10.1m foot=enemy |
| -1.05s | 3912 | `HIT(SHOOTER→WIDE)` | S-0255 [shooter_main] dmg=36.0 HP:38→2 dist=9.7m foot=own |
| -1.03s | 3913 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=2 dist=9.7m foot=own |
| -0.02s | 3974 | `HIT(SHOOTER→WIDE)` | S-0259 [shooter_main] dmg=36.0 HP:3→-33 dist=7.0m foot=own [KILL] |
| +0.00s | 3975 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=7.0m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 4484 | `RESPAWN` | WIDE respawned at t=74.73s (+8.48s) |

## [m03_seed202_w0] D-005: SHOOTER 死亡 @ t=76.12s (tick 4567) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.06m` / 致死攻撃ID `W-0059` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `99.1`
- **被弾開始時**: `-0.02s` 距離 `4.12m` 足場 `none` HP `100`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`true` form=`kid` ink=`54%` / 3秒内退避=`true`
- **復活**: tick 5076 (t=84.60s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4387 | `WINDOW_START` | dist=20.1m LOS=false | W(HP=0 ink=100 mode=paint foot=own ph=commit_flick) | S(HP=100 mode=paint) |
| -1.27s | 4491 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=11.0m foot=none |
| -1.17s | 4497 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=10.0m foot=own |
| -0.78s | 4520 | `HIT(SHOOTER→WIDE)` | S-0323 [shooter_main] dmg=36.0 HP:100→100 dist=5.0m foot=none |
| -0.37s | 4545 | `W_ATK(W-0058)` | intent=horizontal actual=- out=not_admitted dist=3.8m aimErr=0.71rad dmg=0 abort=returned_idle_without_admission |
| -0.03s | 4565 | `W_ATK(W-0059)` | intent=vertical actual=vertical out=kill dist=4.1m aimErr=0.07rad dmg=120 |
| -0.02s | 4566 | `HIT(WIDE→SHOOTER)` | W-0059 [wide_vertical] dmg=120.0 HP:100→-20 dist=4.1m foot=none [KILL] |
| +0.00s | 4567 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-20 dist=4.1m foot=none |
| +0.00s | 4567 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.1m mode=retreat foot=none grounded=true windup=no jumpVert=false |
| +8.48s | 5076 | `RESPAWN` | SHOOTER respawned at t=84.60s (+8.48s) |

## [m03_seed202_w0] D-006: WIDE 死亡 @ t=90.33s (tick 5420) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `6.96m` / 致死攻撃ID `S-0359` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `99.7`
- **被弾開始時**: `-0.83s` 距離 `11.60m` 足場 `enemy` HP `99`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`45` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(11.6m)で先制被弾・相手残HP=100
- **復活**: tick 5929 (t=98.82s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5240 | `WINDOW_START` | dist=23.1m LOS=true | W(HP=100 ink=52 mode=paint foot=enemy ph=idle) | S(HP=100 mode=paint) |
| -2.65s | 5261 | `W_ATK(W-0073)` | intent=horizontal actual=horizontal out=whiff dist=21.6m aimErr=1.09rad dmg=0 |
| -2.00s | 5300 | `W_ATK(W-0074)` | intent=horizontal actual=horizontal out=whiff dist=19.7m aimErr=1.09rad dmg=0 |
| -1.80s | 5312 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=19.4m foot=own |
| -1.62s | 5323 | `W_ATK(W-0075)` | intent=horizontal actual=- out=died_before_admit dist=17.1m aimErr=0.30rad dmg=0 abort=splatted_before_admit |
| -1.55s | 5327 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.7m foot=own |
| -0.83s | 5370 | `HIT(SHOOTER→WIDE)` | S-0353 [shooter_main] dmg=36.0 HP:99→63 dist=11.6m foot=enemy |
| -0.73s | 5376 | `HIT(SHOOTER→WIDE)` | S-0354 [shooter_main] dmg=36.0 HP:63→27 dist=11.0m foot=own |
| -0.02s | 5419 | `HIT(SHOOTER→WIDE)` | S-0359 [shooter_main] dmg=36.0 HP:27→-10 dist=7.0m foot=own [KILL] |
| +0.00s | 5420 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=7.0m mode=fight foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 5929 | `RESPAWN` | WIDE respawned at t=98.82s (+8.48s) |

## [m03_seed202_w0] D-007: WIDE 死亡 @ t=101.67s (tick 6100) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `12.96m` / 致死攻撃ID `S-0431` (`shooter_trizooka`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-1.05s` 距離 `6.97m` 足場 `none` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`85%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`1` (実発動 `0`) / 20%退避条件tick=`64`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離13.0mで被弾
- **復活**: tick 6609 (t=110.15s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5920 | `WINDOW_START` | dist=24.4m LOS=false | W(HP=0 ink=100 mode=paint foot=own ph=commit_flick) | S(HP=100 mode=paint) |
| -2.68s | 5939 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=17.0m foot=none |
| -2.67s | 5940 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.9m foot=own |
| -2.37s | 5958 | `W_ATK(W-0076)` | intent=vertical actual=- out=not_admitted dist=13.7m aimErr=0.16rad dmg=0 abort=returned_idle_without_admission |
| -1.83s | 5990 | `W_ATK(W-0077)` | intent=horizontal actual=- out=not_admitted dist=8.9m aimErr=0.25rad dmg=0 abort=returned_idle_without_admission |
| -1.50s | 6010 | `W_ATK(W-0078)` | intent=vertical actual=vertical out=whiff dist=9.3m aimErr=0.10rad dmg=0 |
| -1.13s | 6032 | `W_ATK(W-0079)` | intent=vertical actual=- out=not_admitted dist=7.2m aimErr=0.17rad dmg=0 abort=returned_idle_without_admission |
| -1.05s | 6037 | `HIT(SHOOTER→WIDE)` | S-0427 [shooter_trizooka] dmg=35.0 HP:100→100 dist=7.0m foot=none [IN_WINDUP] |
| -1.05s | 6037 | `HIT(SHOOTER→WIDE)` | S-0425 [shooter_blast] dmg=185.0 HP:100→15 dist=7.0m foot=none [IN_WINDUP] |
| -1.03s | 6038 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=15 dist=7.0m foot=none |
| -0.75s | 6055 | `W_ATK(W-0080)` | intent=vertical actual=vertical out=whiff dist=7.8m aimErr=0.13rad dmg=0 |
| -0.02s | 6099 | `HIT(SHOOTER→WIDE)` | S-0431 [shooter_trizooka] dmg=53.0 HP:15→-38 dist=13.0m foot=enemy [KILL] |
| +0.00s | 6100 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=13.0m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 6609 | `RESPAWN` | WIDE respawned at t=110.15s (+8.48s) |

## [m03_seed202_w0] D-008: WIDE 死亡 @ t=125.20s (tick 7512) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `6.94m` / 致死攻撃ID `S-0539` (`shooter_main`) / 先制攻撃 `wide` / 死亡時相手残HP `97.2`
- **被弾開始時**: `-0.68s` 距離 `10.42m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`46%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(vertical)` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`31` (実発動 `11`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(10.4m)で先制被弾・相手残HP=97
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 7332 | `WINDOW_START` | dist=5.7m LOS=true | W(HP=94 ink=82 mode=fight foot=own ph=idle) | S(HP=100 mode=fight) |
| -2.92s | 7337 | `W_ATK(W-0092)` | intent=horizontal actual=horizontal out=hit dist=5.1m aimErr=0.12rad dmg=70 |
| -2.88s | 7339 | `HIT(WIDE→SHOOTER)` | W-0092 [wide_horizontal] dmg=70.0 HP:100→30 dist=5.0m foot=own |
| -2.83s | 7342 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=4.9m foot=own |
| -2.55s | 7359 | `W_ATK(W-0093)` | intent=vertical actual=- out=not_admitted dist=4.6m aimErr=0.07rad dmg=0 abort=returned_idle_without_admission |
| -2.20s | 7380 | `W_ATK(W-0094)` | intent=vertical actual=vertical out=whiff dist=4.7m aimErr=0.09rad dmg=0 |
| -1.83s | 7402 | `W_ATK(W-0095)` | intent=vertical actual=- out=not_admitted dist=7.9m aimErr=0.14rad dmg=0 abort=returned_idle_without_admission |
| -1.40s | 7428 | `W_ATK(W-0096)` | intent=vertical actual=vertical out=whiff dist=11.7m aimErr=0.10rad dmg=0 |
| -1.03s | 7450 | `W_ATK(W-0097)` | intent=vertical actual=- out=not_admitted dist=12.5m aimErr=0.10rad dmg=0 abort=returned_idle_without_admission |
| -0.95s | 7455 | `MODE(SHOOTER)` | retreat→fight (target_visible_fight) HP=85 dist=12.2m foot=own |
| -0.70s | 7470 | `W_ATK(W-0098)` | intent=vertical actual=vertical out=whiff dist=10.7m aimErr=0.10rad dmg=0 |
| -0.68s | 7471 | `HIT(SHOOTER→WIDE)` | S-0535 [shooter_main] dmg=36.0 HP:100→64 dist=10.4m foot=own |
| -0.52s | 7481 | `HIT(SHOOTER→WIDE)` | S-0537 [shooter_main] dmg=36.0 HP:64→28 dist=8.4m foot=own |
| -0.33s | 7492 | `W_ATK(W-0099)` | intent=vertical actual=- out=not_admitted dist=8.1m aimErr=0.04rad dmg=0 abort=returned_idle_without_admission |
| -0.02s | 7511 | `HIT(SHOOTER→WIDE)` | S-0539 [shooter_main] dmg=36.0 HP:28→-8 dist=6.9m foot=own [IN_WINDUP] [KILL] |
| +0.00s | 7512 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-8 dist=6.9m foot=own |
| +0.00s | 7512 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=6.9m mode=retreat foot=own grounded=true windup=vertical jumpVert=false |

## [m04_seed202_w1] D-001: WIDE 死亡 @ t=10.97s (tick 658) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `3.49m` / 致死攻撃ID `S-0072` (`shooter_blast`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `3.42m` 足場 `enemy` HP `61`
- **死亡時状態**: mode=`fight` foot=`enemy` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離3.5mで被弾
- **復活**: tick 1167 (t=19.45s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 478 | `WINDOW_START` | dist=10.1m LOS=false | W(HP=90 ink=33 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.67s | 498 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=90 dist=11.1m foot=own |
| -2.50s | 508 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=11.0m foot=own |
| -2.38s | 515 | `W_ATK(W-0012)` | intent=vertical actual=- out=died_before_admit dist=10.6m aimErr=0.20rad dmg=0 abort=splatted_before_admit |
| -0.02s | 657 | `HIT(SHOOTER→WIDE)` | S-0072 [shooter_blast] dmg=220.0 HP:61→-159 dist=3.4m foot=enemy [KILL] |
| +0.00s | 658 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=3.5m mode=fight foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 1167 | `RESPAWN` | WIDE respawned at t=19.45s (+8.48s) |

## [m04_seed202_w1] D-002: SHOOTER 死亡 @ t=20.90s (tick 1254) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `3.55m` / 致死攻撃ID `W-0018` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `3.55m` 足場 `enemy` HP `100`
- **死亡時状態**: mode=`fight` foot=`enemy` grounded=`true` form=`kid` ink=`54%` / 3秒内退避=`false`
- **復活**: tick 1763 (t=29.38s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1074 | `WINDOW_START` | dist=21.9m LOS=false | W(HP=0 ink=100 mode=paint foot=enemy ph=commit_flick) | S(HP=100 mode=paint) |
| -1.42s | 1169 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.8m foot=own |
| -1.33s | 1174 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=16.0m foot=none |
| -1.10s | 1188 | `W_ATK(W-0013)` | intent=vertical actual=- out=not_admitted dist=12.6m aimErr=0.09rad dmg=0 abort=returned_idle_without_admission |
| -0.92s | 1199 | `W_ATK(W-0014)` | intent=vertical actual=- out=open_at_end dist=9.8m aimErr=0.21rad dmg=0 |
| -0.75s | 1209 | `HIT(SHOOTER→WIDE)` | S-0121 [shooter_main] dmg=36.0 HP:100→100 dist=6.9m foot=none |
| -0.73s | 1210 | `W_ATK(W-0015)` | intent=vertical actual=- out=open_at_end dist=6.9m aimErr=0.24rad dmg=0 |
| -0.67s | 1214 | `HIT(SHOOTER→WIDE)` | S-0122 [shooter_main] dmg=36.0 HP:100→100 dist=5.6m foot=none |
| -0.57s | 1220 | `HIT(SHOOTER→WIDE)` | S-0123 [shooter_main] dmg=36.0 HP:100→100 dist=4.2m foot=none |
| -0.55s | 1221 | `W_ATK(W-0016)` | intent=horizontal actual=- out=open_at_end dist=4.2m aimErr=0.29rad dmg=0 |
| -0.38s | 1231 | `HIT(SHOOTER→WIDE)` | S-0125 [shooter_main] dmg=36.0 HP:100→100 dist=2.9m foot=none |
| -0.37s | 1232 | `W_ATK(W-0017)` | intent=horizontal actual=- out=not_admitted dist=2.9m aimErr=0.17rad dmg=0 abort=returned_idle_without_admission |
| -0.27s | 1238 | `HIT(SHOOTER→WIDE)` | S-0126 [shooter_main] dmg=36.0 HP:100→100 dist=3.2m foot=none [IN_WINDUP] |
| -0.17s | 1244 | `HIT(SHOOTER→WIDE)` | S-0127 [shooter_main] dmg=36.0 HP:100→100 dist=3.5m foot=none [IN_WINDUP] |
| -0.07s | 1250 | `HIT(SHOOTER→WIDE)` | S-0128 [shooter_main] dmg=36.0 HP:100→100 dist=3.6m foot=none [IN_WINDUP] |
| -0.03s | 1252 | `W_ATK(W-0018)` | intent=vertical actual=vertical out=kill dist=3.6m aimErr=0.15rad dmg=120 |
| -0.02s | 1253 | `HIT(WIDE→SHOOTER)` | W-0018 [wide_vertical] dmg=120.0 HP:100→-20 dist=3.6m foot=enemy [KILL] |
| +0.00s | 1254 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=3.6m mode=fight foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 1763 | `RESPAWN` | SHOOTER respawned at t=29.38s (+8.48s) |

## [m04_seed202_w1] D-003: WIDE 死亡 @ t=32.37s (tick 1942) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `4.71m` / 致死攻撃ID `S-0137` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-1.35s` 距離 `4.94m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`52` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ先制(距離4.9m)・相手残HP=100で不利継続
- **復活**: tick 2451 (t=40.85s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1762 | `WINDOW_START` | dist=19.1m LOS=false | W(HP=100 ink=84 mode=refill foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.98s | 1763 | `MODE(WIDE)` | refill→paint (ink_refilled_paint) HP=100 dist=19.1m foot=own |
| -2.72s | 1779 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=19.7m foot=own |
| -2.47s | 1794 | `W_ATK(W-0028)` | intent=vertical actual=- out=died_before_admit dist=14.7m aimErr=0.05rad dmg=0 abort=splatted_before_admit |
| -2.20s | 1810 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=9.8m foot=none |
| -1.35s | 1861 | `HIT(SHOOTER→WIDE)` | S-0130 [shooter_main] dmg=36.0 HP:100→64 dist=4.9m foot=own |
| -1.23s | 1868 | `HIT(SHOOTER→WIDE)` | S-0131 [shooter_main] dmg=36.0 HP:64→28 dist=5.7m foot=own |
| -0.02s | 1941 | `HIT(SHOOTER→WIDE)` | S-0137 [shooter_main] dmg=36.0 HP:31→-5 dist=4.7m foot=own [KILL] |
| +0.00s | 1942 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-5 dist=4.7m foot=own |
| +0.00s | 1942 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=4.7m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 2451 | `RESPAWN` | WIDE respawned at t=40.85s (+8.48s) |

## [m04_seed202_w1] D-004: WIDE 死亡 @ t=52.85s (tick 3171) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `8.57m` / 致死攻撃ID `S-0268` (`shooter_blast`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `8.53m` 足場 `own` HP `69`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`2` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離8.6mで被弾
- **復活**: tick 3680 (t=61.33s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2991 | `WINDOW_START` | dist=14.7m LOS=true | W(HP=80 ink=10 mode=refill foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.77s | 3005 | `MODE(WIDE)` | refill→fight (target_visible_fight) HP=80 dist=13.8m foot=own |
| -2.02s | 3050 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=8.9m foot=own |
| -0.02s | 3170 | `HIT(SHOOTER→WIDE)` | S-0268 [shooter_blast] dmg=220.0 HP:69→-151 dist=8.5m foot=own [KILL] |
| +0.00s | 3171 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=8.6m mode=fight foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 3680 | `RESPAWN` | WIDE respawned at t=61.33s (+8.48s) |

## [m04_seed202_w1] D-005: WIDE 死亡 @ t=64.58s (tick 3875) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `6.31m` / 致死攻撃ID `S-0333` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `58.9`
- **被弾開始時**: `-1.87s` 距離 `10.40m` 足場 `own` HP `97`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`false` form=`kid` ink=`64%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(horizontal)` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`2` (実発動 `0`) / 20%退避条件tick=`8`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(10.4m)で先制被弾・相手残HP=59
- **復活**: tick 4384 (t=73.07s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3695 | `WINDOW_START` | dist=11.4m LOS=false | W(HP=100 ink=100 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -2.58s | 3720 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=9.6m foot=none |
| -2.57s | 3721 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=9.5m foot=own |
| -2.23s | 3741 | `W_ATK(W-0040)` | intent=horizontal actual=- out=not_admitted dist=9.1m aimErr=0.26rad dmg=0 abort=returned_idle_without_admission |
| -1.93s | 3759 | `W_ATK(W-0041)` | intent=horizontal actual=horizontal out=hit dist=10.5m aimErr=0.07rad dmg=41 |
| -1.87s | 3763 | `HIT(SHOOTER→WIDE)` | S-0326 [shooter_main] dmg=36.0 HP:97→97 dist=10.4m foot=own |
| -1.83s | 3765 | `HIT(WIDE→SHOOTER)` | W-0041 [wide_horizontal] dmg=40.0 HP:100→60 dist=10.4m foot=own |
| -1.80s | 3767 | `HIT(WIDE→SHOOTER)` | W-0041 [wide_horizontal] dmg=1.2 HP:60→59 dist=10.5m foot=none |
| -1.57s | 3781 | `W_ATK(W-0042)` | intent=vertical actual=- out=not_admitted dist=11.0m aimErr=0.06rad dmg=0 abort=returned_idle_without_admission |
| -1.22s | 3802 | `W_ATK(W-0043)` | intent=vertical actual=vertical out=whiff dist=10.8m aimErr=0.03rad dmg=0 |
| -0.85s | 3824 | `W_ATK(W-0044)` | intent=vertical actual=- out=not_admitted dist=10.6m aimErr=0.12rad dmg=0 abort=returned_idle_without_admission |
| -0.50s | 3845 | `W_ATK(W-0045)` | intent=vertical actual=vertical out=whiff dist=10.2m aimErr=0.03rad dmg=0 |
| -0.22s | 3862 | `HIT(SHOOTER→WIDE)` | S-0331 [shooter_main] dmg=36.0 HP:85→49 dist=8.0m foot=none |
| -0.13s | 3867 | `W_ATK(W-0046)` | intent=vertical actual=- out=not_admitted dist=7.5m aimErr=0.06rad dmg=0 abort=returned_idle_without_admission |
| -0.12s | 3868 | `HIT(SHOOTER→WIDE)` | S-0332 [shooter_main] dmg=36.0 HP:49→13 dist=7.2m foot=none [IN_WINDUP] |
| -0.08s | 3870 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=13 dist=7.1m foot=none |
| -0.02s | 3874 | `HIT(SHOOTER→WIDE)` | S-0333 [shooter_main] dmg=36.0 HP:13→-23 dist=6.4m foot=none [IN_WINDUP] [KILL] |
| +0.00s | 3875 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=6.3m mode=retreat foot=none grounded=false windup=horizontal jumpVert=false |
| +8.48s | 4384 | `RESPAWN` | WIDE respawned at t=73.07s (+8.48s) |

## [m04_seed202_w1] D-006: SHOOTER 死亡 @ t=76.65s (tick 4599) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.76m` / 致死攻撃ID `W-0057` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `87.1`
- **被弾開始時**: `-2.23s` 距離 `4.76m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **復活**: tick 5108 (t=85.13s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4419 | `WINDOW_START` | dist=7.0m LOS=true | W(HP=100 ink=100 mode=fight foot=none ph=commit_flick) | S(HP=100 mode=fight) |
| -2.93s | 4423 | `W_ATK(W-0048)` | intent=horizontal actual=- out=open_at_end dist=6.7m aimErr=0.30rad dmg=0 |
| -2.75s | 4434 | `W_ATK(W-0049)` | intent=horizontal actual=- out=open_at_end dist=5.9m aimErr=0.37rad dmg=0 |
| -2.57s | 4445 | `W_ATK(W-0050)` | intent=horizontal actual=- out=not_admitted dist=5.8m aimErr=0.33rad dmg=0 abort=returned_idle_without_admission |
| -2.27s | 4463 | `W_ATK(W-0051)` | intent=horizontal actual=horizontal out=hit dist=5.0m aimErr=0.02rad dmg=70 |
| -2.25s | 4464 | `HIT(SHOOTER→WIDE)` | S-0388 [shooter_main] dmg=36.0 HP:94→94 dist=4.9m foot=own |
| -2.23s | 4465 | `HIT(WIDE→SHOOTER)` | W-0051 [wide_horizontal] dmg=70.0 HP:100→30 dist=4.8m foot=own |
| -2.20s | 4467 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=4.7m foot=own |
| -1.90s | 4485 | `W_ATK(W-0052)` | intent=horizontal actual=- out=not_admitted dist=2.0m aimErr=0.24rad dmg=0 abort=returned_idle_without_admission |
| -1.57s | 4505 | `W_ATK(W-0053)` | intent=vertical actual=vertical out=whiff dist=4.2m aimErr=0.38rad dmg=0 |
| -1.20s | 4527 | `W_ATK(W-0054)` | intent=vertical actual=- out=not_admitted dist=7.2m aimErr=0.12rad dmg=0 abort=returned_idle_without_admission |
| -0.85s | 4548 | `W_ATK(W-0055)` | intent=vertical actual=vertical out=whiff dist=8.8m aimErr=0.04rad dmg=0 |
| -0.48s | 4570 | `W_ATK(W-0056)` | intent=vertical actual=- out=not_admitted dist=8.5m aimErr=0.15rad dmg=0 abort=returned_idle_without_admission |
| -0.05s | 4596 | `W_ATK(W-0057)` | intent=vertical actual=vertical out=kill dist=5.0m aimErr=0.24rad dmg=120 |
| -0.02s | 4598 | `HIT(WIDE→SHOOTER)` | W-0057 [wide_vertical] dmg=120.0 HP:84→-36 dist=4.8m foot=own [KILL] |
| +0.00s | 4599 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.8m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 5108 | `RESPAWN` | SHOOTER respawned at t=85.13s (+8.48s) |

## [m04_seed202_w1] D-007: WIDE 死亡 @ t=86.43s (tick 5186) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `3.47m` / 致死攻撃ID `S-0391` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.10s` 距離 `3.60m` 足場 `enemy` HP `60`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`squid` ink=`15%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 敵インク上で先制被弾(距離3.6m)・相手残HP=100
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5006 | `WINDOW_START` | dist=28.0m LOS=false | W(HP=78 ink=26 mode=paint foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.63s | 5028 | `W_ATK(W-0066)` | intent=paint_flick actual=horizontal out=whiff dist=30.8m aimErr=2.91rad dmg=0 |
| -1.43s | 5100 | `W_ATK(W-0067)` | intent=paint_flick actual=horizontal out=whiff dist=29.4m aimErr=1.59rad dmg=0 |
| -1.27s | 5110 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=10.0m foot=none |
| -1.15s | 5117 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=65 dist=9.1m foot=enemy |
| -0.37s | 5164 | `W_ATK(W-0068)` | intent=horizontal actual=horizontal out=hit dist=3.5m aimErr=0.60rad dmg=70 |
| -0.10s | 5180 | `HIT(SHOOTER→WIDE)` | S-0390 [shooter_main] dmg=36.0 HP:60→24 dist=3.6m foot=enemy [IN_WINDUP] |
| -0.03s | 5184 | `HIT(WIDE→SHOOTER)` | W-0068 [wide_horizontal] dmg=63.2 HP:100→100 dist=3.5m foot=own |
| -0.03s | 5184 | `HIT(WIDE→SHOOTER)` | W-0068 [wide_horizontal] dmg=6.8 HP:100→100 dist=3.5m foot=own |
| -0.02s | 5185 | `HIT(SHOOTER→WIDE)` | S-0391 [shooter_main] dmg=36.0 HP:24→-12 dist=3.6m foot=own [KILL] |
| +0.00s | 5186 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=3.5m mode=fight foot=own grounded=true windup=no jumpVert=false |

## [m05_seed303_w0] D-001: SHOOTER 死亡 @ t=5.73s (tick 344) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `7.36m` / 致死攻撃ID `W-0007` (`wide_vertical`) / 先制攻撃 `wide` / 死亡時相手残HP `96.4`
- **被弾開始時**: `-0.02s` 距離 `7.44m` 足場 `none` HP `100`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`true` form=`kid` ink=`65%` / 3秒内退避=`true`
- **復活**: tick 853 (t=14.22s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 164 | `WINDOW_START` | dist=34.1m LOS=false | W(HP=100 ink=92 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.37s | 202 | `W_ATK(W-0004)` | intent=paint_flick actual=horizontal out=whiff dist=27.7m aimErr=0.19rad dmg=0 |
| -1.72s | 241 | `W_ATK(W-0005)` | intent=paint_flick actual=horizontal out=whiff dist=21.4m aimErr=0.22rad dmg=0 |
| -1.08s | 279 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.8m foot=own |
| -1.07s | 280 | `W_ATK(W-0006)` | intent=paint_flick actual=horizontal out=whiff dist=16.6m aimErr=1.11rad dmg=0 |
| -0.78s | 297 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=14.1m foot=none |
| -0.40s | 320 | `W_ATK(W-0007)` | intent=vertical actual=vertical out=kill dist=10.5m aimErr=0.06rad dmg=111 |
| -0.02s | 343 | `HIT(WIDE→SHOOTER)` | W-0007 [wide_vertical] dmg=111.2 HP:100→-11 dist=7.4m foot=none [KILL] |
| +0.00s | 344 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-11 dist=7.4m foot=none |
| +0.00s | 344 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=7.4m mode=retreat foot=none grounded=true windup=no jumpVert=false |
| +8.48s | 853 | `RESPAWN` | SHOOTER respawned at t=14.22s (+8.48s) |

## [m05_seed303_w0] D-002: WIDE 死亡 @ t=15.88s (tick 953) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `8.35m` / 致死攻撃ID `S-0052` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.42s` 距離 `7.58m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`19` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(8.3m)で先制被弾・相手残HP=100
- **復活**: tick 1462 (t=24.37s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 773 | `WINDOW_START` | dist=17.8m LOS=false | W(HP=100 ink=64 mode=refill foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.30s | 815 | `MODE(WIDE)` | refill→paint (ink_refilled_paint) HP=100 dist=17.8m foot=own |
| -1.62s | 856 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=15.7m foot=own |
| -1.62s | 856 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=15.7m foot=none |
| -1.52s | 862 | `W_ATK(W-0015)` | intent=vertical actual=horizontal out=died_in_windup dist=14.0m aimErr=0.28rad dmg=0 abort=splatted_during_windup |
| -0.42s | 928 | `HIT(SHOOTER→WIDE)` | S-0048 [shooter_main] dmg=36.0 HP:100→64 dist=7.6m foot=own |
| -0.32s | 934 | `HIT(SHOOTER→WIDE)` | S-0049 [shooter_main] dmg=36.0 HP:64→28 dist=7.9m foot=own |
| -0.02s | 952 | `HIT(SHOOTER→WIDE)` | S-0052 [shooter_main] dmg=36.0 HP:28→-8 dist=8.3m foot=enemy [KILL] |
| +0.00s | 953 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-8 dist=8.3m foot=enemy |
| +0.00s | 953 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=8.3m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 1462 | `RESPAWN` | WIDE respawned at t=24.37s (+8.48s) |

## [m05_seed303_w0] D-003: WIDE 死亡 @ t=31.75s (tick 1905) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `9.69m` / 致死攻撃ID `S-0153` (`shooter_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `60.0`
- **被弾開始時**: `-0.02s` 距離 `9.69m` 足場 `none` HP `100`
- **死亡時状態**: mode=`refill` foot=`none` grounded=`false` form=`kid` ink=`11%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(vertical)` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離9.7mで被弾
- **復活**: tick 2414 (t=40.23s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1725 | `WINDOW_START` | dist=21.3m LOS=false | W(HP=100 ink=46 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -2.72s | 1742 | `W_ATK(W-0021)` | intent=horizontal actual=horizontal out=whiff dist=22.1m aimErr=3.11rad dmg=0 |
| -2.07s | 1781 | `W_ATK(W-0022)` | intent=horizontal actual=horizontal out=whiff dist=23.7m aimErr=2.74rad dmg=0 |
| -1.42s | 1820 | `W_ATK(W-0023)` | intent=horizontal actual=horizontal out=whiff dist=20.5m aimErr=0.10rad dmg=0 |
| -1.23s | 1831 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=18.3m foot=own |
| -0.88s | 1852 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=14.7m foot=own |
| -0.67s | 1865 | `W_ATK(W-0024)` | intent=horizontal actual=horizontal out=hit dist=12.6m aimErr=0.02rad dmg=40 |
| -0.53s | 1873 | `HIT(WIDE→SHOOTER)` | W-0024 [wide_horizontal] dmg=40.0 HP:100→60 dist=11.4m foot=own |
| -0.30s | 1887 | `W_ATK(W-0025)` | intent=vertical actual=- out=died_before_admit dist=10.1m aimErr=0.09rad dmg=0 abort=splatted_before_admit |
| -0.18s | 1894 | `MODE(WIDE)` | fight→refill (low_ink_refill) HP=100 dist=9.7m foot=none |
| -0.02s | 1904 | `HIT(SHOOTER→WIDE)` | S-0153 [shooter_blast] dmg=220.0 HP:100→-120 dist=9.7m foot=none [IN_WINDUP] [KILL] |
| +0.00s | 1905 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=9.7m mode=refill foot=none grounded=false windup=vertical jumpVert=false |
| +8.48s | 2414 | `RESPAWN` | WIDE respawned at t=40.23s (+8.48s) |

## [m05_seed303_w0] D-004: SHOOTER 死亡 @ t=41.62s (tick 2497) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `4.27m` / 致死攻撃ID `W-0030` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `99.1`
- **被弾開始時**: `-0.02s` 距離 `4.36m` 足場 `own` HP `100`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`60%` / 3秒内退避=`false`
- **復活**: tick 3006 (t=50.10s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2317 | `WINDOW_START` | dist=11.5m LOS=false | W(HP=0 ink=11 mode=paint foot=none ph=commit_flick) | S(HP=82 mode=paint) |
| -1.33s | 2417 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=6.5m foot=own |
| -1.22s | 2424 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=6.4m foot=none |
| -0.92s | 2442 | `W_ATK(W-0026)` | intent=horizontal actual=- out=open_at_end dist=5.7m aimErr=0.35rad dmg=0 |
| -0.88s | 2444 | `HIT(SHOOTER→WIDE)` | S-0193 [shooter_main] dmg=36.0 HP:100→100 dist=5.5m foot=none |
| -0.78s | 2450 | `HIT(SHOOTER→WIDE)` | S-0194 [shooter_main] dmg=36.0 HP:100→100 dist=5.1m foot=none |
| -0.73s | 2453 | `W_ATK(W-0027)` | intent=horizontal actual=- out=open_at_end dist=4.9m aimErr=0.31rad dmg=0 |
| -0.68s | 2456 | `HIT(SHOOTER→WIDE)` | S-0195 [shooter_main] dmg=36.0 HP:100→100 dist=4.6m foot=none |
| -0.58s | 2462 | `HIT(SHOOTER→WIDE)` | S-0196 [shooter_main] dmg=36.0 HP:100→100 dist=4.1m foot=none |
| -0.55s | 2464 | `W_ATK(W-0028)` | intent=horizontal actual=- out=not_admitted dist=4.1m aimErr=0.44rad dmg=0 abort=returned_idle_without_admission |
| -0.48s | 2468 | `HIT(SHOOTER→WIDE)` | S-0197 [shooter_main] dmg=36.0 HP:100→100 dist=3.9m foot=none |
| -0.37s | 2475 | `W_ATK(W-0029)` | intent=horizontal actual=- out=not_admitted dist=4.0m aimErr=0.39rad dmg=0 abort=returned_idle_without_admission |
| -0.28s | 2480 | `HIT(SHOOTER→WIDE)` | S-0199 [shooter_main] dmg=36.0 HP:100→100 dist=4.1m foot=none [IN_WINDUP] |
| -0.18s | 2486 | `HIT(SHOOTER→WIDE)` | S-0200 [shooter_main] dmg=36.0 HP:100→100 dist=4.2m foot=none [IN_WINDUP] |
| -0.08s | 2492 | `HIT(SHOOTER→WIDE)` | S-0201 [shooter_main] dmg=36.0 HP:100→100 dist=4.3m foot=none [IN_WINDUP] |
| -0.03s | 2495 | `W_ATK(W-0030)` | intent=vertical actual=vertical out=kill dist=4.3m aimErr=0.06rad dmg=120 |
| -0.02s | 2496 | `HIT(WIDE→SHOOTER)` | W-0030 [wide_vertical] dmg=120.0 HP:100→-20 dist=4.4m foot=own [KILL] |
| +0.00s | 2497 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=4.3m mode=fight foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 3006 | `RESPAWN` | SHOOTER respawned at t=50.10s (+8.48s) |

## [m05_seed303_w0] D-005: SHOOTER 死亡 @ t=58.92s (tick 3535) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `6.13m` / 致死攻撃ID `W-0041` (`wide_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `6.17m` 足場 `own` HP `100`
- **死亡時状態**: mode=`refill` foot=`own` grounded=`true` form=`squid` ink=`41%` / 3秒内退避=`false`
- **復活**: tick 4044 (t=67.40s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3355 | `WINDOW_START` | dist=12.4m LOS=true | W(HP=74 ink=100 mode=fight foot=own ph=idle) | S(HP=60 mode=refill) |
| -0.43s | 3509 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=100 dist=8.1m foot=own |
| -0.02s | 3534 | `HIT(WIDE→SHOOTER)` | W-0041 [wide_blast] dmg=220.0 HP:100→-120 dist=6.2m foot=own [KILL] |
| +0.00s | 3535 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=6.1m mode=refill foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 4044 | `RESPAWN` | SHOOTER respawned at t=67.40s (+8.48s) |

## [m05_seed303_w0] D-006: WIDE 死亡 @ t=69.25s (tick 4155) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `2.83m` / 致死攻撃ID `S-0209` (`shooter_main`) / 先制攻撃 `wide` / 死亡時相手残HP `99.7`
- **被弾開始時**: `-0.43s` 距離 `6.27m` 足場 `enemy` HP `98`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`11%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(horizontal)` / jump_vert中=`false` / commit_flick中=`true` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **戦い続けるべき局面** — ワイド先制かつ近中距離(2.8m)で押し切るべき局面
- **復活**: tick 4664 (t=77.73s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3975 | `WINDOW_START` | dist=15.9m LOS=false | W(HP=89 ink=55 mode=paint foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.98s | 3976 | `W_ATK(W-0050)` | intent=paint_flick actual=horizontal out=whiff dist=16.0m aimErr=2.36rad dmg=0 |
| -2.33s | 4015 | `W_ATK(W-0051)` | intent=paint_flick actual=horizontal out=whiff dist=14.1m aimErr=0.94rad dmg=0 |
| -1.82s | 4046 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=10.5m foot=none |
| -1.73s | 4051 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=10.1m foot=none |
| -1.55s | 4062 | `W_ATK(W-0052)` | intent=horizontal actual=horizontal out=hit dist=11.1m aimErr=0.39rad dmg=70 |
| -1.22s | 4082 | `HIT(WIDE→SHOOTER)` | W-0052 [wide_horizontal] dmg=70.0 HP:100→100 dist=6.4m foot=none |
| -0.73s | 4111 | `W_ATK(W-0053)` | intent=horizontal actual=horizontal out=hit dist=7.3m aimErr=0.24rad dmg=70 |
| -0.43s | 4129 | `HIT(SHOOTER→WIDE)` | S-0207 [shooter_main] dmg=36.0 HP:98→62 dist=6.3m foot=enemy |
| -0.38s | 4132 | `HIT(WIDE→SHOOTER)` | W-0053 [wide_horizontal] dmg=67.8 HP:100→100 dist=6.0m foot=none |
| -0.38s | 4132 | `HIT(WIDE→SHOOTER)` | W-0053 [wide_horizontal] dmg=2.2 HP:100→100 dist=6.0m foot=none |
| -0.12s | 4148 | `HIT(SHOOTER→WIDE)` | S-0208 [shooter_main] dmg=36.0 HP:60→24 dist=2.9m foot=enemy |
| -0.07s | 4151 | `W_ATK(W-0054)` | intent=horizontal actual=horizontal out=died_in_windup dist=2.8m aimErr=0.10rad dmg=0 abort=splatted_during_windup |
| -0.05s | 4152 | `MODE(WIDE)` | fight→refill (low_ink_refill) HP=24 dist=2.8m foot=enemy |
| -0.02s | 4154 | `HIT(SHOOTER→WIDE)` | S-0209 [shooter_main] dmg=36.0 HP:24→-12 dist=2.8m foot=enemy [IN_WINDUP] [KILL] |
| +0.00s | 4155 | `MODE(WIDE)` | refill→retreat (low_hp_lt20_visible) HP=-12 dist=2.8m foot=enemy |
| +0.00s | 4155 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=2.8m mode=retreat foot=enemy grounded=true windup=horizontal jumpVert=false |
| +8.48s | 4664 | `RESPAWN` | WIDE respawned at t=77.73s (+8.48s) |

## [m05_seed303_w0] D-007: WIDE 死亡 @ t=86.63s (tick 5198) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `7.54m` / 致死攻撃ID `S-0318` (`shooter_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `7.2`
- **被弾開始時**: `-0.02s` 距離 `7.54m` 足場 `none` HP `100`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`false` form=`kid` ink=`47%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(vertical)` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`1` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離7.5mで被弾
- **復活**: tick 5707 (t=95.12s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5018 | `WINDOW_START` | dist=31.9m LOS=false | W(HP=91 ink=46 mode=paint foot=own ph=idle) | S(HP=100 mode=refill) |
| -2.92s | 5023 | `W_ATK(W-0061)` | intent=horizontal actual=horizontal out=whiff dist=31.7m aimErr=1.25rad dmg=0 |
| -2.68s | 5037 | `MODE(SHOOTER)` | refill→paint (ink_refilled_paint) HP=100 dist=30.1m foot=own |
| -2.27s | 5062 | `W_ATK(W-0062)` | intent=horizontal actual=horizontal out=whiff dist=28.0m aimErr=0.92rad dmg=0 |
| -1.63s | 5100 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=20.7m foot=own |
| -1.02s | 5137 | `W_ATK(W-0063)` | intent=vertical actual=- out=not_admitted dist=15.3m aimErr=0.06rad dmg=0 abort=returned_idle_without_admission |
| -0.87s | 5146 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=12.5m foot=own |
| -0.58s | 5163 | `W_ATK(W-0064)` | intent=vertical actual=vertical out=hit dist=9.9m aimErr=0.05rad dmg=93 |
| -0.52s | 5167 | `HIT(WIDE→SHOOTER)` | W-0064 [wide_vertical] dmg=92.9 HP:100→7 dist=9.7m foot=own |
| -0.48s | 5169 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=7 dist=9.7m foot=own |
| -0.22s | 5185 | `W_ATK(W-0065)` | intent=vertical actual=- out=not_admitted dist=8.8m aimErr=0.14rad dmg=0 abort=returned_idle_without_admission |
| -0.02s | 5197 | `HIT(SHOOTER→WIDE)` | S-0318 [shooter_blast] dmg=220.0 HP:100→-120 dist=7.5m foot=none [IN_WINDUP] [KILL] |
| +0.00s | 5198 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-120 dist=7.5m foot=none |
| +0.00s | 5198 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=7.5m mode=retreat foot=none grounded=false windup=vertical jumpVert=false |
| +8.48s | 5707 | `RESPAWN` | WIDE respawned at t=95.12s (+8.48s) |

## [m05_seed303_w0] D-008: SHOOTER 死亡 @ t=96.60s (tick 5796) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `2.63m` / 致死攻撃ID `W-0067` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `99.1`
- **被弾開始時**: `-0.02s` 距離 `2.69m` 足場 `own` HP `100`
- **死亡時状態**: mode=`fight` foot=`own` grounded=`true` form=`kid` ink=`71%` / 3秒内退避=`false`
- **復活**: tick 6305 (t=105.08s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5616 | `WINDOW_START` | dist=11.1m LOS=false | W(HP=0 ink=47 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -1.40s | 5712 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=12.4m foot=own |
| -1.30s | 5718 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=11.2m foot=none |
| -0.35s | 5775 | `W_ATK(W-0066)` | intent=horizontal actual=- out=not_admitted dist=3.5m aimErr=0.32rad dmg=0 abort=returned_idle_without_admission |
| -0.27s | 5780 | `HIT(SHOOTER→WIDE)` | S-0355 [shooter_main] dmg=36.0 HP:100→100 dist=3.7m foot=none [IN_WINDUP] |
| -0.17s | 5786 | `HIT(SHOOTER→WIDE)` | S-0356 [shooter_main] dmg=36.0 HP:99→99 dist=3.7m foot=enemy [IN_WINDUP] |
| -0.07s | 5792 | `HIT(SHOOTER→WIDE)` | S-0357 [shooter_main] dmg=36.0 HP:99→99 dist=3.1m foot=none [IN_WINDUP] |
| -0.02s | 5795 | `W_ATK(W-0067)` | intent=vertical actual=vertical out=kill dist=2.8m aimErr=0.09rad dmg=120 |
| -0.02s | 5795 | `HIT(WIDE→SHOOTER)` | W-0067 [wide_vertical] dmg=120.0 HP:100→-20 dist=2.7m foot=own [KILL] |
| +0.00s | 5796 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=2.6m mode=fight foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 6305 | `RESPAWN` | SHOOTER respawned at t=105.08s (+8.48s) |

## [m05_seed303_w0] D-009: WIDE 死亡 @ t=106.70s (tick 6402) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `3.21m` / 致死攻撃ID `S-0363` (`shooter_main`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.42s` 距離 `4.30m` 足場 `none` HP `73`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`15%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`1` (実発動 `1`) / 20%退避条件tick=`21`
- **局面判定**: **戦い続けるべき局面** — ワイド先制かつ近中距離(3.2m)で押し切るべき局面
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 6222 | `WINDOW_START` | dist=36.2m LOS=false | W(HP=92 ink=32 mode=paint foot=own ph=idle) | S(HP=0 mode=paint) |
| -2.67s | 6242 | `W_ATK(W-0077)` | intent=horizontal actual=horizontal out=whiff dist=37.3m aimErr=2.31rad dmg=0 |
| -2.02s | 6281 | `W_ATK(W-0078)` | intent=horizontal actual=horizontal out=whiff dist=39.8m aimErr=2.47rad dmg=0 |
| -1.58s | 6307 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=8.2m foot=none |
| -1.48s | 6313 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=84 dist=6.3m foot=own |
| -0.83s | 6352 | `W_ATK(W-0079)` | intent=horizontal actual=- out=not_admitted dist=3.7m aimErr=0.49rad dmg=0 abort=returned_idle_without_admission |
| -0.53s | 6370 | `W_ATK(W-0080)` | intent=horizontal actual=horizontal out=hit dist=5.1m aimErr=0.19rad dmg=70 |
| -0.48s | 6373 | `HIT(WIDE→SHOOTER)` | W-0080 [wide_horizontal] dmg=55.7 HP:100→100 dist=4.8m foot=none |
| -0.48s | 6373 | `HIT(WIDE→SHOOTER)` | W-0080 [wide_horizontal] dmg=0.7 HP:100→100 dist=4.8m foot=none |
| -0.48s | 6373 | `HIT(WIDE→SHOOTER)` | W-0080 [wide_horizontal] dmg=13.7 HP:100→100 dist=4.8m foot=none |
| -0.42s | 6377 | `HIT(SHOOTER→WIDE)` | S-0359 [shooter_main] dmg=36.0 HP:73→37 dist=4.3m foot=none |
| -0.33s | 6382 | `HIT(SHOOTER→WIDE)` | S-0360 [shooter_main] dmg=36.0 HP:37→1 dist=3.6m foot=own |
| -0.30s | 6384 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=1 dist=3.4m foot=own |
| -0.02s | 6401 | `HIT(SHOOTER→WIDE)` | S-0363 [shooter_main] dmg=36.0 HP:1→-35 dist=3.2m foot=enemy [KILL] |
| +0.00s | 6402 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=3.2m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |

## [m06_seed303_w1] D-001: WIDE 死亡 @ t=26.68s (tick 1601) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `5.40m` / 致死攻撃ID `S-0150` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `73.9`
- **被弾開始時**: `-0.87s` 距離 `8.56m` 足場 `enemy` HP `60`
- **死亡時状態**: mode=`fight` foot=`none` grounded=`false` form=`kid` ink=`91%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`true` / commit_flick中=`false` / 42%回避条件tick=`53` (実発動 `29`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(8.6m)で先制被弾・相手残HP=74
- **復活**: tick 2110 (t=35.17s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 1421 | `WINDOW_START` | dist=3.5m LOS=false | W(HP=60 ink=100 mode=paint foot=enemy ph=idle) | S(HP=60 mode=paint) |
| -1.43s | 1515 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=60 dist=9.3m foot=own |
| -1.20s | 1529 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=60 dist=10.0m foot=enemy |
| -0.87s | 1549 | `HIT(SHOOTER→WIDE)` | S-0148 [shooter_main] dmg=36.0 HP:60→24 dist=8.6m foot=enemy |
| -0.73s | 1557 | `W_ATK(W-0025)` | intent=vertical actual=vertical out=whiff dist=8.1m aimErr=0.13rad dmg=0 |
| -0.02s | 1600 | `W_ATK(W-0026)` | intent=vertical actual=- out=died_in_jump dist=5.5m aimErr=0.02rad dmg=0 abort=splatted_during_jump_vert |
| -0.02s | 1600 | `HIT(SHOOTER→WIDE)` | S-0150 [shooter_main] dmg=36.0 HP:24→-12 dist=5.4m foot=none [KILL] |
| +0.00s | 1601 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=5.4m mode=fight foot=none grounded=false windup=no jumpVert=true |
| +8.48s | 2110 | `RESPAWN` | WIDE respawned at t=35.17s (+8.48s) |

## [m06_seed303_w1] D-002: WIDE 死亡 @ t=41.32s (tick 2479) — SHOOTERによるキル (trizooka)

- **基本情報**: 距離 `7.19m` / 致死攻撃ID `S-0224` (`shooter_blast`) / 先制攻撃 `wide` / 死亡時相手残HP `9.2`
- **被弾開始時**: `-0.02s` 距離 `7.12m` 足場 `none` HP `99`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`false` form=`kid` ink=`31%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`YES(vertical)` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`1` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 相手のウルトラショット(Trizooka)発動中に距離7.2mで被弾
- **復活**: tick 2988 (t=49.80s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2299 | `WINDOW_START` | dist=28.2m LOS=false | W(HP=100 ink=64 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.83s | 2309 | `W_ATK(W-0030)` | intent=horizontal actual=horizontal out=whiff dist=28.0m aimErr=0.85rad dmg=0 |
| -2.18s | 2348 | `W_ATK(W-0031)` | intent=horizontal actual=horizontal out=whiff dist=24.6m aimErr=0.75rad dmg=0 |
| -1.53s | 2387 | `W_ATK(W-0032)` | intent=horizontal actual=horizontal out=whiff dist=18.1m aimErr=0.74rad dmg=0 |
| -1.25s | 2404 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=90 dist=16.5m foot=own |
| -1.02s | 2418 | `W_ATK(W-0033)` | intent=vertical actual=- out=not_admitted dist=14.2m aimErr=0.15rad dmg=0 abort=returned_idle_without_admission |
| -0.88s | 2426 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=99 dist=12.7m foot=own |
| -0.60s | 2443 | `W_ATK(W-0034)` | intent=vertical actual=vertical out=hit dist=10.4m aimErr=0.02rad dmg=91 |
| -0.53s | 2447 | `HIT(WIDE→SHOOTER)` | W-0034 [wide_vertical] dmg=90.8 HP:100→9 dist=10.2m foot=own |
| -0.45s | 2452 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=9 dist=10.0m foot=own |
| -0.23s | 2465 | `W_ATK(W-0035)` | intent=vertical actual=- out=not_admitted dist=8.5m aimErr=0.11rad dmg=0 abort=returned_idle_without_admission |
| -0.02s | 2478 | `HIT(SHOOTER→WIDE)` | S-0224 [shooter_blast] dmg=220.0 HP:99→-121 dist=7.1m foot=none [IN_WINDUP] [KILL] |
| +0.00s | 2479 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-121 dist=7.1m foot=none |
| +0.00s | 2479 | `DEATH` | WIDE splatted by SHOOTER (trizooka) dist=7.2m mode=retreat foot=none grounded=false windup=vertical jumpVert=false |
| +8.48s | 2988 | `RESPAWN` | WIDE respawned at t=49.80s (+8.48s) |

## [m06_seed303_w1] D-003: SHOOTER 死亡 @ t=51.45s (tick 3087) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `3.07m` / 致死攻撃ID `W-0041` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `98.2`
- **被弾開始時**: `-0.63s` 距離 `3.36m` 足場 `own` HP `100`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`squid` ink=`67%` / 3秒内退避=`true`
- **復活**: tick 3596 (t=59.93s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 2907 | `WINDOW_START` | dist=16.4m LOS=false | W(HP=0 ink=31 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -1.48s | 2998 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.2m foot=own |
| -1.45s | 3000 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=15.8m foot=none |
| -1.13s | 3019 | `W_ATK(W-0036)` | intent=vertical actual=- out=open_at_end dist=10.4m aimErr=0.16rad dmg=0 |
| -0.98s | 3028 | `HIT(SHOOTER→WIDE)` | S-0264 [shooter_main] dmg=36.0 HP:100→100 dist=7.6m foot=none |
| -0.95s | 3030 | `W_ATK(W-0037)` | intent=vertical actual=- out=open_at_end dist=7.4m aimErr=0.21rad dmg=0 |
| -0.88s | 3034 | `HIT(SHOOTER→WIDE)` | S-0265 [shooter_main] dmg=36.0 HP:100→100 dist=6.2m foot=none |
| -0.80s | 3039 | `HIT(SHOOTER→WIDE)` | S-0266 [shooter_main] dmg=36.0 HP:100→100 dist=5.0m foot=none |
| -0.77s | 3041 | `W_ATK(W-0038)` | intent=vertical actual=- out=not_admitted dist=4.8m aimErr=0.25rad dmg=0 abort=returned_idle_without_admission |
| -0.63s | 3049 | `HIT(WIDE→SHOOTER)` | W-0039 [wide_s3-roller-wide] dmg=70.0 HP:100→30 dist=3.4m foot=own |
| -0.55s | 3054 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt34_recent_dmg_non_roller) HP=30 dist=2.8m foot=none |
| -0.35s | 3066 | `W_ATK(W-0040)` | intent=horizontal actual=- out=not_admitted dist=3.0m aimErr=0.14rad dmg=0 abort=returned_idle_without_admission |
| -0.02s | 3086 | `W_ATK(W-0041)` | intent=vertical actual=vertical out=kill dist=3.1m aimErr=0.05rad dmg=120 |
| -0.02s | 3086 | `HIT(WIDE→SHOOTER)` | W-0041 [wide_vertical] dmg=120.0 HP:30→-90 dist=3.1m foot=own [KILL] |
| +0.00s | 3087 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=3.1m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 3596 | `RESPAWN` | SHOOTER respawned at t=59.93s (+8.48s) |

## [m06_seed303_w1] D-004: WIDE 死亡 @ t=62.93s (tick 3776) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `5.72m` / 致死攻撃ID `S-0277` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-1.53s` 距離 `11.17m` 足場 `enemy` HP `97`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`8` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(11.2m)で先制被弾・相手残HP=100
- **復活**: tick 4285 (t=71.42s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 3596 | `WINDOW_START` | dist=20.0m LOS=true | W(HP=100 ink=81 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.88s | 3603 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=19.2m foot=none |
| -2.78s | 3609 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=18.2m foot=own |
| -2.78s | 3609 | `W_ATK(W-0050)` | intent=horizontal actual=horizontal out=whiff dist=18.0m aimErr=0.47rad dmg=0 |
| -1.53s | 3684 | `HIT(SHOOTER→WIDE)` | S-0271 [shooter_main] dmg=36.0 HP:97→61 dist=11.2m foot=enemy |
| -0.13s | 3768 | `HIT(SHOOTER→WIDE)` | S-0276 [shooter_main] dmg=36.0 HP:60→24 dist=5.4m foot=own |
| -0.02s | 3775 | `HIT(SHOOTER→WIDE)` | S-0277 [shooter_main] dmg=36.0 HP:24→-12 dist=5.8m foot=own [KILL] |
| +0.00s | 3776 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-12 dist=5.8m foot=own |
| +0.00s | 3776 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=5.7m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 4285 | `RESPAWN` | WIDE respawned at t=71.42s (+8.48s) |

## [m06_seed303_w1] D-005: SHOOTER 死亡 @ t=73.13s (tick 4388) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `5.71m` / 致死攻撃ID `W-0054` (`wide_vertical`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `5.71m` 足場 `enemy` HP `100`
- **死亡時状態**: mode=`retreat` foot=`enemy` grounded=`true` form=`kid` ink=`69%` / 3秒内退避=`true`
- **復活**: tick 4897 (t=81.62s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 4208 | `WINDOW_START` | dist=12.9m LOS=false | W(HP=0 ink=100 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -1.35s | 4307 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=18.0m foot=none |
| -1.22s | 4315 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=16.7m foot=own |
| -1.00s | 4328 | `W_ATK(W-0051)` | intent=vertical actual=- out=open_at_end dist=11.0m aimErr=0.31rad dmg=0 |
| -0.82s | 4339 | `W_ATK(W-0052)` | intent=vertical actual=- out=not_admitted dist=8.5m aimErr=0.35rad dmg=0 abort=returned_idle_without_admission |
| -0.42s | 4363 | `W_ATK(W-0053)` | intent=vertical actual=- out=not_admitted dist=5.5m aimErr=0.09rad dmg=0 abort=returned_idle_without_admission |
| -0.38s | 4365 | `HIT(SHOOTER→WIDE)` | S-0322 [shooter_main] dmg=36.0 HP:100→100 dist=5.4m foot=none [IN_WINDUP] |
| -0.28s | 4371 | `HIT(SHOOTER→WIDE)` | S-0323 [shooter_main] dmg=36.0 HP:100→100 dist=5.2m foot=none [IN_WINDUP] |
| -0.18s | 4377 | `HIT(SHOOTER→WIDE)` | S-0324 [shooter_main] dmg=36.0 HP:100→100 dist=5.3m foot=none [IN_WINDUP] |
| -0.07s | 4384 | `W_ATK(W-0054)` | intent=vertical actual=vertical out=kill dist=5.7m aimErr=0.10rad dmg=120 |
| -0.07s | 4384 | `HIT(SHOOTER→WIDE)` | S-0325 [shooter_main] dmg=36.0 HP:100→100 dist=5.7m foot=none |
| -0.02s | 4387 | `HIT(WIDE→SHOOTER)` | W-0054 [wide_vertical] dmg=120.0 HP:100→-20 dist=5.7m foot=enemy [KILL] |
| +0.00s | 4388 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-20 dist=5.7m foot=enemy |
| +0.00s | 4388 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=5.7m mode=retreat foot=enemy grounded=true windup=no jumpVert=false |
| +8.48s | 4897 | `RESPAWN` | SHOOTER respawned at t=81.62s (+8.48s) |

## [m06_seed303_w1] D-006: SHOOTER 死亡 @ t=88.47s (tick 5308) — WIDEによるキル (inkVac)

- **基本情報**: 距離 `2.10m` / 致死攻撃ID `W-0065` (`wide_blast`) / 先制攻撃 `shooter` / 死亡時相手残HP `85.2`
- **被弾開始時**: `-0.02s` 距離 `2.10m` 足場 `own` HP `100`
- **死亡時状態**: mode=`refill` foot=`own` grounded=`true` form=`squid` ink=`38%` / 3秒内退避=`false`
- **復活**: tick 5817 (t=96.95s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5128 | `WINDOW_START` | dist=5.6m LOS=true | W(HP=96 ink=100 mode=fight foot=own ph=idle) | S(HP=100 mode=fight) |
| -2.85s | 5137 | `HIT(SHOOTER→WIDE)` | S-0336 [shooter_main] dmg=36.0 HP:98→62 dist=6.1m foot=own |
| -2.78s | 5141 | `MODE(SHOOTER)` | fight→refill (low_ink_refill) HP=100 dist=6.5m foot=own |
| -0.33s | 5288 | `MODE(WIDE)` | fight→paint (no_visible_target_paint) HP=81 dist=3.4m foot=own |
| -0.13s | 5300 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=83 dist=2.5m foot=own |
| -0.02s | 5307 | `HIT(WIDE→SHOOTER)` | W-0065 [wide_blast] dmg=220.0 HP:100→-120 dist=2.1m foot=own [KILL] |
| +0.00s | 5308 | `DEATH` | SHOOTER splatted by WIDE (inkVac) dist=2.1m mode=refill foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 5817 | `RESPAWN` | SHOOTER respawned at t=96.95s (+8.48s) |

## [m06_seed303_w1] D-007: WIDE 死亡 @ t=102.92s (tick 6175) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `3.11m` / 致死攻撃ID `S-0380` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.60s` 距離 `9.60m` 足場 `own` HP `99`
- **死亡時状態**: mode=`retreat` foot=`none` grounded=`false` form=`kid` ink=`26%` / 3秒内退避=`true`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — スシ有利レンジ(9.6m)で先制被弾・相手残HP=100
- **復活**: tick 6684 (t=111.40s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 5995 | `WINDOW_START` | dist=31.1m LOS=false | W(HP=100 ink=61 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.88s | 6002 | `W_ATK(W-0076)` | intent=horizontal actual=horizontal out=whiff dist=30.3m aimErr=0.79rad dmg=0 |
| -2.23s | 6041 | `W_ATK(W-0077)` | intent=horizontal actual=horizontal out=whiff dist=25.0m aimErr=0.58rad dmg=0 |
| -1.58s | 6080 | `W_ATK(W-0078)` | intent=horizontal actual=horizontal out=whiff dist=18.2m aimErr=0.54rad dmg=0 |
| -0.93s | 6119 | `W_ATK(W-0079)` | intent=horizontal actual=horizontal out=whiff dist=12.8m aimErr=0.09rad dmg=0 |
| -0.68s | 6134 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=99 dist=10.9m foot=own |
| -0.60s | 6139 | `HIT(SHOOTER→WIDE)` | S-0376 [shooter_main] dmg=36.0 HP:99→63 dist=9.6m foot=own |
| -0.45s | 6148 | `W_ATK(W-0080)` | intent=vertical actual=vertical out=whiff dist=7.7m aimErr=0.12rad dmg=0 |
| -0.40s | 6151 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=7.1m foot=own |
| -0.10s | 6169 | `HIT(SHOOTER→WIDE)` | S-0379 [shooter_main] dmg=36.0 HP:63→27 dist=3.8m foot=none |
| -0.02s | 6174 | `HIT(SHOOTER→WIDE)` | S-0380 [shooter_main] dmg=36.0 HP:27→-9 dist=3.2m foot=none [KILL] |
| +0.00s | 6175 | `MODE(WIDE)` | fight→retreat (low_hp_lt20_visible) HP=-9 dist=3.2m foot=none |
| +0.00s | 6175 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=3.1m mode=retreat foot=none grounded=false windup=no jumpVert=false |
| +8.48s | 6684 | `RESPAWN` | WIDE respawned at t=111.40s (+8.48s) |

## [m06_seed303_w1] D-008: SHOOTER 死亡 @ t=113.68s (tick 6821) — WIDEによるキル (s3-roller-wide)

- **基本情報**: 距離 `3.56m` / 致死攻撃ID `W-0083` (`wide_vertical`) / 先制攻撃 `wide` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.02s` 距離 `3.56m` 足場 `own` HP `98`
- **死亡時状態**: mode=`retreat` foot=`own` grounded=`true` form=`kid` ink=`24%` / 3秒内退避=`true`
- **復活**: tick 7330 (t=122.17s, +8.48s)

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 6641 | `WINDOW_START` | dist=21.2m LOS=false | W(HP=0 ink=26 mode=paint foot=none ph=idle) | S(HP=100 mode=paint) |
| -1.18s | 6750 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=100 dist=13.6m foot=none |
| -1.07s | 6757 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=97 dist=14.0m foot=enemy |
| -0.83s | 6771 | `W_ATK(W-0081)` | intent=vertical actual=vertical out=whiff dist=13.6m aimErr=0.22rad dmg=0 |
| -0.47s | 6793 | `W_ATK(W-0082)` | intent=vertical actual=- out=not_admitted dist=8.7m aimErr=0.06rad dmg=0 abort=returned_idle_without_admission |
| -0.03s | 6819 | `W_ATK(W-0083)` | intent=vertical actual=vertical out=kill dist=3.7m aimErr=0.20rad dmg=120 |
| -0.02s | 6820 | `HIT(WIDE→SHOOTER)` | W-0083 [wide_vertical] dmg=120.0 HP:98→-22 dist=3.6m foot=own [KILL] |
| +0.00s | 6821 | `MODE(SHOOTER)` | fight→retreat (low_hp_lt20_visible) HP=-22 dist=3.6m foot=own |
| +0.00s | 6821 | `DEATH` | SHOOTER splatted by WIDE (s3-roller-wide) dist=3.6m mode=retreat foot=own grounded=true windup=no jumpVert=false |
| +8.48s | 7330 | `RESPAWN` | SHOOTER respawned at t=122.17s (+8.48s) |

## [m06_seed303_w1] D-009: WIDE 死亡 @ t=132.22s (tick 7933) — SHOOTERによるキル (shooter)

- **基本情報**: 距離 `3.98m` / 致死攻撃ID `S-0521` (`shooter_main`) / 先制攻撃 `shooter` / 死亡時相手残HP `100.0`
- **被弾開始時**: `-0.32s` 距離 `3.93m` 足場 `enemy` HP `99`
- **死亡時状態**: mode=`fight` foot=`enemy` grounded=`true` form=`kid` ink=`100%` / 3秒内退避=`false`
- **ワイド固有状態**: 振りかぶり中死亡=`NO` / jump_vert中=`false` / commit_flick中=`false` / 42%回避条件tick=`0` (実発動 `0`) / 20%退避条件tick=`2`
- **局面判定**: **早期退避すべき局面** — 敵インク上で先制被弾(距離3.9m)・相手残HP=100
- **復活**: 試合終了のため未復活

| 相対時刻 | Tick | イベント | 詳細 |
|---:|---:|---|---|
| -3.00s | 7753 | `WINDOW_START` | dist=12.7m LOS=false | W(HP=100 ink=24 mode=paint foot=own ph=idle) | S(HP=100 mode=paint) |
| -2.78s | 7766 | `W_ATK(W-0101)` | intent=horizontal actual=horizontal out=whiff dist=11.4m aimErr=0.42rad dmg=0 |
| -2.13s | 7805 | `W_ATK(W-0102)` | intent=horizontal actual=horizontal out=whiff dist=7.1m aimErr=2.45rad dmg=0 |
| -1.08s | 7868 | `MODE(WIDE)` | paint→fight (target_visible_fight) HP=99 dist=7.3m foot=enemy |
| -1.08s | 7868 | `W_ATK(W-0103)` | intent=horizontal actual=- out=not_admitted dist=7.3m aimErr=1.76rad dmg=0 abort=returned_idle_without_admission |
| -0.95s | 7876 | `MODE(SHOOTER)` | paint→fight (target_visible_fight) HP=100 dist=7.4m foot=own |
| -0.32s | 7914 | `HIT(SHOOTER→WIDE)` | S-0518 [shooter_main] dmg=36.0 HP:99→63 dist=3.9m foot=enemy |
| -0.12s | 7926 | `HIT(SHOOTER→WIDE)` | S-0520 [shooter_main] dmg=36.0 HP:63→27 dist=3.9m foot=enemy |
| -0.02s | 7932 | `HIT(SHOOTER→WIDE)` | S-0521 [shooter_main] dmg=36.0 HP:27→-9 dist=4.0m foot=enemy [KILL] |
| +0.00s | 7933 | `DEATH` | WIDE splatted by SHOOTER (shooter) dist=4.0m mode=fight foot=enemy grounded=true windup=no jumpVert=false |
