import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server', '--allow-file-access-from-files'],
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
console.log('poster ready:', !!cur);

await page.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(400);

// 透明底 + 完整年报：PNG + GIF
await page.click('.seg-row .pill3:nth-child(2)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
await savePoster(cur, 't01-full-clear.png');
console.log('full clear PNG saved');
await page.click('.dur-row button >> nth=0');
const btns = await page.$$('.anim-btns button');
let [dl] = await Promise.all([page.waitForEvent('download', { timeout: 420000 }), btns[0].click()]);
await dl.saveAs(join(shots, 't20-full-clear.gif'));
console.log('gif1:', dl.suggestedFilename(), await page.evaluate(() => document.querySelector('.toast')?.textContent ?? ''));

// 仅路线 + 透明：GIF
await page.click('.preset:nth-child(2)');
await page.waitForTimeout(500);
cur = await waitChanged(cur);
const btns2 = await page.$$('.anim-btns button');
[dl] = await Promise.all([page.waitForEvent('download', { timeout: 420000 }), btns2[0].click()]);
await dl.saveAs(join(shots, 't21-route-clear.gif'));
console.log('gif2:', dl.suggestedFilename(), await page.evaluate(() => document.querySelector('.toast')?.textContent ?? ''));

console.log('errors:', errors.length ? errors.join('\n') : 'none');

// 检查之前录制的 WebM 是否能播放
const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111"><video id="v" src="t23-full-photo.webm" muted playsinline style="width:720px;height:1280px;display:block"></video><script>window.__s='loading';const v=document.getElementById('v');v.addEventListener('loadeddata',()=>{window.__s='loaded '+v.videoWidth+'x'+v.videoHeight+' dur '+v.duration;v.currentTime=3.0;});v.addEventListener('seeked',()=>{window.__s+=' seeked';});v.addEventListener('error',()=>{window.__s='error '+(v.error&&v.error.message);});</script></body>`;
writeFileSync(join(shots, 'webm-check.html'), html, 'utf8');
const p2 = await ctx.newPage();
await p2.goto('file:///' + join(shots, 'webm-check.html').replace(/\\/g, '/'));
await p2.waitForTimeout(3000);
console.log('webm status:', await p2.evaluate(() => window.__s));
await p2.screenshot({ path: join(shots, 'webm-frame.png') });
await browser.close();
