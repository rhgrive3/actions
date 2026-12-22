# 実機の CPU 記録（android.cpuprofile）の集計

`.ci-scratch/remote/control.sh run <シナリオ> <出力先> cpu` が残す `android.cpuprofile` を集計する道具。2026-12-21 の
`reports/inkwave-local-visual-budget-2026-12-21.md` の数字はこれで出した。どれも `node <スクリプト> <cpuprofile> <開始秒> ...`。

| スクリプト | 中身 |
|---|---|
| `phase-categories.mjs <記録> <開始秒> <終了秒>` | 区間の時間を「遅れの取り戻し・通常の更新段・シェーダ完成待ち・描画・空き」に分ける |
| `shader-wait-callers.mjs <記録>` | シェーダ完成待ち（`getProgramParameter`）の呼び出し元と時刻 |
| `update-by-source.mjs <記録> <開始秒> <段数> [本体の関数] [件数]` | 試合の更新を、本体（`src/`）の関数の外側から分ける。パッチの包みは飛ばす。例：`... 8 1 update@game/actor.js` |
| `update-by-leaf.mjs <記録> <開始秒> [本体の関数] [件数]` | 試合の更新で、実際に時間を使っている最内の関数 |
| `pr2209-targets.mjs <記録> <開始秒>` | PR 2209 が削る6か所の時間 |

注意（2026-12-21 に一度間違えた点）：
- 原典ステージの処理（`patches/native-stages/runtime/*.mjs`）は、ビルドで `patches/native-stages/runtime/engine.mjs` に束ねられる。ファイル名だけで判定すると見落とす。
- ビルドで関数名が縮められる。例：`claimAncillaryCells` → `Qt`（`paint-ownership.mjs`）、`nativeCombatWet` → `d_`、`nativeSourceGroundedForm` → `a_`（`engine.mjs`）。ビルドが変わると名前も変わるので、`grep -o '[A-Za-z_$]* as nativeCombatWet'` などで毎回確かめる。
- 「インクブロット」（`inkblot`）は原典ステージの海女美術大学（`Vss_Upland03`）。
