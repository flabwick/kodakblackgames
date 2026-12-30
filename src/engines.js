// DeckNight pure game logic: metadata, validation, import/export, draw pools,
// scoring, timers, and state transitions. This file has no DOM/browser
// dependencies so it can be imported directly by Node's test runner.

export const SCHEMA_VERSION = 1;
export const BACKUP_KIND = 'decknight-backup';
export const BACKUP_VERSION = 1;

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

export const ENGINES = {
  TIMER_PROMPT: {
    id: 'TIMER_PROMPT',
    name: 'Timer Prompt',
    icon: '⏱️',
    tagline: '5 Second Rule style',
    description:
      'Rapid-fire prompts against the clock. Pass for points, or fail and hand the turn to the next player.',
    defaultName: 'My Timer Prompt Game',
    settings: [
      { key: 'seconds', label: 'Seconds per prompt', type: 'number', min: 3, max: 300, step: 1, default: 30 },
      { key: 'pointsPerPass', label: 'Points per pass', type: 'number', min: 0, max: 50, step: 1, default: 1 },
      { key: 'penaltyForFail', label: 'Penalise a fail (-pointsPerPass)', type: 'boolean', default: true },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'textarea',
        default: 'Start the timer, then tap PASS or FAIL before time runs out. Pass scores points; a fail deducts points when the penalty is on.',
      },
    ],
    cardFields: [
      {
        key: 'prompt',
        label: 'Prompt',
        type: 'textarea',
        required: true,
        placeholder: 'Name three things you would take to a desert island',
      },
    ],
    exampleCard: { prompt: 'Name three pizza toppings' },
  },

  TABOO: {
    id: 'TABOO',
    name: 'Taboo',
    icon: '🚫',
    tagline: 'Describe it without saying it',
    description:
      'Get your team to guess the target word without saying any of the forbidden words. Two teams, one clue giver at a time.',
    defaultName: 'My Taboo Game',
    settings: [
      { key: 'seconds', label: 'Seconds per turn', type: 'number', min: 5, max: 600, step: 1, default: 60 },
      { key: 'pointsCorrect', label: 'Points per correct guess', type: 'number', min: 0, max: 50, step: 1, default: 1 },
      { key: 'pointsPenaltySkip', label: 'Points lost per skip', type: 'number', min: 0, max: 50, step: 1, default: 1 },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'textarea',
        default: 'Clue giver describes the target word without saying the target or any forbidden word. Correct and Skip draw the next card. The timer keeps running until the turn ends.',
      },
    ],
    cardFields: [
      { key: 'target', label: 'Target word', type: 'text', required: true, placeholder: 'Coffee' },
      {
        key: 'taboo',
        label: 'Forbidden words',
        type: 'stringList',
        required: true,
        minItems: 1,
        maxItems: 12,
        itemPlaceholder: 'Forbidden word',
      },
    ],
    exampleCard: { target: 'Coffee', taboo: ['drink', 'morning', 'bean', 'cup'] },
  },

  QUIZ: {
    id: 'QUIZ',
    name: 'Quiz',
    icon: '🧠',
    tagline: 'Trivia with a countdown',
    description:
      'Multiple-choice trivia. Local mode uses a scorekeeper; online mode collects guest answers and scores them when the host reveals the answer.',
    defaultName: 'My Quiz Game',
    settings: [
      { key: 'seconds', label: 'Seconds per question (0 = no timer)', type: 'number', min: 0, max: 600, step: 1, default: 20 },
      { key: 'pointsCorrect', label: 'Points per correct answer', type: 'number', min: 0, max: 50, step: 1, default: 1 },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'textarea',
        default: 'Pick the correct option before the timer runs out. The host reveals the answer and awards points for correct answers.',
      },
    ],
    cardFields: [
      { key: 'question', label: 'Question', type: 'textarea', required: true, placeholder: 'Which planet is known as the Red Planet?' },
      {
        key: 'options',
        label: 'Answer options',
        type: 'options',
        required: true,
        minItems: 2,
        maxItems: 8,
        itemPlaceholder: 'Answer option',
      },
      {
        key: 'correctIndex',
        label: 'Correct answer',
        type: 'correctIndex',
        required: true,
        help: 'Pick the correct option. In JSON this is a 0-based correctIndex.',
      },
    ],
    exampleCard: {
      question: 'Which planet is known as the Red Planet?',
      options: ['Venus', 'Mars', 'Jupiter', 'Mercury'],
      correctIndex: 1,
    },
  },

  POLL: {
    id: 'POLL',
    name: 'Poll',
    icon: '📊',
    tagline: 'Vote and reveal',
    description:
      'Ask the room a question and let everyone vote. The host reveals live or hidden results, closes the poll, and moves on. No scores unless you enable points per vote.',
    defaultName: 'My Poll Game',
    settings: [
      { key: 'showLiveResults', label: 'Show live results as votes come in', type: 'boolean', default: true },
      {
        key: 'pointsPerVote',
        label: 'Points per vote (0 = no scoring)',
        type: 'number',
        min: 0,
        max: 10,
        step: 1,
        default: 0,
      },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'textarea',
        default: 'Everyone votes once. The host can reveal the results, close the poll, and then move to the next question.',
      },
    ],
    cardFields: [
      { key: 'question', label: 'Question', type: 'textarea', required: true, placeholder: 'Best pizza topping?' },
      {
        key: 'options',
        label: 'Vote options',
        type: 'options',
        required: true,
        minItems: 2,
        maxItems: 8,
        itemPlaceholder: 'Option',
      },
    ],
    exampleCard: {
      question: 'Best pizza topping?',
      options: ['Pepperoni', 'Pineapple', 'Mushrooms', 'Plain cheese'],
    },
  },

  REVEAL: {
    id: 'REVEAL',
    name: 'Reveal',
    icon: '🎭',
    tagline: 'Prompt, challenge, or discussion card',
    description:
      'A flexible card that stays hidden until the host reveals it. Use it for would-you-rather, dares, discussion starters, or challenges, with optional manual scoring.',
    defaultName: 'My Reveal Game',
    settings: [
      { key: 'seconds', label: 'Optional timer seconds (0 = off)', type: 'number', min: 0, max: 600, step: 1, default: 0 },
      {
        key: 'scoringMode',
        label: 'Scoring',
        type: 'select',
        default: 'manual',
        options: [
          { value: 'manual', label: 'Manual +1 / -1 buttons' },
          { value: 'none', label: 'No scoring' },
        ],
      },
      {
        key: 'instructions',
        label: 'Instructions',
        type: 'textarea',
        default: 'Reveal the card when the group is ready. Hide it again or advance to the next one. Award points manually if scoring is on.',
      },
    ],
    cardFields: [
      { key: 'title', label: 'Title', type: 'text', required: true, placeholder: 'Rhyme time' },
      { key: 'text', label: 'Card text', type: 'textarea', required: true, placeholder: 'Would you rather ...?' },
      {
        key: 'notes',
        label: 'Host notes (not shown to online guests)',
        type: 'textarea',
        required: false,
        placeholder: 'Optional prompts or scoring hints for the host',
      },
    ],
    exampleCard: {
      title: 'Rhyme time',
      text: 'Would you rather speak only in rhymes for a day, or sing every sentence for a day?',
      notes: 'Ask each player for a one-line demo. Award a point to the best effort.',
    },
  },
};

export const ENGINE_IDS = Object.keys(ENGINES);

export function getEngine(engineId) {
  return ENGINES[engineId] || null;
}

export function getDefaultSettings(engineId) {
  const engine = ENGINES[engineId];
  if (!engine) return {};
  const out = {};
  for (const field of engine.settings) out[field.key] = field.default;
  return out;
}

export function makeBlankCard(engineId) {
  const engine = ENGINES[engineId];
  if (!engine) return {};
  const card = {};
  for (const field of engine.cardFields) {
    if (field.type === 'stringList' || field.type === 'options') card[field.key] = [];
    else if (field.type === 'number' || field.type === 'correctIndex') card[field.key] = field.default ?? 0;
    else if (field.type === 'boolean') card[field.key] = field.default ?? false;
    else card[field.key] = '';
  }
  return card;
}

export function makeId(prefix = 'game') {
  const randomPart =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${randomPart}`;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}

function cardAt(game, index) {
  if (!game || !Array.isArray(game.cards) || !Number.isInteger(index)) return null;
  return game.cards[index] || null;
}

function normalizePlayers(players) {
  const source = Array.isArray(players) && players.length > 0 ? players : ['Player 1', 'Player 2'];
  const seen = new Set();
  const out = [];
  source.forEach((entry, index) => {
    let baseId = `p${index + 1}`;
    let rawName = '';
    if (typeof entry === 'string') {
      rawName = entry;
    } else if (isPlainObject(entry)) {
      if (typeof entry.id === 'string' && entry.id.trim()) baseId = entry.id.trim();
      if (typeof entry.name === 'string') rawName = entry.name;
    }
    let id = baseId;
    let suffix = 2;
    while (seen.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seen.add(id);
    const name = rawName.trim() || `Player ${out.length + 1}`;
    const score = isPlainObject(entry) && Number.isFinite(entry.score) ? entry.score : 0;
    out.push({ id, name, score });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Validation & normalization (strict; used by imports, backups, starters)
// ---------------------------------------------------------------------------

export function validateSettings(engineId, rawSettings) {
  const engine = ENGINES[engineId];
  if (!engine) return { ok: false, settings: {}, errors: [`Unknown engine "${engineId}".`] };
  if (rawSettings !== undefined && rawSettings !== null && !isPlainObject(rawSettings)) {
    return { ok: false, settings: getDefaultSettings(engineId), errors: ['"settings" must be an object.'] };
  }
  const source = rawSettings || {};
  const errors = [];
  const settings = {};

  for (const field of engine.settings) {
    const label = field.label || field.key;
    const value = source[field.key];
    if (value === undefined || value === null) {
      settings[field.key] = field.default;
      continue;
    }
    switch (field.type) {
      case 'number': {
        let num = value;
        if (typeof value === 'string' && value.trim() !== '') num = Number(value);
        if (typeof num !== 'number' || !Number.isFinite(num)) {
          errors.push(`Setting "${label}" must be a number.`);
          settings[field.key] = field.default;
          break;
        }
        if (field.step === 1 && !Number.isInteger(num)) {
          errors.push(`Setting "${label}" must be a whole number.`);
          settings[field.key] = field.default;
          break;
        }
        if (field.min !== undefined && num < field.min) {
          errors.push(`Setting "${label}" must be at least ${field.min}.`);
          settings[field.key] = field.default;
          break;
        }
        if (field.max !== undefined && num > field.max) {
          errors.push(`Setting "${label}" must be at most ${field.max}.`);
          settings[field.key] = field.default;
          break;
        }
        settings[field.key] = num;
        break;
      }
      case 'boolean':
        if (typeof value !== 'boolean') {
          errors.push(`Setting "${label}" must be true or false.`);
          settings[field.key] = field.default;
        } else {
          settings[field.key] = value;
        }
        break;
      case 'select': {
        const allowed = (field.options || []).map((option) => option.value);
        if (typeof value !== 'string' || !allowed.includes(value)) {
          errors.push(`Setting "${label}" must be one of: ${allowed.join(', ')}.`);
          settings[field.key] = field.default;
        } else {
          settings[field.key] = value;
        }
        break;
      }
      case 'textarea':
      case 'text':
      default:
        if (typeof value !== 'string') {
          errors.push(`Setting "${label}" must be text.`);
          settings[field.key] = field.default;
        } else {
          settings[field.key] = value.trim();
        }
        break;
    }
  }
  return { ok: errors.length === 0, settings, errors };
}

export function validateCard(engineId, rawCard, index = 0) {
  const engine = ENGINES[engineId];
  const n = index + 1;
  if (!engine) return { ok: false, card: null, errors: [`Unknown engine "${engineId}".`] };
  if (!isPlainObject(rawCard)) return { ok: false, card: null, errors: [`Card ${n}: must be an object.`] };

  const errors = [];
  const card = {};

  for (const field of engine.cardFields) {
    const label = field.label || field.key;
    const value = rawCard[field.key];

    if (field.type === 'text' || field.type === 'textarea') {
      if (value === undefined || value === null) {
        if (field.required) errors.push(`Card ${n}: "${label}" is required.`);
        card[field.key] = '';
        continue;
      }
      if (typeof value !== 'string') {
        errors.push(`Card ${n}: "${label}" must be text.`);
        card[field.key] = '';
        continue;
      }
      const text = value.trim();
      if (field.required && !text) errors.push(`Card ${n}: "${label}" is required.`);
      card[field.key] = text;
      continue;
    }

    if (field.type === 'number') {
      if (value === undefined || value === null) {
        if (field.required) errors.push(`Card ${n}: "${label}" is required.`);
        card[field.key] = field.default ?? 0;
        continue;
      }
      let num = value;
      if (typeof value === 'string' && value.trim() !== '') num = Number(value);
      if (typeof num !== 'number' || !Number.isFinite(num)) {
        errors.push(`Card ${n}: "${label}" must be a number.`);
        card[field.key] = field.default ?? 0;
        continue;
      }
      if (field.step === 1 && !Number.isInteger(num)) {
        errors.push(`Card ${n}: "${label}" must be a whole number.`);
        card[field.key] = field.default ?? 0;
        continue;
      }
      if (field.min !== undefined && num < field.min) errors.push(`Card ${n}: "${label}" must be at least ${field.min}.`);
      if (field.max !== undefined && num > field.max) errors.push(`Card ${n}: "${label}" must be at most ${field.max}.`);
      card[field.key] = num;
      continue;
    }

    if (field.type === 'boolean') {
      if (value === undefined || value === null) {
        card[field.key] = field.default ?? false;
      } else if (typeof value !== 'boolean') {
        errors.push(`Card ${n}: "${label}" must be true or false.`);
        card[field.key] = field.default ?? false;
      } else {
        card[field.key] = value;
      }
      continue;
    }

    if (field.type === 'stringList' || field.type === 'options') {
      if (value === undefined || value === null) {
        if (field.required) errors.push(`Card ${n}: "${label}" is required.`);
        card[field.key] = [];
      } else if (!Array.isArray(value)) {
        errors.push(`Card ${n}: "${label}" must be a list of text items.`);
        card[field.key] = [];
      } else {
        const items = [];
        let itemsOk = true;
        value.forEach((item, itemIndex) => {
          if (typeof item !== 'string') {
            errors.push(`Card ${n}: "${label}" item ${itemIndex + 1} must be text.`);
            itemsOk = false;
            return;
          }
          const text = item.trim();
          if (!text) {
            errors.push(`Card ${n}: "${label}" item ${itemIndex + 1} can't be empty.`);
            itemsOk = false;
            return;
          }
          items.push(text);
        });
        const minItems = field.minItems ?? 0;
        const maxItems = field.maxItems;
        if (items.length < minItems) {
          errors.push(`Card ${n}: "${label}" needs at least ${minItems} ${plural(minItems, 'item')}.`);
        }
        if (maxItems !== undefined && items.length > maxItems) {
          errors.push(`Card ${n}: "${label}" can have at most ${maxItems} items.`);
        }
        if (itemsOk) {
          const seen = new Map();
          for (const item of items) {
            const key = item.toLowerCase();
            if (seen.has(key)) {
              errors.push(`Card ${n}: "${label}" has duplicate item "${item}".`);
            }
            seen.set(key, true);
          }
        }
        card[field.key] = items;
      }
      continue;
    }

    if (field.type === 'correctIndex') {
      if (value === undefined || value === null) {
        if (field.required) errors.push(`Card ${n}: "${label}" is required.`);
        card[field.key] = 0;
        continue;
      }
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        errors.push(`Card ${n}: "${label}" must be a whole number (0 = first option).`);
        card[field.key] = 0;
        continue;
      }
      const options = Array.isArray(card.options) ? card.options : [];
      if (options.length > 0 && (value < 0 || value >= options.length)) {
        errors.push(`Card ${n}: "${label}" must point to an option between 0 and ${options.length - 1}.`);
      } else if (value < 0) {
        errors.push(`Card ${n}: "${label}" can't be negative.`);
      }
      card[field.key] = value;
      continue;
    }
  }

  return { ok: errors.length === 0, card, errors };
}

export function validateGame(raw) {
  if (!isPlainObject(raw)) return { ok: false, game: null, errors: ['Game must be a JSON object.'] };
  const errors = [];

  if (raw.schemaVersion !== undefined && raw.schemaVersion !== null && raw.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)} — expected ${SCHEMA_VERSION}.`);
  }

  let id;
  if (raw.id === undefined || raw.id === null || raw.id === '') id = makeId('game');
  else if (typeof raw.id !== 'string') {
    errors.push('"id" must be a string.');
    id = makeId('game');
  } else id = raw.id.trim() || makeId('game');

  let name = '';
  if (typeof raw.name !== 'string') errors.push('"name" is required and must be text.');
  else {
    name = raw.name.trim();
    if (!name) errors.push('"name" is required.');
    else if (name.length > 100) errors.push('"name" must be 100 characters or fewer.');
  }

  let description = '';
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== 'string') errors.push('"description" must be text.');
    else description = raw.description.trim();
  }

  let engineId = '';
  if (typeof raw.engine !== 'string' || !ENGINES[raw.engine]) {
    errors.push(
      `Unknown engine ${JSON.stringify(raw.engine)}. Supported engines: ${ENGINE_IDS.join(', ')}.`,
    );
  } else {
    engineId = raw.engine;
  }

  let settings = {};
  if (engineId) {
    const settingsResult = validateSettings(engineId, raw.settings);
    settings = settingsResult.settings;
    errors.push(...settingsResult.errors);
  }

  const cards = [];
  if (!Array.isArray(raw.cards)) {
    errors.push('"cards" must be a non-empty array.');
  } else if (raw.cards.length === 0) {
    errors.push('"cards" needs at least one card.');
  } else if (engineId) {
    raw.cards.forEach((rawCard, index) => {
      const cardResult = validateCard(engineId, rawCard, index);
      errors.push(...cardResult.errors);
      if (cardResult.card) cards.push(cardResult.card);
    });
  }

  if (errors.length > 0) return { ok: false, game: null, errors };

  return {
    ok: true,
    game: {
      schemaVersion: SCHEMA_VERSION,
      id,
      name,
      engine: engineId,
      description,
      settings,
      cards,
    },
    errors: [],
  };
}

// ---------------------------------------------------------------------------
// Import / export / backup helpers
// ---------------------------------------------------------------------------

export function stripCodeFences(text) {
  let value = String(text ?? '').replace(/^\uFEFF/, '').trim();
  if (!value) return '';
  const fenced = value.match(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/);
  if (fenced) value = fenced[1].trim();
  return value;
}

function parseJsonText(text) {
  const cleaned = stripCodeFences(text);
  if (!cleaned) {
    return { ok: false, value: null, errors: ['Paste or choose some JSON first.'] };
  }
  try {
    return { ok: true, value: JSON.parse(cleaned), errors: [] };
  } catch (error) {
    return {
      ok: false,
      value: null,
      errors: [`Could not parse JSON: ${error.message}. Check for trailing commas, missing quotes, or stray text outside the JSON.`],
    };
  }
}

export function parseGameImport(text) {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { ok: false, game: null, errors: parsed.errors };
  const raw = parsed.value;
  if (isPlainObject(raw) && (raw.kind === BACKUP_KIND || (Array.isArray(raw.games) && !raw.engine))) {
    return {
      ok: false,
      game: null,
      errors: ['That looks like a full-library backup. Use "Backup & restore" and its "Import backup" section instead.'],
    };
  }
  return validateGame(raw);
}

export function createBackup(games, exportedAt = new Date().toISOString()) {
  const safeGames = Array.isArray(games) ? games : [];
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt,
    games: cloneJson(safeGames),
  };
}

export function validateBackup(raw) {
  if (!isPlainObject(raw)) return { ok: false, backup: null, errors: ['Backup must be a JSON object.'] };
  const errors = [];
  if (raw.kind !== undefined && raw.kind !== BACKUP_KIND) {
    errors.push(`Unsupported backup kind ${JSON.stringify(raw.kind)} — expected "${BACKUP_KIND}".`);
  }
  if (raw.version !== undefined && raw.version !== BACKUP_VERSION) {
    errors.push(`Unsupported backup version ${JSON.stringify(raw.version)} — expected ${BACKUP_VERSION}.`);
  }
  if (!Array.isArray(raw.games)) {
    errors.push('Backup is missing a "games" list.');
    return { ok: false, backup: null, errors };
  }
  if (raw.games.length === 0) errors.push('Backup contains no games.');

  const games = [];
  raw.games.forEach((rawGame, index) => {
    const result = validateGame(rawGame);
    if (result.ok) games.push(result.game);
    else {
      const label = isPlainObject(rawGame) && typeof rawGame.name === 'string' && rawGame.name.trim()
        ? ` (${rawGame.name.trim()})`
        : '';
      for (const error of result.errors) errors.push(`Game ${index + 1}${label}: ${error}`);
    }
  });

  if (errors.length > 0) return { ok: false, backup: null, errors };
  return {
    ok: true,
    backup: {
      kind: BACKUP_KIND,
      version: BACKUP_VERSION,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
      games,
    },
    errors: [],
  };
}

export function parseBackupImport(text) {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { ok: false, backup: null, errors: parsed.errors };
  return validateBackup(parsed.value);
}

/** Merge backup games into the library, always assigning fresh IDs. */
export function mergeImportedGames(existingGames, importedGames, idFactory = () => makeId('game')) {
  const existing = Array.isArray(existingGames) ? existingGames : [];
  const imported = Array.isArray(importedGames) ? importedGames : [];
  return [
    ...existing,
    ...imported.map((game, index) => {
      const copy = cloneJson(game);
      copy.id = idFactory(index);
      return copy;
    }),
  ];
}

/** Replace the library with backup games, assigning fresh IDs (never partial). */
export function replaceImportedGames(importedGames, idFactory = () => makeId('game')) {
  const imported = Array.isArray(importedGames) ? importedGames : [];
  return imported.map((game, index) => {
    const copy = cloneJson(game);
    copy.id = idFactory(index);
    return copy;
  });
}

export function duplicateGame(game, newId = makeId('game')) {
  const copy = cloneJson(game);
  copy.id = newId;
  const baseName = `${typeof copy.name === 'string' && copy.name.trim() ? copy.name.trim() : 'Untitled game'} (copy)`;
  copy.name = baseName.length > 100 ? `${baseName.slice(0, 97)}...` : baseName;
  return copy;
}

export function buildImportTemplate(engineId) {
  const engine = ENGINES[engineId];
  if (!engine) return null;
  const starter = STARTERS.find((item) => item.engine === engineId);
  const cards = starter ? starter.cards.slice(0, 2) : [engine.exampleCard];
  return {
    schemaVersion: SCHEMA_VERSION,
    name: `My ${engine.name} Game`,
    engine: engineId,
    description: engine.description,
    settings: getDefaultSettings(engineId),
    cards: cloneJson(cards),
  };
}

// ---------------------------------------------------------------------------
// Starter games (built-in, validated on load, duplicate to edit)
// ---------------------------------------------------------------------------

export const STARTER_PACK_VERSION = 2;

export const STARTERS = [
  {
    name: '5 Second Frenzy',
    engine: 'TIMER_PROMPT',
    description: 'Fast-fire prompt sprint. Name three things before the timer runs out.',
    settings: {
      seconds: 10,
      pointsPerPass: 1,
      penaltyForFail: true,
      instructions:
        'Start the timer, then tap PASS or FAIL before time runs out. Pass scores points; a fail deducts a point and hands the turn to the next player.',
    },
    cards: [
      { prompt: 'Name three pizza toppings' },
      { prompt: 'Name three things in a backpack' },
      { prompt: 'Name three animals that live in the ocean' },
      { prompt: 'Name three songs you know all the words to' },
      { prompt: 'Name three things that are blue' },
      { prompt: 'Name three breakfast foods' },
      { prompt: 'Name three excuses for being late' },
      { prompt: 'Name three superheroes' },
      { prompt: 'Name three things found in a kitchen drawer' },
      { prompt: 'Name three board games' },
      { prompt: 'Name three countries in Europe' },
      { prompt: 'Name three things that make you laugh' },
    ],
  },
  {
    name: 'Taboo Classics',
    engine: 'TABOO',
    description: 'Two-team description game with everyday words and tricky forbidden lists.',
    settings: {
      seconds: 60,
      pointsCorrect: 1,
      pointsPenaltySkip: 1,
      instructions:
        'Clue giver describes the target word without saying it or any forbidden word. Correct and Skip draw the next card; the timer keeps running until the turn ends.',
    },
    cards: [
      { target: 'Coffee', taboo: ['drink', 'morning', 'bean', 'cup'] },
      { target: 'Birthday', taboo: ['cake', 'candles', 'party', 'gift'] },
      { target: 'Beach', taboo: ['sand', 'ocean', 'towel', 'sun'] },
      { target: 'Pizza', taboo: ['cheese', 'slice', 'Italy', 'pepperoni'] },
      { target: 'Dog', taboo: ['bark', 'leash', 'pet', 'bone'] },
      { target: 'Airport', taboo: ['plane', 'luggage', 'flight', 'security'] },
      { target: 'Guitar', taboo: ['strings', 'music', 'band', 'strum'] },
      { target: 'Snow', taboo: ['cold', 'winter', 'white', 'snowman'] },
      { target: 'Cell phone', taboo: ['call', 'text', 'screen', 'app'] },
      { target: 'Library', taboo: ['books', 'quiet', 'read', 'shelves'] },
      { target: 'Gym', taboo: ['exercise', 'weights', 'sweat', 'treadmill'] },
      { target: 'Pirate', taboo: ['ship', 'treasure', 'parrot', 'eyepatch'] },
      { target: 'Wedding', taboo: ['bride', 'groom', 'rings', 'vows'] },
      { target: 'Video game', taboo: ['controller', 'console', 'level', 'player'] },
    ],
  },
  {
    name: 'Trivia Warm-Up',
    engine: 'QUIZ',
    description: 'Ten general-knowledge questions to get the room warmed up.',
    settings: {
      seconds: 20,
      pointsCorrect: 1,
      instructions: 'Pick the correct option before the timer runs out. Reveal the answer to see who got it right.',
    },
    cards: [
      { question: 'Which planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], correctIndex: 1 },
      { question: 'How many continents are there on Earth?', options: ['5', '6', '7', '8'], correctIndex: 2 },
      { question: 'What is the capital of Australia?', options: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], correctIndex: 2 },
      { question: 'Which gas do plants absorb from the air?', options: ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium'], correctIndex: 1 },
      { question: 'Who painted the Mona Lisa?', options: ['Van Gogh', 'Picasso', 'Leonardo da Vinci', 'Michelangelo'], correctIndex: 2 },
      { question: 'What is the largest ocean on Earth?', options: ['Atlantic', 'Indian', 'Arctic', 'Pacific'], correctIndex: 3 },
      { question: 'How many sides does a hexagon have?', options: ['5', '6', '7', '8'], correctIndex: 1 },
      { question: 'Which instrument has 88 keys?', options: ['Guitar', 'Piano', 'Violin', 'Flute'], correctIndex: 1 },
      { question: 'What is the chemical symbol for gold?', options: ['Go', 'Gd', 'Au', 'Ag'], correctIndex: 2 },
      { question: 'In which sport would you perform a slam dunk?', options: ['Tennis', 'Basketball', 'Golf', 'Cricket'], correctIndex: 1 },
    ],
  },
  {
    name: 'Science Snap Quiz',
    engine: 'QUIZ',
    description: 'A quick eight-question science round for curious crowds.',
    settings: {
      seconds: 15,
      pointsCorrect: 1,
      instructions: 'Pick the correct option before the timer runs out. Reveal the answer to see who got it right.',
    },
    cards: [
      { question: 'What is H2O commonly known as?', options: ['Salt', 'Water', 'Sugar', 'Air'], correctIndex: 1 },
      { question: 'Which organ pumps blood around the body?', options: ['Brain', 'Lungs', 'Heart', 'Liver'], correctIndex: 2 },
      { question: 'What force keeps planets in orbit around the Sun?', options: ['Gravity', 'Magnetism', 'Friction', 'Tension'], correctIndex: 0 },
      { question: 'What is the closest star to Earth?', options: ['Sirius', 'The Sun', 'Polaris', 'Alpha Centauri'], correctIndex: 1 },
      { question: 'Which particle has a negative charge?', options: ['Proton', 'Neutron', 'Electron', 'Photon'], correctIndex: 2 },
      { question: 'What is the hardest natural substance?', options: ['Iron', 'Diamond', 'Quartz', 'Granite'], correctIndex: 1 },
      { question: 'Which planet has the most moons?', options: ['Earth', 'Mars', 'Jupiter', 'Venus'], correctIndex: 2 },
      { question: 'What do bees make?', options: ['Honey', 'Butter', 'Cheese', 'Yogurt'], correctIndex: 0 },
    ],
  },
  {
    name: 'Hot Takes',
    engine: 'POLL',
    description: 'Low-stakes opinion polls to start arguments and laughter.',
    settings: {
      showLiveResults: true,
      pointsPerVote: 0,
      instructions: 'Everyone votes once. The host reveals the results, closes the poll, and moves to the next question.',
    },
    cards: [
      { question: 'Best pizza topping?', options: ['Pepperoni', 'Pineapple', 'Mushrooms', 'Plain cheese'] },
      { question: 'Ideal Friday night?', options: ['Movie marathon', 'Board games', 'Night out', 'Early sleep'] },
      { question: 'Cats or dogs?', options: ['Cats', 'Dogs', 'Both', 'Neither'] },
      { question: 'Best season?', options: ['Spring', 'Summer', 'Autumn', 'Winter'] },
      { question: 'How do you eat fries?', options: ['Ketchup', 'Mayo', 'Plain', 'Salt and vinegar'] },
      { question: 'Go-to karaoke song?', options: ['Ballad', 'Pop anthem', 'Rock classic', 'Hip-hop banger'] },
      { question: 'Early bird or night owl?', options: ['Early bird', 'Night owl', 'Something else'] },
      { question: 'Best superpower?', options: ['Flight', 'Invisibility', 'Time travel', 'Super strength'] },
    ],
  },
  {
    name: 'Would You Rather',
    engine: 'REVEAL',
    description: 'Impossible dilemmas to reveal one card at a time. Great for debate or quick votes.',
    settings: {
      seconds: 0,
      scoringMode: 'manual',
      instructions: 'Reveal the card when the group is ready. Hide it or advance to the next one. Award points manually for the best answer.',
    },
    cards: [
      {
        title: 'Rhyme time',
        text: "Would you rather speak only in rhymes for a day, or sing every sentence for a day?",
        notes: 'Ask each player for a one-line demo. Award a point to the best effort.',
      },
      {
        title: "No 'E' zone",
        text: "Would you rather never use the letter 'e' again, or never use the letter 'a' again?",
        notes: 'Give everyone 10 seconds to say a sentence without the letter. Award a point for each clean attempt.',
      },
      {
        title: 'Time travel',
        text: 'Would you rather visit the past for a day or the future for a day?',
        notes: 'Ask where they would go and why. Award a point for the most creative answer.',
      },
      {
        title: 'Invisible',
        text: 'Would you rather be invisible for a day or able to fly for a day?',
        notes: 'Award a point for the best plan.',
      },
      {
        title: 'Food swap',
        text: 'Would you rather eat only breakfast food forever or only dessert for dinner every night?',
        notes: 'Go around the room and tally the votes.',
      },
      {
        title: 'Pet talk',
        text: 'Would you rather have a pet that can talk or a pet that can do your chores?',
        notes: 'Award a point for the funniest reason.',
      },
      {
        title: 'Teleport',
        text: 'Would you rather teleport anywhere but only once a day, or drive anywhere instantly but never fly?',
        notes: 'Ask where the first stop would be.',
      },
      {
        title: 'Phone freeze',
        text: 'Would you rather lose your phone for a week or lose all streaming services for a month?',
        notes: 'Award a point to anyone who changes their answer.',
      },
      {
        title: 'Fame game',
        text: "Would you rather be famous for something silly or unknown but very rich?",
        notes: 'Ask what they would want to be famous for.',
      },
      {
        title: 'Super memory',
        text: "Would you rather remember every song lyric ever or every phone number you've ever seen?",
        notes: 'Award a point for the best party trick.',
      },
    ],
  },
  {
    name: 'Office Taboo',
    engine: 'TABOO',
    pack: 2,
    description: 'Workplace words, meetings, and coffee-machine chaos. Great for team nights and icebreakers.',
    settings: {
      seconds: 60,
      pointsCorrect: 1,
      pointsPenaltySkip: 1,
      instructions:
        'Clue giver describes the target word without saying it or any forbidden word. Correct and Skip draw the next card; the timer keeps running until the turn ends.',
    },
    cards: [
      { target: 'Meeting', taboo: ['agenda', 'calendar', 'Zoom', 'discuss'] },
      { target: 'Deadline', taboo: ['due', 'late', 'submit', 'clock'] },
      { target: 'Coffee', taboo: ['caffeine', 'mug', 'morning', 'brew'] },
      { target: 'Email', taboo: ['inbox', 'send', 'reply', 'attachment'] },
      { target: 'Printer', taboo: ['paper', 'jam', 'ink', 'office'] },
      { target: 'Manager', taboo: ['boss', 'team', 'lead', 'meetings'] },
      { target: 'Promotion', taboo: ['raise', 'title', 'boss', 'upgrade'] },
      { target: 'Resignation', taboo: ['quit', 'letter', 'leave', 'notice'] },
      { target: 'Lunch break', taboo: ['noon', 'food', 'sandwich', 'hour'] },
      { target: 'Paycheck', taboo: ['salary', 'money', 'payday', 'bank'] },
      { target: 'Interview', taboo: ['resume', 'hire', 'questions', 'candidate'] },
      { target: 'Spreadsheet', taboo: ['Excel', 'rows', 'columns', 'formulas'] },
      { target: 'Presentation', taboo: ['slides', 'PowerPoint', 'screen', 'talk'] },
      { target: 'Conference call', taboo: ['phone', 'mute', 'dial', 'remote'] },
      { target: 'Vacation', taboo: ['holiday', 'beach', 'days off', 'travel'] },
      { target: 'Keyboard', taboo: ['keys', 'type', 'spacebar', 'laptop'] },
      { target: 'Elevator', taboo: ['floor', 'up', 'down', 'button'] },
      { target: 'Badge', taboo: ['ID', 'lanyard', 'access', 'photo'] },
      { target: 'Whiteboard', taboo: ['marker', 'erase', 'write', 'dry'] },
      { target: 'Overtime', taboo: ['extra', 'hours', 'late', 'pay'] },
      { target: 'Intern', taboo: ['student', 'learn', 'summer', 'coffee'] },
      { target: 'Memo', taboo: ['note', 'office', 'announce', 'read'] },
      { target: 'Cubicle', taboo: ['desk', 'walls', 'office', 'partition'] },
      { target: 'Happy hour', taboo: ['drinks', 'bar', 'cheers', 'after work'] },
    ],
  },
  {
    name: 'Food & Drink Taboo',
    engine: 'TABOO',
    pack: 2,
    description: 'Delicious words from breakfast to barbecue. Warning: may cause snacking.',
    settings: {
      seconds: 60,
      pointsCorrect: 1,
      pointsPenaltySkip: 1,
      instructions:
        'Clue giver describes the target word without saying it or any forbidden word. Correct and Skip draw the next card; the timer keeps running until the turn ends.',
    },
    cards: [
      { target: 'Pizza', taboo: ['slice', 'cheese', 'Italy', 'pepperoni'] },
      { target: 'Hamburger', taboo: ['bun', 'beef', 'patty', 'fries'] },
      { target: 'Sushi', taboo: ['rice', 'fish', 'roll', 'Japan'] },
      { target: 'Ice cream', taboo: ['cold', 'cone', 'scoop', 'dessert'] },
      { target: 'Pancakes', taboo: ['syrup', 'breakfast', 'stack', 'flip'] },
      { target: 'Tacos', taboo: ['shell', 'Mexico', 'salsa', 'filling'] },
      { target: 'Popcorn', taboo: ['movie', 'kernels', 'butter', 'salty'] },
      { target: 'Chocolate', taboo: ['sweet', 'cocoa', 'candy', 'bar'] },
      { target: 'Espresso', taboo: ['coffee', 'shot', 'strong', 'Italy'] },
      { target: 'Sandwich', taboo: ['bread', 'filling', 'lunch', 'slices'] },
      { target: 'Spaghetti', taboo: ['pasta', 'sauce', 'noodles', 'Italy'] },
      { target: 'Birthday cake', taboo: ['candles', 'frosting', 'celebrate', 'sweet'] },
      { target: 'French fries', taboo: ['potato', 'salty', 'ketchup', 'crispy'] },
      { target: 'Doughnut', taboo: ['hole', 'glaze', 'round', 'sweet'] },
      { target: 'Salad', taboo: ['lettuce', 'greens', 'healthy', 'bowl'] },
      { target: 'Soup', taboo: ['bowl', 'spoon', 'warm', 'broth'] },
      { target: 'Omelette', taboo: ['eggs', 'breakfast', 'fold', 'cheese'] },
      { target: 'Lemonade', taboo: ['sour', 'lemon', 'drink', 'sugar'] },
      { target: 'Barbecue', taboo: ['grill', 'smoke', 'meat', 'sauce'] },
      { target: 'Smoothie', taboo: ['fruit', 'blender', 'straw', 'drink'] },
      { target: 'Cheese', taboo: ['dairy', 'milk', 'cheddar', 'yellow'] },
      { target: 'Avocado', taboo: ['green', 'toast', 'pit', 'fruit'] },
      { target: 'Hot dog', taboo: ['bun', 'sausage', 'mustard', 'ballpark'] },
      { target: 'Tea', taboo: ['kettle', 'leaves', 'bag', 'boil'] },
    ],
  },
  {
    name: 'Movie & TV Taboo',
    engine: 'TABOO',
    pack: 2,
    description: 'Big-screen words, streaming shows, and cinema snacks. Perfect for film buffs and casual viewers.',
    settings: {
      seconds: 60,
      pointsCorrect: 1,
      pointsPenaltySkip: 1,
      instructions:
        'Clue giver describes the target word without saying it or any forbidden word. Correct and Skip draw the next card; the timer keeps running until the turn ends.',
    },
    cards: [
      { target: 'Cinema', taboo: ['movie', 'popcorn', 'screen', 'tickets'] },
      { target: 'Superhero', taboo: ['cape', 'powers', 'save', 'comic'] },
      { target: 'Horror movie', taboo: ['scary', 'scream', 'monster', 'afraid'] },
      { target: 'Rom-com', taboo: ['love', 'funny', 'couple', 'date'] },
      { target: 'Villain', taboo: ['bad', 'evil', 'hero', 'plan'] },
      { target: 'Netflix', taboo: ['streaming', 'binge', 'series', 'watch'] },
      { target: 'Oscar', taboo: ['award', 'statue', 'best', 'Hollywood'] },
      { target: 'Trailer', taboo: ['preview', 'coming soon', 'clips', 'teaser'] },
      { target: 'Sequel', taboo: ['part two', 'continue', 'next', 'franchise'] },
      { target: 'Cartoon', taboo: ['animated', 'kids', 'draw', 'characters'] },
      { target: 'Sitcom', taboo: ['laughs', 'episode', 'funny', 'cast'] },
      { target: 'Plot twist', taboo: ['surprise', 'ending', 'unexpected', 'story'] },
      { target: 'Documentary', taboo: ['real', 'facts', 'true', 'narrator'] },
      { target: 'Film director', taboo: ['camera', 'action', 'cut', 'movie'] },
      { target: 'Casting', taboo: ['actors', 'audition', 'role', 'choose'] },
      { target: 'Spy movie', taboo: ['secret', 'agent', 'mission', 'disguise'] },
      { target: 'Space movie', taboo: ['stars', 'planet', 'aliens', 'spaceship'] },
      { target: 'Musical', taboo: ['songs', 'dance', 'sing', 'stage'] },
      { target: 'Western', taboo: ['cowboy', 'horse', 'sheriff', 'saloon'] },
      { target: 'Reality show', taboo: ['contestants', 'drama', 'vote', 'cameras'] },
      { target: 'Subtitles', taboo: ['words', 'translation', 'screen', 'bottom'] },
      { target: 'Soundtrack', taboo: ['music', 'songs', 'score', 'film'] },
      { target: 'Movie star', taboo: ['famous', 'actor', 'red carpet', 'Hollywood'] },
      { target: 'Time travel movie', taboo: ['past', 'future', 'machine', 'paradox'] },
    ],
  },
  {
    name: 'Family Taboo',
    engine: 'TABOO',
    pack: 2,
    description: 'All-ages words from playgrounds, pets, and birthday parties. Made for family game night.',
    settings: {
      seconds: 60,
      pointsCorrect: 1,
      pointsPenaltySkip: 1,
      instructions:
        'Clue giver describes the target word without saying it or any forbidden word. Correct and Skip draw the next card; the timer keeps running until the turn ends.',
    },
    cards: [
      { target: 'Playground', taboo: ['slide', 'swing', 'kids', 'park'] },
      { target: 'Birthday party', taboo: ['cake', 'gifts', 'candles', 'balloons'] },
      { target: 'Snowman', taboo: ['snow', 'carrot', 'scarf', 'winter'] },
      { target: 'Toothbrush', taboo: ['teeth', 'paste', 'mouth', 'bathroom'] },
      { target: 'Bicycle', taboo: ['pedals', 'wheels', 'ride', 'helmet'] },
      { target: 'Bathtub', taboo: ['bubbles', 'soap', 'water', 'clean'] },
      { target: 'Puppy', taboo: ['dog', 'bark', 'tail', 'pet'] },
      { target: 'Rainbow', taboo: ['colors', 'rain', 'sky', 'arc'] },
      { target: 'School bus', taboo: ['yellow', 'kids', 'driver', 'wheels'] },
      { target: 'Picnic', taboo: ['basket', 'blanket', 'park', 'sandwiches'] },
      { target: 'Balloon', taboo: ['air', 'pop', 'float', 'party'] },
      { target: 'Ice cream truck', taboo: ['music', 'summer', 'treats', 'wheels'] },
      { target: 'Pillow fight', taboo: ['bed', 'feathers', 'soft', 'hit'] },
      { target: 'Board game', taboo: ['dice', 'pieces', 'rules', 'turn'] },
      { target: 'Roller coaster', taboo: ['fast', 'theme park', 'scream', 'tracks'] },
      { target: 'Firefighter', taboo: ['fire', 'hose', 'truck', 'rescue'] },
      { target: 'Dentist', taboo: ['teeth', 'chair', 'drill', 'checkup'] },
      { target: 'Zoo', taboo: ['animals', 'cages', 'lions', 'visit'] },
      { target: 'Kite', taboo: ['wind', 'string', 'fly', 'sky'] },
      { target: 'Sandcastle', taboo: ['beach', 'bucket', 'shovel', 'tide'] },
      { target: 'Lemonade stand', taboo: ['summer', 'cups', 'money', 'sidewalk'] },
      { target: 'Hide and seek', taboo: ['count', 'find', 'hiding', 'game'] },
      { target: 'Sleepover', taboo: ['friends', 'sleeping bag', 'night', 'movies'] },
      { target: 'Trick or treat', taboo: ['Halloween', 'candy', 'costume', 'door'] },
    ],
  },
  {
    name: 'Movie Night Sprint',
    engine: 'TIMER_PROMPT',
    pack: 2,
    description: 'A cinema-themed round of rapid-fire name-three prompts. Lights, camera, panic!',
    settings: {
      seconds: 12,
      pointsPerPass: 1,
      penaltyForFail: true,
      instructions:
        'Start the timer, then name three things before time runs out. Pass scores a point and moves to the next player; a fail costs a point.',
    },
    cards: [
      { prompt: 'Name three movie snacks' },
      { prompt: 'Name three animated movies' },
      { prompt: 'Name three superheroes' },
      { prompt: 'Name three movie villains' },
      { prompt: 'Name three things you see at a cinema' },
      { prompt: 'Name three movie genres' },
      { prompt: 'Name three Pixar movies' },
      { prompt: 'Name three actors from action movies' },
      { prompt: 'Name three movies with a love story' },
      { prompt: 'Name three jobs on a film crew' },
      { prompt: 'Name three scary movie monsters' },
      { prompt: 'Name three movies set in space' },
    ],
  },
  {
    name: 'Movie & Music Quiz',
    engine: 'QUIZ',
    pack: 2,
    description: 'Twelve pop-culture questions about films, songs, and the people who make them.',
    settings: {
      seconds: 20,
      pointsCorrect: 1,
      instructions: 'Pick the correct option before the timer runs out. Reveal the answer to see who got it right.',
    },
    cards: [
      {
        question: 'Who directed the movie "Jaws"?',
        options: ['Steven Spielberg', 'George Lucas', 'Martin Scorsese', 'James Cameron'],
        correctIndex: 0,
      },
      {
        question: 'Which band sang "Hey Jude"?',
        options: ['The Beatles', 'The Rolling Stones', 'Queen', 'ABBA'],
        correctIndex: 0,
      },
      {
        question: 'Who is the snow queen in Disney\'s "Frozen"?',
        options: ['Anna', 'Elsa', 'Ariel', 'Belle'],
        correctIndex: 1,
      },
      {
        question: 'Which movie features the song "My Heart Will Go On"?',
        options: ['Titanic', 'The Lion King', 'Grease', 'Frozen'],
        correctIndex: 0,
      },
      {
        question: 'How many strings does a standard guitar have?',
        options: ['Four', 'Five', 'Six', 'Seven'],
        correctIndex: 2,
      },
      {
        question: 'Which animated film features a lion cub named Simba?',
        options: ['Madagascar', 'The Lion King', 'Finding Nemo', 'Shrek'],
        correctIndex: 1,
      },
      {
        question: 'Who composed the "Star Wars" theme?',
        options: ['John Williams', 'Hans Zimmer', 'Ludwig van Beethoven', 'Wolfgang Amadeus Mozart'],
        correctIndex: 0,
      },
      {
        question: "Which singer is known as the 'Queen of Pop'?",
        options: ['Madonna', 'Adele', 'Beyoncé', 'Taylor Swift'],
        correctIndex: 0,
      },
      {
        question: 'Which instrument has black and white keys?',
        options: ['Guitar', 'Piano', 'Flute', 'Trumpet'],
        correctIndex: 1,
      },
      {
        question: 'What kind of animal is Pikachu?',
        options: ['Cat', 'Mouse', 'Rabbit', 'Fox'],
        correctIndex: 1,
      },
      {
        question: 'Which film series features a wizarding school called Hogwarts?',
        options: ['Harry Potter', 'The Lord of the Rings', 'Star Wars', 'Narnia'],
        correctIndex: 0,
      },
      {
        question: 'Which music award is shaped like a gramophone?',
        options: ['Grammy', 'Oscar', 'Tony', 'Emmy'],
        correctIndex: 0,
      },
    ],
  },
  {
    name: 'This or That',
    engine: 'POLL',
    pack: 2,
    description: 'Ten quick either-or questions to reveal everyone\'s preferences. No wrong answers, just strong opinions.',
    settings: {
      showLiveResults: true,
      pointsPerVote: 0,
      instructions: 'Everyone votes once. The host reveals the results, closes the poll, and moves to the next question.',
    },
    cards: [
      { question: 'Cats or dogs?', options: ['Cats', 'Dogs'] },
      { question: 'Beach or mountains?', options: ['Beach', 'Mountains'] },
      { question: 'Sweet or salty?', options: ['Sweet', 'Salty'] },
      { question: 'Early bird or night owl?', options: ['Early bird', 'Night owl'] },
      { question: 'Text or call?', options: ['Text', 'Call'] },
      { question: 'Coffee or tea?', options: ['Coffee', 'Tea'] },
      { question: 'Movies at home or at the cinema?', options: ['At home', 'At the cinema'] },
      { question: 'Pancakes or waffles?', options: ['Pancakes', 'Waffles'] },
      { question: 'Summer or winter?', options: ['Summer', 'Winter'] },
      { question: 'Books or podcasts?', options: ['Books', 'Podcasts'] },
    ],
  },
  {
    name: 'Icebreaker Questions',
    engine: 'REVEAL',
    pack: 2,
    description: 'Twelve friendly discussion cards to get a new group talking and laughing.',
    settings: {
      seconds: 0,
      scoringMode: 'manual',
      instructions: 'Reveal a card when the group is ready. Go around the room, then hide it or advance to the next card. Award points for great answers if you like.',
    },
    cards: [
      {
        title: 'Time machine',
        text: 'If you could visit any year for one day, where would you go and why?',
        notes: 'Go around the room. Award a point for the most creative answer.',
      },
      {
        title: 'Hidden talent',
        text: "What is a skill you have that most people here don't know about?",
        notes: "Ask for a quick demo if they're up for it.",
      },
      {
        title: 'Desert island',
        text: 'You can bring three things to a desert island. What are they?',
        notes: 'Award a point for the most practical list.',
      },
      {
        title: 'Theme song',
        text: 'What song would play every time you walked into a room?',
        notes: 'Let them hum a few bars.',
      },
      {
        title: 'Unpopular opinion',
        text: 'What is a harmless opinion you hold that most people disagree with?',
        notes: 'Keep it light and friendly.',
      },
      {
        title: 'Best meal',
        text: "What is the best meal you've ever had, and where was it?",
        notes: 'Award a point for the most mouth-watering description.',
      },
      {
        title: 'Swap lives',
        text: 'If you could swap lives with anyone for a day, who would it be?',
        notes: 'Ask what they would do first.',
      },
      {
        title: 'Useless superpower',
        text: 'What is the most useless superpower you can imagine?',
        notes: 'Award a point for the funniest idea.',
      },
      {
        title: 'First job',
        text: 'What was your first job, or your first paid chore?',
        notes: 'Share your own answer first to get things going.',
      },
      {
        title: 'Emoji life',
        text: 'Which three emojis describe your week so far?',
        notes: 'Have others guess what each emoji means.',
      },
      {
        title: 'Movie remake',
        text: 'Which movie would you love to remake with your friends as the cast?',
        notes: 'Cast the room in the main roles.',
      },
      {
        title: 'Small win',
        text: 'What is one small win you had this week?',
        notes: "End on a high note and celebrate everyone's wins.",
      },
    ],
  },
];

function buildStarter(starter, id) {
  const raw = {
    schemaVersion: SCHEMA_VERSION,
    id,
    name: starter.name,
    engine: starter.engine,
    description: starter.description,
    settings: starter.settings,
    cards: starter.cards,
  };
  const result = validateGame(raw);
  if (!result.ok) {
    throw new Error(`Starter game "${starter.name}" is invalid: ${result.errors.join(' ')}`);
  }
  return result.game;
}

function starterPool(fromPack, untilPack) {
  return STARTERS.filter((starter) => {
    const pack = starter.pack ?? 1;
    return pack >= fromPack && pack <= untilPack;
  });
}

function starterIdentity(engine, name) {
  return `${engine}::${String(name || '').trim().toLowerCase()}`;
}

export function createStarterLibrary(idFactory = () => makeId('game')) {
  return starterPool(1, STARTER_PACK_VERSION).map((starter, index) => buildStarter(starter, idFactory(index)));
}

/**
 * Starter games from a pack range that are not already in the library
 * (matched by engine + name) and get fresh IDs.
 */
export function missingStarterGames(
  existingGames,
  { fromPack = 1, untilPack = STARTER_PACK_VERSION, idFactory = () => makeId('game') } = {},
) {
  const have = new Set(
    (Array.isArray(existingGames) ? existingGames : [])
      .filter((game) => game && typeof game === 'object')
      .map((game) => starterIdentity(game.engine, game.name)),
  );
  return starterPool(fromPack, untilPack)
    .filter((starter) => !have.has(starterIdentity(starter.engine, starter.name)))
    .map((starter, index) => buildStarter(starter, idFactory(index)));
}

// ---------------------------------------------------------------------------
// Draw pool helpers
// ---------------------------------------------------------------------------

function shuffle(items, rng = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const r = Math.min(0.999999999, Math.max(0, Number(rng()) || 0));
    const j = Math.floor(r * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function makeDrawPool(total, rng = Math.random) {
  const indices = [];
  for (let i = 0; i < total; i += 1) indices.push(i);
  return shuffle(indices, rng);
}

/**
 * Draw the next card index from the pool. When the pool is empty, it is
 * reshuffled from all cards, avoiding an immediate repeat of lastIndex when
 * there is more than one card.
 */
export function drawNext(pool, total, rng = Math.random, lastIndex = -1) {
  let nextPool = Array.isArray(pool) ? [...pool] : [];
  let reshuffled = false;
  if (nextPool.length === 0 && total > 0) {
    nextPool = makeDrawPool(total, rng);
    reshuffled = true;
    if (total > 1 && nextPool[nextPool.length - 1] === lastIndex) {
      const swapWith = nextPool.length - 2;
      [nextPool[swapWith], nextPool[nextPool.length - 1]] = [nextPool[nextPool.length - 1], nextPool[swapWith]];
    }
  }
  const index = nextPool.length > 0 ? nextPool.pop() : null;
  return { index, pool: nextPool, reshuffled };
}

export function reshufflePool(total, rng = Math.random, excludeIndex = -1) {
  const indices = [];
  for (let i = 0; i < total; i += 1) {
    if (total > 1 && i === excludeIndex) continue;
    indices.push(i);
  }
  return shuffle(indices, rng);
}

// ---------------------------------------------------------------------------
// Session creation
// ---------------------------------------------------------------------------

export function createSession(game, options = {}) {
  if (!game || !ENGINES[game.engine]) throw new Error('Cannot start a session for an unknown engine.');
  if (!Array.isArray(game.cards) || game.cards.length === 0) throw new Error('Cannot start a session without cards.');
  const settings = { ...getDefaultSettings(game.engine), ...(game.settings || {}) };
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const players = normalizePlayers(options.players);
  const base = { game, settings, rng, now, players };

  switch (game.engine) {
    case 'TIMER_PROMPT':
      return createTimerPrompt(base);
    case 'TABOO':
      return createTaboo(base);
    case 'QUIZ':
      return createQuiz(base);
    case 'POLL':
      return createPoll(base);
    case 'REVEAL':
      return createReveal(base);
    default:
      throw new Error(`Unsupported engine "${game.engine}".`);
  }
}

function createTimerPrompt({ game, rng, players }) {
  const total = game.cards.length;
  const draw = drawNext(makeDrawPool(total, rng), total, rng, -1);
  return {
    engine: 'TIMER_PROMPT',
    phase: 'ready',
    players,
    currentPlayerIndex: 0,
    currentCardIndex: draw.index,
    drawPool: draw.pool,
    cycle: 1,
    endsAt: null,
    history: [],
  };
}

function createTaboo({ game, rng }) {
  const total = game.cards.length;
  const draw = drawNext(makeDrawPool(total, rng), total, rng, -1);
  return {
    engine: 'TABOO',
    phase: 'ready',
    turnActive: false,
    teams: [
      { id: 'A', name: 'Team A', score: 0 },
      { id: 'B', name: 'Team B', score: 0 },
    ],
    activeTeamIndex: 0,
    turnNumber: 0,
    clueGiverId: null,
    currentCardIndex: draw.index,
    drawPool: draw.pool,
    cycle: 1,
    endsAt: null,
    turnStats: { correct: 0, skipped: 0 },
  };
}

function createQuiz({ game, rng, now, players, settings }) {
  const total = game.cards.length;
  const draw = drawNext(makeDrawPool(total, rng), total, rng, -1);
  return {
    engine: 'QUIZ',
    phase: 'question',
    players,
    currentCardIndex: draw.index,
    drawPool: draw.pool,
    cycle: 1,
    questionNumber: 1,
    endsAt: settings.seconds > 0 ? now + settings.seconds * 1000 : null,
    answers: {},
    scored: false,
    seenActionIds: [],
  };
}

function createPoll({ game, rng, players }) {
  const total = game.cards.length;
  const draw = drawNext(makeDrawPool(total, rng), total, rng, -1);
  return {
    engine: 'POLL',
    phase: 'open',
    players,
    currentCardIndex: draw.index,
    drawPool: draw.pool,
    cycle: 1,
    questionNumber: 1,
    votes: {},
    resultsRevealed: false,
    seenActionIds: [],
  };
}

function createReveal({ game, rng, players }) {
  const total = game.cards.length;
  const draw = drawNext(makeDrawPool(total, rng), total, rng, -1);
  return {
    engine: 'REVEAL',
    phase: 'hidden',
    players,
    currentCardIndex: draw.index,
    drawPool: draw.pool,
    cycle: 1,
    cardNumber: 1,
    endsAt: null,
  };
}

// ---------------------------------------------------------------------------
// Reducers (host/local state transitions; pure)
// ---------------------------------------------------------------------------

export function reduce(state, game, action, ctx = {}) {
  if (!state || state.engine !== game.engine) return state;
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
  const rng = typeof ctx.rng === 'function' ? ctx.rng : Math.random;
  const env = { ...ctx, now, rng, settings: { ...getDefaultSettings(game.engine), ...(game.settings || {}) }, game };
  switch (state.engine) {
    case 'TIMER_PROMPT':
      return reduceTimerPrompt(state, action, env);
    case 'TABOO':
      return reduceTaboo(state, action, env);
    case 'QUIZ':
      return reduceQuiz(state, action, env);
    case 'POLL':
      return reducePoll(state, action, env);
    case 'REVEAL':
      return reduceReveal(state, action, env);
    default:
      return state;
  }
}

function reduceTimerPrompt(state, action, { game, settings, now, rng }) {
  const total = game.cards.length;
  switch (action) {
    case 'start': {
      let { currentCardIndex, drawPool, cycle } = state;
      if (currentCardIndex == null) {
        const draw = drawNext(drawPool, total, rng, currentCardIndex);
        currentCardIndex = draw.index;
        drawPool = draw.pool;
        cycle += draw.reshuffled ? 1 : 0;
      }
      return {
        ...state,
        currentCardIndex,
        drawPool,
        cycle,
        phase: 'running',
        endsAt: now + Math.max(1, settings.seconds) * 1000,
      };
    }
    case 'pass':
    case 'fail': {
      if (state.currentCardIndex == null || state.players.length === 0) return state;
      const playerIndex = state.currentPlayerIndex % state.players.length;
      const delta =
        action === 'pass'
          ? settings.pointsPerPass
          : settings.penaltyForFail
            ? -settings.pointsPerPass
            : 0;
      const players = state.players.map((player, index) =>
        index === playerIndex ? { ...player, score: player.score + delta } : player,
      );
      const prevCardIndex = state.currentCardIndex;
      const draw = drawNext(state.drawPool, total, rng, prevCardIndex);
      const entry = {
        playerIndex,
        delta,
        prev: {
          currentPlayerIndex: state.currentPlayerIndex,
          currentCardIndex: prevCardIndex,
          drawPool: [...state.drawPool],
          cycle: state.cycle,
        },
      };
      return {
        ...state,
        players,
        currentPlayerIndex: (playerIndex + 1) % state.players.length,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        phase: 'ready',
        endsAt: null,
        history: [...state.history, entry].slice(-20),
      };
    }
    case 'next': {
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      return {
        ...state,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        phase: 'ready',
        endsAt: null,
      };
    }
    case 'undo': {
      if (!state.history || state.history.length === 0) return state;
      const entry = state.history[state.history.length - 1];
      const players = state.players.map((player, index) =>
        index === entry.playerIndex ? { ...player, score: player.score - entry.delta } : player,
      );
      return {
        ...state,
        players,
        currentPlayerIndex: entry.prev.currentPlayerIndex,
        currentCardIndex: entry.prev.currentCardIndex,
        drawPool: [...entry.prev.drawPool],
        cycle: entry.prev.cycle,
        phase: 'ready',
        endsAt: null,
        history: state.history.slice(0, -1),
      };
    }
    case 'reshuffle':
      return {
        ...state,
        drawPool: reshufflePool(total, rng, state.currentCardIndex),
        cycle: state.cycle + 1,
      };
    default:
      return state;
  }
}

function finishTabooTurn(state) {
  return {
    ...state,
    phase: 'turnOver',
    turnActive: false,
    endsAt: null,
    clueGiverId: null,
    currentCardIndex: null,
    activeTeamIndex: (state.activeTeamIndex + 1) % state.teams.length,
  };
}

function reduceTaboo(state, action, ctx) {
  const { game, settings, now, rng, participants } = ctx;
  const total = game.cards.length;
  switch (action) {
    case 'startTurn': {
      if (state.turnActive) return state;
      let { currentCardIndex, drawPool, cycle } = state;
      if (currentCardIndex == null) {
        const draw = drawNext(drawPool, total, rng, -1);
        currentCardIndex = draw.index;
        drawPool = draw.pool;
        cycle += draw.reshuffled ? 1 : 0;
      }
      const roster = Array.isArray(participants) ? participants.filter((p) => p && p.id) : [];
      const clueGiverId = roster.length > 0 ? roster[state.turnNumber % roster.length].id : null;
      return {
        ...state,
        phase: 'turn',
        turnActive: true,
        currentCardIndex,
        drawPool,
        cycle,
        clueGiverId,
        turnNumber: state.turnNumber + 1,
        endsAt: now + Math.max(1, settings.seconds) * 1000,
        turnStats: { correct: 0, skipped: 0 },
      };
    }
    case 'correct':
    case 'skip': {
      if (!state.turnActive || state.currentCardIndex == null) return state;
      const delta = action === 'correct' ? settings.pointsCorrect : -settings.pointsPenaltySkip;
      const teams = state.teams.map((team, index) =>
        index === state.activeTeamIndex ? { ...team, score: team.score + delta } : team,
      );
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      return {
        ...state,
        teams,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        turnStats: {
          correct: state.turnStats.correct + (action === 'correct' ? 1 : 0),
          skipped: state.turnStats.skipped + (action === 'skip' ? 1 : 0),
        },
      };
    }
    case 'nextCard': {
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      const base = {
        ...state,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
      };
      if (state.turnActive) return base;
      return { ...base, phase: 'ready', clueGiverId: null };
    }
    case 'endTurn': {
      if (!state.turnActive) return state;
      return finishTabooTurn(state);
    }
    case 'reshuffle':
      return {
        ...state,
        drawPool: reshufflePool(total, rng, state.currentCardIndex),
        cycle: state.cycle + 1,
      };
    default:
      return state;
  }
}

function quizKey(state) {
  return `${state.cycle}:${state.questionNumber}:${state.currentCardIndex}`;
}

function pollKey(state) {
  return `${state.cycle}:${state.questionNumber}:${state.currentCardIndex}`;
}

function revealQuizState(state, game) {
  if (state.phase === 'reveal') return state;
  const card = cardAt(game, state.currentCardIndex);
  const settings = { ...getDefaultSettings('QUIZ'), ...(game.settings || {}) };
  let players = state.players.map((player) => ({ ...player }));
  if (card && !state.scored) {
    for (const [playerId, answer] of Object.entries(state.answers || {})) {
      if (answer.optionIndex !== card.correctIndex) continue;
      const existing = players.find((player) => player.id === playerId);
      if (existing) existing.score += settings.pointsCorrect;
      else players.push({ id: playerId, name: answer.name || 'Player', score: settings.pointsCorrect });
    }
  }
  return {
    ...state,
    phase: 'reveal',
    endsAt: null,
    scored: true,
    players,
  };
}

function reduceQuiz(state, action, { game, settings, now, rng }) {
  const total = game.cards.length;
  if (action && typeof action === 'object' && action.type === 'adjustScore') {
    const delta = Number.isInteger(action.delta) ? action.delta : 0;
    if (!delta) return state;
    return {
      ...state,
      players: state.players.map((player) =>
        player.id === action.playerId ? { ...player, score: Math.max(0, player.score + delta) } : player,
      ),
    };
  }
  switch (action) {
    case 'reveal':
      return revealQuizState(state, game);
    case 'next': {
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      return {
        ...state,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        questionNumber: state.questionNumber + 1,
        phase: 'question',
        endsAt: settings.seconds > 0 ? now + settings.seconds * 1000 : null,
        answers: {},
        scored: false,
      };
    }
    case 'reshuffle':
      return {
        ...state,
        drawPool: reshufflePool(total, rng, state.currentCardIndex),
        cycle: state.cycle + 1,
      };
    default:
      return state;
  }
}

function reducePoll(state, action, { game, rng }) {
  const total = game.cards.length;
  switch (action) {
    case 'reveal':
      return state.resultsRevealed ? state : { ...state, resultsRevealed: true };
    case 'close':
      return state.phase === 'closed' && state.resultsRevealed
        ? state
        : { ...state, phase: 'closed', resultsRevealed: true };
    case 'next': {
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      return {
        ...state,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        questionNumber: state.questionNumber + 1,
        phase: 'open',
        votes: {},
        resultsRevealed: false,
      };
    }
    case 'reshuffle':
      return {
        ...state,
        drawPool: reshufflePool(total, rng, state.currentCardIndex),
        cycle: state.cycle + 1,
      };
    default:
      return state;
  }
}

function reduceReveal(state, action, { game, settings, now, rng }) {
  const total = game.cards.length;
  if (action && typeof action === 'object' && action.type === 'score') {
    if (settings.scoringMode !== 'manual') return state;
    const delta = Number.isInteger(action.delta) ? action.delta : 0;
    if (!delta) return state;
    return {
      ...state,
      players: state.players.map((player) =>
        player.id === action.playerId ? { ...player, score: Math.max(0, player.score + delta) } : player,
      ),
    };
  }
  switch (action) {
    case 'reveal': {
      if (state.phase !== 'hidden') return state;
      return {
        ...state,
        phase: 'revealed',
        endsAt: settings.seconds > 0 ? now + settings.seconds * 1000 : null,
      };
    }
    case 'hide':
      return state.phase === 'hidden' ? state : { ...state, phase: 'hidden', endsAt: null };
    case 'next': {
      const draw = drawNext(state.drawPool, total, rng, state.currentCardIndex);
      return {
        ...state,
        currentCardIndex: draw.index,
        drawPool: draw.pool,
        cycle: state.cycle + (draw.reshuffled ? 1 : 0),
        cardNumber: state.cardNumber + 1,
        phase: 'hidden',
        endsAt: null,
      };
    }
    case 'reshuffle':
      return {
        ...state,
        drawPool: reshufflePool(total, rng, state.currentCardIndex),
        cycle: state.cycle + 1,
      };
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Timers (absolute endsAt only)
// ---------------------------------------------------------------------------

export function advanceTimers(state, game, now = Date.now()) {
  if (!state || state.endsAt == null || now < state.endsAt) return { state, changed: false };
  switch (state.engine) {
    case 'TIMER_PROMPT':
      if (state.phase === 'running') {
        return { state: { ...state, phase: 'timeUp', endsAt: null }, changed: true };
      }
      return { state, changed: false };
    case 'TABOO':
      if (state.turnActive) {
        return { state: finishTabooTurn(state), changed: true };
      }
      return { state, changed: false };
    case 'QUIZ':
      if (state.phase === 'question') {
        return { state: revealQuizState(state, game), changed: true };
      }
      return { state, changed: false };
    case 'REVEAL':
      if (state.phase === 'revealed') {
        return { state: { ...state, phase: 'timeUp', endsAt: null }, changed: true };
      }
      return { state, changed: false };
    default:
      return { state, changed: false };
  }
}

// ---------------------------------------------------------------------------
// Participants (online rooms)
// ---------------------------------------------------------------------------

export function syncParticipants(state, game, participants) {
  if (!state || !Array.isArray(state.players) || !Array.isArray(participants)) {
    return { state, changed: false };
  }
  let changed = false;
  const players = state.players.map((player) => ({ ...player }));
  for (const participant of participants) {
    if (!participant || typeof participant.id !== 'string' || !participant.id) continue;
    const name = String(participant.name || 'Player').trim() || 'Player';
    const existing = players.find((player) => player.id === participant.id);
    if (!existing) {
      players.push({ id: participant.id, name, score: 0 });
      changed = true;
    } else if (existing.name !== name) {
      existing.name = name;
      changed = true;
    }
  }
  return changed ? { state: { ...state, players }, changed: true } : { state, changed: false };
}

// ---------------------------------------------------------------------------
// Guest actions (QUIZ answers, POLL votes) with actionId de-duplication
// ---------------------------------------------------------------------------

export function ingestGuestAction(state, game, participant, action, now = Date.now()) {
  if (!participant || typeof participant.id !== 'string' || !participant.id) {
    return { state, changed: false, accepted: false, duplicate: false, reason: 'Missing participant.' };
  }
  if (!action || typeof action !== 'object' || typeof action.actionId !== 'string' || !action.actionId.trim()) {
    return { state, changed: false, accepted: false, duplicate: false, reason: 'Action is missing a unique actionId.' };
  }
  if (state.engine !== 'QUIZ' && state.engine !== 'POLL') {
    return { state, changed: false, accepted: false, duplicate: false, reason: 'This engine is controlled by the host.' };
  }
  const seen = Array.isArray(state.seenActionIds) ? state.seenActionIds : [];
  if (seen.includes(action.actionId)) {
    return { state, changed: false, accepted: false, duplicate: true, reason: 'Duplicate actionId.' };
  }

  const base = { ...state, seenActionIds: [...seen, action.actionId].slice(-300) };
  const result =
    state.engine === 'QUIZ'
      ? applyQuizAnswer(base, game, participant, action)
      : applyPollVote(base, game, participant, action);

  if (!result.accepted) {
    return { state: base, changed: false, accepted: false, duplicate: false, reason: result.reason };
  }
  return { state: result.state, changed: true, accepted: true, duplicate: false, reason: null };
}

function ensurePlayer(players, participant) {
  if (players.some((player) => player.id === participant.id)) return players;
  return [...players, { id: participant.id, name: String(participant.name || 'Player').trim() || 'Player', score: 0 }];
}

function applyQuizAnswer(state, game, participant, action) {
  if (action.type !== 'ANSWER') return { accepted: false, reason: 'Unsupported action for QUIZ.' };
  if (state.phase !== 'question') return { accepted: false, reason: 'The question is already closed.' };
  if (action.questionKey !== quizKey(state)) return { accepted: false, reason: 'That question is no longer active.' };
  const card = cardAt(game, state.currentCardIndex);
  if (!card) return { accepted: false, reason: 'No active question.' };
  if (typeof action.optionIndex !== 'number' || !Number.isInteger(action.optionIndex)) {
    return { accepted: false, reason: 'Invalid answer option.' };
  }
  if (action.optionIndex < 0 || action.optionIndex >= card.options.length) {
    return { accepted: false, reason: 'Invalid answer option.' };
  }
  if (state.answers[participant.id]) return { accepted: false, reason: 'This player already answered.' };

  const answers = {
    ...state.answers,
    [participant.id]: {
      optionIndex: action.optionIndex,
      actionId: action.actionId,
      name: String(participant.name || 'Player').trim() || 'Player',
    },
  };
  return {
    accepted: true,
    state: { ...state, answers, players: ensurePlayer(state.players, participant) },
  };
}

function applyPollVote(state, game, participant, action) {
  if (action.type !== 'VOTE') return { accepted: false, reason: 'Unsupported action for POLL.' };
  if (state.phase !== 'open') return { accepted: false, reason: 'This poll is closed.' };
  if (action.pollKey !== pollKey(state)) return { accepted: false, reason: 'That poll is no longer active.' };
  const card = cardAt(game, state.currentCardIndex);
  if (!card) return { accepted: false, reason: 'No active poll.' };
  if (typeof action.optionIndex !== 'number' || !Number.isInteger(action.optionIndex)) {
    return { accepted: false, reason: 'Invalid poll option.' };
  }
  if (action.optionIndex < 0 || action.optionIndex >= card.options.length) {
    return { accepted: false, reason: 'Invalid poll option.' };
  }
  if (state.votes[participant.id] !== undefined) return { accepted: false, reason: 'This player already voted.' };

  const settings = { ...getDefaultSettings('POLL'), ...(game.settings || {}) };
  let players = ensurePlayer(state.players, participant);
  if (settings.pointsPerVote > 0) {
    players = players.map((player) =>
      player.id === participant.id ? { ...player, score: player.score + settings.pointsPerVote } : player,
    );
  }
  return {
    accepted: true,
    state: {
      ...state,
      votes: { ...state.votes, [participant.id]: action.optionIndex },
      players,
    },
  };
}

// ---------------------------------------------------------------------------
// Public (broadcastable) session views — never include full decks or secrets
// ---------------------------------------------------------------------------

function publicPlayers(players) {
  return (players || []).map((player) => ({ id: player.id, name: player.name, score: player.score }));
}

export function publicView(game, state) {
  const settings = { ...getDefaultSettings(game.engine), ...(game.settings || {}) };
  const card = cardAt(game, state.currentCardIndex);
  const players = publicPlayers(state.players);
  const base = {
    engine: game.engine,
    gameName: game.name,
    cardsRemaining: Array.isArray(state.drawPool) ? state.drawPool.length : 0,
    cycle: state.cycle || 1,
    instructions: settings.instructions || '',
  };

  switch (game.engine) {
    case 'TIMER_PROMPT': {
      const current = state.players[state.currentPlayerIndex % Math.max(1, state.players.length)] || null;
      return {
        ...base,
        phase: state.phase,
        prompt: card ? card.prompt : '',
        cardKey: `${state.cycle}:${state.currentCardIndex}`,
        players,
        currentPlayerId: current ? current.id : null,
        currentPlayerName: current ? current.name : '',
        endsAt: state.phase === 'running' ? state.endsAt : null,
        seconds: settings.seconds,
        pointsPerPass: settings.pointsPerPass,
        penaltyForFail: settings.penaltyForFail,
      };
    }
    case 'TABOO': {
      const activeTeam = state.teams[state.activeTeamIndex] || state.teams[0];
      return {
        ...base,
        phase: state.phase,
        turnActive: state.turnActive,
        teams: state.teams.map((team) => ({ id: team.id, name: team.name, score: team.score })),
        activeTeamIndex: state.activeTeamIndex,
        activeTeamName: activeTeam ? activeTeam.name : 'Team A',
        clueGiverId: state.turnActive ? state.clueGiverId : null,
        turnNumber: state.turnNumber,
        turnKey: `${state.turnNumber}:${state.currentCardIndex}`,
        endsAt: state.turnActive ? state.endsAt : null,
        seconds: settings.seconds,
        pointsCorrect: settings.pointsCorrect,
        pointsPenaltySkip: settings.pointsPenaltySkip,
        turnStats: { correct: state.turnStats.correct, skipped: state.turnStats.skipped },
      };
    }
    case 'QUIZ': {
      const revealed = state.phase === 'reveal';
      return {
        ...base,
        phase: state.phase,
        questionNumber: state.questionNumber,
        questionKey: quizKey(state),
        question: card ? card.question : '',
        options: card ? [...card.options] : [],
        correctIndex: revealed && card ? card.correctIndex : null,
        players,
        answeredPlayerIds: Object.keys(state.answers || {}),
        answers: revealed
          ? Object.entries(state.answers || {}).map(([playerId, answer]) => ({
              playerId,
              optionIndex: answer.optionIndex,
              correct: !!card && answer.optionIndex === card.correctIndex,
            }))
          : null,
        endsAt: state.phase === 'question' ? state.endsAt : null,
        seconds: settings.seconds,
        pointsCorrect: settings.pointsCorrect,
      };
    }
    case 'POLL': {
      const totalVotes = Object.keys(state.votes || {}).length;
      const visible = state.resultsRevealed || settings.showLiveResults;
      const tallies = visible && card ? card.options.map((_, index) => Object.values(state.votes || {}).filter((v) => v === index).length) : null;
      return {
        ...base,
        phase: state.phase,
        questionNumber: state.questionNumber,
        pollKey: pollKey(state),
        question: card ? card.question : '',
        options: card ? [...card.options] : [],
        showLiveResults: settings.showLiveResults,
        pointsPerVote: settings.pointsPerVote,
        resultsRevealed: state.resultsRevealed,
        tallies,
        totalVotes,
        votedPlayerIds: Object.keys(state.votes || {}),
        players,
      };
    }
    case 'REVEAL': {
      const shown = state.phase !== 'hidden';
      return {
        ...base,
        phase: state.phase,
        cardNumber: state.cardNumber,
        cardKey: `${state.cycle}:${state.cardNumber}:${state.currentCardIndex}`,
        title: shown && card ? card.title : null,
        text: shown && card ? card.text : null,
        endsAt: state.phase === 'revealed' ? state.endsAt : null,
        seconds: settings.seconds,
        scoringMode: settings.scoringMode,
        players,
      };
    }
    default:
      return base;
  }
}

/** Host/local helper: the full current card (includes notes for REVEAL). */
export function currentCard(game, state) {
  return cardAt(game, state.currentCardIndex);
}

/** Host helper: key used to validate a TABOO secret card against the public turn. */
export function tabooTurnKey(state) {
  return `${state.turnNumber}:${state.currentCardIndex}`;
}
