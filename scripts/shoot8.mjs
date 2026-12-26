import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

const getSrc = () => page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
const waitChanged = async (prev, timeout = 90000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const cur = await page.evaluate(() => {
      const img = document.querySelector('.poster-shot img');
      return img ? img.src : '';
    });
    if (cur && cur !== prev) return cur;
    await page.waitForTimeout(400);
  }
  return '';
};
const savePoster = async (src, name) => {
  const b64 = await page.evaluate(async (u) => {
    const res = await fetch(u);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1]);
      fr.readAsDataURL(blob);
    });
  }, src);
  writeFileSync(join(shots, name), Buffer.from(b64, 'base64'));
};

await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await page.waitForTimeout(1200);
let cur = await waitChanged('', 60000);
console.log('1 auto poster:', !!cur);

// ---------- A. 年度同发动画（交互地图） ----------
await page.click('.map-tools .seg button:nth-child(1)'); // 全年叠加
await page.waitForTimeout(2500);
for (const b of await page.$$('.map-tools button')) {
  if ((await b.innerText()).includes('年度同发')) {
    await b.click();
    break;
  }
}
await page.waitForTimeout(6000);
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(400);
await page.screenshot({ path: join(shots, 't10-sync-mid.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });
const hud = await page.evaluate(() => document.querySelector('.anim-hud')?.textContent?.replace(/\s+/g, ' ').trim() ?? '');
console.log('2 sync hud:', hud);
await page.waitForTimeout(8000);
await page.screenshot({ path: join(shots, 't11-sync-late.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });
await page.waitForTimeout(9000);

// ---------- B. 透明底 PNG ----------
await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(400);
// 透明底
await page.click('.seg-row .pill3:nth-child(2)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('3 full clear:', !!cur);
if (cur) await savePoster(cur, 't01-full-clear.png');
// 仅路线 + 透明
await page.click('.preset:nth-child(2)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('4 route clear:', !!cur);
if (cur) await savePoster(cur, 't02-route-clear.png');
// 数据卡 + 透明
await page.click('.preset:nth-child(4)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('5 data clear:', !!cur);
if (cur) await savePoster(cur, 't03-data-clear.png');
// 文字卡 + 透明
await page.click('.preset:nth-child(5)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('6 text clear:', !!cur);
if (cur) await savePoster(cur, 't04-text-clear.png');
// 路线+数据 + 透明
await page.click('.preset:nth-child(3)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('7 mapdata clear:', !!cur);
if (cur) await savePoster(cur, 't05-mapdata-clear.png');

// ---------- C. 照片底 ----------
const photoInput = await page.$('input[type=file][accept="image/*"]');
await photoInput.setInputFiles(join(shots, 'demo-photo.jpg'));
await page.waitForTimeout(700);
cur = await waitChanged(cur);
console.log('8 photo bg (mapdata):', !!cur);
if (cur) await savePoster(cur, 't06-mapdata-photo.png');
// 完整年报 + 照片
await page.click('.preset:nth-child(1)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('9 photo full:', !!cur);
if (cur) await savePoster(cur, 't07-full-photo.png');
// 仅路线 + 照片
await page.click('.preset:nth-child(2)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('10 photo route:', !!cur);
if (cur) await savePoster(cur, 't08-route-photo.png');
// 数据卡 + 照片
await page.click('.preset:nth-child(4)');
await page.waitForTimeout(600);
cur = await waitChanged(cur);
console.log('11 photo data:', !!cur);
if (cur) await savePoster(cur, 't09-data-photo.png');

await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(500);
await page.screenshot({ path: join(shots, 't12-panel-bg.png') });

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
