// DeckNight app shell, routing, editor, local play, and online room UI.
// All user-supplied content is rendered via textContent / DOM nodes, never raw HTML.

import { MAX_PLAYERS_PER_ROOM, VERSION } from './config.js';
import {
  ENGINES,
  ENGINE_IDS,
  SCHEMA_VERSION,
  advanceTimers,
  buildImportTemplate,
  createBackup,
  createSession,
  currentCard,
  duplicateGame,
  getDefaultSettings,
  ingestGuestAction,
  makeBlankCard,
  makeId,
  mergeImportedGames,
  missingStarterGames,
  parseBackupImport,
  parseGameImport,
  publicView,
  reduce as reduceEngine,
  replaceImportedGames,
  syncParticipants,
  tabooTurnKey,
  validateGame,
} from './engines.js';
import { clearRoomHash, enterPlayroom, parseInviteHash, setRoomHash, buildRoomLink } from './online.js';
import { loadLibrary, saveLibrary } from './storage.js';

// ---------------------------------------------------------------------------
// App state & diagnostics
// ---------------------------------------------------------------------------

const appState = {
  screen: 'home',
  library: [],
  editingId: null,
  local: null,
  online: null,
  invitePrompt: null,
  importState: freshImportState(),
  backupState: freshBackupState(),
};

const diagnostics = [];
let toastTimer = null;
let pendingSave = false;
let saveTimer = null;

function diag(level, source, message) {
  const line = `${new Date().toISOString()} [${level}] ${source}: ${message}`;
  diagnostics.push(line);
  if (diagnostics.length > 80) diagnostics.shift();
  const pre = document.getElementById('diag-log');
  if (pre) pre.textContent = diagnostics.join('\n');
}

function showError(message, source = 'App') {
  const text = typeof message === 'string' && message.trim() ? message.trim() : 'Unexpected error.';
  diag('error', source, text);
  const panel = document.getElementById('error-panel');
  const msg = document.getElementById('error-message');
  const src = document.getElementById('error-source');
  if (panel && msg) {
    msg.textContent = text;
    if (src) src.textContent = source;
    panel.hidden = false;
  } else {
    console.error(`[${source}] ${text}`);
  }
}

function toast(message) {
  const node = document.getElementById('toast');
  if (!node) return;
  node.textContent = String(message);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, 2600);
}

function installErrorHandlers() {
  window.addEventListener('error', (event) => {
    const message = event && event.message ? event.message : 'Unknown script error';
    showError(message, 'Script error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason;
    const message = reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection');
    showError(message, 'Unhandled rejection');
  });
  const dismiss = document.getElementById('error-dismiss');
  if (dismiss) {
    dismiss.addEventListener('click', () => {
      const panel = document.getElementById('error-panel');
      if (panel) panel.hidden = true;
    });
  }
}

// ---------------------------------------------------------------------------
// DOM helpers (safe: only text nodes / textContent for user data)
// ---------------------------------------------------------------------------

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  let deferredValue;
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') {
        for (const [dataKey, dataValue] of Object.entries(value)) {
          if (dataValue !== undefined && dataValue !== null) node.dataset[dataKey] = String(dataValue);
        }
      } else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'value') deferredValue = value;
      else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'readOnly') {
        node[key] = !!value;
      } else {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  appendChildren(node, children);
  if (deferredValue !== undefined) {
    try {
      node.value = deferredValue;
    } catch {
      // Some elements (or DOM implementations) expose value as read-only.
    }
  }
  return node;
}

function clearNode(node) {
  if (node) node.replaceChildren();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function trimTo(value, max) {
  const text = String(value ?? '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function slugify(text) {
  const slug = String(text || 'decknight')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return slug || 'decknight';
}

function formatRemaining(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatSeconds(seconds) {
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}

function findPlayerName(players, id) {
  if (!id || !Array.isArray(players)) return '';
  const found = players.find((player) => player.id === id);
  return found ? found.name : '';
}

function spinner(label = 'Loading') {
  return el('span', { class: 'spinner', role: 'status', 'aria-label': label });
}

// ---------------------------------------------------------------------------
// Clipboard, downloads, modal & confirm helpers
// ---------------------------------------------------------------------------

async function copyText(text, okMessage = 'Copied') {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      toast(okMessage);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = el('textarea', { class: 'clipboard-proxy', readonly: true, 'aria-hidden': 'true' }, value);
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (ok) {
      toast(okMessage);
      return true;
    }
  } catch {
    // Show a readable error below.
  }
  showError('Could not copy automatically. Select the text and copy it manually.', 'Clipboard');
  return false;
}

function downloadText(filename, text, mime = 'application/json') {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: filename, class: 'visually-hidden' }, filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`Downloaded ${filename}`);
  } catch (error) {
    showError(error && error.message ? error.message : 'Could not download the file.', 'Download');
  }
}

function showConfirm({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    if (!root) {
      resolve(window.confirm(message));
      return;
    }
    const onKey = (event) => {
      if (event.key === 'Escape') close(false);
    };
    const overlay = el(
      'div',
      {
        class: 'modal-backdrop',
        onClick: (event) => {
          if (event.target === overlay) close(false);
        },
      },
      el(
        'div',
        { class: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        el('h2', { class: 'modal-title' }, title),
        el('p', { class: 'modal-message' }, message),
        el(
          'div',
          { class: 'modal-actions' },
          el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => close(false) }, cancelLabel),
          el(
            'button',
            {
              type: 'button',
              class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
              onClick: () => close(true),
            },
            confirmLabel,
          ),
        ),
      ),
    );
    function close(value) {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(value);
    }
    document.addEventListener('keydown', onKey);
    root.appendChild(overlay);
    const cancelButton = overlay.querySelector('.btn-ghost');
    if (cancelButton) cancelButton.focus();
  });
}

function showExportDialog(title, json, filename) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  let overlay;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  const area = el('textarea', {
    class: 'field-input export-json',
    rows: 14,
    readonly: true,
    'aria-label': 'Exported JSON',
    value: json,
  });
  overlay = el(
    'div',
    {
      class: 'modal-backdrop',
      onClick: (event) => {
        if (event.target === overlay) close();
      },
    },
    el(
      'div',
      { class: 'modal-card modal-wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('h2', { class: 'modal-title' }, title),
      el('p', { class: 'modal-message' }, 'Copy the JSON or download it as a file.'),
      area,
      el(
        'div',
        { class: 'modal-actions' },
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: close }, 'Close'),
        el('button', { type: 'button', class: 'btn btn-secondary', onClick: () => copyText(json, 'JSON copied') }, 'Copy JSON'),
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => downloadText(filename, json) }, 'Download .json'),
      ),
    ),
  );
  document.addEventListener('keydown', onKey);
  root.appendChild(overlay);
  area.focus();
  area.select();
}

// ---------------------------------------------------------------------------
// Library persistence
// ---------------------------------------------------------------------------

function getGame(id) {
  return appState.library.find((game) => game.id === id) || null;
}

function persistLibrary() {
  const result = saveLibrary(appState.library);
  if (!result.ok) showError(result.error, 'Storage');
  return result.ok;
}

function queueLibrarySave() {
  pendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flushLibrarySave(), 200);
  const status = document.getElementById('autosave-status');
  if (status) status.textContent = 'Saving…';
}

function flushLibrarySave() {
  if (!pendingSave) return true;
  pendingSave = false;
  clearTimeout(saveTimer);
  const ok = persistLibrary();
  const status = document.getElementById('autosave-status');
  if (status) status.textContent = ok ? 'Saved automatically' : 'Not saved — see error';
  return ok;
}

function saveNow() {
  pendingSave = false;
  clearTimeout(saveTimer);
  const ok = persistLibrary();
  const status = document.getElementById('autosave-status');
  if (status) status.textContent = ok ? 'Saved automatically' : 'Not saved — see error';
  return ok;
}

// ---------------------------------------------------------------------------
// Shell, navigation & global render
// ---------------------------------------------------------------------------

function buildShell() {
  const app = document.getElementById('app');
  if (!app) return;
  app.replaceChildren(
    el(
      'div',
      { class: 'app-shell' },
      el('div', { id: 'screen', class: 'screen' }),
      el(
        'footer',
        { class: 'site-footer' },
        el(
          'div',
          { class: 'footer-row' },
          el('span', { class: 'footer-brand' }, 'DeckNight'),
          el('span', { class: 'footer-version' }, `v${VERSION}`),
        ),
        el('p', { class: 'footer-note' }, 'Local-first party games. Online rooms are powered by Playroom Kit.'),
        el(
          'details',
          { class: 'diagnostics' },
          el('summary', {}, 'Diagnostics'),
          el(
            'p',
            { class: 'diag-meta' },
            `v${VERSION} · ${navigator.onLine ? 'online' : 'offline'} · ${location.protocol}//${location.host || 'local'}`,
          ),
          el('pre', { id: 'diag-log', class: 'diag-log' }, diagnostics.join('\n') || 'No events yet.'),
        ),
      ),
    ),
  );
}

function navigate(screen) {
  flushLibrarySave();
  if (appState.screen === 'online' && screen !== 'online' && appState.online) {
    // Leaving the online screen is always handled explicitly through leaveOnline/returnHomeFresh.
    return;
  }
  appState.screen = screen;
  render();
  window.scrollTo(0, 0);
}

function render() {
  const screen = document.getElementById('screen');
  if (!screen) return;
  let content;
  switch (appState.screen) {
    case 'new':
      content = [renderNewGame()];
      break;
    case 'edit':
      content = [renderEditor()];
      break;
    case 'play':
      content = [renderPlay()];
      break;
    case 'online':
      content = [renderOnline()];
      break;
    case 'import':
      content = [renderImport()];
      break;
    case 'backup':
      content = [renderBackup()];
      break;
    case 'home':
    default:
      content = [renderHome()];
      break;
  }
  screen.replaceChildren(...content);
}

function screenHeader({ title, subtitle = '', back = null, actions = null }) {
  return el(
    'header',
    { class: 'screen-header' },
    el(
      'div',
      { class: 'screen-header-main' },
      back
        ? el(
            'button',
            {
              type: 'button',
              class: 'btn btn-icon btn-secondary',
              'aria-label': back.label || 'Back',
              onClick: back.onClick,
            },
            '←',
          )
        : null,
      el(
        'div',
        { class: 'screen-title-wrap' },
        el('h1', { class: 'screen-title' }, title),
        subtitle ? el('p', { class: 'screen-subtitle' }, subtitle) : null,
      ),
    ),
    actions ? el('div', { class: 'screen-header-actions' }, actions) : null,
  );
}

// ---------------------------------------------------------------------------
// Shared chips, badges & summaries
// ---------------------------------------------------------------------------

function engineBadge(engineId) {
  const engine = ENGINES[engineId];
  if (!engine) return el('span', { class: 'badge badge-muted' }, 'Unknown engine');
  return el('span', { class: 'badge badge-engine' }, `${engine.icon} ${engine.name}`);
}

function summaryChips(game) {
  const engine = ENGINES[game.engine];
  if (!engine) return [];
  const s = { ...getDefaultSettings(game.engine), ...(game.settings || {}) };
  switch (game.engine) {
    case 'TIMER_PROMPT':
      return [
        `${s.seconds}s per prompt`,
        `Pass +${s.pointsPerPass}`,
        s.penaltyForFail ? `Fail −${s.pointsPerPass}` : 'No fail penalty',
      ];
    case 'TABOO':
      return [`${s.seconds}s turns`, `Correct +${s.pointsCorrect}`, `Skip −${s.pointsPenaltySkip}`];
    case 'QUIZ':
      return [s.seconds > 0 ? `${s.seconds}s per question` : 'No timer', `Correct +${s.pointsCorrect}`];
    case 'POLL':
      return [
        s.showLiveResults ? 'Live results' : 'Hidden until reveal',
        s.pointsPerVote > 0 ? `+${s.pointsPerVote} per vote` : 'No scoring',
      ];
    case 'REVEAL':
      return [
        s.seconds > 0 ? `${s.seconds}s timer` : 'No timer',
        s.scoringMode === 'manual' ? 'Manual scoring' : 'No scoring',
      ];
    default:
      return [];
  }
}

function rulesDetails(text) {
  if (!text) return null;
  return el('details', { class: 'rules' }, el('summary', {}, 'How to play'), el('p', {}, text));
}

function timerBox({ label = 'TIMER', endsAt = null, idleText = '', stateClass = '' }) {
  const live = endsAt !== null && endsAt !== undefined;
  return el(
    'div',
    { class: `timer-box ${live ? 'is-live' : ''} ${stateClass}`.trim() },
    el('span', { class: 'timer-label' }, label),
    live
      ? el('span', { class: 'timer-value', dataset: { timerEnds: String(endsAt) } }, formatRemaining(endsAt - Date.now()))
      : el('span', { class: 'timer-value is-idle' }, idleText),
  );
}

function scoreboardBlock(players, { title = 'Scores', currentId = null, adjust = null } = {}) {
  const list = Array.isArray(players) ? players : [];
  return el(
    'section',
    { class: 'panel scoreboard' },
    el('h3', { class: 'panel-title' }, title),
    list.length
      ? el(
          'div',
          { class: 'score-list' },
          list.map((player) =>
            el(
              'div',
              { class: `score-row ${player.id === currentId ? 'is-current' : ''}`.trim() },
              el('span', { class: 'score-name' }, player.name, player.id === currentId ? ' ⭐' : ''),
              el('span', { class: 'score-value' }, String(player.score)),
              adjust
                ? el(
                    'span',
                    { class: 'score-buttons' },
                    el(
                      'button',
                      {
                        type: 'button',
                        class: 'btn btn-small btn-ghost',
                        'aria-label': `Minus one point for ${player.name}`,
                        onClick: () => adjust(player.id, -1),
                      },
                      '−1',
                    ),
                    el(
                      'button',
                      {
                        type: 'button',
                        class: 'btn btn-small btn-secondary',
                        'aria-label': `Plus one point for ${player.name}`,
                        onClick: () => adjust(player.id, 1),
                      },
                      '+1',
                    ),
                  )
                : null,
            ),
          ),
        )
      : el('p', { class: 'muted' }, 'No players yet.'),
  );
}

// ---------------------------------------------------------------------------
// Home screen
// ---------------------------------------------------------------------------

function renderHome() {
  const wrap = el('div', { class: 'home' });

  wrap.appendChild(
    el(
      'header',
      { class: 'hero' },
      el('p', { class: 'hero-kicker' }, '🎉 PARTY GAMES FOR SMALL GROUPS'),
      el('h1', { class: 'hero-title' }, 'DeckNight'),
      el(
        'p',
        { class: 'hero-tagline' },
        'Five game engines, your own decks, zero setup. Play on one phone or host a room for friends.',
      ),
    ),
  );

  if (appState.invitePrompt) {
    wrap.appendChild(renderInvitePrompt(appState.invitePrompt));
  }

  wrap.appendChild(
    el(
      'div',
      { class: 'quick-actions' },
      el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => navigate('new') }, '＋ New Game'),
      el('button', { type: 'button', class: 'btn btn-join btn-big', onClick: startJoinLobby }, '🔗 Join online'),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary',
          onClick: () => {
            appState.importState = freshImportState();
            navigate('import');
          },
        },
        '📥 Import game',
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary',
          onClick: () => {
            appState.backupState = freshBackupState();
            navigate('backup');
          },
        },
        '💾 Backup & restore',
      ),
    ),
  );

  const sectionHead = el(
    'div',
    { class: 'section-head' },
    el('h2', { class: 'section-title' }, `My Games (${appState.library.length})`),
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-small btn-ghost',
        onClick: addStarterPack,
      },
      '＋ Add missing starters',
    ),
  );
  wrap.appendChild(sectionHead);
  wrap.appendChild(
    el(
      'p',
      { class: 'section-note' },
      'Play locally = pass one phone around. Host online = friends join a Playroom room and see your deck live — they do not need a local copy.',
    ),
  );

  if (appState.library.length === 0) {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel empty-state' },
        el('h3', {}, 'No games yet'),
        el('p', { class: 'muted' }, 'Create a new game, import JSON, or add the built-in starter decks to start playing.'),
      ),
    );
  } else {
    const list = el('div', { class: 'game-list' });
    for (const game of appState.library) list.appendChild(renderGameCard(game));
    wrap.appendChild(list);
  }

  return wrap;
}

function renderInvitePrompt(invite) {
  return el(
    'section',
    { class: 'invite-card', 'aria-label': 'Room invitation' },
    el('div', { class: 'invite-icon', 'aria-hidden': 'true' }, '🎟️'),
    el(
      'div',
      { class: 'invite-body' },
      el('h2', { class: 'invite-title' }, `You're invited to room ${invite.roomCode}`),
      el(
        'p',
        { class: 'invite-text' },
        "Join through Playroom's lobby to enter the room. You do not need a copy of the deck on your phone.",
      ),
      el(
        'div',
        { class: 'invite-actions' },
        el(
          'button',
          { type: 'button', class: 'btn btn-join', onClick: () => joinInvite(invite.roomCode) },
          `Join room ${invite.roomCode}`,
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onClick: () => {
              appState.invitePrompt = null;
              clearRoomHash();
              render();
            },
          },
          'Not now',
        ),
      ),
    ),
  );
}

function renderGameCard(game) {
  const engine = ENGINES[game.engine];
  const validation = validateGame(game);
  const cardCount = Array.isArray(game.cards) ? game.cards.length : 0;
  return el(
    'article',
    { class: `game-card ${validation.ok ? '' : 'is-invalid'}`.trim(), dataset: { gameId: game.id } },
    el(
      'div',
      { class: 'game-card-top' },
      el('div', { class: 'game-icon', 'aria-hidden': 'true' }, engine ? engine.icon : '🎲'),
      el(
        'div',
        { class: 'game-card-heading' },
        el('h3', { class: 'game-name' }, game.name || 'Untitled game'),
        el(
          'div',
          { class: 'game-badges' },
          engineBadge(game.engine),
          el('span', { class: 'badge badge-muted' }, `${cardCount} ${cardCount === 1 ? 'card' : 'cards'}`),
          validation.ok ? null : el('span', { class: 'badge badge-danger' }, 'Needs fixes'),
        ),
      ),
    ),
    game.description ? el('p', { class: 'game-desc' }, game.description) : null,
    engine ? el('div', { class: 'chip-row' }, summaryChips(game).map((text) => el('span', { class: 'chip' }, text))) : null,
    validation.ok
      ? null
      : el(
          'div',
          { class: 'game-errors' },
          el('p', { class: 'game-errors-title' }, 'Fix these in the editor to play:'),
          el(
            'ul',
            { class: 'error-list' },
            validation.errors.slice(0, 3).map((error) => el('li', {}, error)),
            validation.errors.length > 3 ? el('li', {}, `…and ${validation.errors.length - 3} more`) : null,
          ),
        ),
    el(
      'div',
      { class: 'game-actions' },
      el(
        'div',
        { class: 'action-row action-row-primary' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-play',
            disabled: !validation.ok,
            onClick: () => openLocalSetup(game.id),
          },
          '▶ Play locally',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-host',
            disabled: !validation.ok,
            onClick: () => startHostOnline(game.id),
          },
          '🌐 Host online',
        ),
      ),
      el(
        'div',
        { class: 'action-row action-row-secondary' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-secondary',
            onClick: () => openEditor(game.id),
          },
          validation.ok ? '✏️ Edit' : '✏️ Fix in editor',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-secondary',
            onClick: () => duplicateGameAndEdit(game.id),
          },
          '⧉ Duplicate',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-secondary',
            onClick: () => exportGame(game),
          },
          '⇩ Export',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-danger-outline',
            onClick: () => deleteGame(game.id),
          },
          '🗑 Delete',
        ),
      ),
    ),
  );
}

function addStarterPack() {
  flushLibrarySave();
  const fresh = missingStarterGames(appState.library);
  if (fresh.length === 0) {
    toast('All starter decks are already in My Games');
    return;
  }
  appState.library = [...appState.library, ...fresh];
  persistLibrary();
  render();
  toast(`Added ${fresh.length} starter ${fresh.length === 1 ? 'deck' : 'decks'}`);
}

function duplicateGameAndEdit(gameId) {
  flushLibrarySave();
  const source = getGame(gameId);
  if (!source) return;
  const copy = duplicateGame(source);
  appState.library = [...appState.library, copy];
  persistLibrary();
  openEditor(copy.id);
  toast('Duplicated — editing the copy');
}

async function deleteGame(gameId) {
  flushLibrarySave();
  const game = getGame(gameId);
  if (!game) return;
  const ok = await showConfirm({
    title: 'Delete game?',
    message: `Delete "${game.name || 'Untitled game'}" from My Games? This cannot be undone. Export it first if you want a backup.`,
    confirmLabel: 'Delete game',
    danger: true,
  });
  if (!ok) return;
  appState.library = appState.library.filter((item) => item.id !== gameId);
  if (appState.editingId === gameId) appState.editingId = null;
  persistLibrary();
  render();
  toast('Game deleted');
}

function exportGame(game) {
  const json = JSON.stringify(game, null, 2);
  showExportDialog(`Export: ${game.name || 'Untitled game'}`, json, `${slugify(game.name)}.decknight.json`);
}

// ---------------------------------------------------------------------------
// New Game screen
// ---------------------------------------------------------------------------

function renderNewGame() {
  const wrap = el('div', { class: 'screen-body' });
  wrap.appendChild(
    screenHeader({
      title: 'New Game',
      subtitle: 'Pick an engine. DeckNight starts you with the default settings and one blank card.',
      back: { label: 'Back to My Games', onClick: () => navigate('home') },
    }),
  );
  const grid = el('div', { class: 'engine-grid' });
  for (const id of ENGINE_IDS) {
    const engine = ENGINES[id];
    grid.appendChild(
      el(
        'button',
        { type: 'button', class: 'engine-card', onClick: () => createNewGame(id) },
        el('span', { class: 'engine-icon', 'aria-hidden': 'true' }, engine.icon),
        el(
          'span',
          { class: 'engine-info' },
          el('span', { class: 'engine-name' }, engine.name),
          el('span', { class: 'engine-tagline' }, engine.tagline),
          el('span', { class: 'engine-desc' }, engine.description),
        ),
        el('span', { class: 'engine-cta' }, 'Create with defaults →'),
      ),
    );
  }
  wrap.appendChild(grid);
  return wrap;
}

function createNewGame(engineId) {
  flushLibrarySave();
  const engine = ENGINES[engineId];
  if (!engine) return;
  const game = {
    schemaVersion: SCHEMA_VERSION,
    id: makeId('game'),
    name: engine.defaultName,
    engine: engineId,
    description: engine.description,
    settings: getDefaultSettings(engineId),
    cards: [makeBlankCard(engineId)],
  };
  appState.library = [...appState.library, game];
  persistLibrary();
  openEditor(game.id);
  toast('New game created');
}

// ---------------------------------------------------------------------------
// Editor (generic forms built from engine metadata)
// ---------------------------------------------------------------------------

function openEditor(gameId) {
  flushLibrarySave();
  appState.editingId = gameId;
  appState.screen = 'edit';
  render();
  window.scrollTo(0, 0);
}

function leaveEditor() {
  flushLibrarySave();
  appState.editingId = null;
  navigate('home');
}

function saveEditorExplicit() {
  const ok = saveNow();
  toast(ok ? 'Saved' : 'Could not save — see error');
}

function rerenderEditorPreservingScroll(mutator) {
  const game = getGame(appState.editingId);
  if (!game) return;
  mutator(game);
  queueLibrarySave();
  flushLibrarySave();
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

function renderEditor() {
  const game = getGame(appState.editingId);
  const wrap = el('div', { class: 'screen-body editor' });
  if (!game) {
    appState.editingId = null;
    appState.screen = 'home';
    return renderHome();
  }
  const engine = ENGINES[game.engine];
  // Auto-repair malformed shapes from hand-edited storage so the editor can open them.
  if (!game.settings || typeof game.settings !== 'object' || Array.isArray(game.settings)) game.settings = {};
  if (!Array.isArray(game.cards)) game.cards = [];
  game.cards = game.cards.map((card) => (card && typeof card === 'object' && !Array.isArray(card) ? card : {}));

  wrap.appendChild(
    screenHeader({
      title: 'Edit Game',
      subtitle: engine ? `${engine.icon} ${engine.name} · ${engine.tagline}` : 'Unknown engine',
      back: { label: 'Back to My Games', onClick: leaveEditor },
      actions: el('button', { type: 'button', class: 'btn btn-primary', onClick: saveEditorExplicit }, 'Save'),
    }),
  );

  wrap.appendChild(
    el(
      'div',
      { class: 'editor-meta' },
      engineBadge(game.engine),
      el('span', { id: 'autosave-status', class: 'autosave-status', role: 'status' }, pendingSave ? 'Saving…' : 'Saved automatically'),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-small btn-secondary',
          onClick: async () => {
            const template = buildImportTemplate(game.engine);
            if (!template) return;
            await copyText(JSON.stringify(template, null, 2), 'Example JSON copied');
          },
        },
        '⧉ Copy example JSON for AI',
      ),
    ),
  );
  wrap.appendChild(
    el(
      'p',
      { class: 'section-note' },
      'Changes save automatically on this device. Use "Copy example JSON for AI" to ask an external chat for more cards, then bring them in through Import game. The engine cannot be changed after creation — duplicate the game for a different engine.',
    ),
  );

  // Details
  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, 'Details'),
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'game-name-input' }, 'Game name'),
        el('input', {
          id: 'game-name-input',
          type: 'text',
          class: 'field-input',
          maxlength: '100',
          value: game.name ?? '',
          placeholder: 'Name your game',
          onInput: (event) => {
            game.name = event.target.value;
            queueLibrarySave();
            refreshEditorValidation();
          },
        }),
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'game-description-input' }, 'Description'),
        el('textarea', {
          id: 'game-description-input',
          class: 'field-input',
          rows: 2,
          placeholder: 'What is this deck about?',
          value: game.description ?? '',
          onInput: (event) => {
            game.description = event.target.value;
            queueLibrarySave();
            refreshEditorValidation();
          },
        }),
      ),
    ),
  );

  // Settings
  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, 'Settings'),
      el(
        'div',
        { class: 'field-grid' },
        engine ? engine.settings.map((field) => renderSettingField(game, field)) : null,
      ),
    ),
  );

  // Cards
  const cards = Array.isArray(game.cards) ? game.cards : [];
  const cardsSection = el(
    'section',
    { class: 'editor-section' },
    el(
      'div',
      { class: 'section-head' },
      el('h2', { class: 'section-title' }, `Cards (${cards.length})`),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-small btn-primary',
          onClick: () =>
            rerenderEditorPreservingScroll((draft) => {
              if (!Array.isArray(draft.cards)) draft.cards = [];
              draft.cards.push(makeBlankCard(draft.engine));
            }),
        },
        '＋ Add card',
      ),
    ),
  );
  if (cards.length === 0) {
    cardsSection.appendChild(el('p', { class: 'panel muted' }, 'No cards yet. Add your first card to make this game playable.'));
  } else {
    cards.forEach((card, index) => cardsSection.appendChild(renderEditorCard(game, card, index)));
  }
  wrap.appendChild(cardsSection);

  // Validation + bottom actions
  const validationPanel = el('section', { id: 'editor-validation', class: 'validation-panel' });
  wrap.appendChild(validationPanel);
  wrap.appendChild(
    el(
      'div',
      { class: 'bottom-actions' },
      el('button', { type: 'button', class: 'btn btn-secondary btn-big', onClick: leaveEditor }, 'Done — back to My Games'),
      el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: saveEditorExplicit }, 'Save'),
    ),
  );

  // Fill validation after the panel is attached to the DOM.
  queueMicrotask(() => refreshEditorValidation());

  return wrap;
}

function renderSettingField(game, field) {
  const value = game.settings ? game.settings[field.key] : undefined;
  const setValue = (next) => {
    if (!game.settings || typeof game.settings !== 'object') game.settings = {};
    game.settings[field.key] = next;
    queueLibrarySave();
    refreshEditorValidation();
  };
  const id = `setting-${field.key}`;
  const label = el('label', { class: 'field-label', for: id }, field.label || field.key);

  if (field.type === 'boolean') {
    const checkbox = el('input', {
      id,
      type: 'checkbox',
      checked: !!value,
      onChange: (event) => {
        setValue(event.target.checked);
        const text = event.target.closest('label')?.querySelector('.check-text');
        if (text) text.textContent = event.target.checked ? 'On' : 'Off';
      },
    });
    return el(
      'div',
      { class: 'field' },
      label,
      el(
        'label',
        { class: 'check-line', for: id },
        checkbox,
        el('span', { class: 'check-box', 'aria-hidden': 'true' }),
        el('span', { class: 'check-text' }, value ? 'On' : 'Off'),
      ),
      field.help ? el('p', { class: 'field-help' }, field.help) : null,
    );
  }

  if (field.type === 'select') {
    return el(
      'div',
      { class: 'field' },
      label,
      el(
        'select',
        { id, class: 'field-input', value: String(value ?? field.default), onChange: (event) => setValue(event.target.value) },
        (field.options || []).map((option) => el('option', { value: option.value }, option.label)),
      ),
      field.help ? el('p', { class: 'field-help' }, field.help) : null,
    );
  }

  if (field.type === 'number') {
    return el(
      'div',
      { class: 'field' },
      label,
      el('input', {
        id,
        type: 'number',
        class: 'field-input',
        min: field.min,
        max: field.max,
        step: field.step ?? 1,
        inputmode: 'numeric',
        value: value ?? '',
        onInput: (event) => {
          const raw = event.target.value;
          setValue(raw === '' ? '' : Number(raw));
        },
      }),
      field.help ? el('p', { class: 'field-help' }, field.help) : null,
    );
  }

  if (field.type === 'textarea') {
    return el(
      'div',
      { class: 'field' },
      label,
      el('textarea', {
        id,
        class: 'field-input',
        rows: 3,
        value: value ?? '',
        onInput: (event) => setValue(event.target.value),
      }),
      field.help ? el('p', { class: 'field-help' }, field.help) : null,
    );
  }

  return el(
    'div',
    { class: 'field' },
    label,
    el('input', {
      id,
      type: 'text',
      class: 'field-input',
      value: value ?? '',
      onInput: (event) => setValue(event.target.value),
    }),
    field.help ? el('p', { class: 'field-help' }, field.help) : null,
  );
}

function renderEditorCard(game, card, index) {
  const engine = ENGINES[game.engine];
  const tools = el(
    'div',
    { class: 'editor-card-tools' },
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-icon btn-ghost',
        disabled: index === 0,
        'aria-label': `Move card ${index + 1} up`,
        onClick: () =>
          rerenderEditorPreservingScroll((draft) => {
            if (index <= 0) return;
            const [item] = draft.cards.splice(index, 1);
            draft.cards.splice(index - 1, 0, item);
          }),
      },
      '↑',
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-icon btn-ghost',
        disabled: index === game.cards.length - 1,
        'aria-label': `Move card ${index + 1} down`,
        onClick: () =>
          rerenderEditorPreservingScroll((draft) => {
            if (index >= draft.cards.length - 1) return;
            const [item] = draft.cards.splice(index, 1);
            draft.cards.splice(index + 1, 0, item);
          }),
      },
      '↓',
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-icon btn-ghost',
        'aria-label': `Duplicate card ${index + 1}`,
        onClick: () =>
          rerenderEditorPreservingScroll((draft) => {
            draft.cards.splice(index + 1, 0, clone(draft.cards[index]));
          }),
      },
      '⧉',
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-icon btn-danger-outline',
        'aria-label': `Delete card ${index + 1}`,
        onClick: () => removeEditorCard(index),
      },
      '🗑',
    ),
  );
  return el(
    'article',
    { class: 'editor-card' },
    el('header', { class: 'editor-card-head' }, el('h3', { class: 'editor-card-title' }, `Card ${index + 1}`), tools),
    el(
      'div',
      { class: 'field-grid' },
      engine ? engine.cardFields.map((field) => renderCardField(game, card, index, field)) : null,
    ),
  );
}

function renderCardField(game, card, cardIndex, field) {
  const value = card[field.key];
  const id = `card-${cardIndex}-${field.key}`;
  const label = el('label', { class: 'field-label', for: id }, field.label || field.key);

  if (field.type === 'textarea' || field.type === 'text') {
    const control =
      field.type === 'textarea'
        ? el('textarea', {
            id,
            class: 'field-input',
            rows: field.key === 'notes' ? 2 : 3,
            placeholder: field.placeholder || '',
            value: value ?? '',
            onInput: (event) => {
              card[field.key] = event.target.value;
              queueLibrarySave();
              refreshEditorValidation();
            },
          })
        : el('input', {
            id,
            type: 'text',
            class: 'field-input',
            placeholder: field.placeholder || '',
            value: value ?? '',
            onInput: (event) => {
              card[field.key] = event.target.value;
              queueLibrarySave();
              refreshEditorValidation();
            },
          });
    return el('div', { class: 'field' }, label, control, field.help ? el('p', { class: 'field-help' }, field.help) : null);
  }

  if (field.type === 'number') {
    return el(
      'div',
      { class: 'field' },
      label,
      el('input', {
        id,
        type: 'number',
        class: 'field-input',
        step: field.step ?? 1,
        min: field.min,
        max: field.max,
        value: value ?? '',
        onInput: (event) => {
          const raw = event.target.value;
          card[field.key] = raw === '' ? '' : Number(raw);
          queueLibrarySave();
          refreshEditorValidation();
        },
      }),
    );
  }

  if (field.type === 'stringList' || field.type === 'options') {
    const values = Array.isArray(value) ? value : [];
    if (!Array.isArray(card[field.key])) card[field.key] = [];
    const max = field.maxItems;
    const rows = values.map((item, itemIndex) =>
      el(
        'div',
        { class: 'list-row' },
        el('span', { class: 'list-index', 'aria-hidden': 'true' }, String(itemIndex + 1)),
        el('input', {
          type: 'text',
          class: 'field-input',
          placeholder: field.itemPlaceholder || 'Add text',
          'aria-label': `${field.label} item ${itemIndex + 1}`,
          value: item,
          onInput: (event) => {
            card[field.key][itemIndex] = event.target.value;
            queueLibrarySave();
            refreshEditorValidation();
          },
        }),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-icon btn-ghost',
            'aria-label': `Remove ${field.label} item ${itemIndex + 1}`,
            onClick: () =>
              rerenderEditorPreservingScroll((draft) => {
                const targetCard = draft.cards[cardIndex];
                targetCard[field.key].splice(itemIndex, 1);
                if (field.key === 'options' && draft.engine === 'QUIZ') {
                  const count = targetCard.options.length;
                  if (count === 0) targetCard.correctIndex = 0;
                  else if (typeof targetCard.correctIndex !== 'number' || targetCard.correctIndex >= count) {
                    targetCard.correctIndex = count - 1;
                  }
                }
              }),
          },
          '✕',
        ),
      ),
    );
    const addButton = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-small btn-secondary',
        disabled: max !== undefined && values.length >= max,
        onClick: () =>
          rerenderEditorPreservingScroll((draft) => {
            const targetCard = draft.cards[cardIndex];
            if (!Array.isArray(targetCard[field.key])) targetCard[field.key] = [];
            targetCard[field.key].push('');
          }),
      },
      `＋ Add ${field.type === 'options' ? 'option' : 'item'}`,
    );
    return el(
      'div',
      { class: 'field' },
      label,
      el(
        'div',
        { class: 'list-editor' },
        rows.length ? rows : el('p', { class: 'field-help' }, 'Nothing added yet.'),
        addButton,
      ),
      field.help ? el('p', { class: 'field-help' }, field.help) : null,
    );
  }

  if (field.type === 'correctIndex') {
    const options = Array.isArray(card.options) ? card.options : [];
    const current = typeof card.correctIndex === 'number' ? card.correctIndex : 0;
    const safeValue = options.length ? Math.min(Math.max(current, 0), options.length - 1) : 0;
    return el(
      'div',
      { class: 'field' },
      label,
      el(
        'select',
        {
          id,
          class: 'field-input',
          disabled: options.length === 0,
          value: String(safeValue),
          onChange: (event) => {
            card.correctIndex = Number(event.target.value);
            queueLibrarySave();
            refreshEditorValidation();
          },
        },
        options.length === 0
          ? el('option', { value: '0' }, 'Add options first')
          : options.map((option, optionIndex) =>
              el('option', { value: String(optionIndex) }, `${optionIndex + 1}. ${option || '(empty option)'}`),
            ),
      ),
      el('p', { class: 'field-help' }, field.help || 'Pick the correct option.'),
    );
  }

  if (field.type === 'boolean') {
    return el(
      'div',
      { class: 'field' },
      label,
      el(
        'label',
        { class: 'check-line', for: id },
        el('input', {
          id,
          type: 'checkbox',
          checked: !!value,
          onChange: (event) => {
            card[field.key] = event.target.checked;
            queueLibrarySave();
            refreshEditorValidation();
          },
        }),
        el('span', { class: 'check-box', 'aria-hidden': 'true' }),
        el('span', { class: 'check-text' }, value ? 'On' : 'Off'),
      ),
    );
  }

  return el(
    'div',
    { class: 'field' },
    label,
    el('input', {
      id,
      type: 'text',
      class: 'field-input',
      value: value ?? '',
      onInput: (event) => {
        card[field.key] = event.target.value;
        queueLibrarySave();
        refreshEditorValidation();
      },
    }),
  );
}

function refreshEditorValidation() {
  const panel = document.getElementById('editor-validation');
  const game = getGame(appState.editingId);
  if (!panel || !game) return;
  const result = validateGame(game);
  panel.replaceChildren();
  panel.className = `validation-panel ${result.ok ? 'is-ok' : 'is-bad'}`;
  if (result.ok) {
    panel.appendChild(el('p', { class: 'validation-title' }, '✓ Ready to play'));
    panel.appendChild(
      el(
        'p',
        { class: 'validation-text' },
        `"${game.name}" is valid with ${game.cards.length} ${game.cards.length === 1 ? 'card' : 'cards'}. Go back to My Games to play locally or host online.`,
      ),
    );
  } else {
    panel.appendChild(el('p', { class: 'validation-title' }, `Needs attention (${result.errors.length})`));
    panel.appendChild(el('ul', { class: 'error-list' }, result.errors.map((error) => el('li', {}, error))));
  }
}

async function removeEditorCard(index) {
  const game = getGame(appState.editingId);
  if (!game || !Array.isArray(game.cards) || !game.cards[index]) return;
  const card = game.cards[index];
  const blank = makeBlankCard(game.engine);
  const hasContent = JSON.stringify(card) !== JSON.stringify(blank) && Object.values(card).some((value) => {
    if (Array.isArray(value)) return value.some((item) => String(item ?? '').trim() !== '');
    return String(value ?? '').trim() !== '';
  });
  if (hasContent) {
    const ok = await showConfirm({
      title: 'Delete card?',
      message: `Delete card ${index + 1}? This cannot be undone.`,
      confirmLabel: 'Delete card',
      danger: true,
    });
    if (!ok) return;
  }
  rerenderEditorPreservingScroll((draft) => {
    draft.cards.splice(index, 1);
  });
}

// ---------------------------------------------------------------------------
// Import screen
// ---------------------------------------------------------------------------

function freshImportState() {
  return { text: '', fileName: '', preview: null, errors: [], templateEngine: 'QUIZ' };
}

function renderImport() {
  const imp = appState.importState;
  const wrap = el('div', { class: 'screen-body' });
  wrap.appendChild(
    screenHeader({
      title: 'Import game',
      subtitle: 'Paste JSON or choose a .json file. Nothing is saved until you preview and confirm.',
      back: { label: 'Back to My Games', onClick: () => navigate('home') },
    }),
  );

  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, 'Import a single game'),
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label' }, 'Paste JSON (Markdown code fences are stripped automatically)'),
        el('textarea', {
          id: 'import-text',
          class: 'field-input import-textarea',
          rows: 10,
          placeholder: '{"schemaVersion":1,"name":"My Quiz","engine":"QUIZ",...}',
          value: imp.text,
          onInput: (event) => {
            imp.text = event.target.value;
          },
        }),
      ),
      el(
        'div',
        { class: 'file-row' },
        el(
          'label',
          { class: 'btn btn-secondary file-label' },
          '📄 Choose .json file',
          el('input', {
            type: 'file',
            class: 'visually-hidden',
            accept: '.json,application/json,text/plain',
            onChange: async (event) => {
              const file = event.target.files && event.target.files[0];
              if (!file) return;
              try {
                imp.text = await file.text();
                imp.fileName = file.name;
                imp.preview = null;
                imp.errors = [];
                render();
                toast(`Loaded ${file.name}`);
              } catch (error) {
                showError(error && error.message ? error.message : 'Could not read that file.', 'Import');
              }
            },
          }),
        ),
        imp.fileName ? el('span', { class: 'file-name' }, imp.fileName) : null,
      ),
      el(
        'div',
        { class: 'action-row action-row-primary' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onClick: () => {
              const result = parseGameImport(imp.text);
              imp.preview = result.ok ? result.game : null;
              imp.errors = result.ok ? [] : result.errors;
              render();
            },
          },
          '🔍 Preview & validate',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onClick: () => {
              appState.importState = freshImportState();
              render();
            },
          },
          'Clear',
        ),
      ),
    ),
  );

  if (imp.errors.length > 0) {
    wrap.appendChild(
      el(
        'section',
        { class: 'panel error-card' },
        el('h3', { class: 'panel-title' }, 'This JSON could not be imported'),
        el('p', { class: 'muted' }, 'Nothing was changed. Fix these problems and try again:'),
        el('ul', { class: 'error-list' }, imp.errors.map((error) => el('li', {}, error))),
      ),
    );
  }

  if (imp.preview) {
    const game = imp.preview;
    const engine = ENGINES[game.engine];
    wrap.appendChild(
      el(
        'section',
        { class: 'panel preview-card' },
        el('p', { class: 'preview-kicker' }, '✓ VALID — READY TO IMPORT'),
        el('h3', { class: 'preview-name' }, game.name),
        el(
          'div',
          { class: 'game-badges' },
          engineBadge(game.engine),
          el('span', { class: 'badge badge-muted' }, `${game.cards.length} ${game.cards.length === 1 ? 'card' : 'cards'}`),
        ),
        game.description ? el('p', { class: 'game-desc' }, game.description) : null,
        el('div', { class: 'chip-row' }, summaryChips(game).map((text) => el('span', { class: 'chip' }, text))),
        el('p', { class: 'field-label' }, 'First cards'),
        el(
          'ol',
          { class: 'preview-cards' },
          game.cards.slice(0, 3).map((card) => el('li', {}, previewCardLine(game.engine, card))),
          game.cards.length > 3 ? el('li', { class: 'muted' }, `…and ${game.cards.length - 3} more`) : null,
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-big',
            onClick: () => confirmImportGame(),
          },
          `＋ Import "${game.name}" to My Games`,
        ),
      ),
    );
  }

  // AI templates
  const templateEngine = ENGINES[imp.templateEngine] ? imp.templateEngine : 'QUIZ';
  const template = buildImportTemplate(templateEngine);
  const templateJson = template ? JSON.stringify(template, null, 2) : '';
  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, 'JSON templates for AI chats'),
      el(
        'p',
        { class: 'section-note' },
        'Pick an engine, copy its example JSON into an AI chat, and ask it to keep the same structure and schemaVersion 1 while writing new cards. For QUIZ, correctIndex is 0-based (0 = first option). Then paste the reply into the box above.',
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'template-engine' }, 'Engine template'),
        el(
          'select',
          {
            id: 'template-engine',
            class: 'field-input',
            value: templateEngine,
            onChange: (event) => {
              imp.templateEngine = event.target.value;
              render();
            },
          },
          ENGINE_IDS.map((id) => el('option', { value: id }, `${ENGINES[id].icon} ${ENGINES[id].name} — ${ENGINES[id].tagline}`)),
        ),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary btn-big',
          onClick: () => copyText(templateJson, `${ENGINES[templateEngine].name} example JSON copied`),
        },
        '⧉ Copy example JSON',
      ),
      el(
        'details',
        { class: 'code-details' },
        el('summary', {}, 'Show template JSON'),
        el('pre', { class: 'code-block' }, templateJson),
      ),
    ),
  );

  return wrap;
}

function previewCardLine(engineId, card) {
  switch (engineId) {
    case 'TIMER_PROMPT':
      return card.prompt;
    case 'TABOO':
      return `${card.target}  (can't say: ${card.taboo.join(', ')})`;
    case 'QUIZ':
      return `${card.question}  [correct: ${card.options[card.correctIndex] ?? '?'}]`;
    case 'POLL':
      return `${card.question}  (${card.options.join(' / ')})`;
    case 'REVEAL':
      return `${card.title} — ${card.text}`;
    default:
      return JSON.stringify(card);
  }
}

function confirmImportGame() {
  flushLibrarySave();
  const imp = appState.importState;
  const result = parseGameImport(imp.text);
  if (!result.ok) {
    imp.preview = null;
    imp.errors = result.errors;
    render();
    return;
  }
  const imported = result.game;
  const game = { ...imported, id: makeId('game') };
  appState.library = [...appState.library, game];
  persistLibrary();
  appState.importState = freshImportState();
  toast(`Imported "${trimTo(game.name, 40)}"`);
  navigate('home');
}

// ---------------------------------------------------------------------------
// Backup & restore screen
// ---------------------------------------------------------------------------

function freshBackupState() {
  return { text: '', fileName: '', preview: null, errors: [], mode: 'merge' };
}

function buildBackupJson() {
  return JSON.stringify(createBackup(appState.library), null, 2);
}

function renderBackup() {
  const backup = appState.backupState;
  const wrap = el('div', { class: 'screen-body' });
  wrap.appendChild(
    screenHeader({
      title: 'Backup & restore',
      subtitle: 'A full-library backup contains every saved game, including drafts and starter copies.',
      back: { label: 'Back to My Games', onClick: () => navigate('home') },
    }),
  );

  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, `Export library (${appState.library.length} ${appState.library.length === 1 ? 'game' : 'games'})`),
      el(
        'p',
        { class: 'section-note' },
        'Download a backup file or copy the JSON somewhere safe. Backups contain your decks and settings, not your API tokens or other secrets.',
      ),
      el(
        'div',
        { class: 'action-row action-row-primary' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onClick: () => {
              const json = buildBackupJson();
              const date = new Date().toISOString().slice(0, 10);
              showExportDialog('Export library backup', json, `decknight-backup-${date}.json`);
            },
          },
          '⇩ Export backup',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-secondary',
            onClick: () => copyText(buildBackupJson(), 'Backup JSON copied'),
          },
          '⧉ Copy backup JSON',
        ),
      ),
    ),
  );

  wrap.appendChild(
    el(
      'section',
      { class: 'editor-section' },
      el('h2', { class: 'section-title' }, 'Import backup'),
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label' }, 'Paste backup JSON'),
        el('textarea', {
          id: 'backup-text',
          class: 'field-input import-textarea',
          rows: 8,
          placeholder: '{"kind":"decknight-backup","version":1,"games":[...]}',
          value: backup.text,
          onInput: (event) => {
            backup.text = event.target.value;
          },
        }),
      ),
      el(
        'div',
        { class: 'file-row' },
        el(
          'label',
          { class: 'btn btn-secondary file-label' },
          '📄 Choose backup .json file',
          el('input', {
            type: 'file',
            class: 'visually-hidden',
            accept: '.json,application/json,text/plain',
            onChange: async (event) => {
              const file = event.target.files && event.target.files[0];
              if (!file) return;
              try {
                backup.text = await file.text();
                backup.fileName = file.name;
                backup.preview = null;
                backup.errors = [];
                render();
                toast(`Loaded ${file.name}`);
              } catch (error) {
                showError(error && error.message ? error.message : 'Could not read that file.', 'Backup');
              }
            },
          }),
        ),
        backup.fileName ? el('span', { class: 'file-name' }, backup.fileName) : null,
      ),
      el(
        'div',
        { class: 'action-row action-row-primary' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onClick: () => {
              const result = parseBackupImport(backup.text);
              backup.preview = result.ok ? result.backup : null;
              backup.errors = result.ok ? [] : result.errors;
              render();
            },
          },
          '🔍 Preview backup',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onClick: () => {
              appState.backupState = freshBackupState();
              render();
            },
          },
          'Clear',
        ),
      ),
    ),
  );

  if (backup.errors.length > 0) {
    wrap.appendChild(
      el(
        'section',
        { class: 'panel error-card' },
        el('h3', { class: 'panel-title' }, 'This backup could not be imported'),
        el('p', { class: 'muted' }, 'Nothing was changed. Every game in the backup must be valid before any of it is imported.'),
        el('ul', { class: 'error-list' }, backup.errors.map((error) => el('li', {}, error))),
      ),
    );
  }

  if (backup.preview) {
    const preview = backup.preview;
    const modeRow = (value, label, description) => {
      const id = `backup-mode-${value}`;
      const input = el('input', {
        id,
        type: 'radio',
        name: 'backup-mode',
        value,
        checked: backup.mode === value,
        onChange: () => {
          backup.mode = value;
          render();
        },
      });
      return el(
        'label',
        { class: `radio-card ${backup.mode === value ? 'is-selected' : ''}`.trim(), for: id },
        input,
        el('span', { class: 'radio-dot', 'aria-hidden': 'true' }),
        el('span', { class: 'radio-body' }, el('span', { class: 'radio-title' }, label), el('span', { class: 'radio-desc' }, description)),
      );
    };

    wrap.appendChild(
      el(
        'section',
        { class: 'panel preview-card' },
        el('p', { class: 'preview-kicker' }, `✓ VALID BACKUP — ${preview.games.length} ${preview.games.length === 1 ? 'GAME' : 'GAMES'}`),
        preview.exportedAt ? el('p', { class: 'muted' }, `Exported ${preview.exportedAt}`) : null,
        el(
          'ol',
          { class: 'preview-cards' },
          preview.games.map((game) =>
            el('li', {}, `${game.name} — ${ENGINES[game.engine] ? ENGINES[game.engine].name : game.engine} · ${game.cards.length} cards`),
          ),
        ),
        el(
          'div',
          { class: 'radio-group', role: 'radiogroup', 'aria-label': 'Backup import mode' },
          modeRow('merge', 'Merge with my library', 'Keeps all current games and adds every backup game as a new copy with a fresh ID.'),
          modeRow('replace', 'Replace my library', `Deletes all ${appState.library.length} current games and replaces them with the ${preview.games.length} backup games. You will be asked to confirm.`),
        ),
        el(
          'button',
          {
            type: 'button',
            class: `btn btn-big ${backup.mode === 'replace' ? 'btn-danger' : 'btn-primary'}`,
            onClick: () => confirmBackupImport(),
          },
          backup.mode === 'replace' ? 'Replace library from backup' : 'Merge backup into library',
        ),
      ),
    );
  }

  return wrap;
}

async function confirmBackupImport() {
  flushLibrarySave();
  const backup = appState.backupState;
  const result = parseBackupImport(backup.text);
  if (!result.ok) {
    backup.preview = null;
    backup.errors = result.errors;
    render();
    return;
  }
  const games = result.backup.games;
  if (backup.mode === 'replace') {
    const ok = await showConfirm({
      title: 'Replace your library?',
      message: `This permanently deletes all ${appState.library.length} games currently in My Games and replaces them with the ${games.length} games from the backup. This cannot be undone.`,
      confirmLabel: 'Replace library',
      danger: true,
    });
    if (!ok) return;
    appState.library = replaceImportedGames(games);
    appState.editingId = null;
    persistLibrary();
    appState.backupState = freshBackupState();
    toast(`Library replaced with ${games.length} backup games`);
    navigate('home');
  } else {
    appState.library = mergeImportedGames(appState.library, games);
    persistLibrary();
    appState.backupState = freshBackupState();
    toast(`Merged ${games.length} backup games as new copies`);
    navigate('home');
  }
}

// ---------------------------------------------------------------------------
// Local play: setup, session & dispatch
// ---------------------------------------------------------------------------

function defaultLocalPlayers() {
  return ['Player 1', 'Player 2'];
}

function openLocalSetup(gameId) {
  flushLibrarySave();
  const raw = getGame(gameId);
  if (!raw) return;
  const validation = validateGame(raw);
  if (!validation.ok) {
    toast('This game needs fixing before it can be played.');
    openEditor(gameId);
    return;
  }
  appState.local = {
    gameId,
    phase: 'setup',
    session: null,
    players: defaultLocalPlayers(),
  };
  appState.screen = 'play';
  render();
  window.scrollTo(0, 0);
}

function startLocalSession() {
  const local = appState.local;
  if (!local) return;
  const game = getGame(local.gameId);
  if (!game) return;
  const players = local.players.map((name, index) => ({ id: `p${index + 1}`, name: String(name || '').trim() || `Player ${index + 1}` }));
  local.session = createSession(game, { players, rng: Math.random, now: Date.now() });
  local.phase = 'playing';
  render();
  window.scrollTo(0, 0);
}

async function exitLocalPlay() {
  const local = appState.local;
  if (!local) {
    navigate('home');
    return;
  }
  if (local.phase === 'playing') {
    const ok = await showConfirm({
      title: 'Exit local game?',
      message: 'Scores and progress from this session will be lost. Your saved game is not affected.',
      confirmLabel: 'Exit game',
      danger: true,
    });
    if (!ok) return;
  }
  appState.local = null;
  navigate('home');
}

async function restartLocalGame() {
  const local = appState.local;
  if (!local || !local.session) return;
  const ok = await showConfirm({
    title: 'Restart game?',
    message: 'Scores and progress will reset to the beginning of this deck.',
    confirmLabel: 'Restart game',
    danger: true,
  });
  if (!ok) return;
  const game = getGame(local.gameId);
  if (!game) return;
  const players = local.players.map((name, index) => ({ id: `p${index + 1}`, name: String(name || '').trim() || `Player ${index + 1}` }));
  local.session = createSession(game, { players, rng: Math.random, now: Date.now() });
  local.phase = 'playing';
  render();
}

function dispatchLocal(action) {
  const local = appState.local;
  if (!local || !local.session) return;
  const game = getGame(local.gameId);
  if (!game) return;
  const next = reduceEngine(local.session, game, action, { now: Date.now(), rng: Math.random });
  if (next !== local.session) {
    local.session = next;
    render();
  }
}

function localCastVote(optionIndex, voter) {
  const local = appState.local;
  if (!local || !local.session) return;
  const game = getGame(local.gameId);
  if (!game) return;
  const view = publicView(game, local.session);
  const action = { actionId: makeId('act'), type: 'VOTE', pollKey: view.pollKey, optionIndex };
  const result = ingestGuestAction(local.session, game, { id: voter.id, name: voter.name }, action, Date.now());
  local.session = result.state;
  if (!result.accepted && result.reason) toast(result.reason);
  render();
}

function renderPlay() {
  const local = appState.local;
  const wrap = el('div', { class: 'screen-body play' });
  if (!local) {
    appState.screen = 'home';
    return renderHome();
  }
  const game = getGame(local.gameId);
  if (!game) {
    appState.local = null;
    appState.screen = 'home';
    return renderHome();
  }
  const engine = ENGINES[game.engine];

  if (local.phase === 'setup') {
    wrap.appendChild(
      screenHeader({
        title: game.name || 'Local game',
        subtitle: 'Local play · one phone passed around',
        back: { label: 'Back to My Games', onClick: exitLocalPlay },
      }),
    );
    wrap.appendChild(
      el(
        'div',
        { class: 'panel game-brief' },
        el('div', { class: 'game-badges' }, engineBadge(game.engine), el('span', { class: 'badge badge-muted' }, `${game.cards.length} cards`)),
        game.description ? el('p', { class: 'game-desc' }, game.description) : null,
        el('div', { class: 'chip-row' }, summaryChips(game).map((text) => el('span', { class: 'chip' }, text))),
        rulesDetails(game.settings.instructions),
      ),
    );

    if (game.engine !== 'TABOO') {
      const playersPanel = el(
        'section',
        { class: 'editor-section' },
        el('h2', { class: 'section-title' }, game.engine === 'POLL' ? 'Voters' : 'Players'),
        el(
          'p',
          { class: 'section-note' },
          game.engine === 'POLL'
            ? 'Each voter gets one private vote; pass the phone around when the poll starts.'
            : 'Names are shown on the scoreboard and rotate each turn where the engine uses turns.',
        ),
      );
      const list = el('div', { class: 'player-edit-list' });
      local.players.forEach((name, index) => {
        list.appendChild(
          el(
            'div',
            { class: 'list-row' },
            el('span', { class: 'list-index', 'aria-hidden': 'true' }, String(index + 1)),
            el('input', {
              type: 'text',
              class: 'field-input',
              'aria-label': `Player ${index + 1} name`,
              placeholder: `Player ${index + 1}`,
              value: name,
              onInput: (event) => {
                local.players[index] = event.target.value;
              },
            }),
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn-icon btn-ghost',
                disabled: local.players.length <= 1,
                'aria-label': `Remove player ${index + 1}`,
                onClick: () => {
                  if (local.players.length <= 1) return;
                  local.players.splice(index, 1);
                  render();
                },
              },
              '✕',
            ),
          ),
        );
      });
      playersPanel.appendChild(list);
      playersPanel.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-secondary',
            disabled: local.players.length >= 12,
            onClick: () => {
              if (local.players.length >= 12) return;
              local.players.push(`Player ${local.players.length + 1}`);
              render();
            },
          },
          '＋ Add player',
        ),
      );
      wrap.appendChild(playersPanel);
    } else {
      wrap.appendChild(
        el(
          'div',
          { class: 'panel' },
          el('h3', { class: 'panel-title' }, 'Two teams, one phone'),
          el(
            'p',
            { class: 'muted' },
            'Team A and Team B alternate turns. The clue giver holds the phone, describes the target word without saying it or any forbidden word, and taps Correct or Skip for the team.',
          ),
        ),
      );
    }

    wrap.appendChild(
      el(
        'div',
        { class: 'bottom-actions' },
        el('button', { type: 'button', class: 'btn btn-secondary btn-big', onClick: exitLocalPlay }, 'Cancel'),
        el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: startLocalSession }, '▶ Start game'),
      ),
    );
    return wrap;
  }

  const state = local.session;
  wrap.appendChild(
    screenHeader({
      title: game.name || 'Local game',
      subtitle: `${engine.icon} ${engine.name} · Local play`,
      back: { label: 'Exit local game', onClick: exitLocalPlay },
      actions: el('button', { type: 'button', class: 'btn btn-small btn-secondary', onClick: restartLocalGame }, '↻ Restart'),
    }),
  );
  const ctx = { game, state, dispatch: dispatchLocal, isOnline: false, online: null, local };
  switch (game.engine) {
    case 'TIMER_PROMPT':
      wrap.appendChild(TimerPromptStage(ctx));
      break;
    case 'TABOO':
      wrap.appendChild(TabooStage(ctx));
      break;
    case 'QUIZ':
      wrap.appendChild(QuizStage(ctx));
      break;
    case 'POLL':
      wrap.appendChild(PollStage(ctx));
      break;
    case 'REVEAL':
      wrap.appendChild(RevealStage(ctx));
      break;
    default:
      wrap.appendChild(el('p', { class: 'panel' }, 'Unsupported engine.'));
  }
  return wrap;
}

// ---------------------------------------------------------------------------
// Shared game stage components (local play AND online host)
// ---------------------------------------------------------------------------

function deckMeta(state, extra = '') {
  const total = Array.isArray(state.drawPool) ? state.drawPool.length : 0;
  const base = `${total} ${total === 1 ? 'card' : 'cards'} left in deck${state.cycle > 1 ? ` · cycle ${state.cycle}` : ''}`;
  return extra ? `${base} · ${extra}` : base;
}

function teamBoard(teams, activeIndex, turnActive, phase) {
  return el(
    'div',
    { class: 'team-grid' },
    teams.map((team, index) => {
      const isActive = index === activeIndex;
      const tag = isActive ? (turnActive ? 'On the clock' : phase === 'turnOver' ? 'Up next' : 'Starts') : '';
      return el(
        'div',
        { class: `team-card ${isActive ? 'is-active' : ''}`.trim() },
        el('span', { class: 'team-name' }, team.name),
        el('span', { class: 'team-score' }, String(team.score)),
        tag ? el('span', { class: 'team-tag' }, tag) : null,
      );
    }),
  );
}

function TimerPromptStage({ game, state, dispatch, isOnline }) {
  const settings = { ...getDefaultSettings('TIMER_PROMPT'), ...(game.settings || {}) };
  const card = currentCard(game, state) || { prompt: '' };
  const current = state.players[state.currentPlayerIndex % Math.max(1, state.players.length)] || null;
  const running = state.phase === 'running';
  const canScore = state.phase === 'running' || state.phase === 'timeUp';
  const idleTimer =
    state.phase === 'timeUp' ? "0:00" : formatRemaining(settings.seconds * 1000);
  return el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🎯 ${current ? `${current.name}'s prompt` : 'Prompt'}`),
      el('span', { class: 'deck-meta' }, deckMeta(state)),
    ),
    timerBox({
      label: state.phase === 'timeUp' ? "TIME'S UP" : running ? 'TIME LEFT' : 'TIMER',
      endsAt: running ? state.endsAt : null,
      idleText: state.phase === 'timeUp' ? '0:00' : idleTimer,
      stateClass: state.phase === 'timeUp' ? 'is-up' : '',
    }),
    el(
      'div',
      { class: 'prompt-card' },
      el('span', { class: 'card-kicker' }, 'PROMPT'),
      el('p', { class: 'prompt-text' }, card.prompt || 'No prompt'),
    ),
    el(
      'div',
      { class: 'control-grid' },
      el(
        'button',
        { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('start') },
        state.phase === 'ready' ? '▶ Start timer' : '↻ Restart timer',
      ),
      el(
        'button',
        { type: 'button', class: 'btn btn-play btn-big', disabled: !canScore, onClick: () => dispatch('pass') },
        `✓ Pass +${settings.pointsPerPass}`,
      ),
      el(
        'button',
        { type: 'button', class: 'btn btn-danger btn-big', disabled: !canScore, onClick: () => dispatch('fail') },
        settings.penaltyForFail ? `✕ Fail −${settings.pointsPerPass}` : '✕ Fail (no penalty)',
      ),
      el('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dispatch('next') }, '⏭ Next card (no score)'),
      el(
        'button',
        { type: 'button', class: 'btn btn-secondary', disabled: !state.history || state.history.length === 0, onClick: () => dispatch('undo') },
        '↩ Undo last score',
      ),
      el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
    ),
    el(
      'p',
      { class: 'stage-hint' },
      canScore
        ? isOnline
          ? 'Guests see this prompt, the timer, and the scores update live. Pass or Fail before time runs out.'
          : 'Tap Pass or Fail before time runs out. Pass scores and moves to the next player; Fail deducts when the penalty is on.'
        : state.phase === 'timeUp'
          ? "Time's up! Tap Pass or Fail to score it, or Next card to skip."
          : 'Start the timer when the player is ready.',
    ),
    scoreboardBlock(state.players, { title: 'Scores', currentId: current ? current.id : null }),
    rulesDetails(settings.instructions),
  );
}

function TabooStage({ game, state, dispatch, isOnline, online }) {
  const settings = { ...getDefaultSettings('TABOO'), ...(game.settings || {}) };
  const card = currentCard(game, state);
  const activeTeam = state.teams[state.activeTeamIndex] || state.teams[0];
  const clueGiver = isOnline && online ? findPlayerName(online.players, state.clueGiverId) : '';
  const turnLabel = state.turnActive
    ? `${activeTeam.name} is guessing`
    : state.phase === 'turnOver'
      ? `Turn over — ${activeTeam.name} is up next`
      : `${activeTeam.name} starts`;

  const cardBlock = card
    ? el(
        'div',
        { class: 'prompt-card taboo-card' },
        el('span', { class: 'card-kicker' }, state.turnActive ? 'TARGET WORD' : 'NEXT CARD'),
        el('p', { class: 'prompt-text taboo-target' }, card.target),
        el('p', { class: 'taboo-label' }, "Don't say:"),
        el('div', { class: 'chip-row taboo-chips' }, card.taboo.map((word) => el('span', { class: 'chip chip-forbidden' }, word))),
      )
    : el(
        'div',
        { class: 'prompt-card card-back' },
        el('span', { class: 'card-kicker' }, 'TURN OVER'),
        el('p', { class: 'prompt-text' }, 'Tap Start turn to deal the next card.'),
      );

  const controls = state.turnActive
    ? el(
        'div',
        { class: 'control-grid' },
        el(
          'button',
          { type: 'button', class: 'btn btn-play btn-big', onClick: () => dispatch('correct') },
          `✓ Correct +${settings.pointsCorrect}`,
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-danger btn-big', onClick: () => dispatch('skip') },
          `✕ Skip −${settings.pointsPenaltySkip}`,
        ),
        el('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dispatch('nextCard') }, '⏭ Next card (no score)'),
        el('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dispatch('endTurn') }, '■ End turn'),
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
      )
    : el(
        'div',
        { class: 'control-grid' },
        el(
          'button',
          { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('startTurn') },
          `▶ Start ${activeTeam.name}'s turn`,
        ),
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
      );

  return el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🚫 ${turnLabel}`),
      el('span', { class: 'deck-meta' }, deckMeta(state, `turn ${Math.max(1, state.turnNumber)}`)),
    ),
    teamBoard(state.teams, state.activeTeamIndex, state.turnActive, state.phase),
    timerBox({
      label: state.turnActive ? 'TIME LEFT' : 'TIMER',
      endsAt: state.turnActive ? state.endsAt : null,
      idleText: state.phase === 'turnOver' ? 'Turn over' : formatRemaining(settings.seconds * 1000),
      stateClass: state.phase === 'turnOver' ? 'is-up' : '',
    }),
    isOnline && state.turnActive
      ? el(
          'p',
          { class: 'stage-hint' },
          `Clue giver: ${clueGiver || 'waiting for participant…'}${state.clueGiverId === online?.myId ? ' (you)' : ''}. Only the clue giver's phone receives the card for guests.`,
        )
      : null,
    cardBlock,
    controls,
    el(
      'p',
      { class: 'stage-hint' },
      state.turnActive
        ? `This turn: ${state.turnStats.correct} correct · ${state.turnStats.skipped} skipped. The timer keeps running between cards.`
        : state.phase === 'turnOver'
          ? `Turn over. ${activeTeam.name} is up next.`
          : 'The clue giver sees the first card above. Start the turn when everyone is ready.',
    ),
    el(
      'p',
      { class: 'privacy-note' },
      isOnline
        ? "Party-screen privacy: for friendly play, not anti-cheat security. The host screen is the judge view; only the clue giver's phone receives the card for guests."
        : 'Two teams, one phone. The clue giver holds the screen while the team guesses.',
    ),
    rulesDetails(settings.instructions),
  );
}

function optionRowsForDisplay(card, revealed, correctIndex, answersByOption = null, selected = null) {
  return el(
    'ol',
    { class: 'option-list' },
    card.options.map((option, index) => {
      const isCorrect = revealed && index === correctIndex;
      const dim = revealed && !isCorrect;
      const count = answersByOption ? answersByOption[index] : null;
      return el(
        'li',
        {
          class: `option-item ${isCorrect ? 'is-correct' : ''} ${dim ? 'is-dim' : ''} ${selected === index ? 'is-selected' : ''}`.trim(),
        },
        el('span', { class: 'option-letter', 'aria-hidden': 'true' }, String.fromCharCode(65 + index)),
        el('span', { class: 'option-text' }, option),
        count !== null && count !== undefined ? el('span', { class: 'option-count' }, `${count} ${count === 1 ? 'pick' : 'picks'}`) : null,
        isCorrect ? el('span', { class: 'option-badge' }, '✓ Correct') : null,
      );
    }),
  );
}

function QuizStage({ game, state, dispatch, isOnline, online }) {
  const settings = { ...getDefaultSettings('QUIZ'), ...(game.settings || {}) };
  const card = currentCard(game, state) || { question: '', options: [], correctIndex: 0 };
  const revealed = state.phase === 'reveal';
  const answersByOption = revealed
    ? card.options.map((_, index) => Object.values(state.answers || {}).filter((answer) => answer.optionIndex === index).length)
    : null;
  const answeredCount = Object.keys(state.answers || {}).length;
  const guestCount = isOnline && online ? Math.max(0, online.players.length - 1) : 0;
  const answerEntries = Object.entries(state.answers || {});

  return el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🧠 Question ${state.questionNumber}`),
      el('span', { class: 'deck-meta' }, deckMeta(state, revealed ? 'answer revealed' : `${answeredCount} answer${answeredCount === 1 ? '' : 's'} in`)),
    ),
    settings.seconds > 0
      ? timerBox({
          label: revealed ? 'ANSWER REVEALED' : 'TIME LEFT',
          endsAt: !revealed ? state.endsAt : null,
          idleText: revealed ? 'Revealed' : 'No timer',
          stateClass: revealed ? 'is-up' : '',
        })
      : null,
    el(
      'div',
      { class: 'prompt-card' },
      el('span', { class: 'card-kicker' }, 'QUESTION'),
      el('p', { class: 'prompt-text' }, card.question || 'No question'),
    ),
    optionRowsForDisplay(card, revealed, card.correctIndex, answersByOption),
    isOnline && revealed && answerEntries.length > 0
      ? el(
          'section',
          { class: 'panel' },
          el('h3', { class: 'panel-title' }, 'Answers'),
          el(
            'ul',
            { class: 'answer-breakdown' },
            answerEntries.map(([playerId, answer]) => {
              const player = state.players.find((item) => item.id === playerId);
              const name = player ? player.name : answer.name || 'Player';
              const correct = answer.optionIndex === card.correctIndex;
              return el(
                'li',
                { class: correct ? 'is-correct' : '' },
                `${name}: ${String.fromCharCode(65 + answer.optionIndex)}. ${card.options[answer.optionIndex] ?? '?'} ${correct ? '✓' : '✗'}`,
              );
            }),
          ),
        )
      : null,
    el(
      'div',
      { class: 'control-grid' },
      !revealed
        ? el(
            'button',
            { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('reveal') },
            isOnline ? `👁 Reveal answer & score (${answeredCount} in)` : '👁 Reveal answer',
          )
        : el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('next') }, 'Next question →'),
      el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
    ),
    el(
      'p',
      { class: 'stage-hint' },
      isOnline
        ? revealed
          ? 'Correct answers were scored automatically when you revealed. Move on when the room is ready.'
          : `${answeredCount} of ${guestCount} guest${guestCount === 1 ? '' : 's'} answered. Guests answer on their phones; you reveal and score.`
        : revealed
          ? isOnline
            ? ''
            : 'Use the scorekeeper below to add or remove points, then move to the next question.'
          : 'Read the question aloud and start the timer. Tap Reveal answer when the room is ready, then award points with the scorekeeper.',
    ),
    scoreboardBlock(state.players, {
      title: isOnline ? 'Scores (auto)' : 'Scorekeeper (local)',
      adjust: isOnline ? null : (playerId, delta) => dispatch({ type: 'adjustScore', playerId, delta }),
    }),
    rulesDetails(settings.instructions),
  );
}

function resultsBars(options, tallies) {
  const total = tallies.reduce((sum, count) => sum + count, 0);
  return el(
    'div',
    { class: 'result-list' },
    options.map((option, index) => {
      const count = tallies[index] || 0;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return el(
        'div',
        { class: 'result-row' },
        el(
          'div',
          { class: 'result-head' },
          el('span', { class: 'result-label' }, option),
          el('span', { class: 'result-count' }, `${count} · ${pct}%`),
        ),
        el('div', { class: 'result-bar-track' }, el('div', { class: 'result-bar-fill', style: { width: `${pct}%` } })),
      );
    }),
  );
}

function PollStage({ game, state, dispatch, isOnline, online }) {
  const settings = { ...getDefaultSettings('POLL'), ...(game.settings || {}) };
  const card = currentCard(game, state) || { question: '', options: [] };
  const totalVotes = Object.keys(state.votes || {}).length;
  const visible = state.resultsRevealed || settings.showLiveResults;
  const tallies = visible ? card.options.map((_, index) => Object.values(state.votes || {}).filter((vote) => vote === index).length) : null;
  const closed = state.phase === 'closed';

  let localVoter = null;
  if (!isOnline && !closed) {
    localVoter = state.players.find((player) => state.votes[player.id] === undefined) || null;
  }

  const wrap = el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `📊 Poll ${state.questionNumber}`),
      el('span', { class: 'deck-meta' }, deckMeta(state, `${totalVotes} vote${totalVotes === 1 ? '' : 's'} in`)),
    ),
    el(
      'div',
      { class: 'prompt-card' },
      el('span', { class: 'card-kicker' }, closed ? 'POLL CLOSED' : state.resultsRevealed ? 'RESULTS REVEALED · VOTING OPEN' : 'POLL'),
      el('p', { class: 'prompt-text' }, card.question || 'No question'),
    ),
  );

  if (!isOnline) {
    if (localVoter) {
      wrap.appendChild(
        el(
          'section',
          { class: 'vote-panel' },
          el('p', { class: 'vote-prompt' }, `📱 Pass the phone to ${localVoter.name}`),
          el('p', { class: 'stage-hint' }, 'Tap one option. Each player votes once.'),
          el(
            'div',
            { class: 'guest-options' },
            card.options.map((option, index) =>
              el(
                'button',
                { type: 'button', class: 'btn guest-option', onClick: () => localCastVote(index, localVoter) },
                el('span', { class: 'option-letter', 'aria-hidden': 'true' }, String.fromCharCode(65 + index)),
                el('span', { class: 'option-text' }, option),
              ),
            ),
          ),
        ),
      );
    } else if (!closed) {
      wrap.appendChild(el('p', { class: 'panel muted' }, `All ${state.players.length} voters have voted. Reveal the results when everyone is ready.`));
    }
  }

  if (visible) {
    wrap.appendChild(el('section', { class: 'panel' }, el('h3', { class: 'panel-title' }, `Results (${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'})`), resultsBars(card.options, tallies)));
  } else {
    wrap.appendChild(
      el(
        'p',
        { class: 'panel muted' },
        `Results are hidden until the host reveals them. ${totalVotes} ${totalVotes === 1 ? 'vote' : 'votes'} in so far.`,
      ),
    );
  }

  wrap.appendChild(
    el(
      'div',
      { class: 'control-grid' },
      !state.resultsRevealed
        ? el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('reveal') }, '👁 Reveal results')
        : null,
      !closed
        ? el('button', { type: 'button', class: 'btn btn-secondary btn-big', onClick: () => dispatch('close') }, '■ Close poll')
        : null,
      el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('next') }, 'Next poll →'),
      el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
    ),
  );
  wrap.appendChild(
    el(
      'p',
      { class: 'stage-hint' },
      isOnline
        ? `Guests vote on their phones${online ? ` (${Math.max(0, online.players.length - 1)} guest${online.players.length - 1 === 1 ? '' : 's'})` : ''}. You control when results are revealed and when voting closes.`
        : 'Reveal results at any time, close the poll to stop voting, or move straight to the next poll.',
    ),
  );
  if (settings.pointsPerVote > 0) {
    wrap.appendChild(scoreboardBlock(state.players, { title: `Scores (+${settings.pointsPerVote} per vote)` }));
  }
  wrap.appendChild(rulesDetails(settings.instructions));
  return wrap;
}

function RevealStage({ game, state, dispatch, isOnline }) {
  const settings = { ...getDefaultSettings('REVEAL'), ...(game.settings || {}) };
  const card = currentCard(game, state);
  const hidden = state.phase === 'hidden';
  const timed = settings.seconds > 0;

  const stage = el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🎭 Card ${state.cardNumber}`),
      el('span', { class: 'deck-meta' }, deckMeta(state)),
    ),
  );

  if (hidden || !card) {
    stage.appendChild(
      el(
        'div',
        { class: 'prompt-card card-back' },
        el('span', { class: 'card-kicker' }, 'CARD HIDDEN'),
        el('p', { class: 'prompt-text' }, 'Ready when you are.'),
        el('p', { class: 'stage-hint' }, `Reveal card ${state.cardNumber} to show its title and prompt.`),
      ),
    );
    stage.appendChild(
      el(
        'div',
        { class: 'control-grid' },
        el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('reveal') }, '👁 Reveal card'),
        el('button', { type: 'button', class: 'btn btn-secondary', onClick: () => dispatch('next') }, 'Skip to next card →'),
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
      ),
    );
  } else {
    if (timed) {
      stage.appendChild(
        timerBox({
          label: state.phase === 'timeUp' ? "TIME'S UP" : 'TIME LEFT',
          endsAt: state.phase === 'revealed' ? state.endsAt : null,
          idleText: state.phase === 'timeUp' ? '0:00' : 'Timer off',
          stateClass: state.phase === 'timeUp' ? 'is-up' : '',
        }),
      );
    }
    stage.appendChild(
      el(
        'div',
        { class: 'prompt-card reveal-card' },
        el('span', { class: 'card-kicker' }, `CARD ${state.cardNumber}`),
        el('h3', { class: 'reveal-title' }, card.title),
        el('p', { class: 'prompt-text reveal-text' }, card.text),
        card.notes
          ? el(
              'div',
              { class: 'notes-box' },
              el('span', { class: 'notes-label' }, isOnline ? 'Host note — never sent to guests' : 'Host notes'),
              el('p', {}, card.notes),
            )
          : null,
      ),
    );
    stage.appendChild(
      el(
        'div',
        { class: 'control-grid' },
        el('button', { type: 'button', class: 'btn btn-secondary btn-big', onClick: () => dispatch('hide') }, '🙈 Hide card'),
        el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: () => dispatch('next') }, 'Next card →'),
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dispatch('reshuffle') }, '🔀 Reshuffle deck'),
      ),
    );
  }

  stage.appendChild(
    el(
      'p',
      { class: 'stage-hint' },
      hidden
        ? 'Reveal the card when the group is ready, or skip ahead without showing this one.'
        : state.phase === 'timeUp'
          ? "Time's up! Hide the card or move on to the next one."
          : 'Keep the card up for discussion, hide it again, or advance to the next card.',
    ),
  );
  if (settings.scoringMode === 'manual') {
    stage.appendChild(
      scoreboardBlock(state.players, {
        title: 'Scores (manual)',
        adjust: (playerId, delta) => dispatch({ type: 'score', playerId, delta }),
      }),
    );
  }
  stage.appendChild(rulesDetails(settings.instructions));
  return stage;
}

// ---------------------------------------------------------------------------
// Guest online views (render only from host-published public state + own secret)
// ---------------------------------------------------------------------------

function guestStageWrap(engineId, gameName, session, online, body) {
  const engine = ENGINES[engineId];
  return el(
    'section',
    { class: 'game-stage', 'aria-label': `${gameName} guest view` },
    el(
      'div',
      { class: 'game-title-row' },
      el('span', { class: 'game-icon', 'aria-hidden': 'true' }, engine ? engine.icon : '🎲'),
      el(
        'div',
        { class: 'game-title-text' },
        el('h2', { class: 'game-title' }, gameName || session.gameName || 'DeckNight'),
        el('p', { class: 'game-meta' }, `Guest view · ${engine ? engine.name : engineId} · live from the host`),
      ),
    ),
    body,
  );
}

function guestTimerPrompt(session, online) {
  const running = session.phase === 'running';
  const up = session.phase === 'timeUp';
  return el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🎯 ${session.currentPlayerName || 'Player'}'s prompt`),
      el('span', { class: 'deck-meta' }, `${session.cardsRemaining} ${session.cardsRemaining === 1 ? 'card' : 'cards'} left`),
    ),
    timerBox({
      label: up ? "TIME'S UP" : running ? 'TIME LEFT' : 'TIMER',
      endsAt: running ? session.endsAt : null,
      idleText: up ? '0:00' : formatRemaining((session.seconds || 0) * 1000),
      stateClass: up ? 'is-up' : '',
    }),
    el(
      'div',
      { class: 'prompt-card' },
      el('span', { class: 'card-kicker' }, 'PROMPT'),
      el('p', { class: 'prompt-text' }, session.prompt || 'Waiting for the host…'),
    ),
    el(
      'p',
      { class: 'stage-hint' },
      running
        ? 'Shout out your answers! The host taps Pass or Fail on their phone.'
        : up
          ? "Time's up! Waiting for the host to score it."
          : 'Waiting for the host to start the timer.',
    ),
    scoreboardBlock(session.players, { title: 'Scores', currentId: session.currentPlayerId }),
    rulesDetails(session.instructions),
  );
}

function guestTaboo(session, online) {
  const myId = online.myId;
  const isClueGiver = !!(session.turnActive && session.clueGiverId && session.clueGiverId === myId);
  const secret = online.mySecret;
  const secretValid =
    !!secret &&
    typeof secret === 'object' &&
    secret.card &&
    secret.turnKey === session.turnKey &&
    typeof secret.card.target === 'string' &&
    Array.isArray(secret.card.taboo);
  const clueName = findPlayerName(online.players, session.clueGiverId);

  let cardArea;
  if (!session.turnActive) {
    cardArea = el(
      'div',
      { class: 'prompt-card card-back' },
      el('span', { class: 'card-kicker' }, session.phase === 'turnOver' ? 'TURN OVER' : 'GET READY'),
      el(
        'p',
        { class: 'prompt-text' },
        session.phase === 'turnOver'
          ? `Turn over — ${session.activeTeamName} is up next.`
          : `Waiting for the host to start ${session.activeTeamName}'s turn.`,
      ),
    );
  } else if (isClueGiver) {
    if (secretValid) {
      cardArea = el(
        'div',
        { class: 'prompt-card taboo-card' },
        el('span', { class: 'card-kicker' }, 'YOUR CARD — CLUE GIVER'),
        el('p', { class: 'prompt-text taboo-target' }, secret.card.target),
        el('p', { class: 'taboo-label' }, "Don't say:"),
        el('div', { class: 'chip-row taboo-chips' }, secret.card.taboo.map((word) => el('span', { class: 'chip chip-forbidden' }, String(word)))),
        el('p', { class: 'stage-hint' }, 'Describe the target without saying it or any forbidden word. Your team guesses out loud!'),
      );
    } else {
      cardArea = el(
        'div',
        { class: 'prompt-card card-back' },
        el('span', { class: 'card-kicker' }, 'CLUE GIVER'),
        el('p', { class: 'prompt-text' }, 'Waiting for your card from the host…'),
      );
    }
  } else {
    cardArea = el(
      'div',
      { class: 'prompt-card card-back' },
      el('span', { class: 'card-kicker' }, 'ROUND IN PROGRESS'),
      el('p', { class: 'prompt-text' }, '🤐 Clue giver is playing'),
      el(
        'p',
        { class: 'stage-hint' },
        `${clueName || 'The clue giver'} is describing the target. Listen and guess out loud — only their phone shows the card.`,
      ),
    );
  }

  return el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🚫 ${session.turnActive ? `${session.activeTeamName} is guessing` : session.phase === 'turnOver' ? `Turn over — ${session.activeTeamName} next` : `${session.activeTeamName} starts`}`),
      el('span', { class: 'deck-meta' }, `Turn ${Math.max(1, session.turnNumber)}`),
    ),
    teamBoard(session.teams, session.activeTeamIndex, session.turnActive, session.phase),
    timerBox({
      label: session.turnActive ? 'TIME LEFT' : 'TIMER',
      endsAt: session.turnActive ? session.endsAt : null,
      idleText: session.phase === 'turnOver' ? 'Turn over' : formatRemaining((session.seconds || 0) * 1000),
      stateClass: session.phase === 'turnOver' ? 'is-up' : '',
    }),
    cardArea,
    el(
      'p',
      { class: 'stage-hint' },
      session.turnActive
        ? `This turn: ${session.turnStats.correct} correct · ${session.turnStats.skipped} skipped. The host scores each card.`
        : 'The host will start the next turn shortly.',
    ),
    el('p', { class: 'privacy-note' }, 'Party-screen privacy: for friendly play, not anti-cheat security.'),
    rulesDetails(session.instructions),
  );
}

function guestQuiz(session, online) {
  const myId = online.myId;
  const revealed = session.phase === 'reveal';
  const answered = Array.isArray(session.answeredPlayerIds) && session.answeredPlayerIds.includes(myId);
  const pending =
    online.pendingAction &&
    online.pendingAction.type === 'ANSWER' &&
    online.pendingAction.questionKey === session.questionKey
      ? online.pendingAction
      : null;
  const myAnswer = revealed && Array.isArray(session.answers) ? session.answers.find((answer) => answer.playerId === myId) : null;
  const selected = pending ? pending.optionIndex : myAnswer ? myAnswer.optionIndex : null;
  const locked = revealed || answered || !!pending;

  const options = el(
    'div',
    { class: 'guest-options' },
    (session.options || []).map((option, index) => {
      const isCorrect = revealed && session.correctIndex === index;
      const isMine = selected === index;
      const dim = revealed && !isCorrect;
      const classes = ['btn', 'guest-option', isMine ? 'is-selected' : '', isCorrect ? 'is-correct' : '', dim ? 'is-dim' : '']
        .filter(Boolean)
        .join(' ');
      return el(
        'button',
        {
          type: 'button',
          class: classes,
          disabled: locked,
          onClick: () => {
            if (locked) return;
            sendGuestAction({ type: 'ANSWER', questionKey: session.questionKey, optionIndex: index });
          },
        },
        el('span', { class: 'option-letter', 'aria-hidden': 'true' }, String.fromCharCode(65 + index)),
        el('span', { class: 'option-text' }, option),
        isCorrect ? el('span', { class: 'option-badge' }, '✓') : null,
      );
    }),
  );

  const wrap = el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🧠 Question ${session.questionNumber}`),
      el('span', { class: 'deck-meta' }, revealed ? 'answer revealed' : `${(session.answeredPlayerIds || []).length} answered`),
    ),
  );
  if (session.seconds > 0) {
    wrap.appendChild(
      timerBox({
        label: revealed ? 'ANSWER REVEALED' : 'TIME LEFT',
        endsAt: !revealed ? session.endsAt : null,
        idleText: revealed ? 'Revealed' : 'No timer',
        stateClass: revealed ? 'is-up' : '',
      }),
    );
  }
  wrap.appendChild(
    el(
      'div',
      { class: 'prompt-card' },
      el('span', { class: 'card-kicker' }, 'QUESTION'),
      el('p', { class: 'prompt-text' }, session.question || 'Waiting for the question…'),
    ),
  );
  wrap.appendChild(options);
  wrap.appendChild(
    el(
      'p',
      { class: revealed ? 'stage-hint' : 'stage-hint is-status' },
      revealed
        ? myAnswer
          ? myAnswer.correct
            ? '🎉 You got it right! Waiting for the host to move on.'
            : `Not this time. Correct answer: ${String.fromCharCode(65 + (session.correctIndex ?? 0))}. ${session.options?.[session.correctIndex] ?? ''}`
          : `No answer submitted. Correct answer: ${String.fromCharCode(65 + (session.correctIndex ?? 0))}. ${session.options?.[session.correctIndex] ?? ''}`
        : answered
          ? '✓ Answer received — waiting for the host to reveal.'
          : pending
            ? 'Sending answer to the host…'
            : 'Tap an answer before the timer runs out.',
    ),
  );
  if (revealed && Array.isArray(session.answers) && session.answers.length > 0) {
    wrap.appendChild(
      el(
        'section',
        { class: 'panel' },
        el('h3', { class: 'panel-title' }, 'Answer breakdown'),
        el(
          'ul',
          { class: 'answer-breakdown' },
          session.answers.map((answer) => {
            const name = findPlayerName(session.players, answer.playerId) || 'Player';
            return el(
              'li',
              { class: answer.correct ? 'is-correct' : '' },
              `${name}: ${String.fromCharCode(65 + answer.optionIndex)}. ${session.options?.[answer.optionIndex] ?? '?'} ${answer.correct ? '✓' : '✗'}`,
            );
          }),
        ),
      ),
    );
  }
  wrap.appendChild(scoreboardBlock(session.players, { title: 'Scores' }));
  wrap.appendChild(rulesDetails(session.instructions));
  return wrap;
}

function guestPoll(session, online) {
  const myId = online.myId;
  const closed = session.phase === 'closed';
  const voted = Array.isArray(session.votedPlayerIds) && session.votedPlayerIds.includes(myId);
  const pending =
    online.pendingAction &&
    online.pendingAction.type === 'VOTE' &&
    online.pendingAction.pollKey === session.pollKey
      ? online.pendingAction
      : null;
  const selected = pending ? pending.optionIndex : null;
  const locked = closed || voted || !!pending;

  const options = el(
    'div',
    { class: 'guest-options' },
    (session.options || []).map((option, index) => {
      const isMine = selected === index;
      const classes = ['btn', 'guest-option', isMine ? 'is-selected' : ''].filter(Boolean).join(' ');
      return el(
        'button',
        {
          type: 'button',
          class: classes,
          disabled: locked,
          onClick: () => {
            if (locked) return;
            sendGuestAction({ type: 'VOTE', pollKey: session.pollKey, optionIndex: index });
          },
        },
        el('span', { class: 'option-letter', 'aria-hidden': 'true' }, String.fromCharCode(65 + index)),
        el('span', { class: 'option-text' }, option),
      );
    }),
  );

  const wrap = el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `📊 Poll ${session.questionNumber}`),
      el('span', { class: 'deck-meta' }, `${session.totalVotes} ${session.totalVotes === 1 ? 'vote' : 'votes'} in`),
    ),
    el(
      'div',
      { class: 'prompt-card' },
      el(
        'span',
        { class: 'card-kicker' },
        closed ? 'POLL CLOSED' : session.resultsRevealed ? 'RESULTS REVEALED · VOTING OPEN' : 'POLL',
      ),
      el('p', { class: 'prompt-text' }, session.question || 'Waiting for the poll…'),
    ),
    options,
    el(
      'p',
      { class: 'stage-hint' },
      closed
        ? 'The host closed this poll. Results are final.'
        : voted
          ? '✓ Vote counted — waiting for the host.'
          : pending
            ? 'Sending vote to the host…'
            : 'Tap one option to cast your vote. You can vote once per poll.',
    ),
  );

  if (Array.isArray(session.tallies)) {
    wrap.appendChild(
      el(
        'section',
        { class: 'panel' },
        el('h3', { class: 'panel-title' }, `Results (${session.totalVotes} ${session.totalVotes === 1 ? 'vote' : 'votes'})`),
        resultsBars(session.options || [], session.tallies),
      ),
    );
  } else {
    wrap.appendChild(
      el(
        'p',
        { class: 'panel muted' },
        `Results are hidden until the host reveals them. ${session.totalVotes} ${session.totalVotes === 1 ? 'vote' : 'votes'} in so far.`,
      ),
    );
  }
  if (session.pointsPerVote > 0) {
    wrap.appendChild(scoreboardBlock(session.players, { title: `Scores (+${session.pointsPerVote} per vote)` }));
  }
  wrap.appendChild(rulesDetails(session.instructions));
  return wrap;
}

function guestReveal(session, online) {
  const hidden = session.phase === 'hidden';
  const wrap = el(
    'div',
    { class: 'stage' },
    el(
      'div',
      { class: 'stage-topline' },
      el('span', { class: 'badge badge-accent' }, `🎭 Card ${session.cardNumber}`),
      el('span', { class: 'deck-meta' }, `${session.cardsRemaining} ${session.cardsRemaining === 1 ? 'card' : 'cards'} left`),
    ),
  );
  if (hidden) {
    wrap.appendChild(
      el(
        'div',
        { class: 'prompt-card card-back' },
        el('span', { class: 'card-kicker' }, 'CARD HIDDEN'),
        el('p', { class: 'prompt-text' }, 'Waiting for the host to reveal the card…'),
      ),
    );
  } else {
    if (session.seconds > 0) {
      wrap.appendChild(
        timerBox({
          label: session.phase === 'timeUp' ? "TIME'S UP" : 'TIME LEFT',
          endsAt: session.phase === 'revealed' ? session.endsAt : null,
          idleText: session.phase === 'timeUp' ? '0:00' : 'Timer off',
          stateClass: session.phase === 'timeUp' ? 'is-up' : '',
        }),
      );
    }
    wrap.appendChild(
      el(
        'div',
        { class: 'prompt-card reveal-card' },
        el('span', { class: 'card-kicker' }, `CARD ${session.cardNumber}`),
        el('h3', { class: 'reveal-title' }, session.title || ''),
        el('p', { class: 'prompt-text reveal-text' }, session.text || ''),
      ),
    );
  }
  wrap.appendChild(
    el(
      'p',
      { class: 'stage-hint' },
      hidden
        ? 'The host controls when the card is revealed.'
        : session.phase === 'timeUp'
          ? "Time's up! The host will hide the card or move to the next one."
          : 'Listen, answer, or discuss. The host controls the next card.',
    ),
  );
  if (session.scoringMode === 'manual') {
    wrap.appendChild(scoreboardBlock(session.players, { title: 'Scores' }));
  }
  wrap.appendChild(rulesDetails(session.instructions));
  return wrap;
}

// ---------------------------------------------------------------------------
// Online rooms (Playroom)
// ---------------------------------------------------------------------------

function freshOnlineState() {
  return {
    active: false,
    phase: 'idle',
    role: null,
    room: null,
    gameId: null,
    game: null,
    hostState: null,
    publicEnvelope: null,
    publicJson: '',
    players: [],
    playersJson: '',
    myId: null,
    roomCode: '',
    link: '',
    status: '',
    error: null,
    disconnected: false,
    disconnectInfo: null,
    unsubPlayers: null,
    unsubDisconnect: null,
    lastActionByPlayer: new Map(),
    lastSecrets: new Map(),
    lastMySecretJson: '',
    mySecret: null,
    pendingAction: null,
  };
}

function clearOnlineCallbacks(online) {
  if (!online) return;
  try {
    if (online.unsubPlayers) online.unsubPlayers();
  } catch {
    // ignore
  }
  try {
    if (online.unsubDisconnect) online.unsubDisconnect();
  } catch {
    // ignore
  }
  online.unsubPlayers = null;
  online.unsubDisconnect = null;
}

function attachRoomListeners(online, room) {
  online.unsubPlayers = room.onPlayersChanged((players) => {
    if (appState.online !== online) return;
    online.players = players;
    online.playersJson = JSON.stringify(players);
    if (online.phase === 'playing') render();
  });
  online.unsubDisconnect = room.onDisconnect((info) => {
    if (appState.online !== online) return;
    online.disconnected = true;
    online.disconnectInfo = info;
    online.status = `Connection lost: ${info.reason}`;
    diag('warn', 'Online', `Disconnected (${info.code}): ${info.reason}`);
    render();
  });
}

function updateRoomIdentity(online) {
  if (!online.room) return false;
  if (online.roomCode) return false;
  const code = online.room.getRoomCode();
  if (!code) return false;
  online.roomCode = code;
  online.link = buildRoomLink(window.location.href, code);
  return true;
}

async function startHostOnline(gameId) {
  if (appState.online) return;
  flushLibrarySave();
  const raw = getGame(gameId);
  if (!raw) return;
  const validation = validateGame(raw);
  if (!validation.ok) {
    toast('Fix this game before hosting it.');
    openEditor(gameId);
    return;
  }
  const game = clone(raw); // Host keeps the full deck in memory only.
  const online = freshOnlineState();
  online.active = true;
  online.phase = 'connecting';
  online.role = 'host';
  online.gameId = gameId;
  online.game = game;
  online.status = 'Loading Playroom and opening the lobby…';
  appState.online = online;
  appState.invitePrompt = null;
  clearRoomHash(); // Hosting always creates a fresh room, never joins an old invite.
  appState.screen = 'online';
  window.scrollTo(0, 0);
  render();
  diag('info', 'Online host', `Opening Playroom lobby for "${game.name}"`);

  try {
    const room = await enterPlayroom({});
    if (appState.online !== online) {
      try {
        await room.leave();
      } catch {
        // ignore
      }
      return;
    }
    online.room = room;
    online.myId = room.myId;
    online.players = room.getPlayers();
    online.playersJson = JSON.stringify(online.players);
    attachRoomListeners(online, room);
    updateRoomIdentity(online);

    if (!room.isHost()) {
      // Rare: Playroom did not make us host (for example after a host transfer). Act as a guest.
      online.role = 'guest';
      online.game = null;
      online.publicEnvelope = room.getGlobal();
      online.publicJson = online.publicEnvelope ? JSON.stringify(online.publicEnvelope) : '';
      online.phase = 'playing';
      online.status = 'Connected to room as guest';
      render();
      return;
    }

    online.role = 'host';
    online.phase = 'playing';
    online.status = 'Room is live — share the code or link';
    updateRoomIdentity(online);
    online.hostState = createSession(game, { players: online.players, rng: Math.random, now: Date.now() });
    if (online.roomCode) setRoomHash(online.roomCode);
    publishHost(online);
    syncTabooSecret(online);
    diag('info', 'Online host', `Room created (${online.roomCode || 'code pending'})`);
    render();
  } catch (error) {
    if (appState.online !== online) return;
    online.phase = 'error';
    online.error = error && error.message ? error.message : 'Could not start the online room.';
    online.status = 'Could not start online room';
    diag('error', 'Online host', online.error);
    render();
  }
}

async function startJoinLobby() {
  if (appState.online) return;
  // If this page was opened from an invite (#r=...), Join online joins that room
  // instead of clearing the hash and accidentally creating a brand-new room.
  if (appState.invitePrompt) {
    await joinInvite(appState.invitePrompt.roomCode);
    return;
  }
  appState.invitePrompt = null;
  clearRoomHash();
  await enterOnlineAsGuest({ roomCode: '' });
}

async function joinInvite(roomCode) {
  if (appState.online) return;
  appState.invitePrompt = null;
  setRoomHash(roomCode);
  await enterOnlineAsGuest({ roomCode });
}

async function enterOnlineAsGuest({ roomCode }) {
  const online = freshOnlineState();
  online.active = true;
  online.phase = 'connecting';
  online.role = 'guest';
  online.status = roomCode ? `Joining room ${roomCode} through Playroom's lobby…` : 'Opening Playroom lobby…';
  online.invitedCode = roomCode || '';
  appState.online = online;
  appState.screen = 'online';
  window.scrollTo(0, 0);
  render();
  diag('info', 'Online join', roomCode ? `Joining invited room ${roomCode}` : 'Opening default lobby');

  try {
    const room = await enterPlayroom({ roomCode });
    if (appState.online !== online) {
      try {
        await room.leave();
      } catch {
        // ignore
      }
      return;
    }
    online.room = room;
    online.myId = room.myId;
    online.players = room.getPlayers();
    online.playersJson = JSON.stringify(online.players);
    attachRoomListeners(online, room);
    updateRoomIdentity(online);
    const isHost = room.isHost();
    online.role = isHost ? 'host' : 'guest';
    online.phase = 'playing';
    if (isHost) {
      online.game = null;
      online.status = 'Connected — no game selected';
      online.gameMissing = true;
      diag('warn', 'Online join', 'Joined lobby as host without a selected game');
    } else {
      online.publicEnvelope = room.getGlobal();
      online.publicJson = online.publicEnvelope ? JSON.stringify(online.publicEnvelope) : '';
      online.gameSeen = !!(online.publicEnvelope && online.publicEnvelope.session);
      online.status = online.gameSeen ? 'Connected — game in progress' : 'Connected — waiting for the host to start';
      online.pendingAction = null;
      diag('info', 'Online guest', `Joined room ${online.roomCode || '?'}`);
    }
    render();
  } catch (error) {
    if (appState.online !== online) return;
    online.phase = 'error';
    online.error = error && error.message ? error.message : 'Could not enter the Playroom lobby.';
    online.status = 'Could not join online room';
    diag('error', 'Online join', online.error);
    render();
  }
}

function publishHost(online) {
  if (!online.room || online.role !== 'host' || online.disconnected || !online.game || !online.hostState) return;
  const game = online.game;
  const envelope = {
    v: 1,
    updatedAt: Date.now(),
    gameId: game.id,
    gameName: game.name,
    engine: game.engine,
    session: publicView(game, online.hostState),
  };
  try {
    online.room.publishGlobal(envelope);
    online.publicEnvelope = envelope;
    online.publicJson = JSON.stringify(envelope);
  } catch (error) {
    showError(error && error.message ? error.message : 'Could not publish shared game state.', 'Online host');
  }
}

function syncTabooSecret(online) {
  if (!online.room || online.role !== 'host' || !online.game || online.game.engine !== 'TABOO' || !online.hostState) return;
  const state = online.hostState;
  const game = online.game;
  const active = !!(state.turnActive && state.clueGiverId && state.currentCardIndex !== null && state.currentCardIndex !== undefined);
  const turnKey = active ? tabooTurnKey(state) : '';
  const card = active ? currentCard(game, state) : null;
  for (const player of online.players || []) {
    const desired =
      active && player.id === state.clueGiverId && card
        ? { turnKey, card: { target: card.target, taboo: [...card.taboo] } }
        : { turnKey: '', card: null };
    const json = JSON.stringify(desired);
    if (online.lastSecrets.get(player.id) === json) continue;
    online.lastSecrets.set(player.id, json);
    if (online.disconnected) continue;
    online.room.setPlayerSecret(player.id, desired);
  }
}

function hostDispatch(action) {
  const online = appState.online;
  if (!online || online.role !== 'host' || online.phase !== 'playing' || !online.hostState || online.disconnected) return;
  const game = online.game;
  if (!game) return;
  const next = reduceEngine(online.hostState, game, action, {
    now: Date.now(),
    rng: Math.random,
    participants: online.players,
  });
  if (next === online.hostState) return;
  online.hostState = next;
  publishHost(online);
  syncTabooSecret(online);
  render();
}

function onlineHostTick(online, now) {
  if (!online.active || online.phase !== 'playing' || online.role !== 'host' || !online.room) return;
  if (online.gameMissing || !online.game || !online.hostState) {
    const latest = online.room.getPlayers();
    const json = JSON.stringify(latest);
    if (json !== online.playersJson) {
      online.players = latest;
      online.playersJson = json;
      render();
    }
    return;
  }
  const game = online.game;
  let state = online.hostState;
  let dirty = false;

  const timerResult = advanceTimers(state, game, now);
  if (timerResult.changed) {
    state = timerResult.state;
    dirty = true;
  }

  const latestPlayers = online.room.getPlayers();
  const playersJson = JSON.stringify(latestPlayers);
  let playersChanged = false;
  if (playersJson !== online.playersJson) {
    online.players = latestPlayers;
    online.playersJson = playersJson;
    playersChanged = true;
  }
  const synced = syncParticipants(state, game, latestPlayers);
  if (synced.changed) {
    state = synced.state;
    dirty = true;
  }

  if (!online.disconnected) {
    for (const player of latestPlayers) {
      if (player.id === online.myId) continue;
      const action = online.room.getPlayerAction(player.id);
      if (!action || typeof action.actionId !== 'string' || !action.actionId) continue;
      if (online.lastActionByPlayer.get(player.id) === action.actionId) continue;
      online.lastActionByPlayer.set(player.id, action.actionId);
      const result = ingestGuestAction(state, game, { id: player.id, name: player.name }, action, now);
      state = result.state;
      if (result.changed) dirty = true;
    }
  }

  online.hostState = state;
  if (dirty) publishHost(online);
  syncTabooSecret(online);
  const identityChanged = updateRoomIdentity(online);
  if (dirty || playersChanged || identityChanged) render();
}

function onlineGuestTick(online) {
  if (!online.active || online.phase !== 'playing' || online.role !== 'guest' || !online.room) return;
  let changed = false;
  const envelope = online.room.getGlobal();
  if (envelope && typeof envelope === 'object' && envelope.session) {
    const json = JSON.stringify(envelope);
    if (json !== online.publicJson) {
      online.publicJson = json;
      online.publicEnvelope = envelope;
      if (!online.gameSeen) {
        online.gameSeen = true;
        online.status = 'Connected — game in progress';
      } else if (!online.disconnected) {
        online.status = 'Connected — game in progress';
      }
      changed = true;
    }
  }
  const secret = online.room.getMySecret();
  const secretJson = JSON.stringify(secret || null);
  if (secretJson !== online.lastMySecretJson) {
    online.lastMySecretJson = secretJson;
    online.mySecret = secret || null;
    changed = true;
  }
  const identityChanged = updateRoomIdentity(online);
  if (changed || identityChanged) render();
}

function sendGuestAction(payload) {
  const online = appState.online;
  if (!online || online.role !== 'guest' || !online.room || online.disconnected) return;
  const action = { ...payload, actionId: makeId('act') };
  try {
    online.room.sendMyAction(action);
    online.pendingAction = action;
    render();
  } catch (error) {
    showError(error && error.message ? error.message : 'Could not send your action to the host.', 'Online guest');
  }
}

async function shareRoomLink() {
  const online = appState.online;
  if (!online || !online.link) return;
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: 'DeckNight room',
        text: `Join my DeckNight room! Room code: ${online.roomCode}`,
        url: online.link,
      });
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
    }
  }
  copyText(online.link, 'Room link copied');
}

async function returnHomeFresh() {
  const online = appState.online;
  appState.online = null;
  if (online) {
    clearOnlineCallbacks(online);
    try {
      if (online.room) {
        await Promise.race([
          online.room.leave(),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
    } catch {
      // The reload below cleans up Playroom even if leave fails.
    }
  }
  clearRoomHash();
  window.location.reload();
}

function leaveOnline() {
  return returnHomeFresh();
}

function renderOnline() {
  const online = appState.online;
  const wrap = el('div', { class: 'screen-body online-screen' });
  if (!online) {
    appState.screen = 'home';
    return renderHome();
  }
  wrap.appendChild(
    screenHeader({
      title: online.role === 'host' ? 'Hosting Room' : online.role === 'guest' ? 'Joined Room' : 'Online Room',
      subtitle: online.status || 'Playroom online room',
      back: null,
    }),
  );

  if (online.phase === 'connecting') {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel waiting-card' },
        spinner('Loading Playroom'),
        el('h2', { class: 'panel-title' }, 'Opening Playroom lobby…'),
        el(
          'p',
          { class: 'muted' },
          'Use Playroom\'s lobby to create or join a room. The game starts when the host taps Launch. This can take a few seconds while the library loads.',
        ),
      ),
    );
    return wrap;
  }

  if (online.phase === 'error') {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel error-card' },
        el('h2', { class: 'panel-title' }, 'Could not open the online room'),
        el('p', {}, online.error || 'Unknown online error.'),
        el('p', { class: 'muted' }, 'Your saved games on this device are untouched.'),
        el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: returnHomeFresh }, 'Return to home'),
      ),
    );
    return wrap;
  }

  // Playing / connected.
  const hasShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  wrap.appendChild(
    el(
      'section',
      { class: 'room-bar' },
      el(
        'div',
        { class: 'room-code-block' },
        el('span', { class: 'room-code-label' }, 'ROOM CODE'),
        el('span', { class: 'room-code', 'aria-label': `Room code ${online.roomCode || 'pending'}` }, online.roomCode || '…'),
        el('span', { class: 'room-role' }, online.role === 'host' ? 'You are hosting' : 'You are a guest'),
      ),
      el(
        'div',
        { class: 'room-actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            disabled: !online.link,
            onClick: () => copyText(online.link, 'Room link copied'),
          },
          '⧉ Copy room link',
        ),
        hasShare
          ? el(
              'button',
              { type: 'button', class: 'btn btn-secondary', disabled: !online.link, onClick: shareRoomLink },
              '↗ Share',
            )
          : null,
      ),
      el(
        'p',
        { class: 'players-line' },
        `Players (${online.players.length}/${MAX_PLAYERS_PER_ROOM}): ${
          online.players.length
            ? online.players.map((player) => `${player.name}${player.id === online.myId ? ' (you)' : ''}`).join(', ')
            : 'waiting…'
        }`,
      ),
      el('div', { class: `room-status ${online.disconnected ? 'is-offline' : ''}`.trim() }, online.disconnected ? '⚠ Offline' : online.status || 'Connected'),
      el(
        'div',
        { class: 'room-actions' },
        el(
          'button',
          { type: 'button', class: 'btn btn-danger-outline', onClick: leaveOnline },
          online.disconnected ? 'Return to home' : 'Leave online room',
        ),
      ),
    ),
  );

  if (online.disconnected) {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel error-card disconnect-banner', role: 'alert' },
        el('h3', { class: 'panel-title' }, 'Connection lost'),
        el('p', {}, `${online.disconnectInfo?.reason || 'The room connection was interrupted.'} Reconnect by rejoining the room from the home screen, or return home.`),
        el('p', { class: 'muted' }, 'Game controls are paused while offline. Your local saved games are safe.'),
      ),
    );
  }

  if (online.role === 'host') {
    if (!online.game || !online.hostState) {
      wrap.appendChild(
        el(
          'div',
          { class: 'panel waiting-card' },
          el('h2', { class: 'panel-title' }, 'No game selected for this room'),
          el(
            'p',
            { class: 'muted' },
            'This room was opened from "Join online". Leave the room, then tap "Host online" on one of your saved games so guests have a deck to play.',
          ),
          el('button', { type: 'button', class: 'btn btn-primary btn-big', onClick: leaveOnline }, 'Leave online room'),
        ),
      );
      return wrap;
    }
    const game = online.game;
    const state = online.hostState;
    const engine = ENGINES[game.engine];
    wrap.appendChild(
      el(
        'section',
        { class: 'game-stage', 'aria-label': `${game.name} host controls` },
        el(
          'div',
          { class: 'game-title-row' },
          el('span', { class: 'game-icon', 'aria-hidden': 'true' }, engine ? engine.icon : '🎲'),
          el(
            'div',
            { class: 'game-title-text' },
            el('h2', { class: 'game-title' }, game.name),
            el('p', { class: 'game-meta' }, `${engine ? engine.name : game.engine} · Host controls — only you write shared state`),
          ),
        ),
      ),
    );
    const ctx = { game, state, dispatch: hostDispatch, isOnline: true, online };
    let stage;
    switch (game.engine) {
      case 'TIMER_PROMPT':
        stage = TimerPromptStage(ctx);
        break;
      case 'TABOO':
        stage = TabooStage(ctx);
        break;
      case 'QUIZ':
        stage = QuizStage(ctx);
        break;
      case 'POLL':
        stage = PollStage(ctx);
        break;
      case 'REVEAL':
        stage = RevealStage(ctx);
        break;
      default:
        stage = el('p', { class: 'panel' }, 'Unsupported engine.');
    }
    wrap.appendChild(stage);
    return wrap;
  }

  // Guest
  const envelope = online.publicEnvelope;
  if (!envelope || !envelope.session) {
    wrap.appendChild(
      el(
        'div',
        { class: 'panel waiting-card' },
        spinner('Waiting for host'),
        el('h2', { class: 'panel-title' }, 'Waiting for the host to start the game…'),
        el(
          'p',
          { class: 'muted' },
          'The room is connected. As soon as the host reveals the first card or question it will appear here automatically.',
        ),
      ),
    );
    return wrap;
  }
  const session = envelope.session;
  const gameName = envelope.gameName || session.gameName || 'DeckNight';
  let body;
  switch (session.engine) {
    case 'TIMER_PROMPT':
      body = guestTimerPrompt(session, online);
      break;
    case 'TABOO':
      body = guestTaboo(session, online);
      break;
    case 'QUIZ':
      body = guestQuiz(session, online);
      break;
    case 'POLL':
      body = guestPoll(session, online);
      break;
    case 'REVEAL':
      body = guestReveal(session, online);
      break;
    default:
      body = el('p', { class: 'panel' }, 'Unsupported engine from host.');
  }
  wrap.appendChild(guestStageWrap(session.engine, gameName, session, online, body));
  return wrap;
}

// ---------------------------------------------------------------------------
// Timer ticking & boot
// ---------------------------------------------------------------------------

function updateTimerDisplays(now = Date.now()) {
  document.querySelectorAll('[data-timer-ends]').forEach((node) => {
    const endsAt = Number(node.dataset.timerEnds);
    if (!Number.isFinite(endsAt)) return;
    const remaining = Math.max(0, endsAt - now);
    node.textContent = formatRemaining(remaining);
    node.classList.toggle('is-urgent', remaining > 0 && remaining <= 5000);
  });
}

function globalTick() {
  const now = Date.now();
  const online = appState.online;
  if (online && online.active) {
    if (online.phase === 'playing' && online.role === 'host') onlineHostTick(online, now);
    else if (online.phase === 'playing' && online.role === 'guest') onlineGuestTick(online);
  }
  if (appState.screen === 'play' && appState.local && appState.local.phase === 'playing' && appState.local.session) {
    const game = getGame(appState.local.gameId);
    if (game) {
      const result = advanceTimers(appState.local.session, game, now);
      if (result.changed) {
        appState.local.session = result.state;
        render();
      }
    }
  }
  updateTimerDisplays(now);
}

function boot() {
  installErrorHandlers();
  diag('info', 'App', `DeckNight v${VERSION} booting`);

  const loaded = loadLibrary();
  appState.library = loaded.games;
  if (loaded.error) showError(loaded.error, 'Storage');

  const invite = parseInviteHash(window.location.hash);
  if (invite) appState.invitePrompt = invite;

  buildShell();
  render();
  if (loaded.addedStarters > 0) {
    toast(`Added ${loaded.addedStarters} new starter ${loaded.addedStarters === 1 ? 'deck' : 'decks'} — check My Games`);
  }

  window.addEventListener('hashchange', () => {
    if (appState.online && appState.online.active) return;
    const nextInvite = parseInviteHash(window.location.hash);
    appState.invitePrompt = nextInvite;
    if (appState.screen === 'home') render();
  });
  window.addEventListener('beforeunload', flushLibrarySave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushLibrarySave();
  });

  setInterval(globalTick, 250);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
