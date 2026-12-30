/** Drives the real app in Chromium at iPhone size. Needs Playwright. */
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const appDir = fileURLToPath(new URL('../app', import.meta.url));
const PHONE = { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' };
const MISSES = ['fjord', 'nymph', 'waltz', 'crane', 'quilt', 'about', 'house'];

let browser;
let server;
let url;

before(async () => {
  browser = await chromium.launch();
  server = await serve(appDir);
  url = `http://localhost:${server.address().port}/`;
});
after(async () => {
  await browser.close();
  server.close();
});

async function launch(options = {}, address = url) {
  const context = await browser.newContext({ ...PHONE, ...options });
  const page = await context.newPage();
  await ready(page, address);
  return { context, page };
}

async function ready(page, address) {
  if (address) await page.goto(address);
  else await page.reload();
  await page.waitForFunction(() => document.querySelector('#status-attempts').textContent !== '');
}

/** Calls an exported store.js function inside the running page. */
const store = (page, name, ...args) => page.evaluate(
  async ([fn, params]) => (await import('./js/store.js'))[fn](...params), [name, args],
);
const today = (page) => page.evaluate(async () => (await import('./js/dates.js')).localDateKey());
const attempts = (page) => page.textContent('#status-attempts');
const boardText = (page) => page.$$eval('#board .row', (rows) => rows.map((row) => row.textContent).filter(Boolean));

async function tapWord(page, word) {
  for (const letter of word) await page.tap(`[data-key="${letter}"]`);
  await page.tap('[data-key="enter"]');
}

async function guess(page, word) {
  const before = (await boardText(page)).length;
  await tapWord(page, word);
  await page.waitForFunction((n) => (
    document.querySelectorAll('#board .correct, #board .present, #board .absent').length === n * 5
  ), before + 1);
  await page.waitForTimeout(60);
}

/** Accepted words that are not the answer. */
const missesFor = (word) => MISSES.filter((miss) => miss !== word);

describe('browser', { concurrency: 4 }, () => {
  test('first launch: one Daily word is taken and nothing leaves the origin', async () => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    const requests = [];
    const problems = [];
    page.on('request', (request) => requests.push(request.url()));
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
    await ready(page, url);
    assert.equal(await attempts(page), '6 guesses left');
    assert.deepEqual(await store(page, 'readLibraryStatus'), { total: 3000, used: 1, remaining: 2999, cycle: 1 });
    const game = await store(page, 'openDaily', await today(page));
    for (const word of missesFor(game.word).slice(0, 2)) await guess(page, word);
    assert.deepEqual(requests.filter((r) => !r.startsWith(url)), []);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('play: rejects bad input free of charge, colours tiles and keys, then wins', async () => {
    const { context, page } = await launch();
    const { word, id } = await store(page, 'openDaily', await today(page));

    await page.tap('[data-key="q"]');
    await page.tap('[data-key="enter"]');
    assert.equal(await page.textContent('#toast'), 'Not enough letters');
    await page.tap('[data-key="clear"]');
    await tapWord(page, 'qqqqq');
    assert.equal(await page.textContent('#toast'), 'Not a valid word');
    assert.equal(await attempts(page), '6 guesses left');
    await page.tap('[data-key="clear"]');

    const [wrong] = missesFor(word);
    await guess(page, wrong);
    assert.equal(await attempts(page), '5 guesses left');
    const expected = await page.evaluate(async ([g, w]) => {
      const rules = await import('./js/evaluate.js');
      return { row: rules.evaluateGuess(g, w), keys: [...rules.keyboardStates([g], w)] };
    }, [wrong, word]);
    assert.deepEqual(await page.$$eval('#board .row:first-child .tile', (tiles) => tiles.map((t) => t.classList[1])), expected.row);
    for (const [letter, state] of expected.keys) {
      assert.ok((await page.getAttribute(`[data-key="${letter}"]`, 'class')).includes(state));
    }

    // In light mode, letters ruled out are lighter than letters still to try.
    const brightness = (selector) => page.$eval(selector, (key) => (
      getComputedStyle(key).backgroundColor.match(/\d+/g).reduce((sum, value) => sum + Number(value), 0)
    ));
    await page.waitForTimeout(200);
    assert.ok(await brightness('.key.absent') > await brightness('.key:not(.action, .absent, .present, .correct)'));

    await guess(page, word);
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.textContent('#result-title'), 'Solved in two!');
    // Finished: more input changes nothing, and the Daily has no restart.
    await page.keyboard.type('crane');
    await page.keyboard.press('Enter');
    assert.equal((await boardText(page)).length, 2);
    assert.equal((await store(page, 'submitGuess', id, 'crane', 2)).accepted, false);
    assert.equal(await page.textContent('#result-action'), 'Play Practice');
    await ready(page);
    await page.waitForSelector('#result:not([hidden])');
    assert.equal((await store(page, 'openDaily', await today(page))).id, id);

    const stats = await store(page, 'readStats', 'daily');
    assert.deepEqual([stats.played, stats.won, stats.currentStreak, stats.distribution], [1, 1, 1, [0, 1, 0, 0, 0, 0]]);
    assert.equal((await store(page, 'readStats', 'practice')).played, 0);
    await context.close();
  });

  test('practice: six misses reveal the answer, and New game takes one new word', async () => {
    const { context, page } = await launch();
    await page.tap('[data-segments="mode"] [data-value="practice"]');
    await page.waitForFunction(() => document.querySelector('[data-value="practice"]').getAttribute('aria-pressed') === 'true');
    const { word } = await store(page, 'openPractice');
    assert.equal(await page.textContent('#status-label'), '');
    // A computer keyboard works even while the Practice button still has focus.
    await page.focus('[data-value="practice"]');
    await page.keyboard.type(missesFor(word)[0]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#status-attempts').textContent === '5 guesses left');
    await page.waitForTimeout(60);
    for (const wrong of missesFor(word).slice(1, 6)) await guess(page, wrong);
    await page.waitForSelector('#result:not([hidden])');
    assert.ok(await page.isHidden('#result-title'));
    assert.equal(await page.textContent('#result-answer'), `The word was ${word}`);
    assert.equal((await store(page, 'readLibraryStatus')).used, 2);

    await page.tap('[data-open="history"]');
    await page.tap('[data-segments="history"] [data-value="practice"]');
    await page.waitForSelector('.history .unsolved');
    assert.equal(await page.textContent('.history .unsolved'), word);
    assert.equal(await page.locator('.history .guesses .row').count(), 6);
    await page.tap('#history [data-close]');

    await page.evaluate(() => { for (let i = 0; i < 5; i += 1) document.querySelector('#result-action').click(); });
    await page.waitForSelector('#result', { state: 'hidden' });
    assert.equal((await store(page, 'readLibraryStatus')).used, 3);
    assert.notEqual((await store(page, 'openPractice')).word, word);

    // The Daily is untouched by all of this.
    await page.tap('[data-segments="mode"] [data-value="daily"]');
    await page.waitForFunction(() => document.querySelector('#status-attempts').textContent === '6 guesses left');
    assert.equal((await store(page, 'readStats', 'daily')).played, 0);
    await context.close();
  });

  test('typing: letters go in any square, Backspace deletes one, and Clear empties the row', async () => {
    const { context, page } = await launch();
    const cells = () => page.$$eval('[data-cell]', (tiles) => tiles.map((tile) => tile.textContent || '.').join(''));
    const cursor = () => page.$$eval('[data-cell]', (tiles) => tiles.findIndex((tile) => tile.classList.contains('cursor')));
    const cell = (i) => page.tap(`[data-cell="${i}"]`);
    const key = (name) => page.tap(`[data-key="${name}"]`);

    await cell(3);
    await key('n');
    assert.equal(await cells(), '...n.');
    await key('e');
    await key('c');
    assert.equal(await cells(), 'c..ne');
    await key('enter');
    assert.equal(await page.textContent('#toast'), 'Not enough letters');
    await key('r');
    await key('o');
    assert.equal(await cells(), 'crone');
    assert.equal(await cursor(), -1);
    await key('x'); // The row is full, so nothing changes.
    assert.equal(await cells(), 'crone');
    await cell(2);
    await key('a');
    assert.equal(await cells(), 'crane');
    await cell(1);
    await key('backspace');
    assert.equal(await cells(), 'c.ane'); // The chosen square.
    assert.equal(await cursor(), 1);
    await key('r');
    await key('backspace');
    assert.equal(await cells(), 'cran.'); // Otherwise the last letter.
    await cell(2);
    await key('clear');
    assert.equal(await cells(), '.....'); // Always the whole row.
    assert.equal(await cursor(), 0);
    const box = (name) => page.locator(`[data-key="${name}"]`).boundingBox();
    const [back, clear, enter, p, l, m] = await Promise.all(['backspace', 'clear', 'enter', 'p', 'l', 'm'].map(box));
    const right = (key) => key.x + key.width;
    for (const [action, letter] of [[back, p], [clear, l], [enter, m]]) {
      assert.ok(action.y === letter.y && action.x > right(letter), 'action keys follow the letters');
      assert.ok(Math.abs(right(action) - right(enter)) < 1, 'action keys share the right edge');
    }
    assert.ok(back.width < clear.width && clear.width < enter.width);

    await cell(4);
    for (const letter of 'ecran') await key(letter);
    await key('enter');
    await page.waitForFunction(() => document.querySelector('#status-attempts').textContent === '5 guesses left');
    assert.deepEqual(await boardText(page), ['crane']);

    // The history lists the guessed word, and hides the answer until the end.
    await page.tap('[data-open="history"]');
    assert.equal(await page.textContent('.history .guesses .row'), 'crane');
    assert.equal(await page.textContent('.history strong'), 'Word hidden');
    await context.close();
  });

  test('persistence: a killed browser reopens offline at the exact same place', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'cowsnbulls-'));
    const own = await serve(appDir);
    const { port } = own.address();
    const address = `http://localhost:${port}/`;
    let context = await chromium.launchPersistentContext(profile, PHONE);
    let page = context.pages()[0];
    await ready(page, address);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const daily = await store(page, 'openDaily', await today(page));
    const played = missesFor(daily.word).slice(0, 3);
    for (const word of played) await guess(page, word);
    await store(page, 'openPractice');
    const saved = await store(page, 'createBackup');
    await context.close();
    own.closeAllConnections();
    await new Promise((resolve) => { own.close(resolve); }); // The server is gone: truly offline.

    context = await chromium.launchPersistentContext(profile, PHONE);
    page = context.pages()[0];
    await ready(page, address);
    assert.deepEqual(await boardText(page), played);
    assert.equal(await attempts(page), '3 guesses left');
    const reopened = await store(page, 'createBackup');
    assert.deepEqual(reopened.meta, saved.meta);
    assert.deepEqual(reopened.usedWords, saved.usedWords);
    assert.deepEqual(reopened.games, saved.games);
    await guess(page, daily.word); // Still fully playable without a server.
    await page.waitForSelector('#result:not([hidden])');
    await context.close();
    await rm(profile, { recursive: true, force: true });
  });

  test('concurrency: two open copies cannot take two words or double a guess', async () => {
    const { context, page } = await launch();
    const other = await context.newPage();
    await ready(other, url);
    const burst = (p) => p.evaluate(async () => {
      const s = await import('./js/store.js');
      return Promise.all(Array.from({ length: 20 }, () => s.newPractice()));
    });
    const games = (await Promise.all([burst(page), burst(other)])).flat();
    assert.equal(new Set(games.map((g) => g.id)).size, 1);
    assert.equal((await store(page, 'readLibraryStatus')).used, 2);

    const [wrong] = missesFor(games[0].word);
    const outcomes = await Promise.all([page, other].map((p) => store(p, 'submitGuess', games[0].id, wrong, 0)));
    assert.deepEqual(outcomes.map((o) => o.accepted).sort(), [false, true]);
    assert.equal((await store(page, 'openPractice')).guesses.length, 1);
    await context.close();
  });

  test('interruption: a failed write rolls back completely', async () => {
    const { context, page } = await launch();
    const same = await page.evaluate(async () => {
      const s = await import('./js/store.js');
      const { transact, req } = await import('./js/db.js');
      const strip = async () => { const { exportedAt, ...rest } = await s.createBackup(); return JSON.stringify(rest); };
      const before = await strip();
      await transact(['meta', 'usedWords'], 'readwrite', async (store) => {
        const selection = await req(store('meta').get('selection'));
        await req(store('meta').put({ ...selection, index: selection.index + 1 }));
        throw new Error('power lost');
      }).catch(() => {});
      // The database itself refuses a repeated word.
      const [use] = JSON.parse(before).usedWords;
      const refused = await transact(['usedWords'], 'readwrite', (store) => req(store('usedWords').add(use)))
        .then(() => false, (error) => error.name === 'ConstraintError');
      return refused && before === await strip();
    });
    assert.ok(same);
    await context.close();
  });

  test('daily: follows the local calendar, restores the day, and closes missed puzzles', async () => {
    const context = await browser.newContext({ ...PHONE, timezoneId: 'Asia/Kolkata' });
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2027-01-10T18:00:00Z') }); // 23:30 on the 10th in India
    await ready(page, url);
    const first = await store(page, 'openDaily', await today(page));
    assert.equal(first.date, '2027-01-10');
    await guess(page, first.word);

    await page.clock.fastForward(31 * 60 * 1000); // Past local midnight with the app open.
    await page.waitForFunction(() => document.querySelector('#status-attempts').textContent === '6 guesses left');
    const second = await store(page, 'openDaily', await today(page));
    assert.equal(second.date, '2027-01-11');
    assert.notEqual(second.word, first.word);
    await guess(page, second.word);
    assert.equal((await store(page, 'readStats', 'daily')).currentStreak, 2);

    await page.clock.setSystemTime(new Date('2027-01-12T06:00:00Z'));
    await ready(page);
    const third = await store(page, 'openDaily', await today(page));
    const [wrong] = missesFor(third.word);
    await guess(page, wrong);
    await page.clock.setSystemTime(new Date('2027-01-13T06:00:00Z'));
    await ready(page);
    assert.equal(await attempts(page), '6 guesses left');
    const history = await store(page, 'readHistory', 'daily', 10);
    assert.deepEqual(history.map((g) => g.status), ['playing', 'expired', 'won', 'won']);
    const stats = await store(page, 'readStats', 'daily');
    assert.deepEqual([stats.played, stats.won, stats.currentStreak, stats.maxStreak], [3, 2, 0, 2]);
    await context.close();
  });

  test('full cycle: 3,000 saved selections without a repeat, then a new random cycle', async () => {
    const { context, page } = await launch();
    page.setDefaultTimeout(0);
    const report = await page.evaluate(async () => {
      const s = await import('./js/store.js');
      const { req, transact } = await import('./js/db.js');
      const selection = () => transact(['meta'], 'readonly', (store) => req(store('meta').get('selection')));
      const firstOrder = (await selection()).sequence;
      const words = (await s.createBackup()).games.map((g) => g.word);
      let day = 0;
      while (words.length < 3000) {
        let game;
        if (words.length % 5 === 0) {
          day += 1;
          game = await s.openDaily(new Date(Date.UTC(2030, 0, day)).toISOString().slice(0, 10));
        } else {
          game = await s.newPractice();
        }
        words.push(game.word);
        if (game.mode === 'practice') await s.submitGuess(game.id, game.word, 0);
      }
      const full = await s.readLibraryStatus();
      const next = await s.newPractice();
      const after = await selection();
      return {
        unique: new Set(words).size, full, after: await s.readLibraryStatus(),
        reordered: JSON.stringify(firstOrder) !== JSON.stringify(after.sequence),
        permutation: new Set(after.sequence).size, repeatedLast: next.word === words.at(-1),
        daily: (await s.readStats('daily')).wordsUsed, practice: (await s.readStats('practice')).wordsUsed,
      };
    });
    assert.equal(report.unique, 3000);
    assert.deepEqual(report.full, { total: 3000, used: 3000, remaining: 0, cycle: 1 });
    assert.deepEqual(report.after, { total: 3000, used: 1, remaining: 2999, cycle: 2 });
    assert.ok(report.reordered);
    assert.equal(report.permutation, 3000);
    assert.equal(report.repeatedLast, false);
    assert.equal(report.daily + report.practice, 3001);
    await ready(page); // Start-up accepts the new cycle as it is.
    assert.equal((await store(page, 'readLibraryStatus')).cycle, 2);
    await context.close();
  });

  test('self-repair: damaged selection and statistics are rebuilt from the logs', async () => {
    const { context, page } = await launch();
    const used = await page.evaluate(async () => {
      const s = await import('./js/store.js');
      const { req, transact } = await import('./js/db.js');
      for (let i = 0; i < 25; i += 1) {
        const game = await s.newPractice();
        await s.submitGuess(game.id, game.word, 0);
      }
      const words = (await s.createBackup()).usedWords.map((u) => u.word);
      await transact(['meta'], 'readwrite', async (store) => {
        await req(store('meta').delete('selection'));
        await req(store('meta').put({ key: 'stats:practice', played: 'x' }));
      });
      return words;
    });
    await ready(page);
    assert.deepEqual(await store(page, 'readLibraryStatus'), { total: 3000, used: 26, remaining: 2974, cycle: 1 });
    assert.equal((await store(page, 'readStats', 'practice')).currentStreak, 25);
    assert.ok(!used.includes((await store(page, 'newPractice')).word));
    await context.close();
  });

  test('update: a new version installs on request and keeps all progress', async () => {
    const copy = await mkdtemp(join(tmpdir(), 'cowsnbulls-app-'));
    await cp(appDir, copy, { recursive: true });
    const own = await serve(copy);
    const address = `http://localhost:${own.address().port}/`;
    const { context, page } = await launch({}, address);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const { word } = await store(page, 'openDaily', await today(page));
    const [wrong] = missesFor(word);
    await guess(page, wrong);
    const before = await store(page, 'createBackup');

    const swap = async (file, from, to) => {
      const text = await readFile(join(copy, file), 'utf8');
      assert.notEqual(text, text.replace(from, to));
      await writeFile(join(copy, file), text.replace(from, to));
    };
    await swap('js/version.js', /'\d+\.\d+\.\d+'/, "'9.9.9'");
    await swap('service-worker.js', /const VERSION = '\w+'/, "const VERSION = 'next'");
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForSelector('#banner:not([hidden])');
    assert.equal((await boardText(page)).length, 1); // The game carries on until the player agrees.
    await Promise.all([page.waitForNavigation(), page.tap('#banner-action')]);
    await page.waitForFunction(() => document.querySelector('#status-attempts').textContent === '5 guesses left');
    assert.equal(await page.evaluate(async () => (await import('./js/version.js')).APP_VERSION), '9.9.9');
    assert.deepEqual(await page.evaluate(() => caches.keys()), ['cowsnbulls-next']);
    const after = await store(page, 'createBackup');
    assert.deepEqual([after.meta, after.usedWords, after.games], [before.meta, before.usedWords, before.games]);
    await context.close();
    own.close();
    await rm(copy, { recursive: true, force: true });
  });

  test('backup: saves, refuses damaged files, and restores everything', async () => {
    const { context, page } = await launch();
    await store(page, 'openPractice');
    await page.tap('[data-open="settings"]');
    await page.evaluate(() => { navigator.canShare = undefined; });
    const [download] = await Promise.all([page.waitForEvent('download'), page.tap('#backup-save')]);
    const text = await readFile(await download.path(), 'utf8');
    const data = JSON.parse(text);
    assert.equal(data.usedWords.length, 2);

    const restore = (body) => page.setInputFiles('#backup-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(body) });
    const message = (expected) => page.waitForFunction((t) => document.querySelector('#backup-message').textContent === t, expected);
    await restore('not json');
    await message('This file is not a CowsNBulls backup.');
    await restore(JSON.stringify({ ...data, usedWords: [] }));
    await message('This backup file is damaged, so nothing was changed.');

    const fresh = await launch();
    await fresh.page.tap('[data-open="settings"]');
    await fresh.page.setInputFiles('#backup-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await fresh.page.tap('#confirm-yes');
    await fresh.page.waitForFunction(() => document.querySelector('#backup-message').textContent === 'Backup restored.');
    const restored = await store(fresh.page, 'createBackup');
    assert.deepEqual(restored.usedWords, data.usedWords);
    assert.deepEqual(restored.games, data.games);
    assert.deepEqual(
      restored.meta.find((m) => m.key === 'selection'), data.meta.find((m) => m.key === 'selection'),
    );
    await fresh.context.close();
    await context.close();
  });

  test('layout: fits iPhone sizes in both themes with comfortable keys', async () => {
    for (const [width, height] of [[320, 568], [375, 667], [390, 663], [393, 852], [430, 932]]) {
      for (const colorScheme of ['light', 'dark']) {
        const { context, page } = await launch({ viewport: { width, height }, colorScheme });
        const size = await page.evaluate(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          return {
            wide: document.documentElement.scrollWidth, board: box('#board').toJSON(), area: box('.board-area').toJSON(),
            keyboard: box('#keyboard').toJSON(), key: box('[data-key="q"]').toJSON(), next: box('[data-key="w"]').toJSON(), ground: getComputedStyle(document.body).backgroundColor,
          };
        });
        const label = `${width}x${height} ${colorScheme}`;
        assert.ok(size.wide <= width, `${label}: scrolls sideways`);
        assert.ok(size.board.top >= size.area.top - 1 && size.board.bottom <= size.area.bottom + 1, `${label}: board clipped`);
        assert.ok(size.keyboard.bottom <= height, `${label}: keyboard cut off`);
        assert.ok(size.key.height >= 44 && size.next.x - size.key.x >= 27, `${label}: keys too small`);
        assert.equal(size.ground, colorScheme === 'dark' ? 'rgb(15, 25, 23)' : 'rgb(238, 243, 241)');
        await context.close();
      }
    }
  });

  test('manifest: standalone, relative paths, and icons of the stated size', async () => {
    const manifest = JSON.parse(await readFile(join(appDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, './');
    for (const icon of manifest.icons) {
      const png = await readFile(join(appDir, icon.src));
      assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
    }
    const touch = await readFile(join(appDir, 'icons/apple-touch-icon.png'));
    assert.equal(touch.readUInt32BE(16), 180);
  });
});
