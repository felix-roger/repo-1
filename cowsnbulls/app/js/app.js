/** Entry point: connects the saved game, the board and the player's input. */
import { $, fillPairs, segmented, wait } from './dom.js';
import {
  animateRow, buildKeyboard, describeGuess, drawBoard, drawDraft, drawKeyboard, onCellPicked, revealDuration,
} from './board.js';
import {
  clearDraft, draftWord, emptyDraft, eraseLetter, isComplete, isEmpty, moveCursor, pickCell, typeLetter,
} from './draft.js';
import { MAX_ATTEMPTS } from './evaluate.js';
import { formatDateKey, localDateKey } from './dates.js';
import { visibleStreak, winPercentage } from './stats.js';
import { setSupersededHandler } from './db.js';
import {
  initStore, isAcceptedGuess, newPractice, openDaily, openPractice, readSettings, readStats,
  saveSettings, submitGuess,
} from './store.js';
import { setUpSheets } from './sheets.js';
import { needsInstall, registerServiceWorker } from './pwa.js';

/** An unfinished Daily survives short trips away from the app around midnight. */
const MIDNIGHT_GRACE_MS = 30 * 60 * 1000;
const THEME_COLOURS = { light: '#eef3f1', dark: '#0f1917' };

let mode = 'daily';
let game = null;
let draft = emptyDraft();
let busy = true;
let settings = null;
let hiddenAt = null;
let pressMode;
let pressTheme;

/* ---------- Messages ---------- */

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 1800);
}

function showBanner(text, actionLabel, action) {
  $('banner-text').textContent = text;
  $('banner-action').textContent = actionLabel;
  $('banner-action').onclick = () => { $('banner').hidden = true; action(); };
  $('banner').hidden = false;
}

function showFailure(error) {
  console.error(error);
  $('failure-text').textContent = error?.name === 'QuotaExceededError'
    ? 'This device is out of storage. Free up some space, then try again.'
    : 'Nothing has been deleted. Close CowsNBulls and open it again. In Safari, make sure you aren’t in a Private tab.';
  $('app').hidden = true;
  $('failure').hidden = false;
}

function reportError(error) {
  console.error(error);
  toast('That didn’t save. Please try again.');
}

/* ---------- Drawing ---------- */

function drawStatus() {
  $('status-label').textContent = game.mode === 'daily'
    ? formatDateKey(game.date, { weekday: 'short', day: 'numeric', month: 'long' })
    : '';
  const left = MAX_ATTEMPTS - game.guesses.length;
  $('status-attempts').textContent = game.status === 'playing'
    ? `${left} ${left === 1 ? 'guess' : 'guesses'} left`
    : 'Finished';
}

const WIN_TITLES = ['Solved in one!', 'Solved in two!', 'Solved in three', 'Solved in four', 'Solved in five', 'Solved on the last try'];

async function drawResult({ focus = false } = {}) {
  const shown = game;
  const over = shown.status !== 'playing';
  $('keyboard').classList.toggle('done', over);
  if (!over) {
    $('result').hidden = true;
    return;
  }
  const stats = await readStats(shown.mode);
  if (game !== shown) return;

  const won = shown.status === 'won';
  $('result-title').hidden = !won;
  $('result-title').textContent = won ? WIN_TITLES[shown.guesses.length - 1] : '';
  const answer = document.createElement('strong');
  answer.textContent = shown.word;
  $('result-answer').replaceChildren('The word was ', answer);
  fillPairs($('result-figures'), [
    ['Played', stats.played.toLocaleString()],
    ['Win rate', `${winPercentage(stats)}%`],
    ['Streak', visibleStreak(stats, shown.mode, localDateKey()).toLocaleString()],
  ]);
  const daily = shown.mode === 'daily';
  $('result-action').textContent = daily ? 'Play Practice' : 'New game';
  $('result-note').textContent = daily ? 'The next Daily Challenge arrives at midnight.' : '';
  $('result').hidden = false;
  if (focus) $('result').focus({ preventScroll: true });
}

async function show(next) {
  game = next;
  mode = next.mode;
  draft = emptyDraft();
  pressMode(mode);
  drawBoard(game, draft);
  drawKeyboard(game);
  drawStatus();
  await drawResult();
}

/* ---------- Playing ---------- */

/** Runs one action at a time; input that arrives meanwhile is ignored. */
async function exclusively(action) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    reportError(error);
  } finally {
    busy = false;
  }
}

const open = (which) => (which === 'daily' ? openDaily(localDateKey()) : openPractice());

function reject(message) {
  toast(message);
  animateRow(game.guesses.length, 'shake');
}

async function enterGuess() {
  if (!isComplete(draft)) return reject('Not enough letters');
  const word = draftWord(draft);
  if (!isAcceptedGuess(word)) return reject('Not a valid word');

  const attempt = game.guesses.length;
  const outcome = await submitGuess(game.id, word, attempt);
  if (!outcome.accepted) {
    // Another open copy of the app has moved this game on: show the saved one.
    await show(outcome.game);
    return toast('Game updated from another window');
  }

  game = outcome.game;
  draft = emptyDraft();
  drawBoard(game, draft, { revealLast: true });
  drawStatus();
  await wait(revealDuration());
  drawKeyboard(game);
  $('announcer').textContent = describeGuess(game.guesses[attempt], game.word);
  if (game.status === 'won') {
    animateRow(attempt, 'solved');
    await wait(revealDuration() / 2);
  }
  return drawResult({ focus: true });
}

const canType = () => !busy && game?.status === 'playing';

function editDraft(next) {
  draft = next;
  drawDraft(draft);
}

const EDITS = {
  clear: clearDraft,
  backspace: eraseLetter,
  arrowleft: (current) => moveCursor(current, -1),
  arrowright: (current) => moveCursor(current, 1),
};

function pressKey(key) {
  if (!canType()) return;
  if (key === 'enter') {
    exclusively(enterGuess);
    return;
  }
  editDraft(EDITS[key] ? EDITS[key](draft) : typeLetter(draft, key));
}

function handleHardwareKey(event) {
  if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
  const key = event.key.toLowerCase();
  // Enter submits once letters are typed, even if a clicked button still has focus.
  if (key === 'enter' && isEmpty(draft) && event.target.closest?.('button, a')) return;
  if (/^[a-z]$/.test(key) || ['enter', 'backspace', 'arrowleft', 'arrowright'].includes(key)) {
    event.preventDefault();
    pressKey(key);
  }
}

/** Moves on to the new day's puzzle without cutting off a game in progress. */
function checkForNewDay() {
  if (mode !== 'daily' || !game || localDateKey() <= game.date) return;
  const awayFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
  const midGame = game.status === 'playing' && (game.guesses.length > 0 || !isEmpty(draft));
  if (midGame && awayFor < MIDNIGHT_GRACE_MS) return;
  exclusively(async () => show(await open('daily')));
}

/* ---------- Settings ---------- */

function applySettings() {
  const root = document.documentElement;
  if (settings.theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  if (settings.contrast) root.dataset.contrast = 'high';
  else delete root.dataset.contrast;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const scheme = meta.media.includes('dark') ? 'dark' : 'light';
    meta.content = THEME_COLOURS[settings.theme === 'system' ? scheme : settings.theme];
  }
  pressTheme(settings.theme);
  $('contrast').checked = settings.contrast;
}

function changeSettings(change) {
  settings = { ...settings, ...change };
  applySettings();
  saveSettings(settings).catch(reportError);
}

/* ---------- Start ---------- */

async function loadEverything() {
  settings = await readSettings();
  applySettings();
  await show(await open(mode));
}

async function start() {
  pressMode = segmented('mode', (value) => {
    if (value !== mode) exclusively(async () => show(await open(value)));
  });
  pressTheme = segmented('theme', (theme) => changeSettings({ theme }));
  $('contrast').addEventListener('change', (event) => changeSettings({ contrast: event.target.checked }));
  buildKeyboard(pressKey);
  onCellPicked((index) => { if (canType()) editDraft(pickCell(draft, index)); });
  $('result-action').addEventListener('click', () => exclusively(async () => (
    show(await (game.mode === 'daily' ? openPractice() : newPractice()))
  )));
  $('banner-close').addEventListener('click', () => { $('banner').hidden = true; });
  $('failure-retry').addEventListener('click', () => location.reload());
  const sheets = setUpSheets({ onError: reportError, onRestored: loadEverything });

  setSupersededHandler(() => showBanner('CowsNBulls was updated in another window.', 'Reload', () => location.reload()));

  await initStore();
  await loadEverything();
  busy = false;

  document.addEventListener('keydown', handleHardwareKey);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
    } else {
      checkForNewDay();
      hiddenAt = null;
    }
  });
  setInterval(checkForNewDay, 20_000);

  // Asks the browser not to clear this data when the device runs low on space.
  navigator.storage?.persist?.().catch(() => {});

  if (needsInstall()) {
    showBanner('Add CowsNBulls to your Home Screen before you start playing.', 'How', () => {
      sheets.open('help').then(() => $('help-install').scrollIntoView());
    });
  }
}

registerServiceWorker({
  onUpdateReady: (activate) => showBanner('A new version of CowsNBulls is ready.', 'Update', activate),
}).catch((error) => console.error('Offline setup failed', error));

start().catch(showFailure);
