import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-swiftshader', '--no-proxy-server', '--allow-file-access-from-files'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const sleep = (ms) => p.waitForTimeout(ms);
const imgSrc = () => p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
async function waitPoster(prev = '', timeout = 90000) {
  await p.waitForFunction(() => !!document.querySelector('.poster-shot img') && !document.querySelector('.poster-loading'), { timeout });
  const t0 = Date.now(); let s = prev;
  while (Date.now() - t0 < timeout) { s = await imgSrc(); if (s && s !== prev) return s; await sleep(250); }
  return s;
}
async function clickText(sel, text) {
  const ok = await p.evaluate(({ sel, text }) => { const el = [...document.querySelectorAll(sel)].find((x) => (x.textContent || '').includes(text)); if (!el) return false; el.click(); return true; }, { sel, text });
  if (!ok) throw new Error('not found: ' + text);
}
await p.goto('file:///' + join(root, '骑行年报.html').replace(/\\/g, '/'), { waitUntil: 'load' });
let src = await waitPoster('', 120000);
console.log('first done');
await clickText('.map-tools .seg button', '全年叠加');
const t0 = Date.now();
src = await waitPoster(src, 120000);
console.log('overlay poster in', Date.now() - t0, 'ms');
await p.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await sleep(400);
await p.locator('.poster-shot img').screenshot({ path: join(shots, 'diag-overlay.png') });
// main map screenshot for comparison
await p.evaluate(() => window.scrollTo(0, 0));
await sleep(1200);
await p.screenshot({ path: join(shots, 'diag-mainmap.png') });
console.log('errors:', errors.length ? errors.slice(0, 8).join('\n') : 'none');
await b.close();
