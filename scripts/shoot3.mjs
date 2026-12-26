import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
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

const waitPosterChanged = async (prev) => {
  const t0 = Date.now();
  while (Date.now() - t0 < 70000) {
    const cur = await page.evaluate(() => {
      const img = document.querySelector('.poster-shot img');
      return img ? img.src : '';
    });
    if (cur && cur !== prev) return cur;
    await page.waitForTimeout(500);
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
await page.waitForTimeout(9000);

// 1) 等自动生成的首张海报 → 重新渲染以拿到修正版
const firstSrc = await waitPosterChanged('');
console.log('auto poster ready', !!firstSrc);
await page.click('.ps-actions .btn.primary');
let storySrc = await waitPosterChanged(firstSrc);
console.log('story regenerated', !!storySrc);
if (storySrc) await savePoster(storySrc, 'poster-story.png');

// 2) 方版
await page.click('.fmt-row button:nth-child(2)');
let sqSrc = await waitPosterChanged(storySrc);
console.log('square regenerated', !!sqSrc);
if (sqSrc) await savePoster(sqSrc, 'poster-square.png');

// 3) 叠加视角海报
await page.click('.map-tools .seg button:nth-child(1)');
let prev = sqSrc;
await page.click('.fmt-row button:nth-child(1)');
prev = await waitPosterChanged(sqSrc);
await page.click('.ps-actions .btn.primary');
let ovSrc = await waitPosterChanged(prev);
console.log('overlay poster', !!ovSrc);
if (ovSrc) await savePoster(ovSrc, 'poster-overlay.png');

// 4) 导入 FIT
await page.evaluate(() => window.scrollTo(0, 0));
const fitPath = join(root, 'public', 'sample', 'GEOID_CC700_2026-12-22_150555_1467830.fit');
await page.setInputFiles('input[type=file]', fitPath);
await page.waitForTimeout(2500);
const toast1 = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
const hero1 = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.hs-value')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
);
console.log('FIT toast:', toast1);
console.log('FIT hero:', JSON.stringify(hero1));
await page.waitForTimeout(3500);
await page.screenshot({ path: join(shots, '31-import-fit.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });

// 5) 导入 GPX（带心率/海拔/速度）
let gpx = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>test loop</name><trkseg>\n';
const baseT = Date.UTC(2026, 11, 20, 1, 0, 0);
for (let i = 0; i < 60; i++) {
  const lat = 36.06 + Math.sin(i / 9) * 0.011;
  const lon = 103.82 + Math.cos(i / 9) * 0.013 - 0.013 + i * 0.00042;
  const t = new Date(baseT + i * 3000).toISOString();
  const ele = 1520 + Math.sin(i / 6) * 40 + i * 1.2;
  const hr = 120 + Math.round(25 * Math.sin(i / 8));
  gpx += `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele.toFixed(1)}</ele><time>${t}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:speed>${(25 + 5 * Math.sin(i / 5)).toFixed(2)}</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>\n`;
}
gpx += '</trkseg></trk></gpx>';
const gpxPath = join(shots, 'test-ride.gpx');
writeFileSync(gpxPath, gpx, 'utf8');
await page.setInputFiles('input[type=file]', gpxPath);
await page.waitForTimeout(2500);
const toast2 = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
const hero2 = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.hs-value')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
);
console.log('GPX toast:', toast2);
console.log('GPX hero:', JSON.stringify(hero2));
const rideCards = await page.evaluate(() => Array.from(document.querySelectorAll('.ride-card')).map((c) => c.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)));
console.log('ride cards:', JSON.stringify(rideCards, null, 1));
await page.waitForTimeout(4000);
await page.screenshot({ path: join(shots, '32-import-gpx.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });

// 6) 恢复示例后整页截图
await page.click('.nav-right .btn.ghost');
await page.waitForTimeout(3000);
await page.screenshot({ path: join(shots, '33-full.png'), fullPage: true });

// 7) 涓流数据检查：海报恢复后再生成一次竖版
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
