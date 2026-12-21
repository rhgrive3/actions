# INKWAVE 試合更新の重複、実機の内訳、Worker と Wasm の採用判断（2026-12-21）

**推奨は、方式Dの試作を専用 Worker 1本と転送可能なバッファで始めること。** 先に同一スレッド内で表示との境界を検証する。部分 Wasm は原典ステージの数値計算に絞った比較試験を勧める。全更新の22%を占める経路が仮に丸ごと2倍速になっても、8 ms が 7.12 ms になる。描画が重い側の予算 3.2 ms には足りない。Worker・Wasm の追加、配信変更は今回行っていない。

実装は同じ段の同じ坂の再照会を省くことと、後処理・詳細塗りのシェーダの事前準備。ボットが同じ場所を調べ直す割合は高かったが、実機の更新全体に対する短縮見込みは **約0.05 ms/段**。この見積もりを新ビルドの実測値として扱わない。

## 追記　PR 2209 との統合

`codex/inkwave-match-update` の `1da46d16` に [PR 2209](https://github.com/rhgrive3/actions/pull/2209) の `85c154f0` までを取り込んだ。**第1章以降の計測値、見積もり、ビルド情報は統合前のもの**。統合版では PR 側の近似も有効になる。[挙動比較](inkwave-splatoon3-behavior-2026-10-02.md) に塗りの所有権、接地と形態選択、同時に当たる面の選択の違いを記録した。統合後のブラウザと実機での性能差は未計測。

- PR の実行コード6ファイルは先端と同一。塗りのテストは統合前の床13,824セルを比較基準に固定し、Bluefin の接地テストは再生成で変わる経路番号から座標・経路種別の照合に切り替えた。
- Bluefin の原典データを指定したロジック単独の関連テスト32ファイルは274件すべて成功。20・30・60 fps 相当の移動と射撃を含む。別途、配置済みの Bluefin でも接地テスト2件を確認。
- 統合版の QA 用ゲーム本体は事前変換データなし。新しい `inkwave-build.json` の contentHash は `d864a3f87dfef43899ac03899eeb97a681bdfb0d96800a77c251795da7b04a31`。起動時の容量チェックを通過。証拠と配布用アーカイブはローカルの `.ci-scratch/pr2209/` に保存。端末配信用の外部ラッパーは含まない。

## 1. 条件と分母

- 起点は `claude/epic-hamilton-mrwalv` の `a81e7116`。公開版を合成した。変更先は `patches/` と本報告だけ。[PR 2209](https://github.com/rhgrive3/actions/pull/2209) の head `85c154f0` の変更ファイルは対象外。原典の三角形判定、金網・接地形態、濡れ判定、所有権など同 PR の変更を含まない。
- **実機の既存記録**。共有された cand-1 / cand-2 を以下「新1 / 新2」とする。いずれも今回の変更前。Nothing A001T、Android 16、Chrome 159、海女美術大学（inkblot）、ナワバリ、昼、高画質、スロッシャー、通常ボット7体、seed 20261221。ビルド ce6b5db6…、contentHash 796cd810…。前進2秒、右移動射撃4秒、停止射撃4秒。全区間の match.update は平均8.73 / 8.69 ms、中央値6.8 / 6.7 ms、p95 は21.9 / 21.5 ms。GPU タイマーは利用不可。
- **CPU 標本**。既報と同じく開始8秒以降、clock.mjs を通り renderer.js を含まない標本を次の標本までの時間で重み付け。更新合計は **5,961.48 / 4,724.67 ms**。`scripts/dev/cpuprofile/update-by-source.mjs`、`update-by-leaf.mjs`、`pr2209-targets.mjs` と照合した。全区間の match.update の壁時計とは対象が異なる。シェーダだけは全区間を `shader-wait-callers.mjs` で集計した。
- **ブラウザの回数**。ヘッドレス Chromium 156、SwiftShader、タッチ、560×320 CSS px。海女美術大学の事前変換データを読み、同じ画質・ブキ・人数・操作順で試合。既存の描画先行はオフ。乱数の初期値は1321、試合時間設定は600秒。playing に入ってから描画を抑えて 1/30 秒ずつ300回進め、固定クロックのコールバック全体を600段観測。120 / 240 / 240 段で入力を切替。Match.update の外の弾と遅延塗りも含む。スタック採取の費用があるため、ここから速度や fps を求めていない。
- **ロジック単独**。Node 24 の比較テストで同じ入力と描画間隔をそろえた。端末の描画性能と、本家での操作感は評価対象外。

## 2. どこで同じ地形を調べるか

変更前。問い合わせ種別ごとに毎段集合を空にし、同じキーの2回目以降を後から来た呼び出し元に計上。符号付きゼロを区別。ray は始点・方向・長さ・金網・法線下限・anyHit・高さ下限、掃引は両端・両半径・金網、接地は位置・上下幅・足半径・金網・段差閾値を照合した。近接は各数値を 0.001 刻みに丸めた同じ区画で、完全一致を除く。方向は成分単位。区画境界をまたぐ近接は拾わない。queryBox は上下端と早期終了指定だけの一致で、コールバックの結果は異なり得る。プロトタイプで観測し、元の関数を `inkwave.profilerWrappedOriginal` で公開、hasCanonicalRay() が真のままであることを確認した。

|問い合わせ|600段の回数|回/段|完全一致（率）|近接のみ（率）|
|---|---:|---:|---:|---:|
|ray|84,460|140.77|9,614（11.38%）|333（0.39%）|
|groundProbe|10,111|16.85|0|11（0.11%）|
|hasWalkableInBox|10,111|16.85|0|11（0.11%）|
|rayDownBatch|3,093|5.16|0|3（0.10%）|
|sweepSphere|8,321|13.87|0|0|
|queryBox|8,212|13.69|70（0.85%）|1（0.01%）|

groundProbe の中から ray や足回りの rayDownBatch を呼ぶ。各行は API 呼び出しで、バッチ1回は1件。行を足して独立した仕事量とはしない。

|問い合わせと呼び出し元|総数|回/段|完全一致|近接のみ|
|---|---:|---:|---:|---:|
|ray 塗り照準 botStabilizeTurfAim → 坂|15,023|25.04|0|0|
|ray 移動 botClimbSlopePitch → 坂|13,527|22.55|9,214|18|
|ray _wet → hasGroundAbove|14,916|24.86|0|0|
|ray character.js の _ground|11,088|18.48|25|275|
|ray nav-reachability の yt|7,295|12.16|51|29|
|ray groundProbe の中央|10,111|16.85|0|11|
|ray physics.js の segment|3,663|6.11|0|0|
|ray botAdvancePathAndTrackProgress → los|1,499|2.50|0|0|
|ray botResolveProbeGroundY|1,349|2.25|0|0|
|ray camera-aim-controls の j・H と player の computeAim 直下|2,331|3.89|112|0|
|ray weapons.js の _muzzle → los|642|1.07|0|0|
|ray その他（薄い床、銃口補正等）|3,016|5.03|212|0|
|groundProbe / hasWalkableInBox 各々、actor._resolve|4,269|7.12|0|11|
|同、nativeSourceGroundedForm 下の歩行|3,563|5.94|0|0|
|同、bot-ai-splatling|2,210|3.68|0|0|
|同、nativeSourceFootSupported|69|0.12|0|0|
|rayDownBatch 接地の足周り|3,093|5.16|0|3|
|sweepSphere sweepNativeCatalogueSphere|5,565|9.28|0|0|
|sweepSphere sweepNativeLevelSphere（飛沫1,385、先端1,371）|2,756|4.59|0|0|
|queryBox _nativeContacts|4,411|7.35|0|1|
|queryBox 歩行区間の clear|3,563|5.94|0|0|
|queryBox _sourceBodyFits|226|0.38|70|0|
|queryBox _hasPaintableBelowTriangle|12|0.02|0|0|

**使い回しと一括処理の候補**

1. 移動時の坂補正の68.1%が重複し、ray の完全一致全体の95.8%を占めた。ここを実装対象とした。銃口は `weapon-motion.mjs` の全区間確認にも重複が140件ある。姿勢読み出し・動く遮蔽物・戻り値の書き換えが絡む。LOS は末端0.05を除くので代用できない。
2. _sourceBodyFits は同じ箱でも接触種別や許容値が変わる。将来は候補三角形の順序付きリストだけを共有し、停止条件は毎回評価する。70件では汎用キャッシュの費用を正当化しにくい。
3. 同一ボットの左右・手前の塗り候補の高さ、同じ状態から独立に飛ぶ弾の静的地形候補は一括処理の候補。塗りや被弾の確定順と動的物体の判定は維持する。坂の4本は前の高さが次の上限になるので並べて発行できない。足回りは既に一括処理済み。
4. 近接共有は見送り。1 mm 区画内でも始点差は最大約1.73 mm、方向差の寄与は10 m 先で約17.3 mm、長さ差まで含めた終点差の上限は約20.1 mm。縁や金網で当否が反転し、落下・命中・塗りの差はこの距離に収まらない。本家の同条件での許容誤差は未確認。

## 3. 実機で時間を使った場所

### キャラの締め

直下で次に通る本体関数を1つだけ選んだ。単位は ms、割合は新2の全更新比。

|処理|新1|新2|新2の比率|
|---|---:|---:|---:|
|_finishFrame 合計|882.05|662.86|14.03%|
|character.js の update（姿勢・表示）|639.06|495.55|10.49%|
|次の本体関数なし（自身とパッチ）|205.05|145.95|3.09%|
|向き _face|18.15|9.65|0.20%|
|状態イベント _events|2.38|7.31|0.15%|
|被弾表示 setHurt|2.36|2.18|0.05%|
|その他（泳ぎの波、ctx、ゲージ等）|15.07|2.22|0.05%|

さらに締め全体で、Three.js 内部を呼び出し側に寄せた最内のファイルを見る。上表と同じ標本を別の軸で見ている。新2では character.js 129.37、motion-kernel.mjs 59.56、締め自身47.77、source-controller.js 39.45、kid-shadow-proxy.mjs 28.85、Wasm の関数9が26.34、retarget.js 26.20、engine.mjs 25.45、intermediate-tick-budget.mjs 20.40、mount.mjs 18.20 ms。銃口や投げ位置が姿勢に依存するため、495.55 ms 全部を表示だけの費用とみなせない。

### 「パッチだけ」の再分類

既存スクリプトの分類は、対象 update の後に別の src/ 関数がない標本を一括していた。そこから update より内側にある一番深い patches/ のファイルへ各標本を一度だけ帰属させた。パッチのフレームがないものは update 直下に残した。本体に直接埋め込まれたアダプターと元コードはこの記録だけでは区別できない。

|新2の対象|従来の分類 ms|update 直下 ms|パッチに帰属 ms|主な内訳 ms|
|---|---:|---:|---:|---|
|キャラ|457.50|95.49|362.01|main-weapon-catalog 69.85、audio/runtime 38.71、catalog-pose-birth 24.97|
|ボット|437.56|128.13|309.43|bot-turf-paint 144.11、engine 80.44、bot-ai-charger 29.92|
|弾・ブキ|373.57|29.90|343.67|main-weapon-catalog 100.14、engine 65.39、slosher-intermediate-paint 34.96|
|合計|1,268.63（26.85%）|253.51（5.37%）|1,015.11（21.49%）|新1は28.41%のうち22.62%を帰属|

全ファイルは末尾の付表に示す。engine.mjs はビルド後の束。22%はそれを通る包括時間で、キャラ37%・弾20%・ボット18%の中にも含まれる。相互に足さない。

## 4. 実装と検証結果

### ボットの坂の勾配（8e1251d）

`patches/splatoon3/runtime/bot-turf-paint.mjs` の probeUphillTerrainSlope。原典の標準 ray、プロトタイプの groundHeight、進行中の固定クロックに限定した。ボットごとに直前1件だけ保持し、クロック・段・キャラ・レベル・三角形世界・衝突リビジョン・関数・XYZ・yaw がすべて同じなら勾配だけを返す。キャラの足元、速度、ナビの目標と射撃判断は従来どおり読む。位置や角度を丸めない。0.8 間隔の4点と順序、直前の高さ + 0.90、上りの範囲 0.06 < dy < 0.78 と連続2区間以上の条件を維持し、高さ・有効フラグの配列2本を逐次計算に置き換えた。

|確認方法|旧|新|読み方|
|---|---:|---:|---|
|同一のブラウザ試合で旧式と新式に同じ引数を渡した600段、坂だけの ray|29,525|19,630|9,895回減（33.5%、16.49回/段）。勾配7,398件の Object.is 不一致0|
|別起動の600段、全 ray|84,460|74,457|140.77 → 124.10回/段|
|同、全 ray の完全一致再照会|9,614|421|11.38% → 0.57%|
|同、移動時の坂補正の ray|13,527|4,094|このうち完全一致は9,214 → 0|
|ロジック単独、同一向きで照準と移動が各4点を確認|8|4|別段・別の向き・地形更新では再計算|

1行目は検証用コピーで起点の関数と新関数を同じ呼び出し内で実行し、TriangleWorld.queryCount の差を個別に読んだ。ゲームには新関数の値を渡した。別起動の試合は同じ編成だが、計測開始時点の自キャラ座標も異なり、最終の塗りスコアも異なる。別起動同士の差を変更の因果効果や完全一致の証明には使わない。

**時間の推定**。実機の変更前バンドルでは bot-turf-paint の ft が坂、Tn が照準、Rn が移動。後者の坂経路全体は新1で61.45 / 5,961.48 ms、新2で39.65 / 4,724.67 ms。その中で ray を通るのは49.32 / 39.65 ms。移動側の重複率 9,214 / 13,527 を当てると、8 ms × 経路比 × 0.681 ≈ **0.056 / 0.046 ms/段**。同じ費用の光線と仮定し、照合費用・端末の編成差・JIT 差を除いた概算。全体22%に重複率を掛けると過大になる。新ビルドでの実機短縮と fps は未計測。

**比較テスト**。`bot-slope-reuse.test.mjs` で穴、閾値、上り直しなど 9⁴ 通りを旧式と比較した。60 / 30 / 20 回毎秒それぞれで実キャラのシューターに同じ移動・90度旋回・射撃入力を与え、坂の再利用あり・なしで各60段の照準、座標、速度、インク、HP、弾の発生段・位置・速度・ダメージを厳密比較。床と坂の問い合わせはテスト用、GPU 塗りと対人戦は含まない。既存の描画間隔による姿勢差まで解消したという意味はない。

**本家との比較**。参照は既存の[挙動比較記録](inkwave-splatoon3-behavior-2026-10-02.md)の Ver.11.3.0。INKWAVE ではギアを追加指定せず、平地から坂へ進んで塗る際の上向き補正と射撃、射撃中の移動を対象とした。INKWAVE の勾配補正・ボットの判断周期を維持し、スロッシャーの弾道・塗り・ダメージ、歩行の加減速、泳ぎ・変身・壁登り・復活・カメラの規則に変更なし。本家のボット内部式やギアを統一した同条件の実機比較は未確認。ゲーム挙動の仕様差を変更していないため既存記録の判定は据え置いた。

### シェーダの完成待ち（9b2644b）

既存の `match-load-shader-warm.mjs` で、読み込み中に実在する素材と出力先を使って compile を発行し、既存の warmProgramLinks で準備済みのプログラムを確認する。描画、塗りの flush、追加の時間進行は行わない。描画先・面・ミップは例外時も戻す。

|実機の経路|新1 / 新2 の待ち（秒）|今回の対応|
|---|---:|---|
|画面全体の ShaderPass|0.41 / 0.16|有効な grade、追加画面効果、FXAA のうち実際の四角形と材質が一致するものを選ぶ。最終画面と中間ターゲットを区別。描画時に定義を作る OutputPass は除外|
|RenderPass 本体|0.11 / 0.23|残課題。記録では材質・影・照明の組合せが分からない。全シーンを走査して非表示の全材質まで生成すると読み込みとメモリが増える。実機で初回 program と材質・出力先を対応付けてから限定する|
|paint.js の _drawQuads|0.10 / 0.08|既に paint.rt と paint.scene、乾燥メッシュを準備。再度の書き込みはしない。時間上限で未完了か、後から材質が変わるかは未特定|
|原典の _flushBatch|0.03 / 0.08|nativeDetail の独立した target、scene、camera と乾燥用シーンを追加した。塗り本体のプログラムとは頂点属性とシェーダが違う|

実機の4経路は各回の概数で、ほかに影などの待ちがある。新規対象の和0.44 / 0.24秒は全てを準備できた場合の移動可能量。合計時間の短縮保証はない。[Three.js の compileAsync](https://threejs.org/docs/pages/WebGLRenderer.html) と [KHR_parallel_shader_compile](https://developer.mozilla.org/en-US/docs/Web/API/KHR_parallel_shader_compile) は準備と完了確認を分けられるが、既存の待ち上限やドライバーの挙動は残る。

ヘッドレスの高画質で init の間に塗り本体、詳細塗り、詳細乾燥、追加画面効果、FXAA への要求を確認。別起動でイントロの WebGL ACTIVE_UNIFORMS 初回照会が7件 → 7件、計4.37秒 → 3.87秒。追加のスタック採取では残り7件はいずれも RenderPass 由来だった。ソフトウェア描画・負荷の変動が大きく、1回ずつの差から短縮を断定できない。読み込みの増分と端末での残り時間は次の交互計測で確認する。`match-load-shader-warm.test.mjs` に、描画・塗り状態の不変、対象外パスと試合中の除外、描画先の復元、失敗時の先行ジョブの処理を追加した。

## 5. 12月19日の方式A〜Eを再評価

[第5章](inkwave-render-first-2026-12-19.md)の構成・メモリ・同期実験と[12月21日の予算](inkwave-local-visual-budget-2026-12-21.md)を使用。30回/秒では1回33.33 ms、描画が19〜27 msなら、同じスレッドの更新は2段で6.33〜14.33 ms。以下は8 ms/段を基準とする仮定計算。並列化率 p、均等分割数 N なら同期前の経過時間は 8 × (1 − p + p/N) ms。CPU合計、メイン拘束時間、描画間隔は別々に見る。

|方式|今回の見積もり|判断|
|---|---|---|
|A 描画先行|更新は8 msのまま。2段と描画を直列に足すと35〜43 ms/回。CPU と GPU の重なりは GPU 時間不明で算出不能|既存のオフライン明示試験のみ。旧報の40〜50%を流用しない。1コールバック分の表示順の影響を測る|
|B 塗りを2〜3分割|paint.js の splat・_emitGrowth・advanceSimulation または paint-ownership.mjs を通る標本の和集合は570.11 / 532.64 ms、9.6 / 11.3%。全量を均等分割できても約0.38〜0.60 ms減、残り7.40〜7.62 ms|描画命令の発行や順序依存も含むため楽観値。塗り集中時の長い段だけ再評価。領域境界、所有順、同時命中の確定順を守る|
|C 光線・掃引の一括処理|原典 engine 全経路は1,372.97 / 1,054.01 ms、23.0 / 22.3%。22%を2〜3分割できれば0.88〜1.17 ms減、残り7.12〜6.83 ms。半分しか束ねられなければ0.44〜0.59 ms減|単一 Worker への同期往復だけでは並列利得なし。全経路を0 msにしても6.24 ms。実際は ray 単体7.1%、重複除去後はさらに小さい|
|D 更新を1 Worker に集約|キャラ37%、弾20%、ボット18%、管理10%の約85%移行でメイン残り1.20 ms/段、Worker 6.80 ms/段。表示約6%以外を移せたら0.48 / 7.52 ms。描画込みメイン約20〜29.4 ms/回＋橋渡し|第一候補。入力・転送・姿勢反映・HUD などの費用を実測する。全体を移しても平均480 ms/秒相当だが p95 は16.67 ms超で、遅いコアや熱の影響に注意|
|E 全体分離後に2〜3分割|D の中で元の更新の22%を並列化する仮定なら Worker の経過時間をさらに0.88〜1.17 ms短縮。メイン残量は原則Dと同じ|D の Worker が実機で追いつかない場合だけ。キャラ間の塗り・命中・イベント依存がある。B・Cやキャラ比率を重ねて加算しない|

22%の集計は `native-stages/runtime/engine.mjs` に限定した。同名の音声 engine を含めない。旧報の別場面の「塗り22 ms/射撃フレーム」は今回の1段の値に転用できない。上記は同期待ち・転送・メモリ帯域競合・温度による低下を引く前の数字。

### 段階ごとの移行と中止条件

1. **同一スレッドのまま境界を作る**。固定段番号・入力・乱数・時刻を記録。各段で全員の移動、接地、姿勢から読んだ銃口、ブキ・弾・ボム・インク・HP、塗り所有順、ボット判断、イベント順を旧経路と照合。60/30/20、停止・再開、遅れ回復、リマッチを含める。差があれば移行を進めない。入力→描画発行の p50/p95、ヒープ・配列・読み込みピークも基準化する。
2. **表示側を分離**。同じスレッドで描画用の姿勢・弾・塗り差分とイベント列を生成。銃口・投げ・構えを読める骨格は更新側が所有する。約100のプロトタイプパッチ、UI の直読み約190か所、FX・音・HUD を順次切替。イベントに段と連番を付け、重複・欠落、画面上の着弾と音のずれ、バッファ再利用時のメモリ増加を検査する。
3. **D をオフラインで並走検証**。Worker 1本に固定段の更新を置く。最初は照合だけ、次に表示の入力へ切替。状態は返却式の2〜3面の ArrayBuffer、塗りは順序付き差分。未処理段・入力・一度だけのイベントを失わない。入力採取から表示までの段差と実時間を計測。1段遅れは16.67 ms、30回/秒の描画に間に合わなければさらに約33.3 ms。補間や予測は別判断。実機で p95、最大滞留段数、発熱、連戦のピークと解放後のメモリを測り、端末で悪化すれば既存経路に戻す。
4. **必要時だけ共有化・追加分割**。12月19日のヘッドレス計測で41.6 KB の1 Worker 往復 p50 は複製0.13 ms、転送0.05 ms、共有0.015 ms。60往復なら7.8 / 3.0 / 0.9 ms/秒相当。光線ごとの往復では転送でも約141 × 0.05 ≈ 7 ms/段になる。実機で同じ値を仮定しない。端末の転送遅延や二重保持が問題なら SAB を評価。なお遅い段が残れば B・C を Worker 内で比較し、同一性検査を再実行。オンラインは再接続・同期・巻き戻し・相手側との一致を別途通すまで切り替えない。

メモリの参照値は mincemeat 約110 MB（地形15.3、塗り38.4、ナビ36.8 MB 等）、robo 34 MB、tidewater 5 MB、練習場2.8 MB。全複製すると最大例で約110 MB増。空の Worker 約0.3 MBや3面の約125 KBよりデータ所有が支配的。今回の実機の JS ヒープ観測は約491 MB。ステージが違うため110 MBをそのまま加えない。表示に不要なデータは転送して所有権を移す。両側が読む地形・塗りの内訳と Worker 分を含むプロセス全体を実機で測る。既存ステージの再制作は不要。

## 6. 部分 Wasm 化と Web Workers をどこまで許可するか

**専用 Worker の試作を先に許可し、Wasm は測定で採否を決める**のがよい。どちらも既に部分利用されている。`native-stages/runtime/source-data.mjs` は読み込み時に source-worker を作り、`local-quality/motion-kernel.mjs` は Rust / SIMD128 の Wasm と型付き配列を使う。新しい判断は「試合中の更新を誰が持つか」と「どの計算を Wasm に置くか」の2つに分けられる。

- **Worker** はメインから更新を移して描画と並行させる。重い計算の所要時間が同じでも、メインの予算を空けられる。毎段ワーカーを生成せず、試合単位の所有者と終了・破棄手順を持たせる。最初は既存 JS をそのまま使って、転送・イベント・表示の費用を単独で測る。
- **Wasm** はプロファイルで残った数値処理を狙う。第1候補は静的 BVH の探索と三角形交差を一括実行する部分。配列は読み込み時に一度線形メモリに配置し、連続した要求と結果をまとめて渡す。1本ずつ THREE のオブジェクトを詰め直す方式、DOM・音・パッチの多いキャラ全体の移植は後回し。関数境界、コピー、Wasm 起動・コンパイル、追加メモリ、JS フォールバックも込みで判定する。
- **上限と精度**。ray 7.1%だけが2倍速なら約0.28 ms/段、3倍速でも約0.38 ms/段の削減。D の後なら主に Worker の余裕が増える。JS の演算順と f64、符号付きゼロ、非有限値、三角形の同距離時の順序を維持し、fast-math や近似 SIMD は使わない。例えば座標32〜64 m未満を f32 に丸めるだけでも最大約1.9 µm の誤差が入り、縁の当否には保証がない。近似案は保留。実地形の入力列で JS / Wasm の結果ビット、ID、法線、順序を比較し、差が1件でも出たら採用しない。
- **試験順**。同一端末・同一ステージ・同一入力列で JS 単独、JS + D、単一スレッド Wasm、D 内の Wasm を比較する。冷起動・再戦を分離し、平均だけでなく p95/p99、段の滞留、表示遅延、メモリ、温度を記録する。先に双方を一括移植すると、遅延の原因の切り分けが難しい。

### 配信の条件

通常の Dedicated Worker、ArrayBuffer の所有権転送、単一スレッド Wasm のために COOP/COEP を変更する必要はない。転送されたバッファは送信側で使えなくなるため返却手順が必要。現行の `scripts/lib/inkwave-client-csp.mjs` は worker-src に self と blob:、script-src に wasm-unsafe-eval を含む。配信側での追加制限と、ストリーミング時の application/wasm、実端末の対応状況を確認する。

SAB をスレッド間共有する B や Wasm threads、D の共有メモリ版ではセキュアコンテキストとクロスオリジン分離が必要。代表例は COOP same-origin と COEP require-corp。crossOriginIsolated と実際の共有可否で判定する。外部の画像・音・フォント等に CORS/CORP 対応が必要になり、別窓ログインや opener との通信にも影響し得る。メインで Atomics.wait や空回り待機をしない。Cloudflare は静的配信のヘッダー設定が可能で、Functions 応答には別対応が要る。GitHub Pages では本案件で確実な付与手段がないので転送経路を残す。配信設定は未変更。

**参照した公開資料**（2026-12-21）

- [web.dev の Wasm 性能設計](https://web.dev/articles/webassembly-performance-patterns-for-web-apps) と [WebAssembly threads](https://web.dev/articles/webassembly-threads) は初期化、Worker の寿命、スレッドと共有メモリの関係を説明している。
- [MDN の転送可能なオブジェクト](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects)、[SharedArrayBuffer](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)、[Emscripten のメインスレッド待機制限](https://emscripten.org/docs/porting/pthreads.html)。
- [MDN の Wasm 型](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/Value_types) と [instantiateStreaming](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/instantiateStreaming_static)、[web.dev の COOP/COEP](https://web.dev/articles/coop-coep)、[Cloudflare Pages の応答ヘッダー](https://developers.cloudflare.com/pages/configuration/headers/)。

## 7. 判断待ちと次の実機確認

|判断|現状・推奨|
|---|---|
|自キャラの中間段の見た目更新|既存のまま。既報の弾の位置差は最大約2.3 cm。PR 2209 が4.51〜6.55 mmで見送った基準との整合は利用者判断|
|取り戻せない遅れの扱い|捨てていない。1段捨てれば約16.67 ms 分の処理に影響する。ゲーム時間と操作の対応を変える判断を含む|
|配信変更|保留。まず非共有 D の実測を提案。共有必須と判明したときに対象ホストと認証・外部リソースへの影響を判断|
|試合中の Worker 試作と追加の部分 Wasm 試験|上記の順に別々に試すことを推奨。表示1段遅れやメモリ増をどこまで認めるかは採用前に判断|

試合の60段/秒、ボットの判断頻度は維持。PR 作成・配信・実機の新規計測は行っていない。

**実機 QA 用のゲーム本体**は `9b2644b745251b8e2ae943867da8474d33b01c7e`、`inkwave-build.json` の contentHash は `8a68cbdfeb14ee2120d7e92985f71dbf07458f4376f7e5b30af9dd9e0e94b0e6`。起点で既報と同じ 796cd810… となった事前変換データなしの構成を採用。`INKWAVE_NATIVE_PREBUILT=0 node scripts/build-inkwave.mjs inkwave-public .ci-scratch/qa` で生成。ブラウザ計測には海女美術大学だけを事前展開した別出力を使用。配信用の外部 QA ラッパーと `.ci-scratch/remote/control.sh` はこのチェックアウトにない。上記ハッシュはゲーム本体のもので、端末配信用の外側の build ID は未発行。

次回は新旧を交互に再読み込みし、boot ID、熱状態、開始から操作可能までの時間、最初の8秒のシェーダ待ち・遅れ回復、以後の1段と描画間隔を比較する。ビルドごとに短縮名を照合する。例えば照準 / 移動は旧版 Tn / Rn、変更後 An / Tn。シェーダの初回照会は出力先と program ごとに確認し、起動直後の待ちが読み込み時間に移った分も明示する。

**検証記録**。関連テスト197件合格、失敗・スキップ0。例外時に先行する非同期準備の失敗を回収する修正後、シェーダ関連31件も再合格。`node scripts/check-inkwave-patches.mjs --quick`、`node scripts/check-inkwave-startup-budget.mjs .ci-scratch/qa`、`git diff --check` 合格。証拠は未追跡の `.ci-scratch/` 下。実機は cand-1、cand-2、groups2.mjs、extra2.mjs、b2.mjs、ブラウザは controlled.mjs、probe.mjs、old、new、shadow2.log、テストは related-final.log、shader-final.log に保存。生データはコミットしない。

### 集計を再現する手順

1. 起点のゲーム本体で短縮名を確認する。`grep -oE '[A-Za-z_$]+ as (botClimbSlopePitch|botStabilizeTurfAim)' patches/splatoon3/runtime/bot-turf-paint.mjs` をビルドの出力ディレクトリで実行。対象2関数が共通して呼ぶ4点の坂判定も照合する。
2. リポジトリのルートで `node scripts/dev/cpuprofile/update-by-source.mjs 記録 8 1 update@game/actor.js` を実行。actor を bots、weapons に替え、さらに `_finishFrame@game/actor.js` を指定して照合する。付表は同スクリプトの連続した同一本体フレームを畳む処理を維持し、次の本体関数がないときだけ最内側から update までの間のパッチを拾う。
3. ブラウザでは `scripts/ab-inkwave-render-first.mjs` と同じローカルサーバーとタッチ設定を利用。game.s3Clock.advance が受け取る tick の開始時に集合を初期化し、tick から戻るまでの呼び出しだけを集計する。各 API の引数を呼び出し時点で数値に展開する。再利用されるベクトルや out を参照で保存しない。計測用のラッパー自身をスタックから除き、直上5フレームで集計してから表の呼び出し元にまとめた。

## 付表　次の本体関数に入らなかった標本の全内訳

単位は ms、新1 / 新2。空欄と – はその記録に標本なし。各列はその update 以下で最後に通ったパッチのパスに集計した。接頭辞は S が `patches/splatoon3/runtime/`、N が `patches/native-stages/runtime/`、L が `patches/local-quality/`。ファイル名の末尾の `.mjs` は省略。丸め前に合計した。

|ファイル|キャラ|ボット|弾・ブキ|
|---|---:|---:|---:|
|update 直下・パッチ枠なし|94.30 / 95.49|201.73 / 128.12|49.25 / 29.90|
|`S/main-weapon-catalog`|53.85 / 69.85||168.50 / 100.14|
|`N/engine`|2.17 / –|82.40 / 80.44|107.41 / 65.39|
|`S/bot-turf-paint`||147.94 / 144.11||
|`S/slosher-intermediate-paint`|||35.80 / 34.96|
|`S/audio/runtime`|31.04 / 38.71|||
|`S/spawn-exclusion`|43.88 / 23.98|||
|`S/gear`|47.92 / 16.73|||
|`S/bot-cover-combat`||31.02 / 19.78||
|`S/movement`|30.71 / 19.29|||
|`S/weapons`|27.48 / 12.15||7.56 / 2.28|
|`S/bot-ai-charger`||18.45 / 29.92||
|`S/resources`|23.62 / 20.18|||
|`S/weapon-edgecases`|19.55 / 18.22||2.34 / –|
|`S/weapon-gates`|18.24 / 17.69|||
|`S/catalog-pose-birth`|9.06 / 24.97|||
|`S/ranked/combat`|4.91 / 13.46||9.05 / 5.19|
|`S/kit-subs`|2.27 / –||9.39 / 18.33|
|`S/bot-combat-quality`||22.77 / 6.76||
|`S/issue-five-hotfix-b`|13.89 / 12.34||2.18 / –|
|`S/projectile-visuals`|2.12 / –||13.32 / 11.66|
|`S/kit-composition`||13.53 / 11.62||
|`S/roller`|21.38 / 2.25|||
|`S/sub-ready`|16.31 / 6.73|||
|`S/all-subs`|16.51 / 4.56||1.68 / –|
|`S/paint-ownership`|||8.31 / 12.45|
|`S/weapons-fidelity`|||11.40 / 8.94|
|`S/turf-combat`|8.21 / 7.02||2.30 / 2.18|
|`S/audio/weapon-recipes`|19.32 / –|||
|`S/superjump-motion`|7.23 / 11.57|||
|`S/catalog-dualies-motion`|12.88 / 5.66|||
|`S/movement-motion`|15.82 / 2.26|||
|`S/triple-slam-fists`|||11.25 / 6.77|
|`S/projectile-presentation`|||17.24 / –|
|`S/bot-ai-roller`||6.81 / 10.08||
|`S/all-specials`|2.58 / –||6.76 / 6.60|
|`N/native-projectile-sweep`|||6.78 / 9.15|
|`S/s3-projectile-shapes`|||9.93 / 4.53|
|`S/splatling-jump-spread`|11.62 / 2.23|||
|`S/weapons-collision`|||2.39 / 10.46|
|`S/blaster-flight-paint`|||2.45 / 9.95|
|`L/roller-visual`|||7.93 / 4.37|
|`S/render`|||9.36 / 2.16|
|`S/splatling`|6.65 / 2.43||2.16 / –|
|`S/support-cooler-collision`|||3.60 / 6.72|
|`S/bot-ai-weapon-turf-overrides`||5.34 / 4.50||
|`S/swim-stealth`|2.44 / 7.10|||
|`S/audio/kit-prefetch`|8.32 / –|||
|`S/conditional-gear`|3.33 / 4.67|||
|`S/weapon-motion`|5.52 / –||2.15 / –|
|`S/splatana-wave-presentation`|||7.44 / –|
|`S/bot-ai-splatana`||7.25 / –||
|`S/kit-defense`|||2.18 / 4.10|
|`S/bot-combat-locks`||3.97 / 2.22||
|`S/flow-effects`|– / 5.24|||
|`S/native-sprinkler-damage`|||2.26 / 2.46|
|`S/sub-resistance`|||4.52 / 0.07|
|`S/main-ink-footprints`|||4.52 / –|
|`S/issue-eight-followup`|||4.40 / –|
|`S/trizooka-collision`|||– / 4.32|
|`S/instance-color-upload`|||– / 4.19|
|`S/issue-five-hotfix-a`|3.29 / 0.23|||
|`S/kit-ink-vac`|– / 3.31|||
|`S/squidroll-motion`|||2.56 / –|
|`S/shooter-accuracy`|– / 2.45|||
|`S/charger-sight-cache`|||2.45 / –|
|`S/custom-match`|2.42 / –|||
|`S/sub-special-fidelity`|2.36 / –|||
|`S/tacticooler-gauge`|||2.32 / –|
|`S/match-insights`|||2.29 / –|
|`S/bot-ai-splatling`||2.28 / –||
|`S/audio/charge-audio-state`|– / 2.26|||
|`S/added-family-paint`|– / 2.24|||
|`S/charger-paint-drop`|||2.23 / –|
|`S/spawn-pose-motion`|– / 2.20|||
|`S/bot-ai-slosher`||2.20 / –||
|`S/movement-physics`|2.19 / –|||
|`S/catalog-splash-paint`|||– / 2.19|
|`S/actor-motion`|||– / 2.17|
|`S/bot-ai-ballistic-paint`||2.13 / –||
|`L/intermediate-tick-budget`|2.12 / –|||
|`S/s3-ink-sheets`|||– / 1.95|
|`L/undrawn-tick-presentation`|||1.71 / –|
|`S/swim-motion`|1.20 / –|||
