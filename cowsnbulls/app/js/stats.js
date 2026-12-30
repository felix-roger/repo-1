/** Pure statistics, folded one finished game at a time. */
import { MAX_ATTEMPTS } from './evaluate.js';
import { dayNumber } from './dates.js';

export function emptyStats() {
  return {
    played: 0,
    won: 0,
    currentStreak: 0,
    maxStreak: 0,
    distribution: new Array(MAX_ATTEMPTS).fill(0),
    lastWinDate: null,
  };
}

/** A Daily that was opened but never guessed at does not count as a played game. */
export function countsAsPlayed(game) {
  return game.status !== 'playing' && game.guesses.length > 0;
}

/**
 * Practice streaks count consecutive wins. Daily streaks count wins on
 * consecutive calendar days, so a skipped day ends the streak.
 */
export function applyResult(stats, game) {
  if (!countsAsPlayed(game)) return stats;
  const next = { ...stats, distribution: [...stats.distribution], played: stats.played + 1 };
  if (game.status !== 'won') {
    next.currentStreak = 0;
    return next;
  }
  const continues = game.mode === 'practice'
    || (stats.lastWinDate !== null && dayNumber(game.date) - dayNumber(stats.lastWinDate) === 1);
  next.won += 1;
  next.currentStreak = continues ? stats.currentStreak + 1 : 1;
  next.maxStreak = Math.max(stats.maxStreak, next.currentStreak);
  next.distribution[game.guesses.length - 1] += 1;
  if (game.mode === 'daily') next.lastWinDate = game.date;
  return next;
}

export function rebuildStats(games) {
  return games
    .filter((game) => game.status !== 'playing')
    .sort((a, b) => a.finishedAt - b.finishedAt)
    .reduce(applyResult, emptyStats());
}

/** Streak to show today: a Daily streak has lapsed if yesterday was not won. */
export function visibleStreak(stats, mode, today) {
  if (mode !== 'daily' || stats.lastWinDate === null) return stats.currentStreak;
  return dayNumber(today) - dayNumber(stats.lastWinDate) > 1 ? 0 : stats.currentStreak;
}

export function winPercentage(stats) {
  return stats.played === 0 ? 0 : Math.round((stats.won / stats.played) * 100);
}

export function isStatsValid(stats) {
  const whole = (n) => Number.isInteger(n) && n >= 0;
  return Boolean(stats)
    && [stats.played, stats.won, stats.currentStreak, stats.maxStreak].every(whole)
    && Array.isArray(stats.distribution)
    && stats.distribution.length === MAX_ATTEMPTS
    && stats.distribution.every(whole)
    && stats.distribution.reduce((a, b) => a + b, 0) === stats.won
    && stats.won <= stats.played;
}
