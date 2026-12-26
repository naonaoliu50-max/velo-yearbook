import { chromium } from 'playwright-core';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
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
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const sleep = (ms) => page.waitForTimeout(ms);
const txt = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() ?? '', sel);
const hero = () =>
  page.evaluate(() => Array.from(document.querySelectorAll('.hs-value')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const cards = () => page.evaluate(() => document.querySelectorAll('.ride-card').length);

await page.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await page.waitForSelector('.poster-shot img', { timeout: 60000 });
await sleep(500);

/* 1. 数据管理弹窗 */
await page.click('.sync-nav');
await page.waitForSelector('.dm-card');
await sleep(350);
console.log('sources initial:', await txt('.dm-summary'));
await page.screenshot({ path: join(shots, 'd01-data-list.png') });
await page.click('.dm-card .ol-actions .btn.primary');
await page.waitForSelector('.dm-add-grid');
await sleep(350);
await page.screenshot({ path: join(shots, 'd02-data-add.png') });
console.log(
  'add options:',
  await page.evaluate(() => Array.from(document.querySelectorAll('.dm-add')).map((b) => b.querySelector('b')?.textContent)),
);

/* 2. 增加顽鹿数据 */
await page.locator('.dm-add').nth(0).click();
await page.waitForSelector('#ol-account', { timeout: 20000 });
await page.fill('#ol-account', '13800001111');
await page.fill('#ol-password', 'demo');
await page.click('.ol-submit');
await page.waitForSelector('.ol-years', { timeout: 30000 });
await sleep(350);
await page.screenshot({ path: join(shots, 'd03-sync-onelap.png') });
await page.click('.ol-actions .btn.primary');
await page.waitForFunction(() => !document.querySelector('.ol-card'), { timeout: 120000 });
await sleep(900);
console.log('after onelap toast:', await txt('.toast'));
console.log('hero after onelap:', JSON.stringify(await hero()), 'cards:', await cards());

/* 3. 再增加黑鸟数据 */
await page.click('.sync-nav');
await page.waitForSelector('.dm-card');
await sleep(300);
console.log('sources after onelap:', await page.evaluate(() => Array.from(document.querySelectorAll('.dm-src')).map((e) => e.textContent.replace(/\s+/g, ' ').trim())));
await page.click('.dm-card .ol-actions .btn.primary');
await page.waitForSelector('.dm-add-grid');
await page.locator('.dm-add').nth(1).click();
await page.waitForSelector('#ol-account', { timeout: 20000 });
await page.fill('#ol-account', '13900001111');
await page.fill('#ol-password', 'demo-bb');
await page.click('.ol-submit');
await page.waitForSelector('.ol-years', { timeout: 30000 });
await sleep(350);
await page.screenshot({ path: join(shots, 'd04-sync-blackbird.png') });
await page.click('.ol-actions .btn.primary');
await page.waitForFunction(() => !document.querySelector('.ol-card'), { timeout: 120000 });
await sleep(1000);
console.log('after blackbird toast:', await txt('.toast'));
console.log('hero after both:', JSON.stringify(await hero()), 'cards:', await cards());

/* 4. 来源列表与移除 */
await page.click('.sync-nav');
await page.waitForSelector('.dm-card');
await sleep(350);
console.log('sources both:', await page.evaluate(() => Array.from(document.querySelectorAll('.dm-src')).map((e) => e.textContent.replace(/\s+/g, ' ').trim())));
await page.screenshot({ path: join(shots, 'd05-sources-both.png') });
await page.locator('.dm-src').nth(1).locator('.dm-remove').click();
await page.waitForSelector('.dm-confirm .btn.danger');
await page.screenshot({ path: join(shots, 'd06-source-confirm.png') });
await page.click('.dm-confirm .btn.danger');
await sleep(700);
console.log('sources after remove:', await page.evaluate(() => Array.from(document.querySelectorAll('.dm-src')).map((e) => e.textContent.replace(/\s+/g, ' ').trim())));
console.log('cards after remove src:', await cards(), 'hero:', JSON.stringify(await hero()));
await page.screenshot({ path: join(shots, 'd07-source-removed.png') });
await page.keyboard.press('Escape');
await sleep(350);

/* 5. 单条删除 */
const before = await cards();
const wrap = page.locator('.ride-card-wrap').first();
await wrap.scrollIntoViewIfNeeded();
await wrap.hover();
await wrap.locator('.rc-del').click();
await sleep(600);
console.log('cards after single delete:', before, '->', await cards(), '|', await txt('.toast'));
await page.screenshot({ path: join(shots, 'd08-single-deleted.png') });

/* 6. 海报画面调整 */
await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await sleep(600);
await page.waitForSelector('.poster-shot img', { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 60000 });
await sleep(700);
await page.screenshot({ path: join(shots, 'p20-poster-side.png') });
const srcBefore = await page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
await page.locator('.poster-shot .pz-open').click();
await page.waitForSelector('.pz-wrap');
await page.waitForFunction(
  () => {
    const b = [...document.querySelectorAll('.pz-btn')].find((x) => x.textContent.includes('应用画面'));
    return b && !b.disabled;
  },
  { timeout: 45000 },
);
await sleep(900);
await page.screenshot({ path: join(shots, 'p21-adjust-open.png') });
await page.locator('.pz-btns .pz-btn').nth(1).click();
await sleep(400);
await page.locator('.pz-btns .pz-btn').nth(1).click();
await sleep(500);
const box = await page.locator('.pz-map').boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.42);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.36, box.y + box.height * 0.55, { steps: 10 });
  await page.mouse.up();
}
await sleep(600);
console.log('adjust tip:', await txt('.pz-tip'));
await page.screenshot({ path: join(shots, 'p22-adjust-zoomed.png') });
await page.locator('.pz-btns .pz-btn.primary').click();
await sleep(500);
const t0 = Date.now();
let srcAfter = srcBefore;
while (Date.now() - t0 < 70000) {
  srcAfter = await page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
  if (srcAfter && srcAfter !== srcBefore) break;
  await sleep(500);
}
console.log('poster regenerated:', srcAfter !== srcBefore);
await page.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 60000 });
await sleep(900);
console.log('view hint:', await page.evaluate(() => document.querySelector('.pz-side')?.parentElement?.querySelector('.preset-hint')?.textContent?.trim() ?? ''));
await page.screenshot({ path: join(shots, 'p23-after-adjust.png') });
const dlP = page.waitForEvent('download', { timeout: 30000 });
await page.locator('.ps-actions .btn.ghost').click();
const dl = await dlP;
await dl.saveAs(join(shots, 'p24-adjusted-poster.png'));
console.log('downloaded poster:', dl.suggestedFilename());

/* 7. 移动端数据弹窗 */
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
const mp = await m.newPage();
await mp.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await mp.waitForTimeout(2800);
await mp.click('.sync-nav');
await mp.waitForSelector('.dm-card');
await mp.waitForTimeout(450);
await mp.screenshot({ path: join(shots, 'd09-mobile-data.png') });

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
