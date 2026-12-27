// One 3D picture of a rendered world from a running BlueMap web server.
//   node scripts/media/shot.mjs <out.png> <map> <x> <y> <z> <distance> <rotation> <angle> [width] [height]
import { chromium } from 'playwright-core';

const [out, map, x, y, z, distance, rotation, angle, width = '1600', height = '900'] = process.argv.slice(2);
const server = process.env.BLUEMAP ?? 'http://localhost:8100';
// The real graphics card: drawing a whole village in software takes minutes per frame.
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: Number(width), height: Number(height) } })).newPage();
await page.goto(`${server}/#${map}:${x}:${y}:${z}:${distance}:${rotation}:${angle}:0:0:perspective`, { waitUntil: 'load' });
await page.waitForTimeout(3000);
// Show full detail further out than the viewer does by default.
await page.evaluate(
  (far) => {
    const viewer = window.bluemap.mapViewer;
    viewer.data.loadedHiresViewDistance = far;
    viewer.data.loadedLowresViewDistance = 4000;
    viewer.updateLoadedMapArea();
  },
  Number(process.env.HIRES ?? 340),
);
await page.waitForTimeout(Number(process.env.WAIT ?? 18000));
// Only the world, without the viewer's buttons.
await page.addStyleTag({
  content: '#app > *:not(#map-container), .control-bar, .side-menu, .zoom-buttons { display: none !important; } #map-container { display: block !important; }',
});
await page.waitForTimeout(500);
await page.screenshot({ path: out, timeout: 180000 });
await browser.close();
