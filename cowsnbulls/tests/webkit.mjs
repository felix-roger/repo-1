/**
 * Smoke test in WebKit, the engine behind Safari. Linux only:
 *   apt-get install webkit2gtk-driver xvfb && xvfb-run -a node tests/webkit.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve.mjs';

const DRIVER = 'http://127.0.0.1:4455';
const server = await serve(fileURLToPath(new URL('../app', import.meta.url)));
const url = `http://localhost:${server.address().port}/`;
const driver = spawn('WebKitWebDriver', ['--port=4455'], { stdio: 'ignore' });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function call(method, path, body) {
  const response = await fetch(DRIVER + path, { method, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${path}: ${value.message}`);
  return value;
}

let session;
try {
  for (let i = 0; i < 50; i += 1) {
    try { await call('GET', '/status'); break; } catch { await pause(100); }
  }
  const created = await call('POST', '/session', {
    capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: process.env.MINIBROWSER ?? '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] } } },
  });
  session = `/session/${created.sessionId}`;
  console.log('engine', created.capabilities.browserName, created.capabilities.browserVersion);
  await call('POST', `${session}/timeouts`, { script: 110_000 });

  const run = async (body) => {
    const result = await call('POST', `${session}/execute/async`, {
      script: `const done = arguments[0]; (async () => { const s = await import('./js/store.js'); ${body} })().then((v) => done({ v }), (e) => done({ e: String(e) }));`,
      args: [],
    });
    if (result.e) throw new Error(result.e);
    return result.v;
  };
  const ready = async () => {
    for (let i = 0; i < 100; i += 1) {
      if (await call('POST', `${session}/execute/sync`, { script: "return document.querySelector('#status-attempts')?.textContent || ''", args: [] })) return;
      await pause(100);
    }
    throw new Error('The app did not start');
  };
  const type = (word) => run(`
    for (const key of [...'${word}', 'enter']) document.querySelector('[data-key="' + key + '"]').click();
    await new Promise((r) => setTimeout(r, 2200));
    return { left: document.querySelector('#status-attempts').textContent, tiles: [...document.querySelectorAll('#board .row:first-child .tile')].map((t) => t.className) };`);

  await call('POST', `${session}/url`, { url });
  await ready();
  const { word } = await run("const d = await import('./js/dates.js'); return s.openDaily(d.localDateKey());");
  const first = await type(word === 'crane' ? 'about' : 'crane');
  assert.equal(first.left, '5 attempts left');
  assert.ok(first.tiles.every((name) => /correct|present|absent/.test(name)));
  console.log('ok play');

  await run('await navigator.serviceWorker.ready; return true;');
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
  await call('POST', `${session}/refresh`, {});
  await ready();
  const resumed = await run("return document.querySelector('#status-attempts').textContent;");
  assert.equal(resumed, '5 attempts left');
  console.log('ok reload with the server switched off resumes the game');

  assert.equal((await type(word)).left, 'Finished');
  console.log('ok win while offline');

  const cycle = await run(`
    const words = (await s.createBackup()).usedWords.map((u) => u.word);
    while (words.length < 3000) {
      const game = await s.newPractice();
      words.push(game.word);
      await s.submitGuess(game.id, game.word, 0);
    }
    const unique = new Set(words).size;
    await s.newPractice();
    return { unique, status: await s.readLibraryStatus() };`);
  assert.deepEqual(cycle, { unique: 3000, status: { total: 3000, used: 1, remaining: 2999, cycle: 2 } });
  console.log('ok 3,000 selections without a repeat, then cycle 2');
  if (process.env.SHOT) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.SHOT, Buffer.from(await call('GET', `${session}/screenshot`), 'base64'));
  }
} finally {
  if (session) await call('DELETE', session).catch(() => {});
  driver.kill();
  server.close();
}
