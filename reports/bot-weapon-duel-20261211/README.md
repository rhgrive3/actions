# 弱ブキ Bot 1v1 測定の根拠ファイル（2026-12-11）

`reports/inkwave-bot-weapon-duel-20261211.md` と `reports/handoff-bot-weapon-ai-20261211.md` の数値の根拠。

## 含むもの

- `ci-run-*-1v1-*.md` / `*.compare.json`: CI の 1v1 比較（run 48690830386 = d124d8f、run 48687299462 = 3485d86）。
- `ci-run-48690830386-4v4*`: CI の 4v4 比較（ナワバリ・ガチ、dev / holdout）。
- `local-d124d8f-vs-7a502bf-8seeds.md`: 8 シード（101–808）のローカル比較。
- `local-replication-9101-9909-roller-blaster.md`: ワイドローラー・ラピッドブラスターの悪化の再現（9 シード）。
- `local-d124d8f-engagement-bands.md`: 接触距離ごとの交戦勝率（報告書 §2 の表）。
- `data/*.rows.json`: 各比較の行データ（ブキごとの K/D・勝敗・命中率・CPU）。
- `analysis/*.mjs`: 集計スクリプト。`mktable` は報告の基準表、`bands` は接触距離別の勝率、`sab*` と `brfirst` はデンタルワイパー・パブロの根拠、`dcause` は死因集計。
  実行には試合イベントの gz ディレクトリ（`--events-dir` で出力したもの）が必要。
- `diagnostics/identity-check-roller-blaster-9606-9707.txt`: 最終版と基準の試合が同一（フィンガープリント一致）であること。
- `diagnostics/probe-*-dbg.diff`: デンタルワイパーの計装用差分。**診断専用。マージしない。**
- `diagnostics/full-canonical-patches-INCOMPLETE.log.gz`: 完全な canonical パッチテストの途中ログ（途中停止。386 件 ok、not ok 2 件は基準でも失敗）。

## 含まないもの（再生成または CI 成果物で取得）

- 試合イベントの gz（1 ブキ・1 シードあたり数十 KB、全体で数百 MB 規模）。リポジトリには入れない。
  再生成: `scripts/benchmarks/bot-duel-1v1.mjs --events-dir <dir>`（`--resume` で途中再開可）。
- CI の成果物（artifact）は GitHub の run ID で取得できる: 48690830386（`comparison`、`duel-*`、`fourvfour-*`）、48687299462、48680111366。
- 4v4 の生 JSON（`fourvfour-*.json`）は `data/` にあるものだけ保存。他は CI 成果物を参照。
- 調査ブランチ `investigation/wide-roller-1v1-20261211`（origin 上の 714199308500ea980a76edfb08c1c65fae3d5d05）に、ワイドローラーの調査報告と生ログがある。
