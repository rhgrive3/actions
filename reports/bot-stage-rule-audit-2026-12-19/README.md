# Bot ステージ×ルール監査 (2026-12-19)

以下の実行1・2は修正前の main `5543770` で取った 4v4 Bot 戦の記録。現在の監査スクリプトで再計測した結果ではない。

- スクリプト: `scripts/benchmarks/bot-stage-rule-audit.mjs`（4v4 ハーネスの `bootEngine` / `runMatchTraced` を使い、毎 tick の `stabilizeBotForm` 呼び出しで各 Bot を標本化。`--analyze <run-dir>` で指定した実行だけを再集計）
- 実行1: 11 ステージ（内蔵 tidewater, kelpline, halyard, cargo, scorch ＋ 本家形式 native:scorch, eeltail, hammerhead, museum, undertow, mincemeat）× 5 ルール（ナワバリ、エリア、ヤグラ、ホコ、アサリ）× 2 試合、90 秒、武器はカタログから無作為。108 試合（mincemeat のヤグラは非対応で除外）。→ `run1-108matches.md`
- 実行2: halyard, scorch, native:scorch, native:mincemeat × エリア/ヤグラ/ホコ/アサリ × 2 試合（別シード）。死因（`Actor.splat` の attacker と cause）を記録。30 試合。→ `run2-30matches-deathcause.md`
- 注意: 本家形式ステージの prebuilt は「現在の変換器では missing」と警告が出る。実ゲームはブラウザで変換するので形状が違う可能性がある。最大 90 秒・各条件 2〜4 試合なので数値はおおまか。

**添付の実行1・2の読み方:** 表とフラグは当時の出力。旧集計は試合時間または操作可能時間が 1 分未満でも分母を 1 分としたため、該当する毎分値とそれを使った外れ値判定は補正前。`stuckSec` は当時 `/min` と表示されていても 1 Bot・1 試合あたりの秒数。アサリでは攻撃先ゴールを目標の近くと判定していなかったため、`objShare` は過小、停止フラグは過剰になり得る。試合別表のアサリ `near obj` の `undefined` は未集計であり、接近がなかったという意味ではない。添付は要約のみで、補正の再集計に必要な `rows.*.jsonl`・目標判定の元ログは同梱していない。以下では該当する指標を未補正の候補抽出として扱う。

自動検出: 5 秒動かない（戦闘中・オブジェクト上を除く）、自陣から出ない、リスポーン地点に居座る、敵のキルが付かない死亡、ガチルールでカウントが動かない／誰もオブジェクトに近づかない、0K0D で塗りも少ない、ステージ別・武器種別の移動異常カウンタ（既存の `bot-trace.mjs` / `bot-motion-audit.mjs`）の外れ値。

## バグ

1. **ヤグラ経路が短すぎる（本家形式 hammerhead / museum / undertow）**: 経路全長は hammerhead 21 m、museum 23 m（22.5）、undertow 11 m（11.4）（内蔵は 42〜125 m）、チェックポイントは片側 1 つ（progress 0.6, count 5。内蔵は 2 つ）。6 試合すべてが 25.88〜50.02 秒でノックアウト。そのうち負け側が 100 のままだったのは 3 試合（マサバ `s1`、キンメダイ `s1`、マテガイ `s0`）。経路は `patches/native-stages/runtime/native-ranked.mjs` の `nativeTowerRoute`（安全な経路が見つかった短い区間を採用しているとみられる）。本家ではヤグラは中央から敵陣奥のゴールまで長く進む。
2. **内蔵 scorch のヤグラに誰も乗らない**: 4 試合中 2 試合でカウント 100-100、イベントなし、ヤグラ 6 m 以内にいた時間 3〜14%。OBJECTIVE_PRIMARY の Bot はヤグラ横 (-2.5, -0.5) への経路を持っているが、z=-10〜-22 の範囲を回り続けて近づけない（ヤグラ (-4, 4.2, 0) は床より約 4 m 高い）。
3. **ガチホコのバリアに自分から触れて死ぬ**: `rainmaker-shield-contact.mjs` の接触ダメージ（10 / 3F）による死亡が、実行2のホコの死亡 207 件中 12 件（halyard 7、scorch 3、native:mincemeat 2）。実行1でも敵キルの付かない死亡がホコだけ多い（547 中 31）。旧集計ではホコの `movementStallTicks` が多く、バリアに押し返される動きも観察された。ただし停止カウンタ自体は死因や停止原因を特定しない。補正後のルール間の比率は未検証。
4. **毎回同じ場所で水に落ちる**: native:scorch の両リス近く (±7.2, -1.5, ±69.8) で 2 回の実行で計 7 回（アサリ・ヤグラ）。内蔵 halyard でも (8.4, -27)、(-18, -20)、(4.9, 20.3) 付近で落下（ナワバリ・ホコ）。どれも直前の Bot モードは paint。
5. **0キル0デスで 30〜50 秒同じ場所に止まる**: native:scorch ヤグラで対称の 2 地点 (-18, 2, -9) / (18, 2, 9) に両チームの Bot（30 秒・41 秒）、halyard アサリ (-21, 0, 21) の s3-maneuver-stepper 52 秒（うち refill 中 10 秒。旧判定で攻撃先ゴール付近が除外されていないため、異常かは未確定）、native:museum ナワバリ (-9, -2, 54) の s3-brush-mini 41 秒、native:hammerhead エリア (-18, 10, 0) の s3-slosher-double 48 秒（refill 中 14 秒）。

## 改善点

1. **ヒト状態で自インクの上を歩く時間が長い**: 当時のログ調査では全体で生存時間の約 13%、ワイパー（splatana）で 28%（泳ぎ 22%）。この内訳は添付の表にはない。表で確認できるワイパーの K/D は実行1で 0.55（39 Bot）、実行2で 0.48（16 Bot）で、いずれも武器種別で最下位。当時のログでは発射後の `cooldown` / `formHold` / `holdKid` が多かった。
2. **本家形式ステージで往復（短時間の方向反転）が多い**: 旧集計の `ditherTicks` で見つけた候補。経路の細かさか段差処理が原因とみられるが、補正後の内蔵との比較は未実施。
3. **内蔵 kelpline / cargo で壁に押し付ける時間が長い**: 旧集計の `wallPushTicks` で見つけた候補。補正後のステージ間比較は未実施。
4. **筆・ローラーの「進めない」時間が多い**: 旧集計の `movementStallTicks`・`ledgeStallEvents` で見つけた候補。低速移動も含むため異常と断定できず、補正後の武器種比較は未実施。
5. **エリアを取られた側が取り返せずにKO（要確認）**: native:hammerhead と native:museum で、片方のチームのエリア付近にいた時間が 0〜6% のまま 78〜82 秒で KO。リスポーンから遠い道のりを毎回歩いており、スーパージャンプでの復帰はしていなかった（未計測）。

## 再現

```
git lfs pull --include="native-prebuilt/scorch/*,native-prebuilt/eeltail/*,native-prebuilt/hammerhead/*,native-prebuilt/museum/*,native-prebuilt/undertow/*,native-prebuilt/mincemeat/*"
node scripts/benchmarks/bot-stage-rule-audit.mjs --stages tidewater,kelpline,halyard,cargo,scorch,native:scorch,native:eeltail,native:hammerhead,native:museum,native:undertow,native:mincemeat --seeds 2 --seconds 90 --workers 3 --out /tmp/audit
```

`--out /tmp/audit` は保存先の親ディレクトリ。毎回新しい `/tmp/audit/run-…` を作り、実行時にそのパスを表示する。集計だけやり直すときは `node scripts/benchmarks/bot-stage-rule-audit.mjs --analyze /tmp/audit/run-…` と対象を指定する。旧版で `rows.*.jsonl` を直接置いたディレクトリも指定できる。

メモリ: 本家形式ステージは 1 プロセスあたり 4〜5 GB まで増える。16 GB の環境では `--workers 3` 以下にする（4 並列で一度メモリ不足になった）。

## 修正（2026-12-19 午後）

| 項目 | 原因 | 対応 | 前後 |
|---|---|---|---|
| バグ1 ヤグラの道のり | `nativeTowerRoute` が最初に見つかった短い経路を採用 | 両端が目標位置（アリーナ奥行きの±20%）までの 6 割に届くまで、曲がる経路や既存のデッキ半幅・高さの候補も試す。届かなければ両端のうち短い側の軸方向の到達距離が最大の候補を使う | 当時の記録ではマサバ 21→60 m、マテガイ 11→62 m、キンメダイ 23→85 m。修正前は 25.88〜50.02 秒に 6/6 KO。元の再計測報告では修正後の早期 KO は 0/6 |
| バグ2 内蔵 scorch のヤグラ | 本番の scorch は本家形式に置き換わり、内蔵ブロックアウトは計測用のみ | 直さない | - |
| バグ3 ホコのバリア | 経路・撃ち合いの移動がバリアを床扱い、撃つ位置もバリア内（1.9 m） | バリアに入る向きの移動を止める、撃つ位置をバリア半径の外に | 接触死 16→2（修正の前後比較、内蔵5ステージ×ホコ×2の10試合。上の12/207は実行2の別の8試合） |
| バグ4 水落ち | ナワバリに水際ブレーキが無い（halyard）。本家形式ユノハナは計測の開始位置の問題 | ガチ以外でも `guardWaterEdgeVelocity` | 水没 6→0（ナワバリ10試合）、塗り 1404→1407 |
| バグ5 停止 | 多くは防衛役の待機、閉じたアサリゴール前の待機。ユノハナの約1 m の段差は、水判定（`isWaterHazardAt`）が段差の壁を「床なし＝水」と読み、水際ブレーキがイカ移動を横にそらしてジャンプを消していた | 接地中で、手前に段差の壁があり、その下と上（膝より高く1.45 m以内）に床が続くときだけ水と見ない（空中でも同じ壁と上下の床が続けば水と見ない。下が水の張り出し床や橋では従来どおり制動） | 本家形式ユノハナ・コンブ×5ルール×2（20試合）: 止まった時間 0.81→0.72 秒/Bot、段差での停止 9.5秒→0、水没 11→11 |
| ワイパーの歩き | 振りの合間もヒト状態を保つ | 自インク上はイカ移動させる案を試したが外した | 1対1 K/D 0.55→0.38 |
| 本家形式の往復 | 本家形式の通過判定 0.18 m（落下防止）で段差を行き過ぎて戻る | 変えない | - |
| 壁押し | 1試合数秒、場所も散らばる | 変えない | - |
| 筆・ローラーの停止 | 筆の振りながらの低速歩きとホコ持ちのチャージ歩きを数えていた | 計測の数え方の問題 | - |

当時の再計測（試合別の出力は非同梱。監査スクリプト修正後の再計測ではない）: 当時の挙動修正を反映したコードで内蔵5ステージ×ホコ・ナワバリ×2（20試合）、本家形式3ステージ×ヤグラ×2。本稿では前後のシードが一致したかまでは検証していない。当時のテスト: `ranked-bots`(63)、`ranked-nav-reachability`(17)、`ranked-world`(9)、`rainmaker-shield-contact`(4)、`native-ranked-tower-lifecycle`(7)、`tower-arc-calibration`(2) は通過。本家形式ステージの原データを使うテスト（wahoo, umami）は素材が無くスキップ。
