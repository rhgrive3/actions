# Tidewater / Kelpline — 外周の街並みと曲面壁の整理

基準は `e1d30237`。装飾を足すのではなく、繰り返しの多い背景と、壊れて見える継ぎ目を直した。

- **外周の建物:** 両ステージで同じだったオフィスビル列を廃止。Tidewater は切妻と平入りの港町の町家、Kelpline は倉庫・港湾事務所・サイロの列にした。窓や扉は板ポリゴンで、既存の材質と描画単位に統合する（`map3-waterfront-row.js`）。
- **岸壁:** 石材テクスチャが全長に引き伸ばされていたため、4 WU ごとの繰り返しにした。
- **曲面壁:** 弧の外側にあった黒い隙間を石の柱型で閉じ、笠木と巾木を付けた。八角の台は天面の H 形の縁取りを外した。広い面は塗れるまま残す。
- **Kelpline の KRAKEN:** 出発テラスでスロープに隠れていた繰り返し文字を、見える範囲に収まる1つの完全な文字にした。

| 装飾のみ、medium | 三角形 変更前 → 後 | 描画単位 |
| --- | ---: | ---: |
| Tidewater | 132,600 → 126,564 | 15 → 15 |
| Kelpline | 112,984 → 104,312 | 16 → 16 |

当たり判定、床、経路、復活地点は変更していない。撮影は Chromium + SwiftShader、1440×900。実機の FPS は未計測。

```sh
node scripts/check-map3-liveliness.mjs --inspection-medium --site _site \
  --views docs/stage-redesign/map3/waterfront-row-views.json --evidence-dir /tmp/map3-row
```
