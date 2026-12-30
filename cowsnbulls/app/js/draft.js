/**
 * The row being typed: five cells, any of which can be filled first.
 *
 *   cells   five letters, '' where empty
 *   cursor  the cell the next letter goes into, or null when the row is full
 *   picked  true when the player chose that cell, rather than typing up to it
 */
import { WORD_LENGTH } from './evaluate.js';

export const emptyDraft = () => ({ cells: new Array(WORD_LENGTH).fill(''), cursor: 0, picked: false });

export const isEmpty = (draft) => draft.cells.every((cell) => cell === '');
export const isComplete = (draft) => draft.cells.every((cell) => cell !== '');
export const draftWord = (draft) => draft.cells.join('');

const withCell = (cells, index, letter) => cells.map((cell, i) => (i === index ? letter : cell));

/** The next empty cell to the right, then the first empty one, then none. */
function nextEmpty(cells, from) {
  const right = cells.findIndex((cell, i) => i > from && cell === '');
  const any = right >= 0 ? right : cells.indexOf('');
  return any >= 0 ? any : null;
}

export const pickCell = (draft, index) => ({ ...draft, cursor: index, picked: true });

export function typeLetter(draft, letter) {
  if (draft.cursor === null) return draft;
  const cells = withCell(draft.cells, draft.cursor, letter);
  return { cells, cursor: nextEmpty(cells, draft.cursor), picked: false };
}

/** Clears a filled cell the player has chosen; otherwise clears the whole row. */
export function clearDraft(draft) {
  if (!draft.picked || draft.cells[draft.cursor] === '') return emptyDraft();
  return { cells: withCell(draft.cells, draft.cursor, ''), cursor: draft.cursor, picked: false };
}

/** Backspace on a computer keyboard: removes one letter at a time. */
export function eraseLetter(draft) {
  let index = draft.cursor ?? WORD_LENGTH;
  if (!draft.picked || draft.cells[index] === '') {
    do index -= 1; while (index >= 0 && draft.cells[index] === '');
  }
  if (index < 0) return draft;
  return { cells: withCell(draft.cells, index, ''), cursor: index, picked: false };
}

/** Left and right arrows on a computer keyboard. */
export function moveCursor(draft, step) {
  const from = draft.cursor ?? WORD_LENGTH;
  return pickCell(draft, Math.min(WORD_LENGTH - 1, Math.max(0, from + step)));
}
