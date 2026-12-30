/**
 * All persistent game operations.
 *
 * Every operation that changes something is a single read-write transaction that
 * re-reads the current state first. IndexedDB runs overlapping read-write
 * transactions one at a time, even across tabs, so double taps or two open
 * copies of the app cannot take the same word or record a guess twice.
 */
import { TARGET_WORDS } from './words-target.js';
import { EXTRA_GUESS_WORDS } from './words-guess.js';
import { req, transact } from './db.js';
import { MAX_ATTEMPTS, WORD_LENGTH } from './evaluate.js';
import { isDateKey } from './dates.js';
import {
  buildDailySchedule, createCycle, isSelectionValid, rebuildSelection, takeDaily, takeNext,
} from './selection.js';
import { applyResult, emptyStats, isStatsValid, rebuildStats } from './stats.js';

export const MODES = ['daily', 'practice'];
export const DEFAULT_SETTINGS = Object.freeze({ theme: 'system', contrast: false });

const ALL_STORES = ['meta', 'library', 'usedWords', 'games'];
const BACKUP_FORMAT = 'cowsnbulls-backup';
const BACKUP_VERSION = 1;

const cycleRange = (cycle) => IDBKeyRange.bound([cycle], [cycle, []]);
const modeRange = (mode) => IDBKeyRange.bound([mode], [mode, []]);

let library = [];
let guessDictionary = new Set();
let schedule = [];

/* ---------- Start-up and self-repair ---------- */

function sameWords(record, words) {
  return Array.isArray(record?.words)
    && record.words.length === words.length
    && record.words.every((word, i) => word === words[i]);
}

/** Copies the bundled word lists into the database, or refreshes them after an update. */
async function syncLibrary(store) {
  for (const [name, words] of [['target', TARGET_WORDS], ['guesses', EXTRA_GUESS_WORDS]]) {
    const record = await req(store('library').get(name));
    if (!sameWords(record, words)) await req(store('library').put({ name, words: [...words] }));
  }
}

async function highestCycle(store) {
  const cursor = await req(store('usedWords').openKeyCursor(null, 'prev'));
  return cursor ? cursor.primaryKey[0] : 1;
}

/** Creates the first cycle, or repairs the sequence from the used-word log. */
async function syncSelection(store) {
  const saved = await req(store('meta').get('selection'));
  const cycle = Math.max(await highestCycle(store), Number.isInteger(saved?.cycle) ? saved.cycle : 1);
  const keys = await req(store('usedWords').getAllKeys(cycleRange(cycle)));
  const used = keys.map(([, word]) => word);
  if (isSelectionValid(saved, library, used) && saved.cycle === cycle) return;

  const state = used.length === 0
    ? createCycle(library, cycle)
    : rebuildSelection(cycle, library, used);
  await req(store('meta').put({ key: 'selection', ...state }));
}

async function syncStats(store) {
  for (const mode of MODES) {
    const record = await req(store('meta').get(`stats:${mode}`));
    if (isStatsValid(record)) continue;
    const games = await req(store('games').index('byModeAndStart').getAll(modeRange(mode)));
    await req(store('meta').put({ key: `stats:${mode}`, ...rebuildStats(games) }));
  }
}

/** Must finish before any other function here is used. Safe to call again. */
export async function initStore() {
  library = [...TARGET_WORDS];
  await transact(ALL_STORES, 'readwrite', async (store) => {
    await syncLibrary(store);
    await syncSelection(store);
    await syncStats(store);
  });
  const [target, guesses] = await transact(['library'], 'readonly', (store) => Promise.all([
    req(store('library').get('target')),
    req(store('library').get('guesses')),
  ]));
  library = target.words;
  schedule = buildDailySchedule(library);
  guessDictionary = new Set([...library, ...guesses.words]);
}

/* ---------- Taking words and playing ---------- */

/** Takes one word, logs it and creates its game, all inside the caller's transaction. */
async function createGame(store, { id, mode, date }) {
  const { key, ...state } = await req(store('meta').get('selection'));

  const avoid = new Set((await req(store('games').index('byStatus').getAll('playing'))).map((g) => g.word));
  if (state.index === state.sequence.length) avoid.add(state.sequence.at(-1));

  const taken = mode === 'daily'
    ? takeDaily(state, library, schedule, date, avoid)
    : takeNext(state, library, avoid);
  const now = Date.now();
  const game = {
    id: id ?? `practice:${taken.cycle}:${taken.word}`,
    mode,
    date: date ?? null,
    word: taken.word,
    cycle: taken.cycle,
    position: taken.position,
    guesses: [],
    status: 'playing',
    startedAt: now,
    finishedAt: null,
  };

  await req(store('meta').put({ key, ...taken.state }));
  // add(), not put(): a repeated word fails here and rolls everything back.
  await req(store('usedWords').add({
    cycle: taken.cycle, word: taken.word, position: taken.position, mode, gameId: game.id, usedAt: now,
  }));
  await req(store('games').add(game));
  await req(store('meta').put({ key: `state:${mode}`, gameId: game.id }));
  return game;
}

async function finishGame(store, game, status) {
  const finished = { ...game, status, finishedAt: Date.now() };
  await req(store('games').put(finished));
  const { key, ...stats } = await req(store('meta').get(`stats:${game.mode}`));
  await req(store('meta').put({ key, ...applyResult(stats, finished) }));
  return finished;
}

/** Returns the Daily for a local date, creating it the first time it is opened. */
export function openDaily(dateKey) {
  return transact(['meta', 'usedWords', 'games'], 'readwrite', async (store) => {
    const playing = await req(store('games').index('byStatus').getAll('playing'));
    for (const game of playing) {
      if (game.mode === 'daily' && game.date < dateKey) await finishGame(store, game, 'expired');
    }
    const id = `daily:${dateKey}`;
    const existing = await req(store('games').get(id));
    if (!existing) return createGame(store, { id, mode: 'daily', date: dateKey });
    await req(store('meta').put({ key: 'state:daily', gameId: id }));
    return existing;
  });
}

async function latestPractice(store) {
  const state = await req(store('meta').get('state:practice'));
  return state ? req(store('games').get(state.gameId)) : undefined;
}

/** Returns the current Practice game, starting the very first one if needed. */
export function openPractice() {
  return transact(['meta', 'usedWords', 'games'], 'readwrite', async (store) => (
    await latestPractice(store) ?? createGame(store, { mode: 'practice' })
  ));
}

/** Starts the next Practice game. An unfinished game is returned instead of replaced. */
export function newPractice() {
  return transact(['meta', 'usedWords', 'games'], 'readwrite', async (store) => {
    const current = await latestPractice(store);
    return current?.status === 'playing' ? current : createGame(store, { mode: 'practice' });
  });
}

export function isAcceptedGuess(guess) {
  return guess.length === WORD_LENGTH && guessDictionary.has(guess);
}

/**
 * Records a guess. `attempt` is the row the player saw when they pressed Enter;
 * if the saved game has moved on, nothing is written and `accepted` is false.
 */
export function submitGuess(gameId, guess, attempt) {
  if (!isAcceptedGuess(guess)) return Promise.reject(new RangeError('Not an accepted guess'));
  return transact(['meta', 'games'], 'readwrite', async (store) => {
    const game = await req(store('games').get(gameId));
    if (!game) throw new Error('This game no longer exists');
    if (game.status !== 'playing' || game.guesses.length !== attempt) return { accepted: false, game };

    const next = { ...game, guesses: [...game.guesses, guess] };
    if (guess === game.word) return { accepted: true, game: await finishGame(store, next, 'won') };
    if (next.guesses.length === MAX_ATTEMPTS) {
      return { accepted: true, game: await finishGame(store, next, 'lost') };
    }
    await req(store('games').put(next));
    return { accepted: true, game: next };
  });
}

/* ---------- Reading ---------- */

export function readStats(mode) {
  return transact(['meta', 'usedWords'], 'readonly', async (store) => {
    const { key, ...stats } = await req(store('meta').get(`stats:${mode}`));
    const wordsUsed = await req(store('usedWords').index('byMode').count(mode));
    return { ...stats, wordsUsed };
  });
}

export async function readLibraryStatus() {
  const state = await transact(['meta'], 'readonly', (store) => req(store('meta').get('selection')));
  return {
    total: state.sequence.length,
    used: state.index,
    remaining: state.sequence.length - state.index,
    cycle: state.cycle,
  };
}

/** Newest first. */
export function readHistory(mode, limit) {
  return transact(['games'], 'readonly', (store) => new Promise((resolve, reject) => {
    const games = [];
    const cursor = store('games').index('byModeAndStart').openCursor(modeRange(mode), 'prev');
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      if (!cursor.result || games.length === limit) return resolve(games);
      games.push(cursor.result.value);
      return cursor.result.continue();
    };
  }));
}

export async function readSettings() {
  const record = await transact(['meta'], 'readonly', (store) => req(store('meta').get('settings')));
  return {
    theme: ['system', 'light', 'dark'].includes(record?.theme) ? record.theme : DEFAULT_SETTINGS.theme,
    contrast: record?.contrast === true,
  };
}

export function saveSettings({ theme, contrast }) {
  return transact(['meta'], 'readwrite', (store) => req(store('meta').put({ key: 'settings', theme, contrast })));
}

/* ---------- Backup and restore ---------- */

export function createBackup() {
  return transact(['meta', 'usedWords', 'games'], 'readonly', async (store) => ({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    meta: await req(store('meta').getAll()),
    usedWords: await req(store('usedWords').getAll()),
    games: await req(store('games').getAll()),
  }));
}

const isWord = (value) => typeof value === 'string' && /^[a-z]{5}$/.test(value);
const isTime = (value) => Number.isFinite(value) && value >= 0;

function isBackupGame(game) {
  if (!game || typeof game.id !== 'string' || !MODES.includes(game.mode)) return false;
  if (!isWord(game.word) || !Array.isArray(game.guesses) || !game.guesses.every(isWord)) return false;
  if (game.guesses.length > MAX_ATTEMPTS || !isTime(game.startedAt)) return false;
  if (game.mode === 'daily' && (!isDateKey(game.date) || game.id !== `daily:${game.date}`)) return false;
  const solved = game.guesses.indexOf(game.word);
  const last = game.guesses.length - 1;
  switch (game.status) {
    case 'won': return isTime(game.finishedAt) && solved >= 0 && solved === last;
    case 'lost': return isTime(game.finishedAt) && solved < 0 && game.guesses.length === MAX_ATTEMPTS;
    case 'expired': return isTime(game.finishedAt) && solved < 0 && game.guesses.length < MAX_ATTEMPTS;
    case 'playing': return solved < 0 && game.guesses.length < MAX_ATTEMPTS;
    default: return false;
  }
}

function isBackupUse(use) {
  return Boolean(use) && isWord(use.word) && MODES.includes(use.mode)
    && Number.isInteger(use.cycle) && use.cycle >= 1 && isTime(use.usedAt);
}

/** Throws a readable error unless the value is a complete, consistent backup. */
export function validateBackup(data) {
  if (data?.format !== BACKUP_FORMAT) throw new Error('This file is not a CowsNBulls backup.');
  if (data.version !== BACKUP_VERSION) throw new Error('This backup was made by a newer version of CowsNBulls.');
  const lists = [data.meta, data.usedWords, data.games];
  const uses = new Set(lists.every(Array.isArray) ? data.usedWords.map((u) => `${u?.cycle}:${u?.word}`) : []);
  const complete = lists.every(Array.isArray)
    && data.meta.every((record) => typeof record?.key === 'string')
    && data.usedWords.every(isBackupUse)
    && uses.size === data.usedWords.length
    && data.games.every(isBackupGame)
    && new Set(data.games.map((g) => g.id)).size === data.games.length
    && data.games.every((g) => uses.has(`${g.cycle}:${g.word}`));
  if (!complete) throw new Error('This backup file is damaged, so nothing was changed.');
  return data;
}

/** Replaces all progress with a validated backup, in one transaction. */
export async function restoreBackup(data) {
  validateBackup(data);
  const ids = new Set(data.games.map((game) => game.id));
  const keep = data.meta.filter((record) => (
    ['selection', 'settings'].includes(record.key)
    || (['state:daily', 'state:practice'].includes(record.key) && ids.has(record.gameId))
  ));
  await transact(ALL_STORES, 'readwrite', async (store) => {
    for (const name of ['meta', 'usedWords', 'games']) await req(store(name).clear());
    for (const record of keep) await req(store('meta').put(record));
    for (const use of data.usedWords) await req(store('usedWords').add(use));
    for (const game of data.games) await req(store('games').add(game));
    // Statistics are recalculated from the games, and the sequence is checked
    // against the used-word log, so a bad value in the file cannot survive.
    await syncSelection(store);
    await syncStats(store);
  });
}
