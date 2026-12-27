// The largest world the app allows, built in a real browser: search a town,
// draw a square of about 2 km at 1 m per block, build, download.
// Usage: node e2e/large.mjs <url> [screenshotDir] [place]
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { browserName, launchBrowser } from './browser.mjs';

const url = process.argv[2] ?? 'http://localhost:4173';
const shots = process.argv[3] ?? 'e2e/shots';
const place = process.argv[4] ?? 'Göttingen';
mkdirSync(shots, { recursive: true });

const browser = await launchBrowser();
console.log('browser:', browserName);
const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.roi-badge', { timeout: 30000 });
await page.getByRole('combobox').fill(place);
await page.keyboard.press('Enter');
await page.waitForSelector('.search-results li', { timeout: 20000 });
await page.keyboard.press('Enter');
await page.waitForTimeout(3000);

// Zoom out until 2 km fits on screen, then drag squares until one is close to the limit.
const sides = async () => ((await page.textContent('.roi-badge')) ?? '').replace(/,/g, '').match(/\d+/g)?.map(Number) ?? [0, 0];
const map = await page.locator('.map').boundingBox();
const cx = map.x + map.width / 2;
const cy = map.y + map.height / 2;
const draw = async (px) => {
  await page.getByRole('button', { name: 'Draw a new area' }).click();
  await page.mouse.move(cx - px / 2, cy - px / 2);
  await page.mouse.down();
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.move(cx + px / 2, cy + px / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
};
const zoom = async (direction) => {
  await page.locator(`.maplibregl-ctrl-zoom-${direction}`).click();
  await page.waitForTimeout(1500);
};
let px = 300;
for (let attempt = 0; attempt < 8; attempt++) {
  await draw(px);
  const [w, h] = await sides();
  const detail = parseInt((await page.textContent('.detail-option.is-on')) ?? '1', 10);
  console.log(`drew ${px} px: ${w} x ${h} blocks at ${detail} m per block`);
  if (detail === 1 && Math.max(w, h) >= 1900 && Math.min(w, h) >= 1850) break;
  // Aim just under the 2048 block limit; change the zoom when that takes too many or too few pixels.
  px = Math.round((px * 1990) / (Math.max(w, h) * detail));
  if (px > 640) {
    await zoom('out');
    px = Math.round(px / 2);
  } else if (px < 200) {
    await zoom('in');
    px *= 2;
  }
}
const [w, h] = await sides();
console.log('area:', await page.textContent('.roi-badge'), '|', await page.textContent('.measure'));
if (Math.max(w, h) < 1900) errors.push(`could not draw a large area: ${w} x ${h}`);
await page.screenshot({ path: join(shots, 'large-1-area.png') });

const started = Date.now();
await page.getByRole('button', { name: /Build world/ }).click();
await page.waitForSelector('text=Your world is ready', { timeout: 300000 });
console.log(`built in ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log('facts:', await page.textContent('.facts'));
console.log('notes:', await page.locator('.result .note, .result .notice').allTextContents());
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 'large-2-ready.png') });
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download world/ }).click()]);
const file = join(shots, `large-${download.suggestedFilename()}`);
await download.saveAs(file);
console.log('downloaded:', download.suggestedFilename(), (statSync(file).size / 1e6).toFixed(1), 'MB');

console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
