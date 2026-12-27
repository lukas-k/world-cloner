// Which browser the tests drive. BROWSER=chrome (default, the installed Google
// Chrome), firefox or webkit (Playwright's builds: `npx playwright-core install firefox webkit`).
import { chromium, devices, firefox, webkit } from 'playwright-core';

export const browserName = process.env.BROWSER ?? 'chrome';

export function launchBrowser() {
  if (browserName === 'firefox') return firefox.launch();
  if (browserName === 'webkit') return webkit.launch();
  // The map needs WebGL; without a GPU, Chrome draws it in software.
  return chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
}

/**
 * Page settings: a desktop window, or with PHONE=1 a phone (touch, small
 * screen, mobile browser name) as Chrome on Android or Safari on iPhone show it.
 */
export function pageSettings() {
  if (!process.env.PHONE) return { viewport: { width: 1360, height: 860 } };
  const { defaultBrowserType: _engine, ...phone } = devices[browserName === 'webkit' ? 'iPhone 15' : 'Pixel 7'];
  return phone;
}
