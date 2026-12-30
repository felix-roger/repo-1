/** Rules that need no browser: word library, scoring, selection, statistics. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TARGET_WORDS } from '../app/js/words-target.js';
import { EXTRA_GUESS_WORDS } from '../app/js/words-guess.js';
import { evaluateGuess, keyboardStates } from '../app/js/evaluate.js';
import { dayNumber, isDateKey, localDateKey } from '../app/js/dates.js';
import {
  clearDraft, draftWord, emptyDraft, eraseLetter, moveCursor, pickCell, typeLetter,
} from '../app/js/draft.js';
import {
  buildDailySchedule, createCycle, isSelectionValid, rebuildSelection, shuffle, takeDaily, takeNext,
} from '../app/js/selection.js';
import { applyResult, emptyStats, isStatsValid, rebuildStats, visibleStreak } from '../app/js/stats.js';

const library = [...TARGET_WORDS];
const schedule = buildDailySchedule(library);
const dateAfter = (days) => new Date(Date.UTC(2026, 0, 1) + days * 86_400_000).toISOString().slice(0, 10);

test('target library: exactly 3,000 unique five-letter words', () => {
  assert.equal(library.length, 3000);
  assert.equal(new Set(library).size, 3000);
  assert.deepEqual(library.filter((word) => !/^[a-z]{5}$/.test(word)), []);
});

test('guess dictionary: well formed, unique, and separate from the targets', () => {
  assert.equal(new Set(EXTRA_GUESS_WORDS).size, EXTRA_GUESS_WORDS.length);
  assert.deepEqual(EXTRA_GUESS_WORDS.filter((word) => !/^[a-z]{5}$/.test(word)), []);
  const targets = new Set(library);
  assert.deepEqual(EXTRA_GUESS_WORDS.filter((word) => targets.has(word)), []);
});

test('scoring: repeated letters are never over-reported', () => {
  const code = { correct: 'G', present: 'Y', absent: '-' };
  const score = (guess, target) => evaluateGuess(guess, target).map((s) => code[s]).join('');
  assert.equal(score('crane', 'crane'), 'GGGGG');
  assert.equal(score('geese', 'there'), '--G-G'); // both Es matched, so the first is grey
  assert.equal(score('allow', 'label'), 'YYY--');
  assert.equal(score('speed', 'abide'), '--Y-Y'); // one E in the target
  assert.equal(score('eerie', 'crane'), '--Y-G');
  assert.equal(score('llama', 'label'), 'GYY--'); // L L A M A against L A B E L
  assert.equal(score('sassy', 'glass'), 'YY-G-');
  assert.equal(score('mummy', 'comma'), '--GG-');
});

test('scoring: coloured count of a letter never exceeds its count in the target', () => {
  for (let i = 0; i < 20_000; i += 1) {
    const target = library[(i * 7919) % 3000];
    const guess = library[(i * 104_729 + 13) % 3000];
    const states = evaluateGuess(guess, target);
    for (const letter of new Set(guess)) {
      const coloured = states.filter((s, k) => guess[k] === letter && s !== 'absent').length;
      const inGuess = guess.split(letter).length - 1;
      const inTarget = target.split(letter).length - 1;
      assert.equal(coloured, Math.min(inGuess, inTarget), `${guess} against ${target}`);
    }
    states.forEach((s, k) => assert.equal(s === 'correct', guess[k] === target[k]));
  }
});

test('keyboard: keeps the best state seen for each letter', () => {
  const states = keyboardStates(['eagle', 'crane'], 'crate');
  assert.equal(states.get('e'), 'correct');
  assert.equal(states.get('a'), 'correct');
  assert.equal(states.get('g'), 'absent');
  assert.equal(keyboardStates(['crane', 'eagle'], 'crate').get('a'), 'correct');
});

test('shuffle: a fair Fisher-Yates permutation', () => {
  const counts = [0, 0, 0, 0, 0, 0];
  const orders = ['abc', 'acb', 'bac', 'bca', 'cab', 'cba'];
  for (let i = 0; i < 12_000; i += 1) counts[orders.indexOf(shuffle(['a', 'b', 'c']).join(''))] += 1;
  for (const count of counts) assert.ok(count > 1750 && count < 2250, `skewed: ${counts}`);
});

test('selection: 3,000 mixed Daily and Practice picks use every word exactly once', () => {
  let state = createCycle(library, 1);
  const first = state.sequence;
  const seen = new Set();
  for (let i = 0; i < 3000; i += 1) {
    const taken = i % 4 === 0 ? takeDaily(state, library, schedule, dateAfter(i / 4)) : takeNext(state, library);
    assert.equal(taken.cycle, 1);
    assert.ok(!seen.has(taken.word), `${taken.word} repeated`);
    seen.add(taken.word);
    state = taken.state;
  }
  assert.equal(seen.size, 3000);
  assert.ok(isSelectionValid(state, library, seen));

  const last = state.sequence.at(-1);
  const next = takeNext(state, library, new Set([last]));
  assert.equal(next.cycle, 2);
  assert.equal(next.state.index, 1);
  assert.notEqual(next.word, last);
  assert.notDeepEqual(next.state.sequence, first);
  assert.equal(new Set(next.state.sequence).size, 3000);
});

test('selection: a new cycle never opens with a word to avoid', () => {
  const small = ['aaaaa', 'bbbbb', 'ccccc'];
  for (let i = 0; i < 300; i += 1) {
    const spent = { cycle: 1, sequence: small, index: 3 };
    assert.notEqual(takeNext(spent, small, new Set(['ccccc'])).word, 'ccccc');
    assert.notEqual(takeDaily(spent, small, small, dateAfter(i), new Set(['ccccc'])).word, 'ccccc');
  }
});

test('daily: deterministic for a date, and steps past words already used', () => {
  assert.deepEqual(buildDailySchedule(library), schedule);
  const date = '2026-12-30';
  const a = takeDaily(createCycle(library, 1), library, schedule, date);
  const b = takeDaily(createCycle(library, 1), library, schedule, date);
  assert.equal(a.word, b.word);
  const next = takeDaily(a.state, library, schedule, date);
  assert.notEqual(next.word, a.word);
  assert.equal(next.word, takeDaily(b.state, library, schedule, date).word);
});

test('selection: damage is detected and used words survive a rebuild', () => {
  let state = createCycle(library, 3);
  const used = [];
  for (let i = 0; i < 40; i += 1) {
    const taken = takeNext(state, library);
    used.push(taken.word);
    state = taken.state;
  }
  assert.ok(isSelectionValid(state, library, used));
  assert.ok(!isSelectionValid({ ...state, index: 39 }, library, used));
  assert.ok(!isSelectionValid({ ...state, sequence: state.sequence.slice(1) }, library, used));
  assert.ok(!isSelectionValid({ ...state, sequence: state.sequence.with(0, state.sequence[1]) }, library, used));
  assert.ok(!isSelectionValid(undefined, library, used));

  // An update that swaps some words: used words stay used, the total stays right.
  const changed = [...library.filter((word) => word !== used[0]), 'zzzzz'];
  const rebuilt = rebuildSelection(3, changed, used);
  assert.equal(rebuilt.index, 39);
  assert.ok(isSelectionValid(rebuilt, changed, used));
});

test('dates: local keys, validation and day numbers', () => {
  assert.equal(localDateKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(dayNumber('2027-01-01') - dayNumber('2026-12-31'), 1);
  assert.ok(isDateKey('2028-02-29'));
  assert.ok(!isDateKey('2027-02-29'));
});

test('statistics: totals, distribution and streak rules', () => {
  const daily = (date, status, count) => ({
    mode: 'daily', date, status, guesses: new Array(count).fill('crane'), finishedAt: dayNumber(date),
  });
  const games = [
    daily('2026-12-01', 'won', 3), daily('2026-12-02', 'won', 4), daily('2026-12-03', 'expired', 0),
    daily('2026-12-04', 'won', 3), daily('2026-12-05', 'lost', 6), daily('2026-12-06', 'won', 1),
  ];
  const stats = rebuildStats(games);
  assert.deepEqual(stats, {
    played: 5, won: 4, currentStreak: 1, maxStreak: 2, distribution: [1, 0, 2, 1, 0, 0], lastWinDate: '2026-12-06',
  });
  assert.ok(isStatsValid(stats));
  assert.equal(visibleStreak(stats, 'daily', '2026-12-07'), 1);
  assert.equal(visibleStreak(stats, 'daily', '2026-12-08'), 0);

  const practice = { mode: 'practice', date: null, status: 'won', guesses: ['crane'], finishedAt: 1 };
  assert.equal(applyResult(applyResult(emptyStats(), practice), practice).currentStreak, 2);
});

test('draft: typing, backspace, arrows and Clear', () => {
  const type = (draft, letters) => [...letters].reduce(typeLetter, draft);
  let draft = type(emptyDraft(), 'crane');
  assert.equal(draft.cursor, null);
  draft = eraseLetter(eraseLetter(draft));
  assert.deepEqual([draftWord(draft), draft.cursor], ['cra', 3]);
  draft = moveCursor(draft, -1);
  assert.equal(draftWord(typeLetter(draft, 'o')), 'cro');
  assert.deepEqual(clearDraft(draft).cells, ['c', 'r', '', '', '']);
  assert.deepEqual(clearDraft(type(emptyDraft(), 'cra')), emptyDraft());
  assert.deepEqual(clearDraft(pickCell(type(emptyDraft(), 'cra'), 4)), emptyDraft());
  assert.deepEqual(eraseLetter(emptyDraft()), emptyDraft());
  assert.equal(moveCursor(emptyDraft(), -1).cursor, 0);
  assert.deepEqual(eraseLetter(typeLetter(pickCell(emptyDraft(), 3), 'n')).cells, ['', '', '', '', '']);
});
