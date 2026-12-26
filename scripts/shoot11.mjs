import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-swiftshader', '--no-proxy-server', '--allow-file-access-from-files'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
const getSrc = () => page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
const waitChanged = async (prev, timeout = 90000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const s = await getSrc(); if (s && s !== prev) return s; await page.waitForTimeout(400); } return ''; };
await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await page.waitForTimeout(1200);
let cur = await waitChanged('', 60000);
console.log('poster ready', !!cur);
await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(400);
await page.click('.dur-row button >> nth=0');
async function dl(idx, name, timeout = 420000) {
  const btns = await page.$$('.anim-btns button'); const t0 = Date.now();
  const [d] = await Promise.all([page.waitForEvent('download', { timeout }), btns[idx].click()]);
  await d.saveAs(join(shots, name));
  console.log(name, ((Date.now() - t0) / 1000).toFixed(1) + 's', '|', await page.evaluate(() => document.querySelector('.toast')?.textContent ?? ''));
}
// 1) 深色底 + 完整年报 WebM（卫星底图路径）
await dl(1, 't24-dark-full.webm');
// 2) 照片底 + 完整年报 GIF（不透明 GIF 路径）
const pi = await page.$('input[type=file][accept="image/*"]');
await pi.setInputFiles(join(shots, 'demo-photo.jpg'));
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('photo poster', !!cur);
await dl(0, 't25-full-photo.gif');
console.log('errors:', errors.length ? errors.join('\n') : 'none');
console.log('suggested names sample done');
await browser.close();
