// A video of the camera circling a place in a rendered world (BlueMap web server).
//   node scripts/media/orbit.mjs <outDir> <map> <x> <y> <z> <distance> <rotation> <angle> [seconds]
// Prints how many seconds of loading come before the movement starts.
import { chromium } from 'playwright-core';

const [dir, map, x, y, z, distance, rotation, angle, seconds = '11'] = process.argv.slice(2);
const server = process.env.BLUEMAP ?? 'http://localhost:8100';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 1280, height: 720 } } });
const page = await context.newPage();
const opened = Date.now();
await page.goto(`${server}/#${map}:${x}:${y}:${z}:${distance}:${rotation}:${angle}:0:0:perspective`, { waitUntil: 'load' });
await page.waitForTimeout(3000);
await page.evaluate(() => {
  const viewer = window.bluemap.mapViewer;
  viewer.data.loadedHiresViewDistance = 340;
  viewer.data.loadedLowresViewDistance = 4000;
  viewer.updateLoadedMapArea();
});
await page.addStyleTag({
  content: '#app > *:not(#map-container), .control-bar, .side-menu, .zoom-buttons { display: none !important; } #map-container { display: block !important; }',
});
await page.waitForTimeout(15000);
console.log('lead-in seconds:', ((Date.now() - opened) / 1000 + 0.5).toFixed(1));
await page.evaluate(
  (ms) => {
    const controls = window.bluemap.mapViewer.controlsManager;
    const from = controls.rotation;
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      controls.rotation = from + t * 1.9;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  },
  Number(seconds) * 1000,
);
await page.waitForTimeout(Number(seconds) * 1000 + 300);
const video = page.video();
await context.close();
console.log('video:', await video.path());
await browser.close();
