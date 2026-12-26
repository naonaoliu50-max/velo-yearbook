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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

const getSrc = () => page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
const waitChanged = async (prev, timeout = 80000) => {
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
console.log('auto poster ready:', !!cur);
if (cur) await savePoster(cur, 'p01-full-story.png');

// 海报工坊面板截图
await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(600);
await page.screenshot({ path: join(shots, 'p10-panel.png') });

// 逐一点选竖版预设
const presetNames = ['仅路线', '路线 + 数据', '数据卡', '文字卡'];
const outNames = ['p02-route-story.png', 'p03-mapdata-story.png', 'p04-data-story.png', 'p05-text-story.png'];
const presets = await page.$$('.preset');
for (let i = 0; i < presetNames.length; i++) {
  const idx = i + 1; // 0 是完整年报
  await presets[idx].click();
  await page.waitForTimeout(700);
  cur = await waitChanged(cur);
  console.log('preset', presetNames[i], 'ok:', !!cur, '| presetOn:', await page.evaluate(() => document.querySelector('.preset.on')?.textContent));
  if (cur) await savePoster(cur, outNames[i]);
}

// 自定义：在「数据卡」上关掉标题
await page.click('.preset:nth-child(4)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
for (const b of await page.$$('.sw')) {
  if ((await b.innerText()).includes('标题字样')) {
    await b.click();
    break;
  }
}
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('custom no-title ok:', !!cur, '| presetOn:', await page.evaluate(() => document.querySelector('.preset.on')?.textContent ?? 'none'));
if (cur) await savePoster(cur, 'p06-data-notitle.png');

// 回到完整年报，切方版
await page.click('.preset:nth-child(1)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
await page.click('.fmt-row button:nth-child(2)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('square full ok:', !!cur);
if (cur) await savePoster(cur, 'p07-full-square.png');

// 方版 + 仅路线
const presets2 = await page.$$('.preset');
await presets2[1].click();
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('square route ok:', !!cur);
if (cur) await savePoster(cur, 'p08-route-square.png');

// 方版 + 数据卡
await (await page.$$('.preset'))[3].click();
await page.waitForTimeout(500);
cur = await waitChanged(cur);
console.log('square data ok:', !!cur);
if (cur) await savePoster(cur, 'p09-data-square.png');

// 页面文字里是否还残留年份字样
const bodyText = await page.evaluate(() => document.body.innerText);
console.log('year occurrences on page:', (bodyText.match(/20\d\d/g) || []).join(',') || 'none');

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
