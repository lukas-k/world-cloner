// A video of the app being used: nudge the area, build, see the result.
//   node scripts/media/flow.mjs <url> <outDir>
import { chromium } from 'playwright-core';

const [url, dir] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 1280, height: 720 } } });
const page = await context.newPage();
await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('.roi-badge');
await page.waitForTimeout(3500);
// Nudge the area so the viewer sees it is theirs to move.
const map = await page.locator('.map').boundingBox();
const cx = map.x + map.width / 2;
const cy = map.y + map.height / 2;
await page.mouse.move(cx + 40, cy + 30, { steps: 10 });
await page.mouse.down();
await page.mouse.move(cx + 10, cy + 5, { steps: 25 });
await page.mouse.move(cx + 40, cy + 30, { steps: 25 });
await page.mouse.up();
await page.waitForTimeout(700);
const button = await page.getByRole('button', { name: /Build world/ }).boundingBox();
await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 20 });
await page.waitForTimeout(300);
await page.mouse.down();
await page.mouse.up();
await page.waitForSelector('text=Your world is ready', { timeout: 120000 });
await page.waitForTimeout(4500);
console.log('result:', await page.textContent('.facts'));
const video = page.video();
await context.close();
console.log('video:', await video.path());
await browser.close();
