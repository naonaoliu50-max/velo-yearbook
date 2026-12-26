import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required'],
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
    const s = await getSrc();
    if (s && s !== prev) return s;
    await page.waitForTimeout(400);
  }
  return '';
};

await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await page.waitForTimeout(1200);
let cur = await waitChanged('', 60000);
console.log('poster ready:', !!cur);

await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(400);

async function clickByText(sel, text) {
  for (const b of await page.$$(sel)) {
    if ((await b.innerText()).includes(text)) {
      await b.click();
      return true;
    }
  }
  return false;
}
async function downloadByClick(btnIndex, saveName, timeout = 420000) {
  const btns = await page.$$('.anim-btns button');
  const t0 = Date.now();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout }),
    btns[btnIndex].click(),
  ]);
  await dl.saveAs(join(shots, saveName));
  const toast = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
  console.log(`download ${saveName}:`, dl.suggestedFilename(), `${((Date.now() - t0) / 1000).toFixed(1)}s`, '| toast:', toast);
}

// 1) 透明底 + 完整年报 GIF
await page.click('.seg-row .pill3:nth-child(2)'); // 透明底
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('full clear poster:', !!cur);
await page.click('.dur-row button >> nth=0'); // 6 秒
await downloadByClick(0, 't20-full-clear.gif');

// 2) 透明底 + 仅路线 GIF
await page.click('.preset:nth-child(2)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('route clear poster:', !!cur);
await downloadByClick(0, 't21-route-clear.gif');

// 3) 照片底 + 仅路线 WebM
const photoInput = await page.$('input[type=file][accept="image/*"]');
await photoInput.setInputFiles(join(shots, 'demo-photo.jpg'));
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('route photo poster:', !!cur);
await downloadByClick(1, 't22-route-photo.webm');

// 4) 照片底 + 完整年报 WebM
await page.click('.preset:nth-child(1)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('full photo poster:', !!cur);
await downloadByClick(1, 't23-full-photo.webm');

// 5) 透明底时 WebM 按钮应禁用
await page.click('.seg-row .pill3:nth-child(2)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
const dis = await page.evaluate(() => Array.from(document.querySelectorAll('.anim-btns button')).map((b) => ({ t: b.textContent, disabled: b.hasAttribute('disabled') })));
console.log('anim btns with clear bg:', JSON.stringify(dis));

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
