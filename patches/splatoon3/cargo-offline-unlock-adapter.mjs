// Unlock Cargo Terminal for normal offline play and bot matches.
// Keeps noBoss: true because Boss Battle is not authored for Cargo's rotated pier.
// Runs after adaptSource() so scorch-gorge-adapter.mjs anchors remain untouched.

export function adaptCargoOfflineUnlock(rel, code, replaceOnce) {
  if (rel === 'src/config.js') {
    return replaceOnce(
      code,
      "  { id: 'cargo', name: 'Cargo Terminal', blurb: 'A container terminal at shift change: a gantry crane straddles the pier between two moored box ships.', theme: 'day', times: { day: 'day', dusk: 'sunset' }, onlineOnly: true, noBots: true, noBoss: true },",
      "  { id: 'cargo', name: 'Cargo Terminal', blurb: 'A container terminal at shift change: a gantry crane straddles the pier between two moored box ships.', theme: 'day', times: { day: 'day', dusk: 'sunset' }, noBoss: true },",
      'cargo-offline-unlock-config'
    );
  }

  if (rel === 'src/i18n.js') {
    return replaceOnce(
      code,
      "    scorch: ['ユノハナ大渓谷', '高台と金網が交差する乾いた渓谷。奈落の谷底に注意。'],\n  },",
      "    scorch: ['ユノハナ大渓谷', '高台と金網が交差する乾いた渓谷。奈落の谷底に注意。'],\n" +
      "    cargo: ['カーゴターミナル', '2隻のコンテナ船にはさまれた埠頭。巨大なガントリークレーンとコンテナが並ぶ。'],\n  },",
      'cargo-offline-unlock-i18n'
    );
  }

  if (rel === 'src/ui/news.js') {
    return replaceOnce(
      code,
      "      [GLYPHS.map, 'Cargo Terminal', 'a brand-new stage, online only', 'stages/cargo-day-sm.webp'],",
      "      [GLYPHS.map, 'Cargo Terminal', 'a brand-new stage, offline & online', 'stages/cargo-day-sm.webp'],",
      'cargo-offline-unlock-news'
    );
  }

  return code;
}
