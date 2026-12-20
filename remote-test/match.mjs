export function matchIdentity(game, G) {
  const match = game.match;
  const local = match?.local;
  const actors = match?.actors;
  return {
    mapId: game.mapDef?.id ?? null,
    weapon: local?.weaponId ?? null,
    mode: match?.mode ?? null,
    state: match?.state ?? null,
    attract: match?.attract ?? null,
    paused: match?.paused ?? null,
    alive: local?.alive ?? null,
    actors: actors?.length ?? 0,
    localOwned: !!local && local.isLocal === true && actors?.includes(local) === true &&
      G.match === match && G.local === local,
  };
}

function failure(message, game, G, config, cause) {
  const {mapId, weapon, mode} = config;
  return new Error(message + ' · expected ' + JSON.stringify({mapId, weapon, mode}) +
    ' · active ' + JSON.stringify(matchIdentity(game, G)) +
    (cause ? ' · ' + String(cause.message ?? cause).slice(0, 160) : ''), {cause});
}

export async function startScenarioMatch(game, G, config, signal) {
  const outgoing = game.match;
  const previousSkip = game._skipRender;
  let admitted = false;
  // Retire the outgoing title/battle clock while the new world and its shaders
  // are prepared. START's own async loading and fade still run.
  game.debug.freeze();
  try {
    // The menu API catches startup failures and can return an attract match.
    // Use the same core start path as the game's other browser verifiers.
    let started;
    try { started = await game.startMatch(config); }
    catch (error) { throw failure('Match start failed', game, G, config, error); }
    signal.throwIfAborted();
    const match = game.match;
    if (started === false || !match || match === outgoing || match.attract || G.mode !== 'match' || G.match !== match) {
      throw failure('Match did not start', game, G, config);
    }
    game._skipRender = true;
    for (let step = 0; step < 1800 && game.match === match && match.state === 'intro'; step++) {
      if (step % 30 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      if (game.match !== match || G.match !== match) break;
      game._frame(1 / 60);
    }
    const actual = matchIdentity(game, G);
    if (game.match !== match || !actual.localOwned || actual.state !== 'playing' || actual.paused || actual.alive !== true) {
      throw failure('Intro did not produce a playable local match', game, G, config);
    }
    if (actual.mapId !== config.mapId || actual.weapon !== config.weapon || actual.mode !== config.mode) {
      throw failure('Match selection differs', game, G, config);
    }
    if (!config.bots) game.debug.freezeBots();
    admitted = true;
    return {match: game.match, actual};
  } finally {
    game._skipRender = previousSkip;
    if (!admitted) game.debug.unfreeze();
  }
}
