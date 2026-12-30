/**
 * Stamps service-worker.js with the list of files to keep offline and a version
 * derived from their contents. Run after any change inside app/.
 *   node tools/build.mjs          update service-worker.js
 *   node tools/build.mjs --check  fail if it is out of date
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../app', import.meta.url));
const workerPath = join(app, 'service-worker.js');

const entries = await readdir(app, { recursive: true, withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
  .map((entry) => relative(app, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter((file) => file !== 'service-worker.js')
  .sort();

const worker = await readFile(workerPath, 'utf8');
const block = /\/\* build:start \*\/[\s\S]*?\/\* build:end \*\//;
const hash = createHash('sha256').update(worker.replace(block, ''));
for (const file of files) hash.update(file).update('\0').update(await readFile(join(app, file)));
const version = hash.digest('hex').slice(0, 12);

// The page itself is stored as "./", the address the Home Screen icon opens.
const paths = files.map((file) => (file === 'index.html' ? './' : `./${file}`));
const next = worker.replace(block, [
  '/* build:start */',
  `const VERSION = '${version}';`,
  'const FILES = [',
  ...paths.map((path) => `  '${path}',`),
  '];',
  '/* build:end */',
].join('\n'));

if (process.argv.includes('--check')) {
  if (next !== worker) {
    console.error('service-worker.js is out of date. Run: npm run build');
    process.exit(1);
  }
  console.log(`service-worker.js is up to date (${version})`);
} else {
  await writeFile(workerPath, next);
  console.log(`Built version ${version} with ${paths.length} files`);
}
