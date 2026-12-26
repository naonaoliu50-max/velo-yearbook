import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu-sandbox', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await page.waitForTimeout(9000);
await page.screenshot({ path: join(shots, '01-hero.png'), clip: { x: 0, y: 0, width: 1440, height: 820 } });

// 等待海报自动生成
try {
  await page.waitForSelector('.poster-shot img', { timeout: 40000 });
  console.log('poster auto generated');
} catch {
  console.log('poster NOT auto generated');
}
await page.waitForTimeout(1500);
await page.screenshot({ path: join(shots, '02-full.png'), fullPage: true });

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
