#!/usr/bin/env bash
set -euo pipefail

help() {
  printf '%s\n' '起動: bash ~/inkwave-setup.sh' '接続設定を更新: bash ~/inkwave-setup.sh --configure'
}

case ${1:-} in
  ''|--configure) ;;
  --help) help; exit 0 ;;
  *) help >&2; exit 2 ;;
esac

if ! command -v pkg >/dev/null; then
  printf '%s\n' 'このスクリプトは Android の Termux で実行してください。' >&2
  exit 1
fi

umask 077
dir="$HOME/inkwave-qa"
config="$dir/connection.json"
agent="$dir/agent"
remote='https://raw.githubusercontent.com/rhgrive3/actions/codex/inkwave-remote-tests/remote-test'
mkdir -p "$agent"

packages=()
command -v curl >/dev/null || packages+=(curl)
command -v adb >/dev/null || packages+=(android-tools)
if ! node -e 'if (!globalThis.WebSocket || !AbortSignal.any) process.exit(1)' >/dev/null 2>&1; then
  packages+=(nodejs)
fi
if (("${#packages[@]}")); then pkg install -y "${packages[@]}"; fi

# Stage downloads and the new connection together. A failed download or paste
# must leave the previously saved connection available for a retry.
staging=$(mktemp -d "$dir/.setup.XXXXXX")
trap 'rm -rf -- "$staging"' EXIT
if [[ ! -f "$agent/android.mjs" || ! -f "$agent/protocol.mjs" || ${1:-} == --configure ]]; then
  for file in android.mjs protocol.mjs; do
    curl -fsSL --retry 2 -o "$staging/$file" "$remote/$file"
  done
  mv -- "$staging/android.mjs" "$staging/protocol.mjs" "$agent/"
fi

if [[ ! -f "$config" || ${1:-} == --configure ]]; then
  IFS= read -rs -p 'クラウドが表示した「接続設定」の1行を貼り付けて Enter: ' line
  printf '\n'
  printf '%s\n' "$line" > "$staging/connection.json"
  unset line
  node "$agent/android.mjs" --config "$staging/connection.json" --check
  mv -- "$staging/connection.json" "$config"
fi

connected_devices() {
  local listing
  listing=$(adb devices) || return
  awk '$2 == "device" { print $1 }' <<< "$listing"
}

devices=$(connected_devices)
if [[ -z "$devices" && -z ${ANDROID_SERIAL:-} ]]; then
  printf '%s\n' 'Android の設定 → 開発者向けオプション → ワイヤレスデバッグを開きます。'
  IFS= read -r -p '初回は「ペア設定コードによるデバイスのペア設定」の IP:ポート（ペア済みなら Enter）: ' address
  if [[ -n "$address" ]]; then adb pair "$address"; fi
  devices=$(connected_devices)
  if [[ -z "$devices" ]]; then
    IFS= read -r -p 'ワイヤレスデバッグのメイン画面にある「IP アドレスとポート」: ' address
    if [[ -z "$address" ]]; then
      printf '%s\n' '接続用の IP:ポートを確認して、もう一度起動してください。' >&2
      exit 1
    fi
    adb connect "$address"
    devices=$(connected_devices)
    if grep -Fxq -- "$address" <<< "$devices"; then export ANDROID_SERIAL="$address"; fi
  fi
fi
if [[ -z ${ANDROID_SERIAL:-} ]]; then
  if [[ -z "$devices" ]]; then
    printf '%s\n' 'ADB で接続できませんでした。ワイヤレスデバッグ画面の接続用ポートを確認してください。' >&2
    exit 1
  elif [[ "$devices" == *$'\n'* ]]; then
    printf '選べる接続先:\n%s\n' "$devices"
    IFS= read -r -p 'この Android の接続先を入力: ' ANDROID_SERIAL
  else
    ANDROID_SERIAL="$devices"
  fi
  export ANDROID_SERIAL
fi
if [[ -z "$ANDROID_SERIAL" || $(adb -s "$ANDROID_SERIAL" get-state 2>/dev/null) != device ]]; then
  printf '%s\n' '指定した Android と ADB で接続できません。ワイヤレスデバッグを確認してください。' >&2
  exit 1
fi

printf '%s\n' 'Android diagnostics connected と出たら、Chrome の QA タブに戻ってください。'
rmdir -- "$staging"
trap - EXIT
exec node "$agent/android.mjs" --config "$config"
