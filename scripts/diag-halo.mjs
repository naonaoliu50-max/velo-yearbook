import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const delay = Number(process.env.TILE_DELAY || 700);
const b = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server', '--allow-file-access-from-files'],
});
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
let reqs = 0;
const t0 = Date.now();
await p.route('https://server.arcgisonline.com/**', async (route) => {
  reqs++;
  await new Promise((r) => setTimeout(r, delay));
  await route.continue();
});
p.on('requestfailed', (r) => { if (/arcgisonline/.test(r.url())) errors.push('TILEFAIL ' + r.url()); });
await p.goto('file:///' + join(root, '骑行年报.html').replace(/\\/g, '/'), { waitUntil: 'load' });
const started = Date.now();
await p.waitForFunction(() => !!document.querySelector('.poster-shot img'), null, { timeout: 120000 });
const elapsed = Date.now() - started;
console.log('first poster after', elapsed, 'ms; tile requests', reqs, 'route delay', delay);
await p.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await p.waitForTimeout(400);
const el = p.locator('.poster-shot img');
await el.screenshot({ path: join(shots, `diag-halo-${delay}.png`) });
// sample brightness statistics in poster map region
const stats = await p.evaluate(async () => {
  const img = document.querySelector('.poster-shot img');
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, Math.floor(c.height * 0.55)).data;
  let sum = 0, lit = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 37) {
    const r = d[i], g = d[i + 1], bl = d[i + 2];
    const lum = 0.3 * r + 0.59 * g + 0.11 * bl;
    sum += lum; if (lum > 30) lit++; n++;
  }
  return { w: c.width, h: c.height, avgLum: +(sum / n).toFixed(2), litPct: +(100 * lit / n).toFixed(1), totalReqs: 0 };
});
console.log('poster map region stats', stats);
console.log('total tile requests', reqs);
console.log('errors:', errors.length ? errors.slice(0, 6).join('\n') : 'none');
await b.close();
