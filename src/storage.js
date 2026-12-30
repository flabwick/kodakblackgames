// localStorage adapter for the DeckNight game library. Pure validation and
// backup formats live in engines.js.

import { SCHEMA_VERSION, createStarterLibrary } from './engines.js';

export const STORAGE_KEY = 'decknight.library.v1';
export const RECOVERY_KEY = 'decknight.library.v1.recovery';

function defaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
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
  return { games, seeded: true, error: message };
}

export function loadLibrary(storage = defaultStorage(), nowIso = new Date().toISOString()) {
  if (!storage) {
    return {
      games: createStarterLibrary(),
      seeded: true,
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
      error: `Could not read saved games (${error && error.message ? error.message : 'storage blocked'}). Starter games loaded instead.`,
    };
  }

  if (raw === null || raw === undefined || raw === '') {
    const games = createStarterLibrary();
    const saved = saveLibrary(games, storage, nowIso);
    return { games, seeded: true, error: saved.ok ? null : saved.error };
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

  const games = rawGames.filter((game) => game && typeof game === 'object' && !Array.isArray(game));
  const skipped = rawGames.length - games.length;
  return {
    games,
    seeded: false,
    error: skipped > 0 ? `Skipped ${skipped} unreadable ${skipped === 1 ? 'entry' : 'entries'} in the saved library.` : null,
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
