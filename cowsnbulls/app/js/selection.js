/**
 * The no-repeat word selection system (a persistent shuffled bag).
 *
 * State: { cycle, sequence, index }
 *   sequence  a permutation of the whole target library
 *   index     how many words of this cycle have been taken
 *
 * Invariant: sequence[0..index) is exactly the set of words used in this cycle
 * and sequence[index..] is exactly the set still available. Taking a word only
 * ever swaps an available word into position `index` and then advances it, so a
 * word cannot come back until the cycle is exhausted.
 *
 * These functions are pure. store.js runs them inside one IndexedDB transaction.
 */
import { dayNumber } from './dates.js';

/** Unbiased random integer in [0, max) from the platform's secure generator. */
export function secureRandomInt(max) {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0] >= limit);
  return buffer[0] % max;
}

/** Fisher-Yates shuffle. Returns a new array. */
export function shuffle(items, randomInt = secureRandomInt) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createCycle(library, cycle, randomInt = secureRandomInt) {
  return { cycle, sequence: shuffle(library, randomInt), index: 0 };
}

/** Small seeded generator (mulberry32), used only for the fixed daily schedule. */
function seededRandomInt(seed) {
  let a = seed >>> 0;
  return (max) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000) * max);
  };
}

const DAILY_SCHEDULE_SEED = 0x0b0b0e5;

/** The same date-to-word order on every launch, derived only from the library. */
export function buildDailySchedule(library) {
  return shuffle([...library].sort(), seededRandomInt(DAILY_SCHEDULE_SEED));
}

/** Starts the next cycle if this one is spent; otherwise returns the state as is. */
function withWordsAvailable(state, library, randomInt) {
  if (state.index < state.sequence.length) return state;
  return createCycle(library, state.cycle + 1, randomInt);
}

function takeAt(state, position) {
  const sequence = [...state.sequence];
  const { index, cycle } = state;
  [sequence[index], sequence[position]] = [sequence[position], sequence[index]];
  return { word: sequence[index], cycle, position: index, state: { cycle, sequence, index: index + 1 } };
}

/**
 * Takes the next word of the shuffled sequence.
 * `avoid` only matters across a cycle boundary: it holds words that were just
 * played or are still on the board, so a new cycle does not open with one.
 */
export function takeNext(state, library, avoid = new Set(), randomInt = secureRandomInt) {
  const current = withWordsAvailable(state, library, randomInt);
  let position = current.index;
  while (position < current.sequence.length && avoid.has(current.sequence[position])) position += 1;
  if (position === current.sequence.length) position = current.index;
  return takeAt(current, position);
}

/**
 * Takes the word for a calendar date. The date fixes a slot in the schedule; if
 * that word has already been used, the next unused word in the schedule is taken.
 * The result depends only on the date and on which words are already used.
 */
export function takeDaily(state, library, schedule, dateKey, avoid = new Set(), randomInt = secureRandomInt) {
  const current = withWordsAvailable(state, library, randomInt);
  const available = new Map();
  for (let i = current.index; i < current.sequence.length; i += 1) available.set(current.sequence[i], i);

  const start = ((dayNumber(dateKey) % schedule.length) + schedule.length) % schedule.length;
  let fallback = -1;
  for (let step = 0; step < schedule.length; step += 1) {
    const word = schedule[(start + step) % schedule.length];
    if (!available.has(word)) continue;
    if (!avoid.has(word)) return takeAt(current, available.get(word));
    if (fallback < 0) fallback = available.get(word);
  }
  return takeAt(current, fallback < 0 ? current.index : fallback);
}

/** True when the state is a complete permutation whose used part matches the log. */
export function isSelectionValid(state, library, usedInCycle) {
  if (!state || !Array.isArray(state.sequence)) return false;
  if (!Number.isInteger(state.cycle) || state.cycle < 1) return false;
  if (!Number.isInteger(state.index) || state.index < 0 || state.index > library.length) return false;
  if (state.sequence.length !== library.length) return false;
  const unique = new Set(state.sequence);
  if (unique.size !== library.length || !library.every((word) => unique.has(word))) return false;

  const known = new Set(library);
  const logged = [...usedInCycle].filter((word) => known.has(word));
  if (logged.length !== state.index) return false;
  const taken = new Set(state.sequence.slice(0, state.index));
  return logged.every((word) => taken.has(word));
}

/**
 * Rebuilds a damaged or outdated state (for example after an update changes the
 * library) from the used-word log. Used words stay used; the rest is reshuffled.
 */
export function rebuildSelection(cycle, library, usedInCycle, randomInt = secureRandomInt) {
  const known = new Set(library);
  const used = [...new Set(usedInCycle)].filter((word) => known.has(word));
  const usedSet = new Set(used);
  const remaining = library.filter((word) => !usedSet.has(word));
  return { cycle, sequence: [...used, ...shuffle(remaining, randomInt)], index: used.length };
}
