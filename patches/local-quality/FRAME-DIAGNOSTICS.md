# INKWAVE: detailed debug timings

Use **Debug profiler** (or `?profileRange=1`), play a supported offline Worker match, then tap **Copy trace / A-B**. The existing `inkwave-v1` fields remain unchanged. The additional `phases` object is local, not sent to a server. No temperature, device name or account information is collected.

- **Sample window:** every 16th authoritative Worker envelope. HUD and render share every 16th diagnostic frame ID, so their measurements can be correlated. If a selected frame skips either hook, that hook contributes no sample (not a zero and not moved to the next invocation). At most 120 samples per metric. `n` is the retained sample size; `total` is observed since reset. Values are milliseconds unless named counts. Percentiles are nearest-rank. Tiny durations can round to 0; no observations do not mean free work. Group percentiles are not additive.
- **Worker:** `mailboxBeforePost` is queue time for the oldest input in the envelope; `outboundToWorker` and `inboundToMain` are host-to-handler delays including structured clone/transfer, queueing, scheduling and stamp overhead. The legacy one-way keys are origin-only estimates, not proof of transport ownership. Pairs that do not jointly fit the round trip with Worker service are rejected, not clamped or inferred. `commonTimeline.workerTransport` keeps measured main RTT and local Worker service even when placement expires or a coarse clock is withheld; any joint residual remains opaque. `roundTripToHandler` uses only the main clock. `handlerToReplyPost`, `simulation` (batch initialization and ticks) and `replyAssembly` are measured inside the Worker. The latter two are subdivisions of the first. These are elapsed call times, not scheduled CPU cycles. `mainDataAccess` times the actual event.data getter; browsers can deserialize before the handler and this field is **not** total decode time.
- **Main-thread Worker present:** `headerAndDeadline`, `paintAndCells`, `actorStateApply`, `projectileAndBombApply`, `eventsAndPose` and `smoothHistory` cover application scopes. `paintDecodeReplay` is the real nonempty typed atlas walk, including calls into paint. For replies with both paint hooks available and at most 256 top-level submission calls, `paintSubmission` times those calls and `paintWalkerResidual` excludes them. This remainder includes argument reads, dry state, loop/wrapper overhead, not just decode. Larger replies get `paintSubmissionObservedPrefix` only, not an estimate. `matrixUpdate` times outermost observable Three Object3D updateMatrix/updateMatrixWorld/updateWorldMatrix calls during this reply. `newShotOrBomb` counts/times mirror shot creation or new bomb model/mesh assembly. Neither is every matrix multiplication or JS allocation. These fields nest inside present; do not add them to the total.
- **Render:** `scope` times the existing render entry. `webglCall` is synchronous wall time inside interceptable core WebGL methods on this renderer’s context; `remaining` is the residual, including measurement overhead and uncaptured calls. A cached bound function or an extension method may bypass the observer. Synchronous driver stalls can appear in API time. Read the existing `gpu` timer results separately, not as an additive frame stage.
- **Shader / texture:** `compileLink`, `reflection`, `textureUpload` time actual eligible CPU API invocations while the tracer owns the context, even between frame samples. `n` is calls, not shaders or bytes. Upload covers (compressed) texImage/SubImage 2D/3D, not allocation-only texStorage. No API is called just to force a transfer, finish, reflection or query result. Asynchronous compilation and GPU transfer completion are not exposed here.
- **HUD:** `updateCall` brackets HUD.update. `domWriteApiCall` and `domWriteApiCount` record covered synchronous DOM, style and class-list write APIs called within it. `domMutationRecords` counts actual DOM mutation records on HUD roots, not all requests or their duration. `geometryReadCall` times existing layout getters/methods only; it does not force a new read. On supporting browsers, `longFrameScriptForcedStyleLayout` measures **page-wide** forced style/layout from scripts attributed by the Long Animation Frames API, only on long frames; it cannot isolate deferred HUD layout.
- **GC:** `entryDuration` records actual advertised GC performance entries only. `unavailable`/`null` means no supported measurement, not zero. GC event duration is not necessarily a stop-the-world pause, so `exactStopTheWorldMs` is null rather than inferred from frame gaps.
- **Context:** `live` reports current quality configuration (Bloom uses the live pass when available), CSS viewport, DPR, render scale, renderer pixel ratio and pixel dimensions. Existing GPU timing and frame pacing counters retain their own sampling policy. No identifiers persist beyond this debugging session. On disposal the host wrappers and observers are removed. Normal play loads no detailed tracer and uses the original Worker envelope/transfer list.

## 端末で1回だけ取る場合

1. 設定の **Debug profiler** を ON（または `?profileRange=1`）。重い場面の少し前から記録する。
2. 引っ掛かったあと数フレーム待ち、**Copy trace / A-B** を押す。画面キャプチャではなく、単一のJSONが得られる。送信は自動ではない。
3. 通常は軽量モード。診断を詳しくする場合だけ `?profileRange=1&timelineMode=forensic` を使う。端末・ブラウザごとに露出するAPIが異なる。測定に影響するので常時利用や性能向上目的でONにはしない。
4. 固定条件のA/Bは同じ公開ビルドの `profile-lab.html` から開始する。通常試合の速度や物理的な表示完了とは区別した検証用の値。比較条件が一致しなければ差はnull。1回の通常試合で、未実施の比較条件の結果を補完することはない。

| JSON / source | 意味 | 直接取れないもの・注意点 |
|---|---|---|
| `commonTimeline.budgets` | 実際のゲーム所有rAFの開始から次の開始まで。所有callback同期壁時計、他の主スレッドの同期壁時計、証拠付き待ち、未帰属の順で重複なく配分。 | 同期壁時計にはOS割り込み等も含む。外部の全タイマー・スクリプトの完全捕捉、物理VSync/スキャンアウト、実CPU命令時間ではない。証拠がない分類はnull、残りは未帰属。 |
| `commonTimeline.parallel` / `causal` | 時計を配置できた稼働区間の重なりの上下限と、証明可能な明示依存でつながる観測区間の最長鎖。 | 別軸のWorker/GPUを主スレッドの収支から引かない。経過だけのGPU queryは時刻を置かない。真の表示クリティカルパスは未観測。 |
| `aggregates` / `anomalies` | 記録された直接子の和集合を除いた時間とinclusive、件数・mean/p50/p95/p99/max/total。異常callbackの前後に保存した実イベントと候補。 | 統計の母集団は保存中の観測サンプル（セッション全期間の完全な呼出回数ではない）。上書き・採取漏れはcoverage。原因候補は証明ではない。 |
| `phases`, `gpuBrowserEvidence`, Worker各行 | 既存Worker・render・HUD・shader情報と、対応APIでの追加計測。 | GC通知は正確なstop-the-world時間ではない。WebGL APIのCPU経過・GPU pass経過・nonblocking fenceの観測時刻は別物。 |
| `eventTable` | 端末上で送る単一JSONを小さくするため、イベントを固定列と辞書で保存。異常窓は同じイベントを参照。 | 複製除去であり、時刻の丸めや間引きではない。`debug-common-timeline.mjs` の `expandTimelineEvents(report.commonTimeline)` が完全復元の参照実装。 |

light モードは8 callbackごと／異常の直後を詳しく採る。最新2,048イベント・120確定callback区間、異常3区間・各384イベントまで（既定）。長時間実行した場合、保存窓の外は全時系列として再構成できない。最後のcallbackの「次まで」は次回がまだ来ていないので未確定。デバイスが省略または不正な時計値を返した場合、別時計上の相対値を使って絶対位置を捏造しない。

### rAFの空き時間と異常区間

- `commonTimeline.scheduler` はアプリのrAF登録→callback開始、ブラウザーが渡すtimestamp→callback開始（符号付き）、連続timestampの間隔、所有FPSタイマーの要求delayとの差を別に出す。同じ区間に重なるため足し算しない。timestamp・可視・フォーカスは手がかりで、物理VSyncや実際のGPU待ちの特定ではない。取得できなかった値はnull。
- `accounting.observedBudgetMeans` は全カテゴリを同じ確定区間数で平均する。個別の `summaries` は証拠がある区間のみの統計。callback開始→次開始の内訳は閉じた時点で固定し、詳細イベント上書き後も変化しない。外側の実測CPU/明示的ブロック証拠は同時保留最大96記録。上限超過や閉じた後に観測された証拠は別件数にし、空き時間を推測で埋めない。
- `browserCorrelation` は既存observerのLong Task、Long Animation Frame（LoAF）、Event Timingのdispatch、GC通知を別記録。閾値未満や未対応ブラウザーの仕事は見えない。`browserEvidenceOverUnknown` はブラウザー通知区間と未帰属区間の和集合の重なり。各APIの値同士も重なるので足し算しない。LoAFのrender/style開始は目印で、style/layout時間はブラウザーが実際に値を公開する場合のみ。スクリプトは1通知あたり8件の時間情報のみ保持し、URL・要素・入力内容・関数名は保存しない。
- 異常時は前後各2 callbackの区間境界を個別保存する。通常リングとは別の短い履歴ピンと、scheduler・main・Worker・GPU・browserそれぞれの最大保持枠で、mainだけの大量記録から保護する。容量が足りない場合は大きいcallback間隔を優先する。保持枠ごとの落ち数と、通常リングのレーンごとの受入／上書き／保持件数を区別する。異常タグは原因の確定ではなく、未整列のGPU区間を絶対時刻へ移さない。保存された実RTTと同じ処理のWorker局所時間は関連情報として残すが、主時計位置・フレーム担当・重なりは推測しない。

### Worker / renderer の追加メモ

- Workerの配置には複数の見合った時計境界が必要。見えている粗い量子化、鮮度切れ、証拠不足では配置なし。最後に残った配置行数を登録時計ごとに出し、レジストリに時計があるだけでは今の行の配置は保証しない。
- `phases.render.attribution` は、実際に発生した低速API/描画の区間を選んで保持する。高頻度の微小なscopeがあっても、同じ異常に重なる大きい記録を優先する。選ばれず内訳のないフレームは明示し、render残差にCPU、GC、GPUの名前を付けない。
- `gpuBrowserEvidence` の `atlasOutsideFrame` はrAF外で本当に呼ばれた塗りatlasの描画提出を別採取。フェンスの `censored` は期限内に完了を観測しなかったことだけを表し、GPUタイムアウトや実行時間ではない。

## Automatic breakdown (`debug-breakdown.mjs`)

The green toolbar buttons (③ `parts`, ④ `deep`, ⑤ `pace`) each run one capture of about a minute on the
offline battle that is on screen, and copy one JSON object
(`inkwave-breakdown-v1`). The module is imported only when the button is pressed.

- `live`: the running game, then the same without the HUD, then without the 3D
  draw. The last one is the floor set by JS, the browser and the simulation.
- `frozen`: the simulation stops and one picture is redrawn while one thing at a
  time is removed (ink, characters, stage, effects, FXAA, HUD, shading) or
  changed (0.6x and 1.25x resolution, drawing twice, no floor saving below ink).
- `deep` (④, frozen scene only) asks two follow-up questions.
  - The ink shader stopped after one step: `inkPlain` (paint lookup and one
    colour), `inkColor` (+ colour and rims), `inkRelief` (+ gel, wakes, ripples).
    The baseline minus `inkRelief` is the lighting; `inkNoReflect` (both
    environment reads: mirror and diffuse) and `inkNoShadow` remove one part of it. `shadowPass` skips redrawing the shadow
    map. Variants are compiled before anything is timed.
  - Can CPU and GPU overlap? `beat.wait` tells whether the page thread is stuck
    between frames (`stuck` ms) or idle. `after` draws in the task that follows a
    frame. `free` draws whenever at most one earlier frame is unfinished on the
    GPU; `framesPerDraw` is how many display frames passed per draw.
- `pace` (⑤, never freezes: keep playing) alternates the two frame orders of
  `PlatformFrameDriver`: `live` runs the frame inside `requestAnimationFrame`,
  `liveAfter` in a task right after it. `postedFrames` counts the frames that
  really took the second path. `device.afterPaint` is the setting outside the run.
- Arms are interleaved with baselines and run in reverse on odd rounds. Each
  delta uses only the neighbouring baselines; `each` keeps every block's delta.
- The ordinary profiler is detached for the run and returned afterwards.
- Removing something reveals what was behind it, so deltas must not be added up.
  A GPU that is not busy may lower its clock: compare `twice` with `base`.
- `gpu` is null where the browser has no timer query. It is never reported as 0.
