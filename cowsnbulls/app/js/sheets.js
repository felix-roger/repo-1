/** The Instructions, Statistics, History and Settings screens. */
import { $, el, fillPairs, segmented } from './dom.js';
import { scoredRow } from './board.js';
import { evaluateGuess } from './evaluate.js';
import { formatDateKey, localDateKey } from './dates.js';
import { visibleStreak, winPercentage } from './stats.js';
import {
  createBackup, readHistory, readLibraryStatus, readStats, restoreBackup, validateBackup,
} from './store.js';
import { isOfflineReady } from './pwa.js';
import { APP_VERSION } from './version.js';

const HISTORY_PAGE = 50;
const number = (value) => value.toLocaleString();

/* ---------- Instructions ---------- */

function buildHelp() {
  const example = (word, states, text) => el('div', { className: 'example' }, [scoredRow(word, states), el('p', { text })]);
  $('help-examples').replaceChildren(
    example('ridge', ['correct', null, null, null, null], 'Green: R is in the word and in the right place.'),
    example('cloud', [null, null, 'present', null, null], 'Yellow: O is in the word but belongs somewhere else.'),
    example('faint', [null, null, null, 'absent', null], 'Grey: N is not in the word.'),
  );
}

/* ---------- Statistics ---------- */

let statsMode = 'daily';
let pressStats;

async function drawStats(mode = statsMode) {
  statsMode = mode;
  const [stats, library] = await Promise.all([readStats(mode), readLibraryStatus()]);
  if (statsMode !== mode) return;
  pressStats(mode);
  fillPairs($('stats-figures'), [
    ['Played', number(stats.played)],
    ['Won', number(stats.won)],
    ['Win rate', `${winPercentage(stats)}%`],
    ['Current streak', number(visibleStreak(stats, mode, localDateKey()))],
    ['Longest streak', number(stats.maxStreak)],
    ['Words used', number(stats.wordsUsed)],
  ]);

  const most = Math.max(1, ...stats.distribution);
  $('stats-distribution').replaceChildren(...stats.distribution.map((count, i) => {
    const bar = el('span', { className: count > 0 && count === most ? 'bar top' : 'bar', text: number(count) });
    bar.style.setProperty('--share', count / most);
    return el('li', { 'aria-label': `Solved in ${i + 1}: ${count}` }, [
      el('span', { text: String(i + 1) }), el('span', { className: 'track' }, [bar]),
    ]);
  }));

  $('library-progress').max = library.total;
  $('library-progress').value = library.used;
  fillPairs($('library-status'), [
    ['Total words', number(library.total)],
    ['Words used', `${number(library.used)} / ${number(library.total)}`],
    ['Words remaining', number(library.remaining)],
    ['Current cycle', number(library.cycle)],
  ]);
}

/* ---------- History ---------- */

let historyMode = 'daily';
let historyLimit = HISTORY_PAGE;
let pressHistory;

const RESULT_TEXT = {
  won: (game) => `Solved in ${game.guesses.length}`,
  lost: () => 'Not solved',
  expired: () => 'Not finished',
  playing: () => 'In progress',
};

function historyItem(game) {
  const date = game.date ? formatDateKey(game.date) : formatDateKey(localDateKey(new Date(game.startedAt)));
  const playing = game.status === 'playing';
  const mini = el('div', { className: 'mini', 'aria-hidden': 'true' });
  for (const guess of game.guesses) {
    for (const state of evaluateGuess(guess, game.word)) mini.append(el('i', { className: state }));
  }
  return el('li', {}, [
    el('div', {}, [
      el('strong', playing ? { className: 'hidden-word', text: 'Word hidden' } : { text: game.word }),
      el('small', { text: `${date}, ${RESULT_TEXT[game.status](game).toLowerCase()}` }),
    ]),
    mini,
  ]);
}

async function drawHistory(mode = historyMode, limit = HISTORY_PAGE) {
  historyMode = mode;
  historyLimit = limit;
  const games = await readHistory(mode, limit + 1);
  if (historyMode !== mode || historyLimit !== limit) return;
  pressHistory(mode);
  const empty = mode === 'daily' ? 'Your Daily Challenge results will appear here.' : 'Your Practice games will appear here.';
  $('history-list').replaceChildren(...(games.length === 0
    ? [el('li', { className: 'empty', text: empty })]
    : games.slice(0, limit).map(historyItem)));
  $('history-more').hidden = games.length <= limit;
}

/* ---------- Settings ---------- */

const say = (text) => { $('backup-message').textContent = text; };

async function saveBackup() {
  const name = `cowsnbulls-backup-${localDateKey()}.json`;
  const file = new File([JSON.stringify(await createBackup())], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      say('Backup created.');
      return;
    } catch (error) {
      if (error.name === 'AbortError') return; // The share sheet was closed.
    }
  }
  const url = URL.createObjectURL(file);
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say('Backup created.');
}

let pendingBackup = null;

async function chooseBackup(event) {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    say('This file is not a CowsNBulls backup.');
    return;
  }
  try {
    pendingBackup = validateBackup(data);
  } catch (error) {
    say(error.message);
    return;
  }
  $('confirm-text').textContent = `The backup holds ${number(data.games.length)} games. It replaces everything on this device and can’t be undone.`;
  $('confirm').showModal();
}

async function drawAbout() {
  const offline = await isOfflineReady();
  fillPairs($('about'), [
    ['Offline play', offline ? 'Ready' : 'Not ready yet'],
    ['Version', APP_VERSION],
  ]);
}

/* ---------- Wiring ---------- */

/**
 * @param {object} options
 * @param {(error: unknown) => void} options.onError
 * @param {() => Promise<void>} options.onRestored reloads the game after a restore
 */
export function setUpSheets({ onError, onRestored }) {
  const guard = (task) => (...args) => Promise.resolve(task(...args)).catch(onError);
  const drawers = {
    help: () => {},
    stats: () => drawStats(),
    history: () => drawHistory(historyMode),
    settings: () => { say(''); return drawAbout(); },
  };
  buildHelp();
  pressStats = segmented('stats', guard(drawStats));
  pressHistory = segmented('history', guard((mode) => drawHistory(mode)));

  const open = guard(async (name) => {
    await drawers[name]();
    if (!$(name).open) $(name).showModal();
    $(name).querySelector('.sheet-body').scrollTop = 0;
  });
  for (const button of document.querySelectorAll('[data-open]')) {
    button.addEventListener('click', () => open(button.dataset.open));
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
    });
  }

  $('history-more').addEventListener('click', guard(() => drawHistory(historyMode, historyLimit + HISTORY_PAGE)));
  $('backup-save').addEventListener('click', guard(saveBackup));
  $('backup-restore').addEventListener('click', () => $('backup-file').click());
  $('backup-file').addEventListener('change', guard(chooseBackup));
  $('confirm').addEventListener('close', () => { pendingBackup = null; });
  $('confirm-yes').addEventListener('click', guard(async () => {
    const data = pendingBackup;
    $('confirm').close();
    if (!data) return;
    await restoreBackup(data);
    await onRestored();
    say('Backup restored.');
  }));
  return { open };
}
