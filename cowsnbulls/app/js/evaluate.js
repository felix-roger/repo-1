/** Pure game rules: guess scoring and keyboard colours. */

export const WORD_LENGTH = 5;
export const MAX_ATTEMPTS = 6;

export const CORRECT = 'correct';
export const PRESENT = 'present';
export const ABSENT = 'absent';

/**
 * Scores a guess. Exact matches are claimed first, then each remaining letter of
 * the target can justify at most one "present", so repeated letters are never
 * over-reported.
 */
export function evaluateGuess(guess, target) {
  const result = new Array(target.length).fill(ABSENT);
  const unclaimed = new Map();

  for (let i = 0; i < target.length; i += 1) {
    if (guess[i] === target[i]) result[i] = CORRECT;
    else unclaimed.set(target[i], (unclaimed.get(target[i]) ?? 0) + 1);
  }
  for (let i = 0; i < target.length; i += 1) {
    if (result[i] === CORRECT) continue;
    const left = unclaimed.get(guess[i]) ?? 0;
    if (left > 0) {
      result[i] = PRESENT;
      unclaimed.set(guess[i], left - 1);
    }
  }
  return result;
}

const RANK = { [ABSENT]: 1, [PRESENT]: 2, [CORRECT]: 3 };

/** Best-known state per letter. A letter never moves back from green to yellow. */
export function keyboardStates(guesses, target) {
  const states = new Map();
  for (const guess of guesses) {
    evaluateGuess(guess, target).forEach((state, i) => {
      if (RANK[state] > (RANK[states.get(guess[i])] ?? 0)) states.set(guess[i], state);
    });
  }
  return states;
}
