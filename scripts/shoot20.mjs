import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] });
const errors = [];
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1, acceptDownloads: true });
const p = await ctx.newPage();
p.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const sleep = (ms) => p.waitForTimeout(ms);
const imgSrc = () => p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
async function waitPoster(prev = '', timeout = 90000) {
  await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout });
  const t0 = Date.now(); let s = prev;
  while (Date.now() - t0 < timeout) { s = await imgSrc(); if (s && s !== prev) return s; await sleep(300); }
  return s;
}
async function clickText(sel, text) {
  const ok = await p.evaluate(({ sel, text }) => { const el = [...document.querySelectorAll(sel)].find((x) => (x.textContent || '').includes(text)); if (!el) return false; el.click(); return true; }, { sel, text });
  if (!ok) throw new Error('not found: ' + text);
}
async function download(name) {
  const dlP = p.waitForEvent('download', { timeout: 60000 });
  await p.locator('.ps-actions .btn.ghost').click();
  const dl = await dlP; await dl.saveAs(join(shots, name)); console.log('downloaded', name);
}
await p.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await p.waitForTimeout(2500);
let src = await waitPoster('', 90000);
await p.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await sleep(300);
// 海报侧栏选第 5 个颜色（#FFD23F 琥珀黄）
await p.evaluate(() => document.querySelectorAll('.ps-block .color-dots .lc-dot')[4].click());
src = await waitPoster(src, 90000);
await sleep(400);
console.log('color hint:', await p.evaluate(() => document.querySelector('.ps-block .color-dots')?.parentElement?.querySelector('.preset-hint')?.textContent?.trim().slice(0, 40)));
await download('h10-single-yellow.png');
// 叠加模式下同色
await clickText('.map-tools .seg button', '全年叠加');
src = await waitPoster(src, 90000);
await sleep(400);
await download('h11-overlay-yellow.png');
console.log('errors desktop:', errors.length ? errors.join('\n') : 'none');

// 移动端
const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
const mp = await m.newPage();
const merr = [];
mp.on('console', (msg) => { if (msg.type() === 'error') merr.push(msg.text()); });
mp.on('pageerror', (e) => merr.push('PAGEERROR ' + e.message));
await mp.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await mp.waitForTimeout(6500);
await mp.screenshot({ path: join(shots, 'm01-mobile-top.png') });
console.log('mobile overflow:', await mp.evaluate(() => `${document.documentElement.scrollWidth} / ${window.innerWidth}`), 'city tags:', await mp.evaluate(() => [...document.querySelectorAll('.city-tag')].map((e) => e.textContent)));
await mp.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await mp.waitForTimeout(8000);
await mp.screenshot({ path: join(shots, 'm02-mobile-poster.png') });
await mp.evaluate(() => document.querySelector('.poster-side')?.scrollIntoView({ block: 'start' }));
await mp.waitForTimeout(600);
await mp.screenshot({ path: join(shots, 'm03-mobile-poster-side.png') });
console.log('errors mobile:', merr.length ? merr.join('\n') : 'none');
await b.close();
