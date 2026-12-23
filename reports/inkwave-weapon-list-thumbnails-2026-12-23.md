# INKWAVE: 武器一覧の小サムネイルを事前生成

武器一覧の小さいカードだけを透過PNGにした。右側に立つキャラ、装備欄の大きい武器画像、ホーム、試合、HUDは従来どおり。武器ごとの形と固定色、外見選択を維持し、一覧のインクだけ標準のオレンジに固定する。色変更でPNGを再生成・再選択しない。画像が取れなければ従来の武器種シルエットを表示し、GPUでの動的生成には戻らない。

- 通常カタログ161枠と任意の訓練用サポート枠をカバー。画像161枚。旧 `charger_scope` は一覧の旧レンダラーでシューター形状に落ちていたため、小サムネイルだけ既存のスプラスコープのモデルを共有する。武器・挙動の基礎データは変更なし。
- 高画質の既存スタジオ、正投影、4×MSAA、192×128、RGBA。元のレンダーから全ピクセル同一の可逆再圧縮で2,723,946→1,979,949バイト。背景、半透明エッジ、境界の余白を全画像で検査した。任天堂の画像は使用していない。
- 起動時の先読みを増やさず、開いたページのサムネだけを要求。PNGはビルドのリビジョンと整合し、Service Workerの照合対象だが起動プリキャッシュには含めない。初回オフラインなど、未取得の画像には種類のシルエットが残る。

ローラーの筒径が変わった #2226 のモデルで再生成済み。該当13枚を更新し、残り148枚はバイト一致。現行161枚の合計は1,980,845バイト。

## 再生成・確認

Chromium/SwiftShaderで配信用ビルドの実モデルとスタジオから生成する。正確なファイル再現の確認には生成時の Chromium 143.0.7499.0 / Pillow 13.0.0 と同じ環境を使用する。通常ビルドやプレイにブラウザの追加インストール・Pillowは不要。

```sh
npm run build
node scripts/bake-inkwave-weapon-thumbnails.mjs --site _site --browser /path/to/chromium
node scripts/bake-inkwave-weapon-thumbnails.mjs --site _site --browser /path/to/chromium --verify
npm run build
INKWAVE_TEST_SITE=_site node --test patches/local-quality/tests/weapon-thumbnails.test.mjs
node scripts/check-inkwave-weapon-thumbnails-browser.mjs --site _site --browser /path/to/chromium
```

形状や標準色を変えたら再生成する。新規・削除ブキがある場合、画像の一覧も合わせる。判定対象は配信用の一覧表示のみで、実機FPSや試合性能を測ったものではない。
