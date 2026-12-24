// Screenshot a page of the running dev server, with real WebGL.
// node scripts/shot.mjs <url> <out.png> [--w 1440] [--h 900] [--wait 4000] [--full] [--scroll 0] [--click "css"]...
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [url, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.includes(`--${k}`) ? rest[rest.indexOf(`--${k}`) + 1] : d);
const clicks = rest.flatMap((a, i) => (a === '--click' ? [rest[i + 1]] : []));
mkdirSync(dirname(out), { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: +opt('w', 1440), height: +opt('h', 900) } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`[${m.type()}]`, m.text().slice(0, 400)));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  for (const c of clicks) { await page.waitForTimeout(800); await page.click(c, { timeout: 5000 }); }
  if (opt('scroll')) await page.evaluate((y) => window.scrollTo(0, y), +opt('scroll'));
  await page.waitForTimeout(+opt('wait', 4000));
  await page.screenshot({ path: out, fullPage: rest.includes('--full'), timeout: 20000 });
  const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.documentElement.scrollHeight }));
  console.log(out, JSON.stringify(info), info.sw > info.cw ? 'SIDEWAYS OVERFLOW' : 'no sideways overflow');
} finally {
  await browser.close();
}
