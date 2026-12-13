# ナワバリバトル：チーム紹介の登場演出

対象は公開版のナワバリ紹介（F0–398）。試合進行・発射・衝突・照準・同期は従来の処理を使う。基準は `373079b5fbea76fcb3f0f7157e88c7c0140f9ad7`。

## 比較資料

任天堂公式の [ナワバリバトル映像](https://www.nintendo.com/jp/switch/av5ja/assets/images/index/movie/nawabari_pc.mp4)（996×560、60 fps、1,526フレーム、番号は0始まり）。SHA-256: `5e933a5ce4b6695ca07b12777298ad5bf5eee82b5ce50ba0f90141382d5e8640`。これは公開映像1本の観測であり、Nintendoの内部アニメーションや全ルール・全バージョンの数値ではない。公式素材は製品に同梱しない。

| フレーム | 観測 |
| --- | --- |
| 12–36前後 | 先にスポナーが浮きながら登場。傾きと収束のタイミングが異なる。 |
| 44 / 50 / 60 / 64 | 最初のチームのインクが右から左へ立ち上がる。 |
| 65–124 | 遅い枠にもイカの輪郭と目が見え、インクの中から屈んだヒトの姿が出る。早い枠は先に着地。 |
| 108–167 | 構える、低く身を引く、振り上げるなど、武器と身体の動きが違う。 |
| 209 | 相手チームへ切り替え。 |
| 253 / 260 / 270 / 278 | 相手チームは左から右へ立ち上がる。終盤の左端には上下を返したスポナーの下で吊られる例がある（全チーム共通ではない）。 |
| 399 / 436 / 456 | 自陣視点、READY、照準視点、本編への進行は従来どおり。 |
| 578 / 581 | 578で発射の画面変化、581で最初の判読可能なGO文字を観測。実装の開始判定は既存の578を維持。 |

`python scripts/analyze-inkwave-turf-intro-reference.py /path/to/nawabari_pc.mp4`（ffmpeg、NumPy、SciPy）。498×280 RGBの閾値と4近傍の連結成分を取り、中心を該当スポナーと照合。面積は最初のチームで 669 / 766 / 1,012 / 2,944 px、相手で 477 / 327 / 1,053 / 2,027 px。背景・名札も同色になるため、最大成分をそのまま選手とはみなさない。209/399/578の前フレームからの平均RGB絶対差は 96.3 / 62.9 / 45.9。

## 変更

従来は初回描画から8人ともヒトの姿で、スポナーは最初のActor更新後に表示されていた。開始カメラにのみ、スポナーの登場、インクの立ち上がり、イカからヒトに戻る弾性のある動き、異なる着地・構えを加えた。武器を手から外さず、胸・頭と足の姿勢を表示だけ変える。人数が少ない編成は空き枠に寄せず中央へ並べる。399F以降は表示上の上書きとインクを除去し、従来の照準、マップ、ランディングマーカーへ戻す。

## 検証結果

- 最適化済み配信用ビルド: `5f52330d49ea8f1d0780a974b4be7e51d4db36e558c157fb5a233c78ef4b1284`。実Chromium/WebGL、Tidewater、固定seed 112358、1280×720、25時点を撮影し、ページエラー0。23共通時点で開始・着地までの全選手座標が基準と一致し、F399以降の撮影時点のカメラ姿勢・画角も一致。スクリーンショット全画素の一致を意味しない。
- 同一配信の実ゲームで30/60/120Hzのそれぞれについて、8/8同tickでF578に発射し、8/8が接地に復帰。既存の試合進行・スポーン回帰と新規回帰を合わせて81件成功。新規5件は配信側のCharacterをロードした確認も成功。
- 独立検証: カメラ方向・画面比・編成人数・所属を組み合わせた72条件で可視1620サンプルのキャラクター枠を確認し、範囲外0。試合中断、離脱とカメラ切替の同時発生、ローカルマップ、キャラ差し替え、通信準備前の非表示、停止時の反復を確認。
- 独立再検: 4種の装備 × 208フレームで、キャラの足・手・装備・色・IK状態が自陣カット後に残らないことを確認。実ブラウザの拡大比較でも、イカの目、チームごとの出現順、低い構え、明滅除去を確認した。

本家で見られた逆さスポナーの下で止まるポーズは未再現。しぶきはゲーム独自の形で、水膜や細部の完全一致は認定しない。実試合のWebSocketとiPad実機の検証は別。

### Rear reveal and launch handoff

Nintendo's public 60 fps clip cuts to the stage at f399 before the squad enters the frame. At f416 four pod centers occupy about 36% of the image width and 13% of its height, with roughly 11.5% / 13.0% / 11.5% horizontal gaps and only three visible teammate labels/models. The camera passes the pods during READY. At f456 the aiming view is clear. This is a measurement of the projection in one reference clip, not of Nintendo's world coordinates at GO.

During INKWAVE's spawn reveal only, the rendered pods and teammate models temporarily occupy a shallow row. The local model recedes as the camera approaches; the camera passes above the row and rejoins the existing aim pose at f456. The world-space actor roots and landing markers never move to the display row. Presentation state is released before ordinary gameplay owns the frame. The f578 GO authority and the launch/landing paths are unchanged.

Teammate labels follow the same centered crop as the battle view and leave with their models rather than accumulating as edge arrows during the intro. Ordinary arrows remain active once GO begins. Pod rollback restores the exact Euler state as well as the position/scale/visibility; resetting only yaw after quaternion-to-Euler conversion introduced a team-1 facing reversal in the first iteration.

Independent projection checks across 180 roster / team / axis / aspect combinations included solo and incomplete squads, all local roster positions, and a 12-unit height difference. At f416 the full four-pod group spans approximately 38.2% of the viewport width and 12.3% of its height, with at least 11.1% horizontal center separation. No physics relocation or restore error was found in these checks. Browser comparisons use real emitted product frames, while the expanded roster and aspect checks are source-driven. No physical console or live multiplayer parity is claimed.
