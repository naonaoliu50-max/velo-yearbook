import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
});
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 's00-home-nav.png'), clip: { x: 0, y: 0, width: 1440, height: 90 } });

// 打开同步弹窗
await page.click('.sync-nav');
await page.waitForSelector('.ol-card', { timeout: 15000 });
await page.waitForSelector('#ol-account', { timeout: 15000 });
await page.screenshot({ path: join(shots, 's01-login.png') });

// 登录（模拟模式）
await page.fill('#ol-account', '13800001111');
await page.fill('#ol-password', 'demo-password');
await page.click('.ol-submit');
await page.waitForSelector('.ol-years', { timeout: 30000 });
await page.waitForTimeout(300);
const years = await page.evaluate(() => Array.from(document.querySelectorAll('.ol-year')).map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
const preview = await page.evaluate(() => document.querySelector('.ol-preview')?.textContent.replace(/\s+/g, ' ').trim() ?? '');
const userLine = await page.evaluate(() => document.querySelector('.ol-user')?.textContent.replace(/\s+/g, ' ').trim() ?? '');
console.log('user:', userLine);
console.log('years:', JSON.stringify(years));
console.log('preview:', preview.slice(0, 160));
await page.screenshot({ path: join(shots, 's02-years.png') });

// 导入 2026 年
const t0 = Date.now();
await page.click('.ol-actions .btn.primary');
await page.waitForSelector('.toast', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('.ol-card'), { timeout: 15000 });
const toast = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
const hero = await page.evaluate(() => Array.from(document.querySelectorAll('.hs-value')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const cards = await page.evaluate(() => document.querySelectorAll('.ride-card').length);
console.log('import took', ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log('toast:', toast);
console.log('hero:', JSON.stringify(hero));
console.log('ride cards:', cards);
await page.waitForTimeout(1500);
await page.screenshot({ path: join(shots, 's03-imported-overlay.png') });

// 移动端弹窗
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
const mp = await m.newPage();
await mp.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await mp.waitForTimeout(2500);
await mp.screenshot({ path: join(shots, 's05-mobile-nav.png'), clip: { x: 0, y: 0, width: 390, height: 70 } });
await mp.click('.sync-nav');
await mp.waitForSelector('.ol-body', { timeout: 15000 });
await mp.waitForTimeout(500);
await mp.screenshot({ path: join(shots, 's06-mobile-sync.png') });

// file:// 打开时应给出引导
const fpage = await ctx.newPage();
await fpage.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await fpage.waitForTimeout(2000);
await fpage.click('.sync-nav');
await fpage.waitForSelector('.ol-card', { timeout: 15000 });
await fpage.waitForTimeout(400);
const off = await fpage.evaluate(() => ({
  alert: document.querySelector('.ol-alert')?.textContent?.trim(),
  guide: document.querySelector('.ol-guide')?.innerText.replace(/\s+/g, ' ').slice(0, 140),
}));
console.log('file:// guide:', JSON.stringify(off));
await fpage.screenshot({ path: join(shots, 's04-file-offline.png') });

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
