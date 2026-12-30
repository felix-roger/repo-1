/** Renders the app icons from the drawing below. Needs Playwright with Chromium. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');

/** A bull: horns above a face shaped like a letter tile. */
const drawing = (scale) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f6b54"/><stop offset="1" stop-color="#123f33"/></linearGradient></defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <path d="M92 118c-8 104 66 140 164 140s172-36 164-140" fill="none" stroke="#eef3f1" stroke-width="54" stroke-linecap="round"/>
    <rect x="164" y="204" width="184" height="236" rx="72" fill="#e3ae2d"/>
    <circle cx="218" cy="296" r="17" fill="#241a00"/>
    <circle cx="294" cy="296" r="17" fill="#241a00"/>
    <path d="M216 378h80" stroke="#241a00" stroke-width="20" stroke-linecap="round"/>
  </g>
</svg>`;

const icons = [
  ['apple-touch-icon.png', 180, 1],
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.8],
];

const browser = await chromium.launch();
for (const [name, size, scale] of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0;height:100%}svg{display:block}</style>${drawing(scale)}`);
  await page.screenshot({ path: fileURLToPath(new URL(`../app/icons/${name}`, import.meta.url)) });
  await page.close();
}
await browser.close();
