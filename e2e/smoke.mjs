// End-to-end check in a real browser: build the default world, download it,
// and see the install guide. Usage: node e2e/smoke.mjs <url> [screenshotDir]
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://localhost:4173';
const shots = process.argv[3] ?? 'e2e/shots';
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.roi-badge', { timeout: 30000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, '1-start.png') });
console.log('badge:', await page.textContent('.roi-badge'));

await page.getByRole('button', { name: /Build world/ }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: join(shots, '2-building.png') });
await page.waitForSelector('text=Your world is ready', { timeout: 240000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, '3-ready.png') });
console.log('facts:', await page.textContent('.facts'));

const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download world/ }).click()]);
const file = join(shots, download.suggestedFilename());
await download.saveAs(file);
console.log('downloaded:', download.suggestedFilename(), statSync(file).size, 'bytes');
await page.waitForSelector('text=Install it in Minecraft');
await page.waitForTimeout(800);
await page.screenshot({ path: join(shots, '4-install.png') });
console.log('install steps:', await page.locator('.install-steps > li h3').allTextContents());

console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
