# DeckNight

DeckNight is a mobile-friendly browser party platform for small groups. It runs as a
static site (plain HTML, CSS, and native ES modules — no build step, no npm runtime
dependencies) and works on one phone locally or as an online room powered by
Playroom Kit.

**Live site:** https://flabwick.github.io/kodakblackgames/

## What it does

Five reusable game engines share one editor, storage format, and rule system:

| Engine | Play style |
| --- | --- |
| **Timer Prompt** | 5 Second Rule style prompts with a countdown, player rotation, Pass / Fail / Next / Undo, and scores. |
| **Taboo** | Two-team clue-giving. The clue giver sees a target word and forbidden words; Correct, Skip, Next card, End turn, and Reshuffle. |
| **Quiz** | Multiple-choice trivia with an optional timer. Local mode has a scorekeeper; online mode collects and auto-scores guest answers. |
| **Poll** | Everyone votes once. The host can reveal live or hidden results, close the poll, and advance. No scores unless "Points per vote" is enabled. |
| **Reveal** | A flexible hidden/revealed card (would-you-rather, dares, discussion prompts) with an optional timer and manual scoring. |

### Built-in starter decks (14)

Five Taboo decks:

- **Taboo Classics** (14 cards)
- **Office Taboo** (24 cards)
- **Food & Drink Taboo** (24 cards)
- **Movie & TV Taboo** (24 cards)
- **Family Taboo** (24 cards)

And decks for the other engines:

- **Timer Prompt:** 5 Second Frenzy, Movie Night Sprint
- **Quiz:** Trivia Warm-Up, Science Snap Quiz, Movie & Music Quiz
- **Poll:** Hot Takes, This or That
- **Reveal:** Would You Rather, Icebreaker Questions

On first visit all 14 starter decks are loaded into **My Games**. If you already had
a library from the earlier six-deck version, the eight new starter decks are added
once on the next load without duplicating anything you already have; a toast lets
you know. **＋ Add missing starters** restores any starter deck you deleted (matched
by engine + name, so your own copies are never overwritten).

You can create new games from defaults, edit every setting and card, duplicate
starter decks into your own variants, reorder/duplicate cards, export games as JSON,
and import them again. Everything is stored in `localStorage` under the versioned
key `decknight.library.v1`; there is no database or server.

## Local usage

No build is required. To run it locally:

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

(Opening `index.html` directly from the filesystem will not work because browsers
block ES modules on `file://`.)

1. Open **My Games**. The 14 starter decks are loaded on first visit.
2. Tap **Play locally** on any valid game. Pick player names (except Taboo, which
   uses Team A / Team B), then **Start game**.
3. Pass the phone around and use the large controls. **Restart** and **Exit** ask
   for confirmation before clearing progress.
4. **New Game** creates a game from an engine's defaults. The editor builds its
   forms from engine metadata and validates live, showing exactly what needs fixing
   before the game can be played or hosted.
5. **Delete** always asks for confirmation. Only your browser's local data changes.

Editing saves automatically; the editor also has an explicit **Save** button. The
footer shows the app version (`v1.0.0`) and an expandable **Diagnostics** panel.
Script errors and unhandled promise rejections appear in an on-screen error panel.

## Importing and exporting (including AI-generated decks)

### Single game (AI-generated decks)

1. In the editor or on **Import game**, choose an engine template and tap **Copy
   example JSON**. Paste that into an AI chat and ask it to keep the same structure
   and `schemaVersion: 1` while writing new cards. For Quiz, `correctIndex` is
   0-based (0 = first option).
2. Paste the AI's reply into **Import game**, or choose a `.json` file. Surrounding
   Markdown code fences (for example ```` ```json ... ``` ````) are stripped
   automatically.
3. Tap **Preview & validate**. DeckNight checks every setting and every card and
   shows readable errors. Nothing is saved until you press the import button.
4. Invalid JSON or one bad card rejects the whole import; an existing library is
   never partially overwritten. Imported games receive a fresh ID, so importing
   never overwrites an existing game.

### Full-library backups

**Backup & restore** exports every saved game (including drafts) as a
`decknight-backup` JSON file or copyable JSON. Importing a backup previews every
game and validates the whole file before changing anything:

- **Merge with my library** keeps current games and adds backup games as new copies
  with fresh IDs.
- **Replace my library** deletes the current library and replaces it with the
  backup. This requires a second confirmation dialog.

## Online usage (Playroom Kit)

Online rooms use [Playroom Kit](https://docs.joinplayroom.com/) through its official
CDN bundle, loaded dynamically only when you choose an online action. Local play
works completely offline and never depends on Playroom.

**Hosting**

1. On a valid saved game, tap **Host online** (separate from **Play locally**).
2. Playroom's default lobby opens. Use it to create the room and share the room code
   or QR code; tap **Launch** there when ready. DeckNight does not replace the lobby.
3. The room screen shows the room code, **Copy room link**, **Share** (when the
   browser supports `navigator.share`), **Leave online room**, the player list, and
   the game controls. Only the host writes shared game state. The host keeps the full
   deck in memory and only publishes the public, compact session state.

**Joining**

- On another phone, open https://flabwick.github.io/kodakblackgames/ and tap **Join
  online** to enter Playroom's default lobby, then join with the room code. Guests do
  not need a local copy of the deck.
- Or open the shared room link (Playroom's `#r=R<room-code>` format). DeckNight shows
  an invite card for that room; tap **Join room** to continue through Playroom's
  lobby. **Not now** clears the invite so you do not accidentally join later.

**Guest actions and fairness**

- Guests never write global state. They submit answers (Quiz) or votes (Poll) in
  their own participant state with a unique action ID and reliable delivery. The
  host consumes each action ID once and ignores duplicates, then updates shared state.
- Taboo uses a simple party-screen privacy model: the full deck never leaves the
  host's memory, global state contains only non-secret status/timer/scores, and only
  the current card is sent (reliably) to the intended clue giver's participant state,
  then replaced or cleared on turn/card changes. Other guests see "Clue giver is
  playing" with the timer and scores. The host screen is the judge view. This is
  **party-screen privacy: for friendly play, not anti-cheat security** — it is not
  cryptographic secrecy.
- If the connection drops, DeckNight shows an offline banner and pauses controls.
  **Leave online room / Return to home** leaves the room, clears the room hash, and
  reloads the page so Playroom is cleaned up; local saved games remain intact.

### Playroom free-tier limits

Playroom's free plan is for non-commercial use and is limited to **10 unique users
per day**. Each new browser profile or device counts as a unique user, so repeated
testing with friends or incognito windows can hit the daily cap quickly. Plan small
test sessions, and expect Playroom itself to refuse connections or show its quota
message after the limit is reached (DeckNight displays that error on the room
screen). Rooms are temporary live sessions; there is no DeckNight database.

### Playroom `gameId` for a paid plan

`src/config.js` contains:

```js
export const PLAYROOM_GAME_ID = '';
export const MAX_PLAYERS_PER_ROOM = 10;
```

By default `PLAYROOM_GAME_ID` is empty and DeckNight omits `gameId` from
`insertCoin` options. On a paid Playroom plan, paste the game ID from the Playroom
developer portal into `PLAYROOM_GAME_ID`; it is then passed to `insertCoin`. Keep
`MAX_PLAYERS_PER_ROOM` at 10 or lower unless your plan supports larger rooms.

## Deployment and tests

GitHub Pages for this repository publishes **from the root of the `main` branch**
(legacy branch-based publishing). There is deliberately no GitHub Actions Pages
workflow: commit static files to `main`, push, and Pages deploys automatically.
`.nojekyll` at the repository root tells Pages to serve the files as-is.

All runtime files load directly from GitHub Pages: `index.html`, `styles.css`,
`src/config.js`, `src/engines.js`, `src/storage.js`, `src/online.js`, and
`src/app.js`. `src/engines.js` contains pure validation, import/export, draw-pool,
scoring, timer, and state-transition logic and has no browser dependencies.

```bash
npm test            # node --test tests/*.test.mjs (47 tests, no dependencies)
npm run check       # node --check on every JavaScript file
# or without npm:
node --test tests/*.test.mjs
```

Tests cover all five engines, the 14 starter decks, card/settings/import validation,
Markdown fence stripping, backup merge/replace ID handling, starter-pack migration,
deck exhaustion and reshuffle, timer expiry transitions, guest action handling,
duplicate-action prevention, public-state secrecy, and storage recovery behavior. Online host/guest logic was additionally
exercised against an in-memory Playroom stub; **live Playroom rooms still need a
manual two-phone test** (create a room on one phone, join via link/code on another,
and confirm guest actions, Taboo clue-giver card privacy, and disconnect handling).
