// Playroom online wrapper. Playroom is loaded dynamically from its official
// CDN only when an online action is requested, so local play never depends on
// it. Only documented Playroom APIs are used here:
//   insertCoin, isHost, getRoomCode, onPlayerJoin, onDisconnect,
//   getState, setState, myPlayer, PlayerState.getProfile/getState/setState/
//   onQuit/leaveRoom.
// State changes are observed by polling getState() because the vanilla UMD
// build does not export a global state-change subscription.

import { MAX_PLAYERS_PER_ROOM, PLAYROOM_GAME_ID, PLAYROOM_SDK_URL } from './config.js';

export const GLOBAL_STATE_KEY = 'decknight_session';
export const PLAYER_ACTION_KEY = 'decknight_action';
export const PLAYER_SECRET_KEY = 'decknight_card';

/**
 * Playroom's default lobby writes room links as #r=R<roomCode> and strips the
 * first character when joining. Accept the docs-style #r=<roomCode> form too by
 * adding the "R" prefix when it is not already there.
 */
export function normalizeRoomHashValue(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^R[A-Za-z0-9_-]{4,}$/.test(value)) return value;
  return `R${value}`;
}

export function roomCodeFromHashValue(raw) {
  const normalized = normalizeRoomHashValue(raw);
  return normalized ? normalized.slice(1).toUpperCase() : '';
}

/** Copyable room link: the current page URL without its old hash + #r=R<code>. */
export function buildRoomLink(baseUrl, roomCode) {
  const base = String(baseUrl || '').split('#')[0];
  const code = String(roomCode || '').trim().toUpperCase();
  return `${base}#r=R${encodeURIComponent(code)}`;
}

/** Extract an invited room code from a location hash, if present. */
export function parseInviteHash(hash) {
  const rawHash = String(hash || '').replace(/^#/, '');
  if (!rawHash) return null;
  const params = new URLSearchParams(rawHash);
  const r = params.get('r');
  if (!r) return null;
  const roomCode = roomCodeFromHashValue(r);
  if (!roomCode) return null;
  return { roomCode, rawParam: r };
}

/** Rewrite the URL hash to Playroom's lobby format while preserving other params. */
export function setRoomHash(roomCode) {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  const code = String(roomCode || '').trim().toUpperCase();
  if (!code) return;
  const current = String(window.location.hash || '').replace(/^#/, '');
  const params = new URLSearchParams(current);
  params.set('r', `R${code}`);
  const base = window.location.pathname + window.location.search;
  window.history.replaceState(null, '', `${base}#${params.toString()}`);
}

export function clearRoomHash() {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

let sdkPromise = null;

/** Dynamically load the official Playroom UMD bundle and resolve window.Playroom. */
export function loadPlayroom() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Playroom online mode requires a browser.'));
  }
  if (window.Playroom && typeof window.Playroom.insertCoin === 'function') {
    return Promise.resolve(window.Playroom);
  }
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
      sdkPromise = null;
      fn(value);
    };
    const onLoad = () => {
      if (window.Playroom && typeof window.Playroom.insertCoin === 'function') {
        finish(resolve, window.Playroom);
      } else {
        script.remove();
        finish(reject, new Error('Playroom loaded but did not initialise. Check your connection and try again.'));
      }
    };
    const onError = () => {
      script.remove();
      finish(reject, new Error('Could not load Playroom from the CDN. Check your connection and try again.'));
    };
    const timer = setTimeout(() => {
      script.remove();
      finish(reject, new Error('Timed out loading Playroom. Check your connection and try again.'));
    }, 20000);

    script.src = PLAYROOM_SDK_URL;
    script.async = true;
    script.dataset.decknightPlayroom = '1';
    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);
    document.head.appendChild(script);
  });

  return sdkPromise;
}

/** Build insertCoin options. An empty PLAYROOM_GAME_ID is omitted, never passed as "". */
export function buildInsertCoinOptions({ roomCode = '' } = {}) {
  const options = { maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM };
  const gameId = String(PLAYROOM_GAME_ID || '').trim();
  if (gameId) options.gameId = gameId;
  const code = String(roomCode || '').trim();
  if (code) options.roomCode = code;
  return options;
}

/**
 * Enter Playroom's default lobby (no skipLobby) and resolve once the host taps
 * Launch / the lobby closes. Room creation/joining, nicknames and QR codes are
 * handled by Playroom's lobby. The lobby reads a #r=... URL hash itself.
 */
export async function enterPlayroom({ roomCode = '' } = {}) {
  const Playroom = await loadPlayroom();
  await Playroom.insertCoin(buildInsertCoinOptions({ roomCode }));
  return createRoomHandle(Playroom);
}

function createRoomHandle(Playroom) {
  const my = Playroom.myPlayer();
  const myId = my && my.id ? my.id : null;
  const players = new Map();
  const playerListeners = new Set();
  const disconnectListeners = new Set();
  let disposed = false;

  function snapshotPlayers() {
    return Array.from(players.values()).map((player) => {
      let profile = {};
      try {
        profile = player.getProfile && player.getProfile() ? player.getProfile() : {};
      } catch {
        profile = {};
      }
      const name = String(profile.name || '').trim() || 'Player';
      return { id: player.id, name, color: profile.color || '', isMe: player.id === myId };
    });
  }

  function emitPlayers() {
    if (disposed) return;
    const list = snapshotPlayers();
    for (const listener of [...playerListeners]) {
      try {
        listener(list);
      } catch (error) {
        console.error('Player listener failed', error);
      }
    }
  }

  function addPlayer(player) {
    if (!player || !player.id || players.has(player.id)) return;
    players.set(player.id, player);
    if (typeof player.onQuit === 'function') {
      try {
        player.onQuit(() => {
          if (players.delete(player.id)) emitPlayers();
        });
      } catch {
        // onQuit is optional.
      }
    }
    emitPlayers();
  }

  const unsubscribeJoin = Playroom.onPlayerJoin((player) => addPlayer(player));
  if (my) addPlayer(my);

  Playroom.onDisconnect((event) => {
    if (disposed) return;
    const info = {
      code: event && event.code != null ? event.code : 0,
      reason: (event && event.reason) || 'Disconnected from the room.',
    };
    for (const listener of [...disconnectListeners]) {
      try {
        listener(info);
      } catch (error) {
        console.error('Disconnect listener failed', error);
      }
    }
  });

  return {
    getRoomCode() {
      try {
        return String(Playroom.getRoomCode() || '');
      } catch {
        return '';
      }
    },
    isHost() {
      return !!Playroom.isHost();
    },
    myId,
    getPlayers() {
      return snapshotPlayers();
    },
    onPlayersChanged(listener) {
      playerListeners.add(listener);
      return () => playerListeners.delete(listener);
    },
    onDisconnect(listener) {
      disconnectListeners.add(listener);
      return () => disconnectListeners.delete(listener);
    },
    getGlobal() {
      try {
        const value = Playroom.getState(GLOBAL_STATE_KEY);
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    },
    publishGlobal(envelope) {
      if (!Playroom.isHost()) throw new Error('Only the host can update shared game state.');
      Playroom.setState(GLOBAL_STATE_KEY, envelope, true);
    },
    getPlayerAction(playerId) {
      const player = players.get(playerId);
      if (!player) return null;
      try {
        const value = player.getState(PLAYER_ACTION_KEY);
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    },
    setPlayerSecret(playerId, secret) {
      const player = players.get(playerId) || (my && my.id === playerId ? my : null);
      if (!player) return;
      try {
        player.setState(PLAYER_SECRET_KEY, secret, true);
      } catch (error) {
        console.error('Could not update participant secret', error);
      }
    },
    sendMyAction(action) {
      if (!my) throw new Error('Not connected to a room.');
      my.setState(PLAYER_ACTION_KEY, action, true);
    },
    getMyAction() {
      try {
        const value = my ? my.getState(PLAYER_ACTION_KEY) : null;
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    },
    getMySecret() {
      try {
        const value = my ? my.getState(PLAYER_SECRET_KEY) : null;
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    },
    async leave() {
      if (disposed) return;
      disposed = true;
      playerListeners.clear();
      disconnectListeners.clear();
      try {
        if (typeof unsubscribeJoin === 'function') unsubscribeJoin();
      } catch {
        // Ignore cleanup errors.
      }
      try {
        if (my && typeof my.leaveRoom === 'function') await my.leaveRoom();
      } catch {
        // Even if Playroom's leave call fails, the page is reloaded afterwards.
      }
    },
  };
}
