import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
const root = process.cwd();
const b = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
});
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
await p.goto('file:///' + join(root, '骑行年报.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await p.waitForFunction(() => !!document.querySelector('.poster-shot img') && !document.querySelector('.poster-loading'), null, { timeout: 120000 });
await p.evaluate(() => window.scrollTo(0, 0));
await p.waitForTimeout(1200);
await p.screenshot({ path: join(root, 'docs/screenshots/hero.png') });
const b64 = await p.evaluate(async () => {
  const img = document.querySelector('.poster-shot img');
  const blob = await fetch(img.src).then((r) => r.blob());
  return await new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1]);
    fr.readAsDataURL(blob);
  });
});
writeFileSync(join(root, 'shots/readme-poster.png'), Buffer.from(b64, 'base64'));
console.log('assets captured');
await b.close();
