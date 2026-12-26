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

async function open() {
  await page.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
  await page.waitForTimeout(3000);
}

// ---------- GPX 构造 ----------
function gpxDoc(creator, points, ext) {
  let s = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="${creator}" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><trkseg>\n`;
  for (const p of points) {
    s += `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><ele>${p.ele.toFixed(1)}</ele><time>${new Date(p.t).toISOString()}</time>`;
    if (ext) s += `<extensions><gpxtpx:TrackPointExtension>${p.hr ? `<gpxtpx:hr>${p.hr}</gpxtpx:hr>` : ''}${p.spd ? `<gpxtpx:speed>${p.spd}</gpxtpx:speed>` : ''}</gpxtpx:TrackPointExtension></extensions>`;
    s += `</trkpt>\n`;
  }
  s += '</trkseg></trk></gpx>';
  return s;
}

// A：Garmin Connect 导出，有心率/海拔/速度，中间有 15 分钟暂停 + 位置跳变
const A = [];
{
  const base = Date.UTC(2026, 10, 5, 0, 0, 0);
  for (let i = 0; i < 34; i++) {
    A.push({
      lat: 30.25 + i * 0.00008 + Math.sin(i / 4) * 0.0006,
      lon: 120.15 + i * 0.00042,
      t: base + i * 5000,
      ele: 18 + Math.sin(i / 3) * 6 + i * 0.35,
      hr: 132 + Math.round(18 * Math.sin(i / 5)),
      spd: (7.2 + Math.sin(i / 3)).toFixed(2),
    });
  }
  const tEnd = base + 33 * 5000;
  for (let i = 0; i < 30; i++) {
    A.push({
      lat: 30.271 + i * 0.0001,
      lon: 120.164 + Math.cos(i / 5) * 0.0011,
      t: tEnd + 900000 + i * 5000,
      ele: 34 + Math.sin(i / 4) * 5 + i * 0.3,
      hr: 140 + Math.round(15 * Math.sin(i / 6)),
      spd: (7.6 + Math.sin(i / 4)).toFixed(2),
    });
  }
}
// B：黑鸟单车导出，无心率，无扩展，无速度字段
const B = [];
{
  const base = Date.UTC(2026, 10, 8, 1, 0, 0);
  for (let i = 0; i < 26; i++) {
    const ang = (i / 25) * Math.PI * 1.6;
    B.push({
      lat: 30.243 + Math.sin(ang) * 0.0085,
      lon: 120.147 + (1 - Math.cos(ang)) * 0.007,
      t: base + i * 4000,
      ele: 12 + Math.cos(ang * 2) * 8,
    });
  }
}
const dir = shots;
const fa = join(dir, 'garmin-connect-ride.gpx');
const fb = join(dir, '黑鸟单车-2026-11-08.gpx');
writeFileSync(fa, gpxDoc('Garmin Connect', A, true), 'utf8');
writeFileSync(fb, gpxDoc('黑鸟单车', B, false), 'utf8');

await open();
// ---------- 导入两个 GPX ----------
const input = await page.$('input[type=file]');
await input.setInputFiles([fa, fb]);
await page.waitForTimeout(2600);
const toast = await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
const hero = await page.evaluate(() => Array.from(document.querySelectorAll('.hs-value')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
console.log('toast:', toast);
console.log('hero:', JSON.stringify(hero));
await page.waitForTimeout(3500);
const cards = await page.evaluate(() => Array.from(document.querySelectorAll('.ride-card')).map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
console.log('cards:', JSON.stringify(cards, null, 1));
await page.screenshot({ path: join(shots, 'q01-import-gpx-overlay.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });

// ---------- 选中有暂停的 Garmin 轨迹（第二条卡） ----------
const cs = await page.$$('.ride-card');
await cs[1].click();
await page.waitForTimeout(5000);
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(600);
await page.screenshot({ path: join(shots, 'q02-garmin-pause.png'), clip: { x: 0, y: 50, width: 1440, height: 830 } });

// 选中黑鸟（无心率）看详情
const cs2 = await page.$$('.ride-card');
await cs2[0].click();
await page.waitForTimeout(4500);
const detail = await page.evaluate(() => document.querySelector('.rd-stats')?.textContent.replace(/\s+/g, ' ').trim());
const readout = await page.evaluate(() => Array.from(document.querySelectorAll('.ro-item')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
console.log('blackbird detail:', detail);
console.log('blackbird readout:', JSON.stringify(readout));
await page.evaluate(() => document.querySelector('.archive')?.scrollIntoView({ block: 'center' }));
await page.waitForTimeout(900);
await page.screenshot({ path: join(shots, 'q03-blackbird-nohr.png') });

// ---------- 回完整示例，检查方版全量海报（badge 位置修正） ----------
await page.evaluate(() => window.scrollTo(0, 0));
await page.click('.nav-right .btn.ghost');
await page.waitForTimeout(2500);
await page.click('.fmt-row button:nth-child(2)');
await page.waitForTimeout(2500);
await page.waitForTimeout(1500);
const getSrc = () => page.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
const waitNew = async (prev) => {
  const t0 = Date.now();
  while (Date.now() - t0 < 80000) {
    const s = await getSrc();
    if (s && s !== prev) return s;
    await page.waitForTimeout(400);
  }
  return '';
};
let cur = await waitNew('');
// 切回之前可能自动生成的是方版完整（因为切了方版），直接存图检查 badge
const save = async (u, name) => {
  const b64 = await page.evaluate(async (x) => {
    const res = await fetch(x);
    const blob = await res.blob();
    return await new Promise((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1]);
      fr.readAsDataURL(blob);
    });
  }, u);
  writeFileSync(join(shots, name), Buffer.from(b64, 'base64'));
};
console.log('square full ready:', !!cur);
if (cur) await save(cur, 'q04-square-full.png');

// 文字卡 · 方版（确认没有多余的线）
await page.click('.preset:nth-child(5)');
await page.waitForTimeout(600);
cur = await waitNew(cur);
console.log('square text ready:', !!cur);
if (cur) await save(cur, 'q05-square-text.png');

// 仅路线 · 方版
await page.click('.preset:nth-child(2)');
await page.waitForTimeout(600);
cur = await waitNew(cur);
console.log('square route ready:', !!cur);
if (cur) await save(cur, 'q06-square-route.png');

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
