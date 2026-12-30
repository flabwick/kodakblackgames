// localStorage adapter for the DeckNight game library. Pure validation and
// backup formats live in engines.js.

import { SCHEMA_VERSION, STARTER_PACK_VERSION, createStarterLibrary, missingStarterGames } from './engines.js';

export const STORAGE_KEY = 'decknight.library.v1';
export const RECOVERY_KEY = 'decknight.library.v1.recovery';
export const STARTER_VERSION_KEY = 'decknight.starters.version';

function defaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function readStarterVersion(storage) {
  try {
    const raw = storage.getItem(STARTER_VERSION_KEY);
    if (raw === null || raw === undefined || raw === '') return 1; // Libraries created before pack versioning are pack 1.
    const value = Number(raw);
    return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
  } catch {
    return 1;
  }
}

function writeStarterVersion(storage, version = STARTER_PACK_VERSION) {
  try {
    storage.setItem(STARTER_VERSION_KEY, String(version));
    return true;
  } catch {
    return false;
  }
}

function recoverCorrupt(storage, raw, message) {
  try {
    storage.setItem(RECOVERY_KEY, raw);
  } catch {
    // Best effort only; still restore starters so the app is usable.
  }
  const games = createStarterLibrary();
  saveLibrary(games, storage);
  writeStarterVersion(storage);
  return { games, seeded: true, addedStarters: 0, error: message };
}

export function loadLibrary(storage = defaultStorage(), nowIso = new Date().toISOString()) {
  if (!storage) {
    return {
      games: createStarterLibrary(),
      seeded: true,
      addedStarters: 0,
      error: 'Local storage is unavailable in this browser. Saved games will not persist.',
    };
  }

  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch (error) {
    return {
      games: createStarterLibrary(),
      seeded: true,
      addedStarters: 0,
      error: `Could not read saved games (${error && error.message ? error.message : 'storage blocked'}). Starter games loaded instead.`,
    };
  }

  if (raw === null || raw === undefined || raw === '') {
    const games = createStarterLibrary();
    const saved = saveLibrary(games, storage, nowIso);
    writeStarterVersion(storage);
    return { games, seeded: true, addedStarters: 0, error: saved.ok ? null : saved.error };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return recoverCorrupt(
      storage,
      raw,
      'Saved library was unreadable. A recovery copy was kept and the starter games were restored.',
    );
  }

  const rawGames = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.games)
      ? parsed.games
      : null;

  if (!rawGames) {
    return recoverCorrupt(
      storage,
      raw,
      'Saved library had an unexpected format. A recovery copy was kept and the starter games were restored.',
    );
  }

  let games = rawGames.filter((game) => game && typeof game === 'object' && !Array.isArray(game));
  const skipped = rawGames.length - games.length;
  let error = skipped > 0 ? `Skipped ${skipped} unreadable ${skipped === 1 ? 'entry' : 'entries'} in the saved library.` : null;

  // Existing libraries from an older starter pack get only the newly shipped
  // starter decks added once (matched by engine + name, so nothing is duplicated).
  const storedVersion = readStarterVersion(storage);
  let addedStarters = 0;
  if (storedVersion < STARTER_PACK_VERSION && games.length > 0) {
    const additions = missingStarterGames(games, {
      fromPack: storedVersion + 1,
      untilPack: STARTER_PACK_VERSION,
      idFactory: (index) => `starter-p${STARTER_PACK_VERSION}-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 8)}`,
    });
    if (additions.length > 0) {
      games = [...games, ...additions];
      addedStarters = additions.length;
      const saved = saveLibrary(games, storage, nowIso);
      if (!saved.ok) error = [error, saved.error].filter(Boolean).join(' ');
    }
  }
  if (storedVersion !== STARTER_PACK_VERSION) writeStarterVersion(storage, STARTER_PACK_VERSION);

  return {
    games,
    seeded: false,
    addedStarters,
    error,
  };
}

export function saveLibrary(games, storage = defaultStorage(), nowIso = new Date().toISOString()) {
  if (!storage) return { ok: false, error: 'Local storage is unavailable in this browser.' };
  const payload = {
    version: SCHEMA_VERSION,
    updatedAt: nowIso,
    games: Array.isArray(games) ? games : [],
  };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return { ok: true, error: null };
  } catch (error) {
    return {
      ok: false,
      error: `Could not save to browser storage (${error && error.message ? error.message : 'unknown error'}). Export a backup before closing this tab.`,
    };
  }
}
