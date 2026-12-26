import { chromium } from 'playwright-core';
import { join } from 'node:path';
const root = process.cwd();
const shots = join(root, 'shots');
const b = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
});
const ctx = await b.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1, acceptDownloads: true });
const p = await ctx.newPage();
const errors = [];
p.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE ' + m.text());
});
p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const sleep = (ms) => p.waitForTimeout(ms);
const imgSrc = () => p.evaluate(() => document.querySelector('.poster-shot img')?.src ?? '');
async function waitPoster(prev = '', timeout = 90000) {
  await p.waitForFunction(() => !document.querySelector('.poster-loading'), { timeout });
  const t0 = Date.now();
  let s = prev;
  while (Date.now() - t0 < timeout) {
    s = await imgSrc();
    if (s && s !== prev) return s;
    await sleep(300);
  }
  return s;
}
async function clickText(sel, text) {
  const ok = await p.evaluate(
    ({ sel, text }) => {
      const el = [...document.querySelectorAll(sel)].find((x) => (x.textContent || '').includes(text));
      if (!el) return false;
      el.click();
      return true;
    },
    { sel, text },
  );
  if (!ok) throw new Error('not found: ' + text);
}
async function download(name) {
  const dlP = p.waitForEvent('download', { timeout: 60000 });
  await p.locator('.ps-actions .btn.ghost').click();
  const dl = await dlP;
  await dl.saveAs(join(shots, name));
  console.log('downloaded', name, '|', dl.suggestedFilename());
}

await p.goto('file:///' + join(root, 'dist', 'index.html').replace(/\\/g, '/'), { waitUntil: 'load' });
await p.waitForTimeout(7000);

// 1) 英雄区地图：卫星 + 城市名
await p.locator('.hero-map').scrollIntoViewIfNeeded();
await sleep(500);
await p.screenshot({ path: join(shots, 'n01-hero-map.png'), clip: await p.locator('.hero-map').boundingBox() });
console.log('hero city tags:', await p.evaluate(() => [...document.querySelectorAll('.city-tag')].map((e) => e.textContent)));

// 2) 关卫星
await clickText('.sat-toggle', '卫星底图');
await sleep(900);
await p.screenshot({ path: join(shots, 'n02-sat-off.png'), clip: await p.locator('.hero-map').boundingBox() });
console.log('city tags when sat off:', await p.evaluate(() => document.querySelectorAll('.city-tag').length));
await clickText('.sat-toggle', '卫星底图');
await sleep(1200);

// 3) 换主色 + 单次单色
await p.evaluate(() => document.querySelectorAll('.legend .lc-dot')[2].click());
await sleep(500);
await clickText('.map-tools .seg button', '单次轨迹');
await sleep(1600);
console.log('legend title:', await p.evaluate(() => document.querySelector('.legend-title')?.textContent));
await p.screenshot({ path: join(shots, 'n03-single-orange.png'), clip: await p.locator('.hero-map').boundingBox() });

// 4) 回叠加 + 默认主色
await clickText('.map-tools .seg button', '全年叠加');
await sleep(1400);
await p.evaluate(() => document.querySelectorAll('.legend .lc-dot')[0].click());
await sleep(400);
console.log('overlay legend colors:', await p.evaluate(() => [...document.querySelectorAll('.legend-bar span')].map((e) => getComputedStyle(e).backgroundColor)));
await p.screenshot({ path: join(shots, 'n04-overlay.png'), clip: await p.locator('.hero-map').boundingBox() });

// 5) 海报默认（完整年报，深色底，周边地图 + 城市名）
await p.evaluate(() => document.querySelector('#poster')?.scrollIntoView({ block: 'start' }));
await sleep(400);
let src = await waitPoster('', 90000);
console.log('poster ready:', !!src);
await p.screenshot({ path: join(shots, 'n05-poster-section.png'), clip: await p.locator('#poster').boundingBox() });
await download('h01-poster-default.png');

// 6) 关城市名
await clickText('.sw', '城市名称');
src = await waitPoster(src, 90000);
await sleep(500);
await p.screenshot({ path: join(shots, 'n06-poster-nocity.png'), clip: await p.locator('#poster').boundingBox() });
await download('h02-poster-nocity.png');

// 7) 关闭路线周边地图
await clickText('.sw', '路线周边地图');
src = await waitPoster(src, 90000);
await sleep(500);
console.log('toggles after map off:', await p.evaluate(() => [...document.querySelectorAll('.sw')].map((x) => `${x.textContent.trim()}:${x.classList.contains('on') ? 'on' : 'off'}${x.disabled ? '(dis)' : ''}`)));
await p.screenshot({ path: join(shots, 'n07-poster-nomap.png'), clip: await p.locator('#poster').boundingBox() });
await download('h03-poster-nomap.png');

// 8) 重新开地图（自动带城市名）+ 透明底
await clickText('.sw', '路线周边地图');
src = await waitPoster(src, 90000);
await clickText('.seg-row .pill3', '透明底');
src = await waitPoster(src, 90000);
await sleep(500);
await p.screenshot({ path: join(shots, 'n08-poster-clear.png'), clip: await p.locator('#poster').boundingBox() });
await download('h04-poster-clear.png');

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await b.close();
