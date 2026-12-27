// Map interactions in a real browser: search, draw, resize, move, detail limits.
// Usage: node e2e/interact.mjs <url> [screenshotDir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://localhost:4173';
const shots = process.argv[3] ?? 'e2e/shots';
mkdirSync(shots, { recursive: true });
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1360, height: 860 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.roi-badge');
await page.waitForTimeout(1500);
const badge = () => page.textContent('.roi-badge');
const measure = () => page.textContent('.measure');
check('build button is visible without scrolling', await page.getByRole('button', { name: /Build world/ }).isVisible());
check('starts with an example area', (await badge()) === '760 × 760 blocks', await badge());

// Search and jump.
await page.getByRole('combobox').fill('Lindau Bodensee');
await page.keyboard.press('Enter');
await page.waitForSelector('.search-results li', { timeout: 15000 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
const name = await page.locator('.field input[type=text]').inputValue();
check('picking a place names the world after it', /Lindau/.test(name), name);
check('picking a place drops an area on it', /blocks/.test(await badge()), await badge());
await page.screenshot({ path: join(shots, '5-search.png') });

// Draw a new area by dragging.
await page.getByRole('button', { name: 'Draw a new area' }).click();
check('drawing shows what to do', await page.locator('.stage-tip').isVisible());
const map = await page.locator('.map').boundingBox();
const at = (fx, fy) => [map.x + map.width * fx, map.y + map.height * fy];
await page.mouse.move(...at(0.3, 0.3));
await page.mouse.down();
await page.mouse.move(...at(0.45, 0.45), { steps: 6 });
await page.mouse.move(...at(0.6, 0.55), { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(400);
const drawn = await badge();
check('dragging draws an area', /blocks/.test(drawn) && !(await page.locator('.stage-tip').isVisible()), `${drawn}, ${await measure()}`);
await page.screenshot({ path: join(shots, '6-drawn.png') });

// Resize with a corner handle.
const handle = await page.locator('.roi-handle').nth(2).boundingBox();
await page.mouse.move(handle.x + 9, handle.y + 9);
await page.mouse.down();
await page.mouse.move(handle.x + 80, handle.y + 60, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
const resized = await badge();
check('dragging a corner resizes it', resized !== drawn, resized);

// Move the whole area.
const before = await page.locator('.roi-handle').nth(0).boundingBox();
await page.mouse.move(...at(0.4, 0.4));
await page.mouse.down();
await page.mouse.move(...at(0.3, 0.32), { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
const after = await page.locator('.roi-handle').nth(0).boundingBox();
check('dragging the box moves it', Math.abs(after.x - before.x) > 40 && (await badge()) === resized, `${Math.round(after.x - before.x)} px`);

// Zoom far out and draw something too large for 1 m per block.
for (let i = 0; i < 5; i++) await page.locator('.maplibregl-ctrl-zoom-out').click();
await page.waitForTimeout(2500);
await page.getByRole('button', { name: 'Draw a new area' }).click();
await page.mouse.move(...at(0.2, 0.2));
await page.mouse.down();
await page.mouse.move(...at(0.5, 0.5), { steps: 6 });
await page.mouse.move(...at(0.9, 0.9), { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(400);
const options = await page
  .locator('.detail-option')
  .evaluateAll((els) => els.map((el) => `${el.querySelector('input').checked ? '*' : ' '}${el.querySelector('input').disabled ? 'off' : 'on'}`));
check(
  'a large area switches to a coarser detail and locks the finer ones',
  options[0] === ' off' && options.some((o) => o.startsWith('*')),
  `${options.join('|')} ${await badge()} ${await measure()}`,
);
await page.screenshot({ path: join(shots, '7-large.png') });

// A single click drops a default square.
await page.getByRole('button', { name: 'Draw a new area' }).click();
await page.mouse.click(...at(0.5, 0.5));
await page.waitForTimeout(400);
check('a click drops a default square', (await badge()) === '600 × 600 blocks', await badge());

check('no page errors', errors.length === 0, errors.join('; '));
await browser.close();
process.exit(failures.length ? 1 : 0);
