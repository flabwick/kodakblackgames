import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINES,
  ENGINE_IDS,
  SCHEMA_VERSION,
  STARTERS,
  STARTER_PACK_VERSION,
  advanceTimers,
  buildImportTemplate,
  createBackup,
  createSession,
  createStarterLibrary,
  currentCard,
  drawNext,
  duplicateGame,
  getDefaultSettings,
  ingestGuestAction,
  makeDrawPool,
  mergeImportedGames,
  missingStarterGames,
  parseBackupImport,
  parseGameImport,
  publicView,
  reduce,
  replaceImportedGames,
  reshufflePool,
  stripCodeFences,
  syncParticipants,
  tabooTurnKey,
  validateBackup,
  validateCard,
  validateGame,
  validateSettings,
} from '../src/engines.js';

import {
  buildInsertCoinOptions,
  buildRoomLink,
  normalizeRoomHashValue,
  parseInviteHash,
  roomCodeFromHashValue,
} from '../src/online.js';

import { RECOVERY_KEY, STARTER_VERSION_KEY, STORAGE_KEY, loadLibrary, saveLibrary } from '../src/storage.js';

// Deterministic RNG for repeatable shuffles.
function seededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function sampleGame(engine, overrides = {}) {
  const starter = STARTERS.find((item) => item.engine === engine);
  const raw = {
    schemaVersion: SCHEMA_VERSION,
    id: `test-${engine.toLowerCase()}`,
    name: `Test ${engine}`,
    engine,
    description: 'Test game',
    settings: { ...starter.settings },
    cards: JSON.parse(JSON.stringify(starter.cards)),
    ...overrides,
  };
  const result = validateGame(raw);
  assert.equal(result.ok, true, `sample ${engine} should validate: ${result.errors.join('; ')}`);
  return result.game;
}

// ---------------------------------------------------------------------------
// Metadata, starters, templates
// ---------------------------------------------------------------------------

test('all five engines are registered with metadata', () => {
  assert.deepEqual(ENGINE_IDS.sort(), ['POLL', 'QUIZ', 'REVEAL', 'TABOO', 'TIMER_PROMPT']);
  for (const id of ENGINE_IDS) {
    const engine = ENGINES[id];
    assert.equal(engine.id, id);
    assert.ok(engine.name && engine.description);
    assert.ok(engine.settings.length >= 2);
    assert.ok(engine.cardFields.length >= 1);
    assert.ok(engine.settings.some((field) => field.key === 'instructions'));
  }
});

test('built-in starters cover every engine and are immediately playable', () => {
  assert.ok(STARTERS.length >= 5);
  const covered = new Set(STARTERS.map((starter) => starter.engine));
  for (const id of ENGINE_IDS) assert.ok(covered.has(id), `missing starter for ${id}`);
  const library = createStarterLibrary((index) => `starter-${index}`);
  assert.equal(library.length, STARTERS.length);
  assert.equal(new Set(library.map((game) => game.id)).size, library.length);
  for (const game of library) {
    const result = validateGame(game);
    assert.equal(result.ok, true, `${game.name}: ${result.errors.join('; ')}`);
    assert.ok(game.cards.length >= 8, `${game.name} should have plenty of starter cards`);
    assert.equal(game.schemaVersion, 1);
  }
});

test('starter pack 2 ships themed Taboo decks plus one new deck for every other engine', () => {
  assert.equal(STARTER_PACK_VERSION, 2);
  assert.equal(STARTERS.length, 14);
  const packOne = STARTERS.filter((starter) => (starter.pack ?? 1) === 1);
  const packTwo = STARTERS.filter((starter) => starter.pack === 2);
  assert.equal(packOne.length, 6);
  assert.equal(packTwo.length, 8);

  const library = createStarterLibrary((index) => `starter-${index}`);
  const byName = new Map(library.map((game) => [game.name, game]));
  const expectedTaboo = ['Office Taboo', 'Food & Drink Taboo', 'Movie & TV Taboo', 'Family Taboo'];
  for (const name of expectedTaboo) {
    const game = byName.get(name);
    assert.ok(game, `missing deck ${name}`);
    assert.equal(game.engine, 'TABOO');
    assert.ok(game.cards.length >= 20, `${name} should have at least 20 cards`);
    for (const card of game.cards) {
      assert.ok(card.target.length > 0);
      assert.ok(card.taboo.length >= 3, `${name}: ${card.target} should have several forbidden words`);
    }
  }
  assert.equal(library.filter((game) => game.engine === 'TABOO').length, 5);

  const counts = {};
  for (const game of library) counts[game.engine] = (counts[game.engine] || 0) + 1;
  for (const id of ENGINE_IDS) assert.ok(counts[id] >= 2, `${id} should have at least two starter decks`);
  assert.equal(byName.get('Movie Night Sprint').engine, 'TIMER_PROMPT');
  assert.equal(byName.get('Movie & Music Quiz').engine, 'QUIZ');
  assert.equal(byName.get('This or That').engine, 'POLL');
  assert.equal(byName.get('Icebreaker Questions').engine, 'REVEAL');
});

test('missingStarterGames adds only absent starters and never duplicates by engine + name', () => {
  const oldStarters = STARTERS.filter((starter) => (starter.pack ?? 1) === 1).map((starter, index) => ({
    schemaVersion: SCHEMA_VERSION,
    id: `old-${index}`,
    name: starter.name,
    engine: starter.engine,
    description: starter.description,
    settings: starter.settings,
    cards: starter.cards,
  }));
  const oldLibrary = oldStarters.map((game) => validateGame(game).game);
  const additions = missingStarterGames(oldLibrary, {
    fromPack: 2,
    idFactory: (index) => `new-${index}`,
  });
  assert.equal(additions.length, 8);
  assert.deepEqual(additions.map((game) => game.id), additions.map((_, index) => `new-${index}`));
  for (const game of additions) {
    assert.equal(validateGame(game).ok, true);
    assert.ok(!oldLibrary.some((old) => old.name === game.name && old.engine === game.engine));
  }

  // Running again against the combined library returns nothing.
  assert.deepEqual(missingStarterGames([...oldLibrary, ...additions], { fromPack: 2 }), []);

  // A user-created deck with the same engine + name blocks that starter from being re-added.
  const custom = validateGame({
    schemaVersion: 1,
    name: 'office taboo',
    engine: 'TABOO',
    description: 'my own version',
    settings: { ...getDefaultSettings('TABOO') },
    cards: [{ target: 'Desk', taboo: ['chair', 'work'] }],
  }).game;
  const rest = missingStarterGames([...oldLibrary, custom], { fromPack: 2 });
  assert.equal(rest.length, 7);
  assert.ok(!rest.some((game) => game.name === 'Office Taboo'));

  // Pack 1 missing helpers still work for "Add missing starters".
  assert.equal(missingStarterGames(oldLibrary).length, 8);
  assert.equal(missingStarterGames([...oldLibrary, ...additions]).length, 0);
  assert.equal(missingStarterGames([]).length, 14);
});

test('import templates are valid games with example cards for every engine', () => {
  for (const id of ENGINE_IDS) {
    const template = buildImportTemplate(id);
    const result = validateGame(template);
    assert.equal(result.ok, true, `${id}: ${result.errors.join('; ')}`);
    assert.ok(template.cards.length >= 1);
    assert.deepEqual(template.settings, getDefaultSettings(id));
  }
  assert.equal(buildImportTemplate('UNKNOWN'), null);
});

// ---------------------------------------------------------------------------
// Validation and imports
// ---------------------------------------------------------------------------

test('stripCodeFences handles plain JSON, ```json fences and prose around fences', () => {
  assert.equal(stripCodeFences('{"a":1}'), '{"a":1}');
  assert.equal(stripCodeFences('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(stripCodeFences('```\n{"a":1}\n```'), '{"a":1}');
  assert.equal(stripCodeFences('Here is your deck:\n```json\n{"a":1}\n```\nEnjoy!'), '{"a":1}');
  assert.equal(stripCodeFences('\uFEFF  ```JSON\n{"a":1}\n```\n'), '{"a":1}');
  assert.equal(stripCodeFences('   '), '');
});

test('valid quiz JSON wrapped in markdown fences imports cleanly', () => {
  const template = buildImportTemplate('QUIZ');
  const text = '```json\n' + JSON.stringify(template, null, 2) + '\n```';
  const result = parseGameImport(text);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(result.game.engine, 'QUIZ');
  assert.equal(result.game.cards.length, 2);
  assert.equal(result.game.cards[0].correctIndex, 1);
});

test('invalid imports report readable errors and never return a partial game', () => {
  const badJson = parseGameImport('{ not json');
  assert.equal(badJson.ok, false);
  assert.equal(badJson.game, null);
  assert.match(badJson.errors[0], /Could not parse JSON/);

  const missingName = validateGame({ engine: 'REVEAL', cards: [{ title: 'T', text: 'X' }] });
  assert.equal(missingName.ok, false);
  assert.ok(missingName.errors.some((error) => error.includes('"name" is required')));

  const unknownEngine = validateGame({ name: 'X', engine: 'BOGUS', cards: [] });
  assert.equal(unknownEngine.ok, false);
  assert.ok(unknownEngine.errors.some((error) => error.includes('Unknown engine')));

  const noCards = validateGame({ name: 'X', engine: 'REVEAL', cards: [] });
  assert.equal(noCards.ok, false);
  assert.ok(noCards.errors.some((error) => error.includes('at least one card')));

  const wrongVersion = validateGame({ schemaVersion: 2, name: 'X', engine: 'REVEAL', cards: [{ title: 'T', text: 'X' }] });
  assert.equal(wrongVersion.ok, false);
  assert.ok(wrongVersion.errors.some((error) => error.includes('Unsupported schemaVersion')));
});

test('one bad card invalidates the whole game (no partial import)', () => {
  const raw = {
    name: 'Half Bad',
    engine: 'TABOO',
    cards: [
      { target: 'Good', taboo: ['badword'] },
      { target: 'Missing forbidden list', taboo: [] },
    ],
  };
  const result = validateGame(raw);
  assert.equal(result.ok, false);
  assert.equal(result.game, null);
  assert.ok(result.errors.some((error) => error.includes('Card 2') && error.includes('at least 1 item')));
});

test('quiz validation enforces at least two unique options and a valid correctIndex', () => {
  const base = { question: 'Q?', options: ['A', 'B'], correctIndex: 0 };
  assert.equal(validateCard('QUIZ', base, 0).ok, true);
  assert.equal(validateCard('QUIZ', { ...base, options: ['Only one'], correctIndex: 0 }, 0).ok, false);
  assert.equal(validateCard('QUIZ', { ...base, options: ['A', 'a'], correctIndex: 0 }, 0).ok, false);
  assert.equal(validateCard('QUIZ', { ...base, options: ['A', 'B', ' '], correctIndex: 0 }, 1).ok, false);
  const outOfRange = validateCard('QUIZ', { ...base, correctIndex: 2 }, 3);
  assert.equal(outOfRange.ok, false);
  assert.ok(outOfRange.errors.some((error) => error.includes('Card 4') && error.includes('between 0 and 1')));
  assert.equal(validateCard('QUIZ', { ...base, correctIndex: 1.5 }, 0).ok, false);
  assert.equal(validateCard('QUIZ', { ...base, correctIndex: '1' }, 0).ok, false);
});

test('taboo validation requires target and at least one unique forbidden word', () => {
  assert.equal(validateCard('TABOO', { target: 'Sun', taboo: ['hot'] }, 0).ok, true);
  assert.equal(validateCard('TABOO', { target: '', taboo: ['hot'] }, 0).ok, false);
  assert.equal(validateCard('TABOO', { target: 'Sun', taboo: [] }, 0).ok, false);
  assert.equal(validateCard('TABOO', { target: 'Sun', taboo: ['hot', 'HOT'] }, 0).ok, false);
  assert.equal(validateCard('TABOO', { target: 'Sun', taboo: 'hot' }, 0).ok, false);
});

test('settings validation enforces ranges and types while filling defaults', () => {
  const defaults = validateSettings('TIMER_PROMPT', {});
  assert.equal(defaults.ok, true);
  assert.equal(defaults.settings.seconds, 30);
  assert.equal(defaults.settings.penaltyForFail, true);

  const coerced = validateSettings('TIMER_PROMPT', { seconds: '45', pointsPerPass: 2, penaltyForFail: false });
  assert.equal(coerced.ok, true);
  assert.equal(coerced.settings.seconds, 45);

  const badRange = validateSettings('TIMER_PROMPT', { seconds: 1 });
  assert.equal(badRange.ok, false);
  assert.ok(badRange.errors[0].includes('at least 3'));

  const badType = validateSettings('QUIZ', { seconds: 20, pointsCorrect: 'lots', instructions: 'ok' });
  assert.equal(badType.ok, false);
  assert.ok(badType.errors[0].includes('must be a number'));

  const badNumber = validateSettings('QUIZ', { pointsCorrect: 2.5 });
  assert.equal(badNumber.ok, false);

  const badBool = validateSettings('POLL', { showLiveResults: 'yes' });
  assert.equal(badBool.ok, false);

  const badSelect = validateSettings('REVEAL', { scoringMode: 'chaos' });
  assert.equal(badSelect.ok, false);
  assert.ok(badSelect.errors[0].includes('must be one of'));

  const goodSelect = validateSettings('REVEAL', { scoringMode: 'none', seconds: 0 });
  assert.equal(goodSelect.ok, true);
  assert.equal(goodSelect.settings.scoringMode, 'none');
});

test('full-library backup round-trips, validates, and merge/replace assign new IDs', () => {
  const library = createStarterLibrary((index) => `game-${index}`);
  const backup = createBackup(library, '2026-01-01T00:00:00.000Z');
  assert.equal(backup.kind, 'decknight-backup');
  assert.equal(backup.version, 1);
  assert.equal(backup.games.length, library.length);

  const parsed = parseBackupImport(JSON.stringify(backup));
  assert.equal(parsed.ok, true, parsed.errors.join('; '));
  assert.equal(parsed.backup.games.length, library.length);

  const fenced = parseBackupImport('```json\n' + JSON.stringify(backup) + '\n```');
  assert.equal(fenced.ok, true);

  const merged = mergeImportedGames(library.slice(0, 2), parsed.backup.games, (i) => `merged-${i}`);
  assert.equal(merged.length, 2 + parsed.backup.games.length);
  assert.deepEqual(merged.slice(0, 2).map((game) => game.id), ['game-0', 'game-1']);
  assert.deepEqual(merged.slice(2).map((game) => game.id), parsed.backup.games.map((_, i) => `merged-${i}`));
  assert.notEqual(merged[2].id, parsed.backup.games[0].id);

  const replaced = replaceImportedGames(parsed.backup.games, (i) => `replaced-${i}`);
  assert.equal(replaced.length, parsed.backup.games.length);
  assert.deepEqual(replaced.map((game) => game.id), parsed.backup.games.map((_, i) => `replaced-${i}`));

  // A backup with one invalid game is rejected entirely.
  const badBackup = createBackup([...library, { name: 'Bad', engine: 'QUIZ', cards: [{ question: 'Q?', options: ['A'], correctIndex: 0 }] }]);
  const badResult = validateBackup(badBackup);
  assert.equal(badResult.ok, false);
  assert.equal(badResult.backup, null);
  assert.ok(badResult.errors.some((error) => error.includes('Game ') && error.includes('at least 2 items')));

  assert.equal(validateBackup({ kind: 'other', games: library }).ok, false);
  assert.equal(validateBackup({ kind: 'decknight-backup', games: [] }).ok, false);
  assert.equal(validateBackup('nope').ok, false);
});

test('a full backup is rejected by the single-game importer with a helpful hint', () => {
  const backup = createBackup(createStarterLibrary());
  const result = parseGameImport(JSON.stringify(backup));
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /full-library backup/i);
});

test('duplicateGame makes an independent copy with a new ID and "(copy)" name', () => {
  const game = sampleGame('REVEAL');
  const copy = duplicateGame(game, 'copy-123');
  assert.equal(copy.id, 'copy-123');
  assert.equal(copy.name, `${game.name} (copy)`);
  copy.cards[0].title = 'Changed';
  assert.notEqual(game.cards[0].title, 'Changed');
  assert.notEqual(copy.id, game.id);
});

// ---------------------------------------------------------------------------
// Draw pool
// ---------------------------------------------------------------------------

test('drawNext exhausts every card before repeating and avoids immediate repeats on reshuffle', () => {
  const rng = seededRng(7);
  const total = 5;
  let pool = makeDrawPool(total, rng);
  let last = -1;
  const seen = [];
  for (let i = 0; i < total; i += 1) {
    const draw = drawNext(pool, total, rng, last);
    assert.equal(draw.reshuffled, false);
    assert.ok(!seen.includes(draw.index), 'card repeated before deck exhaustion');
    seen.push(draw.index);
    last = draw.index;
    pool = draw.pool;
  }
  assert.equal(pool.length, 0);
  assert.equal(seen.length, total);

  const afterExhaustion = drawNext(pool, total, rng, last);
  assert.equal(afterExhaustion.reshuffled, true);
  assert.notEqual(afterExhaustion.index, last, 'first card after reshuffle should not immediately repeat');
  assert.equal(afterExhaustion.pool.length, total - 1);

  const single = drawNext([], 1, rng, 0);
  assert.equal(single.index, 0);
  assert.equal(single.reshuffled, true);
  assert.equal(drawNext([], 0, rng, -1).index, null);
});

test('reshufflePool excludes the current card and keeps every other card once', () => {
  const rng = seededRng(3);
  const pool = reshufflePool(4, rng, 2);
  assert.equal(pool.length, 3);
  assert.ok(!pool.includes(2));
  assert.deepEqual([...pool].sort(), [0, 1, 3]);
  assert.deepEqual([...reshufflePool(1, rng, 0)].sort(), [0]);
});

// ---------------------------------------------------------------------------
// TIMER_PROMPT
// ---------------------------------------------------------------------------

test('TIMER_PROMPT starts a timer with an absolute endsAt and transitions to timeUp', () => {
  const game = sampleGame('TIMER_PROMPT', { settings: { seconds: 10, pointsPerPass: 2, penaltyForFail: true, instructions: 'Go' } });
  let state = createSession(game, { players: ['Ana', 'Ben'], rng: seededRng(1), now: 1000 });
  assert.equal(state.phase, 'ready');
  assert.equal(state.endsAt, null);
  assert.equal(state.players.length, 2);

  state = reduce(state, game, 'start', { now: 5000 });
  assert.equal(state.phase, 'running');
  assert.equal(state.endsAt, 15000);

  // Before the deadline nothing changes.
  let tick = advanceTimers(state, game, 14999);
  assert.equal(tick.changed, false);
  // Exactly at endsAt the phase flips to timeUp.
  tick = advanceTimers(state, game, 15000);
  assert.equal(tick.changed, true);
  assert.equal(tick.state.phase, 'timeUp');
  assert.equal(tick.state.endsAt, null);
  assert.equal(advanceTimers(tick.state, game, 20000).changed, false);
});

test('TIMER_PROMPT pass/fail scoring, rotation, next, and undo', () => {
  const game = sampleGame('TIMER_PROMPT', {
    settings: { seconds: 20, pointsPerPass: 3, penaltyForFail: true, instructions: 'Go' },
    cards: [{ prompt: 'A' }, { prompt: 'B' }, { prompt: 'C' }],
  });
  const rng = seededRng(5);
  let state = createSession(game, { players: ['Ana', 'Ben'], rng, now: 0 });
  const firstCard = state.currentCardIndex;

  // Pass: +3 to Ana, moves to Ben and to a different card.
  state = reduce(state, game, 'pass', { now: 1000, rng });
  assert.equal(state.players[0].score, 3);
  assert.equal(state.players[1].score, 0);
  assert.equal(state.currentPlayerIndex, 1);
  assert.notEqual(state.currentCardIndex, firstCard);
  assert.equal(state.phase, 'ready');
  assert.equal(state.endsAt, null);
  const afterPassCard = state.currentCardIndex;

  // Fail: -3 to Ben, moves back to Ana and draws another card.
  state = reduce(state, game, 'fail', { now: 2000, rng });
  assert.equal(state.players[1].score, -3);
  assert.equal(state.currentPlayerIndex, 0);
  assert.notEqual(state.currentCardIndex, afterPassCard);
  assert.equal(state.history.length, 2);

  // Undo the fail: Ben back to 0, Ben is current again, and the pass card is restored.
  state = reduce(state, game, 'undo', { rng });
  assert.equal(state.players[1].score, 0);
  assert.equal(state.currentPlayerIndex, 1);
  assert.equal(state.currentCardIndex, afterPassCard);
  assert.equal(state.history.length, 1);

  // Undo the pass: Ana back to 0 and original card restored.
  state = reduce(state, game, 'undo', { rng });
  assert.equal(state.players[0].score, 0);
  assert.equal(state.currentPlayerIndex, 0);
  assert.equal(state.currentCardIndex, firstCard);
  assert.equal(state.history.length, 0);
  // Undo with empty history is a no-op.
  assert.deepEqual(reduce(state, game, 'undo', { rng }), state);

  // Next draws a new card without scoring or changing player.
  const cardBeforeNext = state.currentCardIndex;
  state = reduce(state, game, 'next', { rng });
  assert.equal(state.players[0].score, 0);
  assert.equal(state.currentPlayerIndex, 0);
  assert.notEqual(state.currentCardIndex, cardBeforeNext);
});

test('TIMER_PROMPT fail with penalty disabled and zero points keeps scores unchanged', () => {
  const game = sampleGame('TIMER_PROMPT', {
    settings: { seconds: 20, pointsPerPass: 0, penaltyForFail: false, instructions: 'Go' },
    cards: [{ prompt: 'A' }, { prompt: 'B' }],
  });
  const rng = seededRng(2);
  let state = createSession(game, { players: ['Ana', 'Ben'], rng, now: 0 });
  state = reduce(state, game, 'fail', { now: 0, rng });
  assert.equal(state.players[0].score, 0);
  state = reduce(state, game, 'pass', { now: 0, rng });
  assert.equal(state.players[1].score, 0);
});

test('TIMER_PROMPT uses every selected card before repeating', () => {
  const game = sampleGame('TIMER_PROMPT', {
    settings: { seconds: 20, pointsPerPass: 1, penaltyForFail: false, instructions: 'Go' },
    cards: [{ prompt: 'A' }, { prompt: 'B' }, { prompt: 'C' }, { prompt: 'D' }],
  });
  const rng = seededRng(11);
  let state = createSession(game, { players: ['Ana', 'Ben'], rng, now: 0 });
  const seen = [state.currentCardIndex];
  for (let i = 0; i < 3; i += 1) {
    state = reduce(state, game, 'pass', { now: 0, rng });
    seen.push(state.currentCardIndex);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
  const beforeCycle = state.cycle;
  state = reduce(state, game, 'pass', { now: 0, rng });
  assert.equal(state.cycle, beforeCycle + 1);
  assert.notEqual(state.currentCardIndex, seen[seen.length - 1], 'should not repeat immediately after reshuffle');
  assert.equal(state.drawPool.length, 3);

  // Manual reshuffle resets the pool without repeating the current card.
  const remaining = state.drawPool.length;
  const reshuffled = reduce(state, game, 'reshuffle', { rng });
  assert.equal(reshuffled.drawPool.length, remaining);
  assert.ok(!reshuffled.drawPool.includes(state.currentCardIndex));
});

test('TIMER_PROMPT public view contains the prompt and scores but no deck', () => {
  const game = sampleGame('TIMER_PROMPT');
  const state = createSession(game, { players: ['Ana', 'Ben'], rng: seededRng(4), now: 0 });
  const view = publicView(game, state);
  assert.equal(view.engine, 'TIMER_PROMPT');
  assert.equal(view.prompt, game.cards[state.currentCardIndex].prompt);
  assert.deepEqual(view.players.map((p) => p.name), ['Ana', 'Ben']);
  assert.equal(JSON.stringify(view).includes(JSON.stringify(game.cards)), false);
  assert.equal('cards' in view, false);
  assert.equal('drawPool' in view, false);
});

// ---------------------------------------------------------------------------
// TABOO
// ---------------------------------------------------------------------------

test('TABOO local turn: correct/skip scoring, timer continuity, endTurn and team rotation', () => {
  const game = sampleGame('TABOO', {
    settings: { seconds: 60, pointsCorrect: 2, pointsPenaltySkip: 1, instructions: 'Go' },
    cards: [
      { target: 'One', taboo: ['a'] },
      { target: 'Two', taboo: ['b'] },
      { target: 'Three', taboo: ['c'] },
    ],
  });
  const rng = seededRng(9);
  let state = createSession(game, { rng, now: 1000 });
  assert.equal(state.phase, 'ready');
  assert.equal(state.activeTeamIndex, 0);
  assert.equal(state.turnActive, false);

  // Correct/skip/endTurn before the turn starts are no-ops.
  assert.deepEqual(reduce(state, game, 'correct', { now: 0, rng }), state);
  assert.deepEqual(reduce(state, game, 'skip', { now: 0, rng }), state);
  assert.deepEqual(reduce(state, game, 'endTurn', { now: 0, rng }), state);

  state = reduce(state, game, 'startTurn', { now: 1000, rng });
  assert.equal(state.turnActive, true);
  assert.equal(state.phase, 'turn');
  assert.equal(state.endsAt, 61000);
  const firstCard = state.currentCardIndex;

  state = reduce(state, game, 'correct', { now: 2000, rng });
  assert.equal(state.teams[0].score, 2);
  assert.equal(state.turnStats.correct, 1);
  assert.notEqual(state.currentCardIndex, firstCard);
  assert.equal(state.endsAt, 61000, 'timer keeps running between cards');

  state = reduce(state, game, 'skip', { now: 3000, rng });
  assert.equal(state.teams[0].score, 1);
  assert.equal(state.turnStats.skipped, 1);
  assert.equal(state.endsAt, 61000);

  const beforeNext = state.currentCardIndex;
  state = reduce(state, game, 'nextCard', { now: 3500, rng });
  assert.notEqual(state.currentCardIndex, beforeNext);
  assert.equal(state.teams[0].score, 1, 'Next card does not score');
  assert.equal(state.turnActive, true);

  // End turn: switches to Team B and clears clue giver/card.
  state = reduce(state, game, 'endTurn', { now: 4000, rng });
  assert.equal(state.phase, 'turnOver');
  assert.equal(state.turnActive, false);
  assert.equal(state.endsAt, null);
  assert.equal(state.clueGiverId, null);
  assert.equal(state.currentCardIndex, null);
  assert.equal(state.activeTeamIndex, 1);

  state = reduce(state, game, 'startTurn', { now: 5000, rng });
  assert.equal(state.activeTeamIndex, 1);
  assert.equal(state.endsAt, 65000);
  assert.notEqual(state.currentCardIndex, null);
  state = reduce(state, game, 'correct', { now: 6000, rng });
  assert.equal(state.teams[1].score, 2, 'Team B now scores');
  assert.equal(state.teams[0].score, 1);
});

test('TABOO timeout ends the turn, switches teams, and clears card/clue giver', () => {
  const game = sampleGame('TABOO');
  const rng = seededRng(8);
  let state = createSession(game, { rng, now: 0 });
  state = reduce(state, game, 'startTurn', { now: 1000, rng, participants: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }] });
  assert.equal(state.clueGiverId, 'u1');
  assert.equal(state.turnNumber, 1);
  assert.equal(state.endsAt, 61000);

  const early = advanceTimers(state, game, 60999);
  assert.equal(early.changed, false);
  const tick = advanceTimers(state, game, 61000);
  assert.equal(tick.changed, true);
  assert.equal(tick.state.phase, 'turnOver');
  assert.equal(tick.state.turnActive, false);
  assert.equal(tick.state.endsAt, null);
  assert.equal(tick.state.clueGiverId, null);
  assert.equal(tick.state.currentCardIndex, null);
  assert.equal(tick.state.activeTeamIndex, 1);
  assert.equal(advanceTimers(tick.state, game, 99999).changed, false);
});

test('TABOO startTurn rotates clue giver through participants and reshuffles on exhaustion', () => {
  const game = sampleGame('TABOO', {
    cards: [
      { target: 'One', taboo: ['a'] },
      { target: 'Two', taboo: ['b'] },
    ],
  });
  const rng = seededRng(21);
  const participants = [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }, { id: 'u3', name: 'Cy' }];
  let state = createSession(game, { rng, now: 0 });
  const seen = [state.currentCardIndex];

  state = reduce(state, game, 'startTurn', { now: 0, rng, participants });
  assert.equal(state.clueGiverId, 'u1');
  state = reduce(state, game, 'correct', { now: 0, rng });
  seen.push(state.currentCardIndex);
  state = reduce(state, game, 'correct', { now: 0, rng });
  seen.push(state.currentCardIndex);
  // Both cards are used once before any repeat; the third draw comes from a fresh cycle.
  assert.deepEqual([...seen.slice(0, 2)].sort(), [0, 1]);
  assert.equal(state.cycle, 2, 'drawing past an exhausted deck reshuffles');
  assert.notEqual(seen[2], seen[1], 'reshuffle should not immediately repeat the previous card');
  state = reduce(state, game, 'endTurn', { now: 0, rng });
  state = reduce(state, game, 'startTurn', { now: 0, rng, participants });
  assert.equal(state.clueGiverId, 'u2');
  assert.equal(state.turnNumber, 2);
  state = reduce(state, game, 'endTurn', { now: 0, rng });
  state = reduce(state, game, 'startTurn', { now: 0, rng, participants });
  assert.equal(state.clueGiverId, 'u3');
  assert.equal(state.turnNumber, 3);

  // Manual reshuffle changes the pool and keeps the current card.
  const current = state.currentCardIndex;
  const reshuffled = reduce(state, game, 'reshuffle', { now: 0, rng });
  assert.ok(!reshuffled.drawPool.includes(current));
  assert.equal(reshuffled.currentCardIndex, current);
});

test('TABOO public view never exposes targets, forbidden words or the deck', () => {
  const game = sampleGame('TABOO', {
    cards: [
      { target: 'ElephantSecret', taboo: ['trunksecret', 'bigsecret'] },
      { target: 'GiraffeSecret', taboo: ['necksecret', 'tallsecret'] },
    ],
  });
  const rng = seededRng(2);
  let state = createSession(game, { rng, now: 0 });
  state = reduce(state, game, 'startTurn', { now: 0, rng, participants: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }] });
  state = reduce(state, game, 'correct', { now: 0, rng });
  const viewJson = JSON.stringify(publicView(game, state));
  for (const secret of ['ElephantSecret', 'trunksecret', 'bigsecret', 'GiraffeSecret', 'necksecret', 'tallsecret']) {
    assert.equal(viewJson.includes(secret), false, `public view leaked ${secret}`);
  }
  assert.equal(viewJson.includes('"cards"'), false);
  assert.equal(viewJson.includes('drawPool'), false);
  const view = publicView(game, state);
  assert.equal(view.clueGiverId, 'u1');
  assert.equal(view.activeTeamIndex, 0);
  assert.equal(view.turnActive, true);
  assert.equal(tabooTurnKey(state), `${state.turnNumber}:${state.currentCardIndex}`);

  // Full card stays available to the host via currentCard().
  assert.equal(currentCard(game, state).target, game.cards[state.currentCardIndex].target);
});

// ---------------------------------------------------------------------------
// QUIZ
// ---------------------------------------------------------------------------

test('QUIZ timer expiry reveals the answer and scores submitted correct answers once', () => {
  const game = sampleGame('QUIZ', {
    settings: { seconds: 15, pointsCorrect: 5, instructions: 'Go' },
    cards: [
      { question: 'Q1?', options: ['A', 'B', 'C'], correctIndex: 1 },
      { question: 'Q2?', options: ['X', 'Y'], correctIndex: 0 },
    ],
  });
  const rng = seededRng(13);
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }], rng, now: 1000 });
  assert.equal(state.phase, 'question');
  assert.equal(state.endsAt, 16000);
  const key = publicView(game, state).questionKey;
  assert.equal(publicView(game, state).correctIndex, null, 'correct answer hidden while question is open');

  let res = ingestGuestAction(state, game, { id: 'u2', name: 'Ben' }, { actionId: 'a1', type: 'ANSWER', questionKey: key, optionIndex: 1 }, 2000);
  assert.equal(res.accepted, true);
  state = res.state;
  assert.equal(state.players[1].score, 0, 'not scored until reveal');

  // Same actionId again: duplicate, not scored twice.
  const dup = ingestGuestAction(state, game, { id: 'u2', name: 'Ben' }, { actionId: 'a1', type: 'ANSWER', questionKey: key, optionIndex: 0 }, 2100);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.changed, false);
  assert.equal(dup.state, state);

  // Same player, new actionId, same question: rejected.
  const second = ingestGuestAction(state, game, { id: 'u2', name: 'Ben' }, { actionId: 'a2', type: 'ANSWER', questionKey: key, optionIndex: 0 }, 2200);
  assert.equal(second.accepted, false);
  assert.equal(second.changed, false);
  assert.equal(second.state.answers.u2.optionIndex, 1);

  // Wrong answer from Ana.
  res = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'a3', type: 'ANSWER', questionKey: key, optionIndex: 0 }, 2300);
  assert.equal(res.accepted, true);
  state = res.state;

  // Before deadline nothing changes.
  assert.equal(advanceTimers(state, game, 15999).changed, false);
  const tick = advanceTimers(state, game, 16000);
  assert.equal(tick.changed, true);
  state = tick.state;
  assert.equal(state.phase, 'reveal');
  assert.equal(state.endsAt, null);
  assert.equal(state.players.find((p) => p.id === 'u2').score, 5);
  assert.equal(state.players.find((p) => p.id === 'u1').score, 0);

  // Revealing again or calling advanceTimers again never double-scores.
  state = reduce(state, game, 'reveal', { now: 17000 });
  assert.equal(state.players.find((p) => p.id === 'u2').score, 5);
  assert.equal(advanceTimers(state, game, 99999).changed, false);

  const view = publicView(game, state);
  assert.equal(view.phase, 'reveal');
  assert.equal(view.correctIndex, 1);
  assert.deepEqual(view.answers, [
    { playerId: 'u2', optionIndex: 1, correct: true },
    { playerId: 'u1', optionIndex: 0, correct: false },
  ]);
  assert.equal(JSON.stringify(view).includes('actionId'), false);

  // Next question resets answers and restarts the timer.
  state = reduce(state, game, 'next', { now: 20000, rng });
  assert.equal(state.phase, 'question');
  assert.equal(state.questionNumber, 2);
  assert.deepEqual(state.answers, {});
  assert.equal(state.scored, false);
  assert.equal(state.endsAt, 35000);
  const view2 = publicView(game, state);
  assert.equal(view2.correctIndex, null);
  assert.equal(view2.question, 'Q2?');
});

test('QUIZ rejects bad guest actions and stale/mismatched answers', () => {
  const game = sampleGame('QUIZ', {
    settings: { seconds: 0, pointsCorrect: 1, instructions: 'Go' },
    cards: [{ question: 'Q?', options: ['A', 'B'], correctIndex: 0 }],
  });
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }], rng: seededRng(1), now: 0 });
  assert.equal(state.endsAt, null, 'seconds=0 means no timer');
  const key = publicView(game, state).questionKey;

  const invalid = [
    { actionId: 'x1', type: 'ANSWER', questionKey: key, optionIndex: 5 },
    { actionId: 'x2', type: 'ANSWER', questionKey: key, optionIndex: -1 },
    { actionId: 'x3', type: 'ANSWER', questionKey: key, optionIndex: '1' },
    { actionId: 'x4', type: 'ANSWER', questionKey: 'stale-key', optionIndex: 0 },
    { actionId: 'x5', type: 'VOTE', questionKey: key, optionIndex: 0 },
    { actionId: 'x6', type: 'ANSWER', questionKey: key, optionIndex: 1.5 },
  ];
  for (const action of invalid) {
    const result = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, action, 0);
    assert.equal(result.accepted, false, `expected rejection for ${JSON.stringify(action)}`);
    assert.equal(result.changed, false);
    assert.equal(result.duplicate, false);
    state = result.state;
    // The rejected actionId is remembered and not re-evaluated.
    const again = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, action, 0);
    assert.equal(again.duplicate, true);
  }

  const missingId = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { type: 'ANSWER', questionKey: key, optionIndex: 0 }, 0);
  assert.equal(missingId.accepted, false);
  assert.match(missingId.reason, /actionId/);

  // Closed question rejects new answers.
  state = reduce(state, game, 'reveal', { now: 0 });
  const closed = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'late', type: 'ANSWER', questionKey: key, optionIndex: 0 }, 0);
  assert.equal(closed.accepted, false);
  assert.match(closed.reason, /closed/i);
});

test('QUIZ local scorekeeper adjustments clamp at zero and session next reshuffles at exhaustion', () => {
  const game = sampleGame('QUIZ', {
    settings: { seconds: 0, pointsCorrect: 1, instructions: 'Go' },
    cards: [
      { question: 'Q1', options: ['A', 'B'], correctIndex: 0 },
      { question: 'Q2', options: ['A', 'B'], correctIndex: 1 },
    ],
  });
  const rng = seededRng(17);
  let state = createSession(game, { players: ['Ana', 'Ben'], rng, now: 0 });
  state = reduce(state, game, { type: 'adjustScore', playerId: 'p1', delta: 1 }, { now: 0 });
  assert.equal(state.players[0].score, 1);
  state = reduce(state, game, { type: 'adjustScore', playerId: 'p1', delta: -1 }, { now: 0 });
  assert.equal(state.players[0].score, 0);
  state = reduce(state, game, { type: 'adjustScore', playerId: 'p1', delta: -1 }, { now: 0 });
  assert.equal(state.players[0].score, 0, 'scores never go negative');

  const first = state.currentCardIndex;
  state = reduce(state, game, 'next', { now: 0, rng });
  assert.notEqual(state.currentCardIndex, first);
  state = reduce(state, game, 'next', { now: 0, rng });
  assert.equal(state.cycle, 2);
  assert.equal(state.questionNumber, 3);
});

test('QUIZ syncParticipants adds late joiners once and preserves scores', () => {
  const game = sampleGame('QUIZ', {
    settings: { seconds: 0, pointsCorrect: 2, instructions: 'Go' },
    cards: [{ question: 'Q?', options: ['A', 'B'], correctIndex: 0 }],
  });
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }], rng: seededRng(2), now: 0 });
  state.players[0].score = 4;
  const first = syncParticipants(state, game, [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }]);
  assert.equal(first.changed, true);
  state = first.state;
  assert.deepEqual(state.players.map((p) => [p.id, p.name, p.score]), [['u1', 'Ana', 4], ['u2', 'Ben', 0]]);
  const again = syncParticipants(state, game, [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }]);
  assert.equal(again.changed, false);
  assert.equal(again.state, state);
  assert.equal(syncParticipants(state, game, []).changed, false);
});

// ---------------------------------------------------------------------------
// POLL
// ---------------------------------------------------------------------------

test('POLL voting, reveal, close, next and duplicate protection', () => {
  const game = sampleGame('POLL', {
    settings: { showLiveResults: false, pointsPerVote: 0, instructions: 'Vote' },
    cards: [
      { question: 'Best?', options: ['A', 'B', 'C'] },
      { question: 'Next?', options: ['X', 'Y'] },
    ],
  });
  const rng = seededRng(31);
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }], rng, now: 0 });
  const key = publicView(game, state).pollKey;
  assert.equal(publicView(game, state).tallies, null, 'hidden until reveal when showLiveResults=false');

  let res = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'v1', type: 'VOTE', pollKey: key, optionIndex: 1 }, 100);
  assert.equal(res.accepted, true);
  state = res.state;
  assert.equal(state.players[0].score, 0, 'no points when pointsPerVote is 0');
  assert.equal(publicView(game, state).totalVotes, 1);
  assert.deepEqual(publicView(game, state).votedPlayerIds, ['u1']);
  assert.equal(publicView(game, state).tallies, null);

  const dup = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'v1', type: 'VOTE', pollKey: key, optionIndex: 2 }, 110);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.state, state);

  const secondVote = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'v2', type: 'VOTE', pollKey: key, optionIndex: 2 }, 120);
  assert.equal(secondVote.accepted, false);
  assert.equal(secondVote.state.votes.u1, 1);

  res = ingestGuestAction(state, game, { id: 'u2', name: 'Ben' }, { actionId: 'v3', type: 'VOTE', pollKey: key, optionIndex: 1 }, 130);
  assert.equal(res.accepted, true);
  state = res.state;

  const stale = ingestGuestAction(state, game, { id: 'u3', name: 'Cy' }, { actionId: 'v4', type: 'VOTE', pollKey: 'old', optionIndex: 0 }, 140);
  assert.equal(stale.accepted, false);
  const badOption = ingestGuestAction(state, game, { id: 'u3', name: 'Cy' }, { actionId: 'v5', type: 'VOTE', pollKey: key, optionIndex: 9 }, 150);
  assert.equal(badOption.accepted, false);

  // Host reveal shows tallies without closing voting.
  state = reduce(state, game, 'reveal', { now: 0 });
  assert.equal(state.resultsRevealed, true);
  assert.equal(state.phase, 'open');
  let view = publicView(game, state);
  assert.deepEqual(view.tallies, [0, 2, 0]);
  assert.equal(view.totalVotes, 2);

  // Late voter can still vote while open.
  res = ingestGuestAction(state, game, { id: 'u3', name: 'Cy' }, { actionId: 'v6', type: 'VOTE', pollKey: key, optionIndex: 0 }, 200);
  assert.equal(res.accepted, true);
  state = res.state;
  assert.deepEqual(publicView(game, state).tallies, [1, 2, 0]);

  // Close closes voting and forces results visible.
  state = reduce(state, game, 'close', { now: 0 });
  assert.equal(state.phase, 'closed');
  assert.equal(state.resultsRevealed, true);
  const closedVote = ingestGuestAction(state, game, { id: 'u4', name: 'Dee' }, { actionId: 'v7', type: 'VOTE', pollKey: key, optionIndex: 0 }, 300);
  assert.equal(closedVote.accepted, false);
  assert.match(closedVote.reason, /closed/i);

  // Next poll resets votes and hides results again.
  state = reduce(state, game, 'next', { now: 0, rng });
  assert.equal(state.phase, 'open');
  assert.equal(state.questionNumber, 2);
  assert.deepEqual(state.votes, {});
  assert.equal(state.resultsRevealed, false);
  view = publicView(game, state);
  assert.equal(view.question, 'Next?');
  assert.equal(view.tallies, null);
  assert.equal(view.totalVotes, 0);
  const staleOldPoll = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'v8', type: 'VOTE', pollKey: key, optionIndex: 0 }, 400);
  assert.equal(staleOldPoll.accepted, false, 'votes for the previous poll are rejected');
});

test('POLL live results and optional points-per-vote scoring', () => {
  const game = sampleGame('POLL', {
    settings: { showLiveResults: true, pointsPerVote: 3, instructions: 'Vote' },
    cards: [{ question: 'Best?', options: ['A', 'B'] }],
  });
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }], rng: seededRng(3), now: 0 });
  const key = publicView(game, state).pollKey;
  assert.deepEqual(publicView(game, state).tallies, [0, 0], 'live results visible immediately');

  let res = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'p1', type: 'VOTE', pollKey: key, optionIndex: 0 }, 0);
  assert.equal(res.accepted, true);
  state = res.state;
  assert.equal(state.players[0].score, 3, 'points awarded once when vote is accepted');
  assert.deepEqual(publicView(game, state).tallies, [1, 0]);

  // Replaying the same actionId must not award points again.
  const replay = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'p1', type: 'VOTE', pollKey: key, optionIndex: 0 }, 0);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.state.players[0].score, 3);

  // A late-joining voter not yet in players is added and scored.
  const late = ingestGuestAction(state, game, { id: 'u2', name: 'Ben' }, { actionId: 'p2', type: 'VOTE', pollKey: key, optionIndex: 1 }, 0);
  assert.equal(late.accepted, true);
  state = late.state;
  assert.equal(state.players.find((p) => p.id === 'u2').score, 3);
  assert.deepEqual(publicView(game, state).tallies, [1, 1]);
});

test('POLL public view hides next question deck and internal action IDs', () => {
  const game = sampleGame('POLL');
  let state = createSession(game, { players: [{ id: 'u1', name: 'Ana' }], rng: seededRng(6), now: 0 });
  const key = publicView(game, state).pollKey;
  state = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'secret-action', type: 'VOTE', pollKey: key, optionIndex: 0 }, 0).state;
  const json = JSON.stringify(publicView(game, state));
  assert.equal(json.includes('secret-action'), false);
  assert.equal(json.includes('"votes"'), false);
  assert.equal(json.includes('drawPool'), false);
  assert.equal(json.includes('"cards"'), false);
  assert.equal(publicView(game, state).options.length, game.cards[state.currentCardIndex].options.length);
});

// ---------------------------------------------------------------------------
// REVEAL
// ---------------------------------------------------------------------------

test('REVEAL hides, reveals with optional timer, times up, hides again and advances', () => {
  const game = sampleGame('REVEAL', {
    settings: { seconds: 30, scoringMode: 'manual', instructions: 'Reveal' },
    cards: [
      { title: 'First title', text: 'First text', notes: 'First secret notes' },
      { title: 'Second title', text: 'Second text', notes: 'Second secret notes' },
    ],
  });
  const rng = seededRng(23);
  let state = createSession(game, { players: ['Ana', 'Ben'], rng, now: 1000 });
  assert.equal(state.phase, 'hidden');
  assert.equal(state.endsAt, null);
  let view = publicView(game, state);
  assert.equal(view.title, null);
  assert.equal(view.text, null);
  assert.equal(JSON.stringify(view).includes('First secret notes'), false);
  assert.equal('notes' in view, false);

  state = reduce(state, game, 'reveal', { now: 2000 });
  assert.equal(state.phase, 'revealed');
  assert.equal(state.endsAt, 32000);
  view = publicView(game, state);
  assert.equal(view.title, 'First title');
  assert.equal(view.text, 'First text');
  assert.equal(JSON.stringify(view).includes('First secret notes'), false, 'host notes are never public');
  assert.equal(currentCard(game, state).notes, 'First secret notes');

  // Hide again stops the timer.
  const hidden = reduce(state, game, 'hide', { now: 3000 });
  assert.equal(hidden.phase, 'hidden');
  assert.equal(hidden.endsAt, null);
  assert.equal(publicView(game, hidden).title, null);

  // Re-reveal and let the timer expire.
  state = reduce(hidden, game, 'reveal', { now: 4000 });
  assert.equal(state.endsAt, 34000);
  assert.equal(advanceTimers(state, game, 33999).changed, false);
  const tick = advanceTimers(state, game, 34000);
  assert.equal(tick.changed, true);
  state = tick.state;
  assert.equal(state.phase, 'timeUp');
  assert.equal(state.endsAt, null);
  view = publicView(game, state);
  assert.equal(view.title, 'First title', 'card stays visible when the timer expires');
  assert.equal(view.endsAt, null);
  assert.equal(advanceTimers(state, game, 99999).changed, false);

  // Next advances to a fresh hidden card.
  const firstCard = state.currentCardIndex;
  state = reduce(state, game, 'next', { now: 40000, rng });
  assert.equal(state.phase, 'hidden');
  assert.equal(state.endsAt, null);
  assert.equal(state.cardNumber, 2);
  assert.notEqual(state.currentCardIndex, firstCard);
  assert.equal(publicView(game, state).title, null);
  state = reduce(state, game, 'reveal', { now: 41000 });
  assert.equal(publicView(game, state).title, 'Second title');
});

test('REVEAL optional timer off never expires; hidden state allows no timer', () => {
  const game = sampleGame('REVEAL', { settings: { seconds: 0, scoringMode: 'none', instructions: 'No timer' } });
  let state = createSession(game, { rng: seededRng(4), now: 0 });
  state = reduce(state, game, 'reveal', { now: 1000 });
  assert.equal(state.endsAt, null);
  assert.equal(advanceTimers(state, game, 99999999).changed, false);
});

test('REVEAL manual scoring only works in manual mode and never goes below zero', () => {
  const manual = sampleGame('REVEAL', {
    settings: { seconds: 0, scoringMode: 'manual', instructions: 'Score' },
    cards: [{ title: 'T', text: 'X', notes: '' }],
  });
  let state = createSession(manual, { players: ['Ana', 'Ben'], rng: seededRng(1), now: 0 });
  state = reduce(state, manual, { type: 'score', playerId: 'p1', delta: 1 }, { now: 0 });
  state = reduce(state, manual, { type: 'score', playerId: 'p2', delta: 1 }, { now: 0 });
  assert.equal(state.players[0].score, 1);
  assert.equal(state.players[1].score, 1);
  state = reduce(state, manual, { type: 'score', playerId: 'p1', delta: -1 }, { now: 0 });
  state = reduce(state, manual, { type: 'score', playerId: 'p1', delta: -1 }, { now: 0 });
  assert.equal(state.players[0].score, 0);
  // Non-integer deltas are ignored.
  state = reduce(state, manual, { type: 'score', playerId: 'p1', delta: 1.5 }, { now: 0 });
  assert.equal(state.players[0].score, 0);

  const noScore = sampleGame('REVEAL', {
    settings: { seconds: 0, scoringMode: 'none', instructions: 'No score' },
    cards: [{ title: 'T', text: 'X', notes: '' }],
  });
  let state2 = createSession(noScore, { players: ['Ana'], rng: seededRng(1), now: 0 });
  state2 = reduce(state2, noScore, { type: 'score', playerId: 'p1', delta: 1 }, { now: 0 });
  assert.equal(state2.players[0].score, 0);
});

test('REVEAL reshuffle keeps the current card out of the next pool and cycles', () => {
  const game = sampleGame('REVEAL', {
    settings: { seconds: 0, scoringMode: 'manual', instructions: 'Go' },
    cards: [
      { title: 'T1', text: 'X1', notes: '' },
      { title: 'T2', text: 'X2', notes: '' },
      { title: 'T3', text: 'X3', notes: '' },
    ],
  });
  const rng = seededRng(12);
  let state = createSession(game, { rng, now: 0 });
  const current = state.currentCardIndex;
  const next = reduce(state, game, 'reshuffle', { rng });
  assert.equal(next.cycle, 2);
  assert.ok(!next.drawPool.includes(current));
  assert.equal(next.drawPool.length, 2);
  assert.equal(next.currentCardIndex, current);
});

// ---------------------------------------------------------------------------
// Host-only engines reject guest actions
// ---------------------------------------------------------------------------

test('guest actions are rejected for host-controlled engines', () => {
  for (const engineId of ['TIMER_PROMPT', 'TABOO', 'REVEAL']) {
    const game = sampleGame(engineId);
    const state = createSession(game, { rng: seededRng(1), now: 0 });
    const result = ingestGuestAction(state, game, { id: 'u1', name: 'Ana' }, { actionId: 'a1', type: 'ANSWER', optionIndex: 0 }, 0);
    assert.equal(result.accepted, false);
    assert.equal(result.changed, false);
    assert.equal(result.state, state);
  }
});

// ---------------------------------------------------------------------------
// Online helpers
// ---------------------------------------------------------------------------

test('Playroom room hash helpers accept lobby and docs-style #r formats', () => {
  assert.equal(normalizeRoomHashValue('RABCD'), 'RABCD');
  assert.equal(normalizeRoomHashValue('ABCD'), 'RABCD');
  assert.equal(normalizeRoomHashValue('RXYZ'), 'RRXYZ');
  assert.equal(roomCodeFromHashValue('RABCD'), 'ABCD');
  assert.equal(roomCodeFromHashValue('ABCD'), 'ABCD');
  assert.equal(roomCodeFromHashValue('RXYZ'), 'RXYZ');
  assert.equal(roomCodeFromHashValue('RRXYZ'), 'RXYZ');
  assert.equal(roomCodeFromHashValue(''), '');

  assert.deepEqual(parseInviteHash('#r=RABCD'), { roomCode: 'ABCD', rawParam: 'RABCD' });
  assert.deepEqual(parseInviteHash('#r=ABCD'), { roomCode: 'ABCD', rawParam: 'ABCD' });
  assert.deepEqual(parseInviteHash('#r=RABCD&player_name=Jo'), { roomCode: 'ABCD', rawParam: 'RABCD' });
  assert.equal(parseInviteHash('#player_name=Jo'), null);
  assert.equal(parseInviteHash(''), null);
  assert.equal(parseInviteHash('#'), null);
});

test('buildRoomLink strips the old hash and uses Playroom #r=R<code>', () => {
  assert.equal(buildRoomLink('https://flabwick.github.io/kodakblackgames/', 'ABCD'), 'https://flabwick.github.io/kodakblackgames/#r=RABCD');
  assert.equal(buildRoomLink('https://flabwick.github.io/kodakblackgames/?x=1#r=OLD&player_name=Jo', 'wxyz'), 'https://flabwick.github.io/kodakblackgames/?x=1#r=RWXYZ');
  const link = buildRoomLink('https://example.com/game/', 'ABCD');
  assert.equal(parseInviteHash(new URL(link).hash).roomCode, 'ABCD');
});

test('buildInsertCoinOptions omits empty gameId and includes lobby/max player settings', () => {
  const opts = buildInsertCoinOptions();
  assert.equal('gameId' in opts, false, 'empty gameId must be omitted');
  assert.equal(opts.maxPlayersPerRoom, 10);
  assert.equal('skipLobby' in opts, false, 'default Playroom lobby must be used');
  assert.equal('roomCode' in opts, false);

  const joined = buildInsertCoinOptions({ roomCode: 'ABCD' });
  assert.equal(joined.roomCode, 'ABCD');
  assert.equal(joined.maxPlayersPerRoom, 10);
  assert.equal('gameId' in joined, false);
});

// ---------------------------------------------------------------------------
// Storage (with an in-memory Storage stand-in)
// ---------------------------------------------------------------------------

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    _data: data,
  };
}

test('storage seeds starters on first run under a versioned key', () => {
  const storage = memoryStorage();
  const first = loadLibrary(storage, '2026-01-01T00:00:00.000Z');
  assert.equal(first.seeded, true);
  assert.equal(first.error, null);
  assert.ok(first.games.length >= 5);
  const saved = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(saved.version, 1);
  assert.equal(saved.games.length, first.games.length);
  assert.equal(saved.updatedAt, '2026-01-01T00:00:00.000Z');

  // Empty library persists and is not re-seeded on reload.
  const emptySave = saveLibrary([], storage);
  assert.equal(emptySave.ok, true);
  const reloaded = loadLibrary(storage);
  assert.equal(reloaded.seeded, false);
  assert.deepEqual(reloaded.games, []);
});

test('storage preserves unreadable data in a recovery key instead of silently losing it', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, '{ definitely not json');
  const loaded = loadLibrary(storage);
  assert.equal(loaded.seeded, true);
  assert.match(loaded.error, /recovery copy/i);
  assert.equal(storage.getItem(RECOVERY_KEY), '{ definitely not json');
  assert.ok(loaded.games.length >= 5);

  const wrongShape = memoryStorage();
  wrongShape.setItem(STORAGE_KEY, JSON.stringify({ version: 1, games: 'nope' }));
  const loadedWrong = loadLibrary(wrongShape);
  assert.match(loadedWrong.error, /unexpected format/i);
  assert.equal(wrongShape.getItem(RECOVERY_KEY), JSON.stringify({ version: 1, games: 'nope' }));
});

test('storage seeds all 14 starters on first run and records the starter pack version', () => {
  const storage = memoryStorage();
  const first = loadLibrary(storage, '2026-01-01T00:00:00.000Z');
  assert.equal(first.seeded, true);
  assert.equal(first.addedStarters, 0);
  assert.equal(first.games.length, 14);
  assert.equal(storage.getItem(STARTER_VERSION_KEY), String(STARTER_PACK_VERSION));
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).games.length, 14);
});

test('storage upgrades an existing v1 library with the new starter decks once, without duplicates', () => {
  const storage = memoryStorage();
  const oldGames = STARTERS.filter((starter) => (starter.pack ?? 1) === 1).map((starter, index) => {
    const built = validateGame({
      schemaVersion: SCHEMA_VERSION,
      id: `v1-${index}`,
      name: starter.name,
      engine: starter.engine,
      description: starter.description,
      settings: starter.settings,
      cards: starter.cards,
    });
    assert.equal(built.ok, true);
    return built.game;
  });
  // Simulate localStorage written by version 1.0.0: library present, no starter version key.
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, updatedAt: '2026-01-01T00:00:00.000Z', games: oldGames }));
  assert.equal(storage.getItem(STARTER_VERSION_KEY), null);

  const upgraded = loadLibrary(storage, '2026-02-01T00:00:00.000Z');
  assert.equal(upgraded.seeded, false);
  assert.equal(upgraded.addedStarters, 8);
  assert.equal(upgraded.games.length, 14);
  assert.equal(upgraded.error, null);
  assert.equal(storage.getItem(STARTER_VERSION_KEY), String(STARTER_PACK_VERSION));
  const names = upgraded.games.map((game) => game.name);
  for (const expected of ['Office Taboo', 'Food & Drink Taboo', 'Movie & TV Taboo', 'Family Taboo', 'Movie Night Sprint', 'Movie & Music Quiz', 'This or That', 'Icebreaker Questions']) {
    assert.ok(names.includes(expected), `missing migrated ${expected}`);
  }
  // Existing games keep their IDs and content; everything has a unique ID.
  assert.deepEqual(upgraded.games.slice(0, 6).map((game) => game.id), oldGames.map((game) => game.id));
  assert.equal(new Set(upgraded.games.map((game) => game.id)).size, 14);
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).games.length, 14);

  // Reloading again adds nothing.
  const second = loadLibrary(storage);
  assert.equal(second.addedStarters, 0);
  assert.equal(second.games.length, 14);

  // Another v1 library where the user already made their own "Office Taboo" gets only the other 7.
  const storage2 = memoryStorage();
  const customOffice = validateGame({
    schemaVersion: 1,
    name: 'Office Taboo',
    engine: 'TABOO',
    description: 'custom',
    settings: { ...getDefaultSettings('TABOO') },
    cards: [{ target: 'Desk', taboo: ['chair', 'work'] }],
  }).game;
  storage2.setItem(STORAGE_KEY, JSON.stringify({ version: 1, games: [...oldGames, customOffice] }));
  const upgraded2 = loadLibrary(storage2);
  assert.equal(upgraded2.addedStarters, 7);
  assert.equal(upgraded2.games.filter((game) => game.name === 'Office Taboo').length, 1);
  assert.equal(upgraded2.games.length, 14);
});

test('storage does not auto-add starters to an explicitly empty library, but records the current pack version', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, games: [] }));
  const loaded = loadLibrary(storage);
  assert.equal(loaded.seeded, false);
  assert.equal(loaded.addedStarters, 0);
  assert.deepEqual(loaded.games, []);
  assert.equal(storage.getItem(STARTER_VERSION_KEY), String(STARTER_PACK_VERSION));
});

test('storage reports save failures instead of throwing', () => {
  const failing = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const result = saveLibrary([], failing);
  assert.equal(result.ok, false);
  assert.match(result.error, /QuotaExceededError/);
});
