import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await page.waitForTimeout(9000);

const clipHero = { x: 0, y: 50, width: 1440, height: 830 };
await page.screenshot({ path: join(shots, '21-single-default.png'), clip: clipHero });

// 叠加
for (const b of await page.$$('.map-tools button')) {
  if ((await b.innerText()).includes('全年叠加')) {
    await b.click();
    break;
  }
}
await page.waitForTimeout(3500);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: join(shots, '24-overlay.png'), clip: clipHero });

// 回到单次（点击 12.22 那条）
const cards = await page.$$('.ride-card');
await cards[0].click();
await page.waitForTimeout(2600);
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(800);
await page.screenshot({ path: join(shots, '25-single-again.png'), clip: clipHero });

// 下载 story 海报：等自动生成完成
await page.waitForSelector('.poster-shot img', { timeout: 40000 });
await page.waitForTimeout(600);
const btnState = await page.$$eval('.ps-actions button', (bs) => bs.map((b) => ({ t: b.textContent, disabled: b.hasAttribute('disabled') })));
console.log('poster buttons', JSON.stringify(btnState));
try {
  await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('.ps-actions .btn.ghost')]);
  const dl = await page.evaluate(() => document.querySelector('.poster-shot img')?.src?.slice(0, 20));
  console.log('img src head', dl);
} catch (e) {
  console.log('download failed', e.message);
}

// 方版
try {
  await page.click('.fmt-row button:nth-child(2)');
  await page.waitForTimeout(12000);
  await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, '26-square-panel.png') });
  // 保存方版预览图：直接从 blob url 取
  const dataUrl = await page.evaluate(async () => {
    const img = document.querySelector('.poster-shot img');
    if (!img) return null;
    const res = await fetch(img.src);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.readAsDataURL(blob);
    });
  });
  if (dataUrl) {
    const base64 = dataUrl.split(',')[1];
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(shots, 'poster-square.png'), Buffer.from(base64, 'base64'));
    console.log('square poster saved');
  }
} catch (e) {
  console.log('square failed', e.message);
}

// 切回竖版并保存真实 PNG
try {
  await page.click('.fmt-row button:nth-child(1)');
  await page.waitForTimeout(12000);
  const dataUrl = await page.evaluate(async () => {
    const img = document.querySelector('.poster-shot img');
    const res = await fetch(img.src);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.readAsDataURL(blob);
    });
  });
  if (dataUrl) {
    const base64 = dataUrl.split(',')[1];
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(shots, 'poster-story.png'), Buffer.from(base64, 'base64'));
    console.log('story poster saved');
  }
} catch (e) {
  console.log('story save failed', e.message);
}

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
