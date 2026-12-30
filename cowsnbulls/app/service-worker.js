/**
 * Offline support. Everything the game needs is copied into a cache when a
 * version installs, and is served from there without using the network.
 *
 * VERSION and FILES are written by `npm run build`; do not edit them by hand.
 * This file never touches IndexedDB, so updating cannot affect saved games.
 */
/* build:start */
const VERSION = 'c9ed870132f4';
const FILES = [
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './',
  './js/app.js',
  './js/board.js',
  './js/dates.js',
  './js/db.js',
  './js/dom.js',
  './js/draft.js',
  './js/evaluate.js',
  './js/pwa.js',
  './js/selection.js',
  './js/sheets.js',
  './js/stats.js',
  './js/store.js',
  './js/version.js',
  './js/words-guess.js',
  './js/words-target.js',
  './manifest.json',
  './style.css',
];
/* build:end */

const PREFIX = 'cowsnbulls-';
const CACHE = `${PREFIX}${VERSION}`;

/** Some hosts redirect; browsers refuse a redirected response for a page load. */
async function withoutRedirect(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), { status: response.status, headers: response.headers });
}

async function install() {
  const cache = await caches.open(CACHE);
  // If any file fails, installation fails as a whole and the old version stays.
  await Promise.all(FILES.map(async (path) => {
    const response = await fetch(path, { cache: 'reload' });
    if (!response.ok) throw new Error(`Could not download ${path} (${response.status})`);
    await cache.put(path, await withoutRedirect(response));
  }));
}

async function activate() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
  await self.clients.claim();
}

async function respond(request) {
  const cache = await caches.open(CACHE);
  const cached = request.mode === 'navigate'
    ? await cache.match('./')
    : await cache.match(request, { ignoreSearch: true });
  return cached ?? fetch(request);
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));
self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') self.skipWaiting();
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'GET' && new URL(request.url).origin === self.location.origin) {
    event.respondWith(respond(request));
  }
});
