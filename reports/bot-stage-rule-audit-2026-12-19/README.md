# Bot ステージ×ルール監査 (2026-12-19)

main 5543770 で 4v4 Bot 戦を回し、動きと戦績のログから異常を自動で拾った。挙動は変えていない（計測のみ）。

- スクリプト: `scripts/benchmarks/bot-stage-rule-audit.mjs`（4v4 ハーネスの `bootEngine` / `runMatchTraced` を使い、毎 tick の `stabilizeBotForm` 呼び出しで各 Bot を標本化。`--analyze <dir>` で再集計）
- 実行1: 11 ステージ（内蔵 tidewater, kelpline, halyard, cargo, scorch ＋ 本家形式 native:scorch, eeltail, hammerhead, museum, undertow, mincemeat）× 5 ルール（ナワバリ、エリア、ヤグラ、ホコ、アサリ）× 2 試合、90 秒、武器はカタログから無作為。108 試合（mincemeat のヤグラは非対応で除外）。→ `run1-108matches.md`
- 実行2: halyard, scorch, native:scorch, native:mincemeat × エリア/ヤグラ/ホコ/アサリ × 2 試合（別シード）。死因（`Actor.splat` の attacker と cause）を記録。30 試合。→ `run2-30matches-deathcause.md`
- 注意: 本家形式ステージの prebuilt は「現在の変換器では missing」と警告が出る。実ゲームはブラウザで変換するので形状が違う可能性がある。90 秒・各条件 2〜4 試合なので数値はおおまか。

自動検出: 5 秒動かない（戦闘中・オブジェクト上を除く）、自陣から出ない、リスポーン地点に居座る、敵のキルが付かない死亡、ガチルールでカウントが動かない／誰もオブジェクトに近づかない、0K0D で塗りも少ない、ステージ別・武器種別の移動異常カウンタ（既存の `bot-trace.mjs` / `bot-motion-audit.mjs`）の外れ値。

## バグ

1. **ヤグラ経路が短すぎる（本家形式 hammerhead / museum / undertow）**: 経路全長は hammerhead 21 m、museum 22.5 m、undertow 11.4 m（内蔵は 42〜125 m）、チェックポイントは片側 1 つ（progress 0.6, count 5。内蔵は 2 つ）。6 試合すべてが 26〜50 秒でノックアウト、負け側は 100 のまま。経路は `patches/native-stages/runtime/native-ranked.mjs` の `nativeTowerRoute`（安全な経路が見つかった短い区間を採用しているとみられる）。本家ではヤグラは中央から敵陣奥のゴールまで長く進む。
2. **内蔵 scorch のヤグラに誰も乗らない**: 4 試合中 2 試合でカウント 100-100、イベントなし、ヤグラ 6 m 以内にいた時間 3〜14%。OBJECTIVE_PRIMARY の Bot はヤグラ横 (-2.5, -0.5) への経路を持っているが、z=-10〜-22 の範囲を回り続けて近づけない（ヤグラ (-4, 4.2, 0) は床より約 4 m 高い）。
3. **ガチホコのバリアに自分から触れて死ぬ**: `rainmaker-shield-contact.mjs` の接触ダメージ（10 / 3F）による死亡が、実行2のホコの死亡 207 件中 12 件（halyard 7、scorch 3、native:mincemeat 2）。実行1でも敵キルの付かない死亡がホコだけ多い（547 中 31）。ホコでは「進もうとして進めない」時間（`movementStallTicks`）が他ルールの 3〜9 倍（85/分 vs 9〜27）、特にローラー・筆。バリアに押し返されている可能性が高い（推定）。
4. **毎回同じ場所で水に落ちる**: native:scorch の両リス近く (±7.2, -1.5, ±69.8) で 2 回の実行で計 7 回（アサリ・ヤグラ）。内蔵 halyard でも (8.4, -27)、(-18, -20)、(4.9, 20.3) 付近で落下（ナワバリ・ホコ）。どれも直前の Bot モードは paint。
5. **0キル0デスで 30〜50 秒同じ場所に止まる**: native:scorch ヤグラで対称の 2 地点 (-18, 2, -9) / (18, 2, 9) に両チームの Bot（30 秒・41 秒）、halyard アサリ (-21, 0, 21) の s3-maneuver-stepper 52 秒（うち refill 中 10 秒）、native:museum ナワバリ (-9, -2, 54) の s3-brush-mini 41 秒、native:hammerhead エリア (-18, 10, 0) の s3-slosher-double 48 秒（refill 中 14 秒）。

## 改善点

1. **ヒト状態で自インクの上を歩く時間が長い**: 全体で生存時間の約 13%。武器種ではワイパー（splatana）が 28% と泳ぎ (22%) より長く、K/D 0.57 で全武器種の最下位。理由の多くは発射後の `cooldown` / `formHold` / `holdKid`。
2. **本家形式ステージで往復（短時間の方向反転）が多い**: `ditherTicks` が本家形式 64〜100/分、内蔵 32〜62/分。経路の細かさか段差処理が原因とみられる。
3. **内蔵 kelpline / cargo で壁に押し付ける時間が長い**: `wallPushTicks` 28〜34/分（本家形式は 4〜9）。
4. **筆・ローラーの「進めない」時間が多い**: 筆 115/分、ローラー 68/分（中央値 27）。段差・縁での停止 (`ledgeStallEvents`) も筆 1.5/分と最多。
5. **エリアを取られた側が取り返せずにKO（要確認）**: native:hammerhead と native:museum で、片方のチームのエリア付近にいた時間が 0〜6% のまま 78〜82 秒で KO。リスポーンから遠い道のりを毎回歩いており、スーパージャンプでの復帰はしていなかった（未計測）。

## 再現

```
git lfs pull --include="native-prebuilt/scorch/*,native-prebuilt/eeltail/*,native-prebuilt/hammerhead/*,native-prebuilt/museum/*,native-prebuilt/undertow/*,native-prebuilt/mincemeat/*"
node scripts/benchmarks/bot-stage-rule-audit.mjs --stages tidewater,kelpline,halyard,cargo,scorch,native:scorch,native:eeltail,native:hammerhead,native:museum,native:undertow,native:mincemeat --seeds 2 --seconds 90 --workers 3 --out /tmp/audit
```

メモリ: 本家形式ステージは 1 プロセスあたり 4〜5 GB まで増える。16 GB の環境では `--workers 3` 以下にする（4 並列で一度メモリ不足になった）。
