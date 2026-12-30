/** Draws the guess grid and the on-screen keyboard. */
import { $, el, prefersReducedMotion } from './dom.js';
import { MAX_ATTEMPTS, WORD_LENGTH, evaluateGuess, keyboardStates } from './evaluate.js';

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const STATE_LABEL = { correct: 'correct', present: 'in the word, wrong place', absent: 'not in the word' };
const REVEAL_MS = 420 + 170 * (WORD_LENGTH - 1);

export const revealDuration = () => (prefersReducedMotion() ? 0 : REVEAL_MS);

export function describeGuess(guess, target) {
  return evaluateGuess(guess, target).map((state, i) => `${guess[i].toUpperCase()} ${STATE_LABEL[state]}`).join(', ');
}

/** One scored row; also used for the examples in the instructions. */
export function scoredRow(guess, states, { reveal = false } = {}) {
  const row = el('div', {
    className: 'row',
    role: 'img',
    'aria-label': states.map((state, i) => `${guess[i].toUpperCase()}${state ? ` ${STATE_LABEL[state]}` : ''}`).join(', '),
  });
  states.forEach((state, i) => {
    const tile = el('div', { className: `tile ${state ?? ''}${reveal ? ' reveal' : ''}`, text: guess[i] });
    tile.style.setProperty('--i', i);
    row.append(tile);
  });
  return row;
}

const emptyRow = () => el('div', { className: 'row', role: 'img', 'aria-label': 'Empty row' }, (
  Array.from({ length: WORD_LENGTH }, () => el('div', { className: 'tile' }))
));

/** The row being typed. Each cell is a button, so letters can go in any order. */
const activeRow = () => el('div', { className: 'row active', role: 'group', 'aria-label': 'Your guess' }, (
  Array.from({ length: WORD_LENGTH }, (_, i) => el('button', { className: 'tile', type: 'button', 'data-cell': i }))
));

export function drawBoard(game, draft, { revealLast = false } = {}) {
  const rows = game.guesses.map((guess, i) => (
    scoredRow(guess, evaluateGuess(guess, game.word), { reveal: revealLast && i === game.guesses.length - 1 })
  ));
  if (game.status === 'playing') rows.push(activeRow());
  while (rows.length < MAX_ATTEMPTS) rows.push(emptyRow());
  $('board').replaceChildren(...rows);
  drawDraft(draft);
}

/** Updates only the row being typed, so earlier rows never flicker. */
export function drawDraft({ cells, cursor }) {
  document.querySelectorAll('#board [data-cell]').forEach((tile, i) => {
    tile.textContent = cells[i];
    tile.classList.toggle('filled', cells[i] !== '');
    tile.classList.toggle('cursor', i === cursor);
    tile.setAttribute('aria-label', `Letter ${i + 1}, ${cells[i] ? cells[i].toUpperCase() : 'empty'}`);
    if (i === cursor) tile.setAttribute('aria-current', 'true');
    else tile.removeAttribute('aria-current');
  });
}

export function onCellPicked(handler) {
  $('board').addEventListener('click', (event) => {
    const cell = event.target.closest('[data-cell]');
    if (cell) handler(Number(cell.dataset.cell));
  });
}

export function animateRow(index, name) {
  const row = $('board').children[index];
  if (!row) return;
  row.classList.remove(name);
  void row.offsetWidth; // Restart the animation if it is already running.
  for (const tile of row.children) tile.classList.remove('reveal');
  row.classList.add(name);
}

function crossIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-close');
  svg.append(use);
  return svg;
}

export function buildKeyboard(onKey) {
  const rows = KEY_ROWS.map((letters) => el('div', { className: 'key-row' }, (
    [...letters].map((letter) => el('button', { className: 'key', type: 'button', 'data-key': letter, text: letter }))
  )));
  const action = (key, className, options, children) => el('button', {
    className: `key action ${className}`, type: 'button', 'data-key': key, ...options,
  }, children);
  rows[1].append(action('backspace', '', { 'aria-label': 'Delete letter' }, [crossIcon()]));
  rows[2].append(action('enter', 'wide', { text: 'Enter' }), action('clear', 'wide', { text: 'Clear' }));
  $('keyboard').replaceChildren(...rows);
  $('keyboard').addEventListener('click', (event) => {
    const key = event.target.closest('[data-key]');
    if (key) onKey(key.dataset.key);
  });
}

export function drawKeyboard(game) {
  const states = keyboardStates(game.guesses, game.word);
  for (const key of $('keyboard').querySelectorAll('.key:not(.action)')) {
    const state = states.get(key.dataset.key);
    key.className = `key ${state ?? ''}`.trim();
    key.setAttribute('aria-label', state ? `${key.dataset.key}, ${STATE_LABEL[state]}` : key.dataset.key);
  }
}
