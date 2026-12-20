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

## QA ビルドの更新

`remote-test/browser.mjs` などの QA ソースを変更したら、リポジトリのルートで `node remote-test/build.mjs` を再実行します。QA ソースの内容はビルド ID に含まれます。出力 JSON の `path` にあるディレクトリを、ID を変えずに HTTPS の QA ルート配下へ丸ごと配置し、最後にルートの `latest-qa.json` を更新します。サブパスでの配信にも対応します。

生成済みディレクトリ内にファイルを後からコピーしたり、差し替えたりしないでください。既存 URL では HTTP キャッシュやサービスワーカーが先に配信したファイルを保持し、ゲーム本体の一部だけ差し替えると precache の整合性検証にも失敗します。過去に手修正したビルドから復旧する場合は、新しい QA ビルドを配置し、その ID の URL を開きます。ローカル出力済みの同一 ID が破損している場合は、`node remote-test/build.mjs <新しい出力ルート>` で再生成します。

`url latest` と `switch latest` は毎回別のクエリでポインタを取得します。配信元は `latest-qa.json` に `Cache-Control: no-store` を返し、CDN がクエリを無視する設定ではこのファイルをキャッシュ対象から外します。ビルド ID のディレクトリはそのままキャッシュできます。通常のサービスワーカーの初回キャッシュ作成が計測に重なることがあるため、ウォーム状態を揃える場合は各ビルドで初回試行を別に実行します。

```sh
export BUILD='<build>'
node remote-test/control.mjs url "$BUILD"
```

## iPad

Safari でコマンドが出した以下の形式の URL を開き、横向き・前面でゲームが起動するまで待ちます。ゲームが起動したら、Safari 上で **Tap to enable QA audio** を一度タップします。Safari はページごとの操作で音声を許可し、ゲームは射撃音源と音声出力が準備できてから対戦を始めます。リロードや切り替え後にボタンが出た場合もタップします。`status` の `audioState` が `running` になれば試行できます。`run` と A/B の各試行は、音声の有効化を最大45秒待ちます。URL は端末にだけ渡してください。トークンはフラグメントから同じタブのセッションに移されます。QA の「Stop」で解除できます。

```text
https://QAホスト/<build>/qa.html#relay=<WSS>&room=ipad-1&token=<BROWSER_TOKEN>
```

### iPad で完走を確認する

```sh
node remote-test/control.mjs switch latest
node remote-test/control.mjs status
RUN_DIR=".ci-scratch/ipad-$(date +%Y%m%d-%H%M%S)"
node remote-test/control.mjs run remote-test/scenario.json "$RUN_DIR"
```

配信時の `build.mjs` 出力、`switch latest` の応答、`run.json` の三つの `build` が一致し、`actual` の `mapId`、`weapon`、`mode` が `tidewater`、`shooter`、`turf` であることを確認します。完走時は `checks.passed: true`、`errorCount: 0` で、`evidence.json` と `screenshot.jpg` も保存されます。開始失敗時は期待した選択値、現在の試合・選手の状態、ゲームが返したエラーを CLI に表示します。

## Android のかんたんセットアップ

1. Worker と QA ビルドを設定済みのクラウドで、次のコマンドを実行します。表示された URL を Android の **Chrome** で1タブだけ開きます。通常のゲーム操作だけならここまでで接続できます。

   ```sh
   export INKWAVE_ROOM=android-1
   node remote-test/control.mjs android-setup latest
   ```

2. CPU プロファイルなどを取る場合は、Android 11 以降で **設定 → 開発者向けオプション → ワイヤレスデバッグ** を有効にします。Termux で次の1行を実行し、クラウドが表示した「接続設定」を1行貼り付けます。初回は設定アプリと Termux を分割画面にすると、ペア設定画面を開いたまま操作できます。

   ```sh
   pkg install -y curl && curl -fsSL https://raw.githubusercontent.com/rhgrive3/actions/codex/inkwave-remote-tests/remote-test/termux.sh -o ~/inkwave-setup.sh && bash ~/inkwave-setup.sh
   ```

   アシスタントが必要なパッケージを入れ、ADB 未接続時だけ入力を求めます。初回は **ペア設定コードによるデバイスのペア設定** に表示される `IP:ポート` と6桁のコードを入力します。自動でつながらない場合はワイヤレスデバッグのメイン画面に戻り、そちらに表示される **接続用の IP とポート** を入力します。同じ端末からのペア設定の可否は Android やメーカーの実装に依存します。

3. Termux に `Android diagnostics connected` と出たら Chrome を前面に戻します。ゲーム側に **Tap to enable QA audio** が表示されたらタップします。クラウドから疎通を確認し、CPU プロファイルを採取できます。

   ```sh
   node remote-test/control.mjs status android
   node remote-test/control.mjs run remote-test/scenario.json ".ci-scratch/android-$(date +%Y%m%d-%H%M%S)" cpu
   ```

次回は Termux で `bash ~/inkwave-setup.sh` を実行します。接続設定は Termux の非公開ディレクトリ `~/inkwave-qa/connection.json` に保存されます。部屋、ホスト、トークンを変更した場合は `bash ~/inkwave-setup.sh --configure` で更新します。接続設定と Chrome 用 URL はそれぞれの接続トークンを含みます。

試験終了時は Ctrl+C で Termux の診断を止められます。機種によって Chrome に戻った際に Termux が停止する場合は、Termux のバッテリー制限を確認します。パッケージインストールに失敗した場合は、`pkg update` の後に起動コマンドを再実行します。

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

付属のシナリオは移動、射撃、オフライン対戦の開始を確認します。`match.bots` を有効にすると動くボットとの試合を計測できます。実ユーザーのルームを操作する機能はありません。ステージ、武器、対戦モード、画質などはシナリオ JSON で指定します。固定ステップのイントロ、乱数シード、入力時系列、ウォームアップを揃え、実時間の入力区間、区間ごとの描画回数、描画倍率を証跡に残します。フレームが極端に遅い場合は各入力を最低2回の描画まで保持します。ボットありの実時間試合ではフレーム揺らぎ等で結果が変動します。`minDistance` は開始位置と終了位置の距離、`minInkSpent` は観測中の最大インク減少を検証します。チャージ武器などでは必要な撃ち方と閾値をシナリオごとに設定します。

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
