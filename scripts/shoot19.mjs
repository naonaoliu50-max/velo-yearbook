import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1, acceptDownloads: true });
const p = await ctx.newPage();
const errors = [];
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
async function download(name, btn = '.ps-actions .btn.ghost') {
  const dlP = p.waitForEvent('download', { timeout: 60000 });
  await p.locator(btn).click();
  const dl = await dlP; await dl.saveAs(join(shots, name)); console.log('downloaded', name);
}
await p.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await p.waitForTimeout(2500);
let src = await waitPoster('', 90000);
await p.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await sleep(300);

await clickText('.map-tools .seg button', '全年叠加');
src = await waitPoster(src, 90000);
await download('h07-overlay-dark.png');

await clickText('.seg-row .pill3', '透明底');
src = await waitPoster(src, 90000);
await download('h08-overlay-clear.png');

// 仅路线 + 深色底 + 6 秒 GIF
await clickText('.seg-row .pill3', '深色底');
src = await waitPoster(src, 90000);
await clickText('.preset-row .preset', '仅路线');
src = await waitPoster(src, 90000);
await p.locator('.dur-row button').nth(2).click(); // 6 秒（第一个 dur-row 的三个按钮）
const dlP = p.waitForEvent('download', { timeout: 480000 });
await p.locator('.anim-btns button').nth(0).click();
const dl = await dlP;
await dl.saveAs(join(shots, 'h09-route-halo.gif'));
console.log('gif downloaded', dl.suggestedFilename());
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await b.close();
