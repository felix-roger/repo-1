/**
 * Writes a preview copy of the app for a sandboxed page, where installing,
 * offline use and file downloads are unavailable: node tools/make-preview.mjs <folder>
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('Give an output folder');
await mkdir(out, { recursive: true });
await cp(from('../app'), out, { recursive: true });
await cp(from('preview/pwa.js'), join(out, 'js/pwa.js'));
for (const file of ['service-worker.js', 'manifest.json', 'icons/icon-512.png', 'icons/icon-maskable-512.png']) {
  await rm(join(out, file));
}
let html = await readFile(join(out, 'index.html'), 'utf8');
const change = (pattern, replacement) => {
  if (!pattern.test(html)) throw new Error(`index.html no longer matches ${pattern}`);
  html = html.replace(pattern, replacement);
};
change(/ *<meta http-equiv="Content-Security-Policy".*\n/, '');
change(/ *<link rel="manifest".*\n/, '');
change(/(<\/title>)/, '$1\n  <meta name="claude:search" content="A five-letter word guessing game with a Daily Challenge and unlimited Practice games. Type on the on-screen keyboard and read the green, yellow and grey tiles to find the word in six attempts. Includes statistics, history, and light and dark themes.">');
change(/<div id="help-install">/, '<div id="help-install" hidden>');
change(/<h3>Backup<\/h3>\s*<p>/, '<h3 hidden>Backup</h3>\n      <p hidden>');
change(/<div class="button-row">(\s*<button id="backup-save")/, '<div class="button-row" hidden>$1');
await writeFile(join(out, 'index.html'), html);
