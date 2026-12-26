import { chromium } from 'playwright-core';
import { join } from 'node:path';
const shots = join(process.cwd(), 'shots');
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-swiftshader', '--no-proxy-server'] });
const p = await b.newPage({ viewport: { width: 1440, height: 1100 } });
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const sleep = (ms) => p.waitForTimeout(ms);
await p.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await p.waitForSelector('.poster-shot img', { timeout: 60000 });
await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 60000 });
await sleep(400);
// 切到透明底
const src0 = await p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
await p.evaluate(() => { const b = [...document.querySelectorAll('.seg-row .pill3')].find((x) => x.textContent.includes('透明底')); b?.click(); });
const t0 = Date.now(); let s1 = src0;
while (Date.now() - t0 < 50000) { s1 = await p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? ''); if (s1 && s1 !== src0) break; await sleep(400); }
await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 50000 });
await sleep(500);
console.log('transparent poster ready:', s1 !== src0);
await p.locator('.poster-shot').scrollIntoViewIfNeeded();
await sleep(300);
await p.locator('.poster-shot .pz-open').click();
await p.waitForSelector('.pz-wrap');
await p.waitForFunction(() => { const btn = [...document.querySelectorAll('.pz-btn')].find((x) => x.textContent.includes('应用画面')); return btn && !btn.disabled; }, { timeout: 30000 });
await sleep(1000);
await p.screenshot({ path: join(shots, 'p29-adjust-clear.png') });
console.log('tip clear:', await p.evaluate(() => document.querySelector('.pz-tip')?.textContent.replace(/\s+/g, ' ').trim() ?? ''));
await p.locator('.pz-btns .pz-btn.primary').click();
await sleep(600);
const t1 = Date.now(); let s2 = s1;
while (Date.now() - t1 < 50000) { s2 = await p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? ''); if (s2 && s2 !== s1) break; await sleep(400); }
await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 50000 });
await sleep(600);
console.log('apply clear regenerated:', s2 !== s1);
// 重置取景
const resetBtn = p.locator('.pz-side .btn').nth(1);
console.log('reset disabled?', await resetBtn.isDisabled());
await resetBtn.click();
const t2 = Date.now(); let s3 = s2;
while (Date.now() - t2 < 50000) { s3 = await p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? ''); if (s3 && s3 !== s2) break; await sleep(400); }
await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout: 50000 });
await sleep(400);
console.log('reset regenerated:', s3 !== s2, 'view-hint:', await p.evaluate(() => document.querySelector('.pz-side')?.parentElement?.querySelector('.preset-hint')?.textContent?.trim()?.slice(0, 24) ?? ''));
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await b.close();
