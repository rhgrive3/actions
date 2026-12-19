# INKWAVE 実機GPU負荷診断（ブラウザGPUタイマー非対応向け）

**適用:** INKWAVEの設定で「Debug profiler」を明示的にONにした場合、または `?profileRange=1` を指定した場合のみ。通常プレイに診断用GPUクエリは追加しない。

## なぜGPU msが出ないのか

実機ログの `gpu: "unsupported"`、`gpuPaint: "unsupported"`、`gpuSamples: 0` は、GPU計測に必要な WebGL2 拡張 `EXT_disjoint_timer_query_webgl2` が、そのブラウザのWebGLコンテキストで取得できなかったことを意味する。GPUが遊休だった、GPU所要時間が0msだった、という意味ではない。

`gpuCommandsMs` は対応環境でも非同期取得であり、GPUの画面表示・OSのコンポジター・VSync待ち全体ではない。未確定値は `null`、未測定のGPU最大時間も `null` にする。時間の捏造や `gl.finish()` による停止は行わない。

## 実機で試す手順（合計4回、各6秒）

1. 本家と比較したい**同じ練習場・同じブキ・同じ位置とカメラ方向**で Debug profiler をONにする。
2. 上部の描画解像度から **「診断 60%」** を選択する。自動解像度調整を診断中のみ止める。
3. **「① 待機6秒」** を押して触らず測る。続いて **「② 連射6秒」** を押し、なるべく一定方向へ撃ち続ける。
4. 描画解像度を **「診断 100%」** に切り替え、同じ待機6秒・連射6秒を繰り返す。品質設定、ブキ、ステージ、端末の向き、発射方向は変えない。
5. 既存の **Copy trace** でJSONをコピー。最後に **「標準（自動）」** に戻すか、Debug profilerをOFFにする。どちらも元の描画スケールと動的解像度制御を復元する。

低解像度で元々60FPS付近に張り付いていると改善が天井で見えない場合がある。照準の動かし方、インクの残り、影、ボット・通信状態、端末の熱/電池制御も揃える。診断中にアプリをバックグラウンドへ移した場合、その測定は無効になる。

## ログを見る場所

`shooterAB.resolutionSweep`:
- `completed: 4`、`status: "compared"`: 60%/100% × 待機/連射の4条件が取得でき、条件不一致警告がない。
- `status: "incomplete"`: 未計測の組合せがある。 `status: "conditions-differ"`: ステージ・武器・画質などが途中で変わった、描画スケールが固定できない、または実描画バッファが大きくなっていない。
- `phases.fire.highMinusLowFrameGapP50Ms`: 100%にした際の中央値フレーム間隔の増加（ms）。
- `phases.fire.highMinusLowGameWorkMeanMs`: 同じ比較でのゲーム処理時間の増加（ms）。
- `sensitivity: "resolution-sensitive"`: **画素数に依存する描画・合成負荷を疑う根拠**。GPU実測ではなく、GPU断定でもない。
- `sensitivity: "no-clear-resolution-dependence"`: この条件では差が小さい。GPUが軽いことの証明ではない。
- `directlyMeasuredGPU: false`: 解像度による推論とGPUコマンド時間の直接測定を混同しない。

`gpu: "unsupported"` の端末では、GPU時間や使用率（%）はわからない。厳密なGPUコマンド時間やハードウェアカウンターが必要なら、実機のGPUプロファイラ等の別途計測を行う。

## 診断結果を受けた次の検証

連射時に100%が明確に遅く、ゲーム処理時間の増加は小さい場合、レンダーターゲット・ポストエフェクト・インク描画の画素負荷を、**画質・当たり判定・通信を変えないA/B修正**で検証する。解像度の影響が小さい場合、CPUメインスレッドと、画素数に依存しないGPU/コンポジター/フレーム制御を別々に追う。単一試行で原因確定とはしない。

## 計測の安全性

- 既存の6秒のうち最初の1秒をウォームアップとして除外し、各試行最大1000フレームだけ保持する。
- ライブのゲーム処理や射撃・通信をスキップしない。診断操作がなければ新しい固定解像度は使わない。
- 非同期GPUクエリが後から解決した場合だけ停止済みキャプチャのGPU欄を補完する。CPU欄は取得時点のまま、4MiB等の容量上限は維持する。
- 自動ログ送信なし。端末実機の計測値は利用者が明示的にコピーした場合のみ共有される。

## 計測モードと整合性仕様（`inkwave-v1`）

- **GPUタイマー計測モード (`gpu.mode` / `gpuMode`)**:
  - `whole-frame`（既定）: サンプル対象フレームにつき `EXT_disjoint_timer_query_webgl2` クエリを最大1本だけ発行し、シーン～合成の `R.render()` コマンド実行時間を計測する。先に実行された塗りなどは含めず、塗り単体は未選択（`not-selected`）。
  - `pass-rotate`（`?profileRange=1&gpuMode=pass-rotate`）: 全シーン合成 → Paint（最初のアトラス描画のみ）→ Scene（そのパス中に実行された影を含む）→ Grade（融合時は実際の `Grade+Out` / `Grade+ScreenFX+Out`）→ FXAA の順。各サンプル対象フレームでは選んだ処理だけを最大1クエリで計測する。未実行のパスや塗りのないフレームでは未測定。`Copy trace` に実際のモード名と計測された処理名が残る。
  - 塗り・シーン・個別パスは1つのWebGLクエリキューと発行上限を共有する。`GPU_DISJOINT_EXT` が立ったら未確定の全種類を破棄する（[Khronos仕様](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/)）。
  - `gpuStats`（`targetFrames`, `submitted`, `settled`, `droppedPending`, `droppedActive`, `droppedIncomplete`, `disjoint`, `errors`, `pending`）を明示し、`webglcontextlost` 時は `context-lost` へ遷移、`webglcontextrestored` 後に再初期化する。
- **未対応と0msの区別・指標の分離**:
  - `longTaskObserver: "unsupported"` 時の `longTasks` / `longTaskMs` は `0` ではなく `null`（HUDは `unsupported` 表示）。
  - `gpuCommandsMs` はHUDと境界付きキャプチャの両方で全体GPUコマンド時間のみを保持し、画面表示間隔（`frameGapMs`）やパス別ローテーション結果（`gpuPasses`）と混同しない。
  - `scene.visibleTris`（シーングラフ上の `visible=true` 三角形総数、フラスタムカリング前）と `scene.submittedGlTris`（`renderer.info.render.triangles` 実提出数）を併記。`shadow.on: false` 時は `shadowCasters: 0` とし候補数を `shadowCasterCandidates` に分離。
  - A/B比較の `observedFPS` は平均フレーム間隔基準 (`1000 / gap.mean`)、中央値基準は `medianFPS` (`1000 / gap.p50`)。`status` が `conditions-differ` または `too-few-frames` の場合は `delta: null` とし、無効な比較値を表示しない。
- **計測精度とコンパクト出力の拡張**:
  - `gpuMode` はURLパラメータに加え、デバッグツールバーの `GPU: 全フレーム / パス別` セレクタおよび `probe.setGpuMode(mode)` から実機切替が可能（既定は `whole-frame`）。`gpu` 欄には `p50` と `sampleEvery` を併記。
  - `pacing` に CPU外待ち時間の代替指標 `gapMinusWorkP50/P95/Max` と固定ステップ数 `ticksP50/P95/Max` を追加。`workTiming` は `rebind()` 所要時間（`rebindMs`）を分離記録し、`rebind()` 遅延による誤った `instrumentation timing mismatch` を防ぐ。
  - `glPeak` にピーク発生箇所（`atFrameId` / `atScreen` / `atStage`）を記録し、直近240フレームの `glPeakInWindow` を併記。
  - `scene` に `charsSkinned`、`physicalClearcoat`、`noCull`、`shadowDynamic` / `shadowStatic` を追加（`snapshot()` 時のみ集計）。コンパクト出力では `scene.byMat` を上位16件＋`_other` に集約し、`stages` / A/B集計から `scopeAliases` 重複を除外する。
  - A/B比較では `medianFps`、`scaleRange`、`heapMiB`、`resDelta`、`ticks`、`bvhQueries`、`bvhTris`、`gapMinusWorkMs`、`callsDelta`、GPU時間差分を出力し、AIボット稼働中（`meta.bots > 0`）の待機計測には情報注意を付与する。
