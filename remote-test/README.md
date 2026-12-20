# INKWAVE 実機リモート QA

既存ビルドから ID 固定の QA 配信物を作り、各ビルドの `qa.html` で接続します。通常のビルドと公開ゲームには QA コードが入りません。Worker は命令と結果のみを中継します。Safari と Android Chrome が同じゲーム操作を実行し、Android は Termux が必要なときだけローカルの ADB/CDP で詳細を取得します。クラウドから端末への着信や固定 IP は不要です。

## クラウドの初回設定

Node.js 22.12 以上、Cloudflare アカウント、端末からアクセスできる HTTPS の QA 配信先を使います。既存の静的配信先があれば、その配下にビルド ID のディレクトリを保持します。CPU 環境のビルドを一時公開する場合は、Python の静的サーバーと Cloudflare Quick Tunnel でも試せます。

```sh
npm ci --no-audit --no-fund
node remote-test/build.mjs
python3 -m http.server 8793 --bind 127.0.0.1 --directory .ci-scratch/remote-builds
```

Quick Tunnel を使う場合は、別のシェルで `cloudflared tunnel --url http://127.0.0.1:8793` を起動します。表示された HTTPS URL を QA ルートに指定します。トンネルを再起動してホスト名が変わった場合は Origin の設定と端末 URL も更新します。運用では QA 専用のオリジンを使ってください。静的ファイルには接続トークンが含まれません。QA ビルド自体を公開したくない場合は、端末も通過できるアクセス制限付きの配信先を使います。

```sh
export INKWAVE_QA_ROOT='https://QAホスト/'
export INKWAVE_ROOM='ipad-1'
export INKWAVE_CONTROL_TOKEN="$(openssl rand -hex 32)"
export INKWAVE_BROWSER_TOKEN="$(openssl rand -hex 32)"
export INKWAVE_ANDROID_TOKEN="$(openssl rand -hex 32)"

node --input-type=module -e 'const e=process.env; console.log(JSON.stringify({CONTROL_TOKEN:e.INKWAVE_CONTROL_TOKEN,BROWSER_TOKEN:e.INKWAVE_BROWSER_TOKEN,ANDROID_TOKEN:e.INKWAVE_ANDROID_TOKEN}))' |
  npx --yes wrangler@4 secret bulk --config remote-test/wrangler.toml

QA_ORIGIN=$(node -p 'new URL(process.env.INKWAVE_QA_ROOT).origin')
npx --yes wrangler@4 deploy --config remote-test/wrangler.toml --var "BROWSER_ORIGINS:$QA_ORIGIN"
export INKWAVE_RELAY='wss://inkwave-remote.<アカウント>.workers.dev'
```

Worker は WebSocket を休止できる SQLite Durable Object を使用し、測定中の毎フレーム通信やポーリング保存を行いません。Workers 無料枠の利用を想定しています。接続は用途別の秘密と部屋名で管理します。ブラウザ、Android 診断、操作元はそれぞれ部屋につき 1 接続です。同じ Worker の部屋は同じ管理者に属します。別の信頼範囲で運用する場合は Worker と資格情報を分けます。

ビルド ID は `build.mjs` の JSON 出力の `build` です。ローカル出力ルートの `latest-qa.json` はビルド完成後に更新されます。別ホストへコピーする場合は ID のディレクトリを先に配置し、その後にポインタを更新します。`url latest` と `switch latest` はポインタをその場で解決します。上書き可能な URL を使った初回ロードの計測には、通常のサービスワーカーのキャッシュ作成が重なることがあります。ウォーム状態を揃える場合は各ビルドの初回試行を別に実行します。

```sh
export BUILD='<build>'
node remote-test/control.mjs url "$BUILD"
```

## iPad

Safari でコマンドが出した以下の形式の URL を開き、横向き・前面でゲームが起動するまで待ちます。URL は端末にだけ渡してください。トークンはフラグメントから同じタブのセッションに移されます。QA の「Stop」で解除できます。

```text
https://QAホスト/<build>/qa.html#relay=<WSS>&room=ipad-1&token=<BROWSER_TOKEN>
```

## Android

`INKWAVE_ROOM=android-1 node remote-test/control.mjs url "$BUILD"` が出す URL を Chrome で 1 タブだけ開きます。ゲーム操作のみなら、この時点で接続できます。詳細計測には Android 11 以降の開発者向けオプションでワイヤレスデバッグを有効化し、同じ Android の Termux を分割画面で使って接続します。

```sh
pkg update
pkg install -y android-tools nodejs curl
adb pair <設定の端末IP>:<ペア設定ポート>
adb connect <設定の端末IP>:<デバッグ接続ポート>
adb devices
```

ペア設定ポートと接続ポートは設定画面の別の欄に表示されます。ワイヤレスデバッグと同一端末のペア設定を許可するかは Android／メーカーの実装に依存します。Termux の Node.js は 22.12 以上を使います。複数端末が `adb devices` に出る場合は `ANDROID_SERIAL` を接続先の値に設定します。

```sh
export INKWAVE_RELAY='wss://inkwave-remote.<アカウント>.workers.dev'
export INKWAVE_QA_ROOT='https://QAホスト/'
export INKWAVE_ROOM=android-1
read -rsp 'Android token: ' INKWAVE_ANDROID_TOKEN
export INKWAVE_ANDROID_TOKEN
printf '\n'
mkdir -p ~/inkwave-qa
cd ~/inkwave-qa
SRC='https://raw.githubusercontent.com/rhgrive3/actions/codex/inkwave-remote-tests/remote-test'
curl -fSsO "$SRC/android.mjs"
curl -fSsO "$SRC/protocol.mjs"
node android.mjs
```

試合の計測中は Chrome を前面に戻します。Termux が OS に停止される端末では、必要に応じて Termux のバッテリー制限を外してください。CDP のフォワードは診断時だけ割り当て、Chrome の QA ページに限定します。試験終了後は Termux を Ctrl+C で止め、ワイヤレスデバッグを切れます。

## 操作、比較、計測負荷

```sh
node remote-test/control.mjs status
node remote-test/control.mjs reload
node remote-test/control.mjs switch <候補BUILD>
node remote-test/control.mjs run remote-test/scenario.json .ci-scratch/ipad-run

INKWAVE_ROOM=android-1 node remote-test/control.mjs status android
INKWAVE_ROOM=android-1 node remote-test/control.mjs run remote-test/scenario.json .ci-scratch/android-cpu cpu
INKWAVE_ROOM=android-1 node remote-test/control.mjs run remote-test/scenario.json .ci-scratch/android-heap heap

node remote-test/control.mjs ab remote-test/scenario.json .ci-scratch/ab <基準BUILD> <候補BUILD> 3
node remote-test/control.mjs overhead remote-test/scenario.json .ci-scratch/overhead <同一BUILD> 3
```

A/B は同じ部屋・端末・表示条件で順序を交互にし、各ペアの p95 フレーム間隔、FPS、描画倍率の範囲を保存します。詳細計測の負荷は、同じビルドの基本フレーム記録と詳細計測のペアで比較します。Android の温度と端末情報も比較に含める場合は `ab` または `overhead` の最後に `android` を指定します。詳細の `input.detail` は単発の A/B とは別に `run` で有効化できます。出力先は実行ごとに分けます。

付属のシナリオは移動、射撃、オフライン対戦の開始を確認します。`match.bots` を有効にすると動くボットとの試合を計測できます。実ユーザーのルームを操作する機能はありません。ステージ、武器、対戦モード、画質などはシナリオ JSON で指定します。固定ステップのイントロ、乱数シード、入力時系列、ウォームアップを揃え、実時間の入力区間と描画倍率を証跡に残します。ボットありの実時間試合ではフレーム揺らぎ等で結果が変動します。`minDistance` は開始位置と終了位置の距離、`minInkSpent` は観測中の最大インク減少を検証します。チャージ武器などでは必要な撃ち方と閾値をシナリオごとに設定します。

| 指標 | Android Chrome | iPad Safari |
| --- | --- | --- |
| ゲーム描画頻度と間隔 | レンダラー呼び出しの時刻 | 同じ |
| CPU | CDP の V8 サンプルとスコープ経過時間 | 指定した関数の壁時計経過時間 |
| GPU | 対応時の WebGL2 タイマークエリ | 同じ。未対応時は欠損 |
| メモリ | V8 ヒープ、DOM カウンタ、ADB の Chrome PSS、任意のヒープ割り当てサンプル | Three.js のテクスチャ・ジオメトリ個数。バイト数に換算しない |
| 入力遅延 | 注入から次のレンダー関数の復帰まで | 同じ |
| 温度 | バッテリー温度と OS の thermal status。機種によって欠損 | 取得不可 |
| 画像とログ | CDP のページ画像、ブラウザエラー、取得可能な Chrome 開発者ログ | ゲームキャンバス縮小画像、ブラウザエラー |

レンダラー時刻は画面の実表示／パネル周波数を測りません。入力値は合成入力とレンダー復帰の時間であり、タッチセンサーや画面の発光は計測範囲外です。GPU 値はサンプリングされたレンダー処理のみで、無効化された disjoint サンプルは除外します。CPU 壁時計のスコープは重複し、待機時間を含みます。V8 サンプルから得る関数別時間はスレッドの実 CPU 時間と区別します。Safari の canvas 画像には DOM の HUD が含まれません。保存データと設定の分離には本番と異なる QA オリジンを使います。

## 反復実行

任意のローカル修正コマンドと、QA 配信先にビルドを置くコマンドを JSON の argv 配列で指定します。専用 worktree の絶対パスを `workspace` に指定します。Quick Tunnel から `.ci-scratch/iterate/builds/` を直接公開している場合は、publisher に `["true"]` を設定できます。基準ビルドも同じ QA ルートから配信します。

```json
{
  "workspace": "/workspace/inkwave-experiment",
  "scenario": "remote-test/scenario.json",
  "baseline": "<基準BUILD>",
  "fixer": ["bash", "path/to/fix-candidate.sh"],
  "publisher": ["bash", "path/to/publish-qa.sh"],
  "rounds": 3,
  "repeat": 3,
  "minGainPct": 3,
  "android": false
}
```

```sh
node remote-test/control.mjs iterate plan.json .ci-scratch/iterate
```

最初に基準版の詳細診断を保存します。その後、修正、ビルド公開、実機 A/B、候補の詳細診断を指定回数反復します。修正コマンドには `INKWAVE_ITERATION`、`INKWAVE_BEST_BUILD`、`INKWAVE_PRIOR_REPORT`、`INKWAVE_BASELINE_DIAGNOSTIC`、`INKWAVE_PRIOR_DIAGNOSTIC` が渡ります。publisher には `INKWAVE_BUILD_DIR` と `INKWAVE_BUILD` が渡ります。同じ描画倍率の範囲で全ペアが p95 目標を満たした候補を採用し、最後に採用版へ端末を切り替えます。修正内容の生成と、棄却されたソース変更の取り扱いは指定した修正コマンドが担当します。採否で元のソースを書き戻したり本番を更新したりする処理はありません。
