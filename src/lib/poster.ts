import maplibregl from 'maplibre-gl';
import type { ColorBy, Ride, ViewMode } from '../types';
import type { Totals } from './stats';
import { bboxOf, buildStyle, initTrackLayers, reloadSatelliteLayer, satelliteTileStats, setTrackData } from './mapLayers';
import { nearbyCityLabels, type CityLabel } from './placeLabels';
import { conversions } from './stats';
import { fmtDotDate, fmtInt, fmtNum } from './util';

/* ======================= 选项定义 ======================= */

export type PosterFormat = 'story' | 'square';
/** dark：深色底（可带卫星图）；clear：透明底；photo：上传照片铺底 */
export type PosterBg = 'dark' | 'clear' | 'photo';

interface Toggles {
  /** 路线周边地图：只在轨迹周围铺一层卫星影像光晕，而不是整张卫星图 */
  map: boolean;
  /** 城市名称：在路线附近的卫星光晕里标注城市 */
  city: boolean;
  /** 「我的骑行年报」标题字样（含顶部英文小标） */
  title: boolean;
  /** 日期区间 · 次数 · 骑行日 */
  sub: boolean;
  /** 视角角标（单次骑行 · 12.22 / N 条轨迹叠加） */
  badge: boolean;
  /** 超大总里程 */
  hero: boolean;
  /** 六项指标（爬升/时长/均速/心率/热量/最长单次） */
  stats: boolean;
  /** 具象换算（珠峰/操场/昼夜/巨无霸） */
  conv: boolean;
  /** 数据来源页脚 */
  footer: boolean;
}

type Body = Toggles;
/** 海报画面的自定义取景：地图中心经纬度 + MapLibre 缩放级别（1080 逻辑宽度口径） */
export interface PosterView {
  lon: number;
  lat: number;
  zoom: number;
}
export interface PosterOptions extends Toggles {
  format: PosterFormat;
  bg: PosterBg;
  /** 为空时自动铺满轨迹；调整过画面后记录在这里，导出 PNG / 动画都沿用 */
  view?: PosterView | null;
}

/** 把自定义取景应用到 MapLibre 地图（先 fitBounds 再覆盖成这里的位置） */
export function applyPosterView(map: maplibregl.Map, view?: PosterView | null) {
  if (!view || !Number.isFinite(view.lon) || !Number.isFinite(view.lat) || !Number.isFinite(view.zoom)) return;
  map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
}

export type PosterToggle = keyof Toggles;
export type PosterPreset = 'full' | 'route' | 'mapdata' | 'data' | 'text' | 'custom';

export const TOGGLE_META: { key: PosterToggle; label: string; hint: string }[] = [
  { key: 'map', label: '路线周边地图', hint: '只在轨迹周围显示卫星影像，不用整张底图' },
  { key: 'city', label: '城市名称', hint: '在路线附近标出城市名（需开启路线周边地图）' },
  { key: 'title', label: '标题字样', hint: '「我的骑行年报」与顶部小标' },
  { key: 'sub', label: '日期与次数', hint: '日期区间 · 次数 · 骑行日' },
  { key: 'hero', label: '总里程大字', hint: '超大号总里程数字' },
  { key: 'stats', label: '六项指标', hint: '爬升 / 时长 / 均速 / 心率 / 热量 / 最长' },
  { key: 'conv', label: '具象换算', hint: '珠峰 · 操场 · 昼夜 · 巨无霸' },
  { key: 'badge', label: '视角角标', hint: '地图右上角「单次骑行 · 日期」' },
  { key: 'footer', label: '来源页脚', hint: '数据来源与影像版权' },
];

export const POSTER_PRESETS: { id: Exclude<PosterPreset, 'custom'>; label: string; hint: string; body: Body }[] = [
  {
    id: 'full',
    label: '完整年报',
    hint: '地图 + 标题 + 数据，什么都有',
    body: { map: true, city: true, title: true, sub: true, badge: true, hero: true, stats: true, conv: true, footer: true },
  },
  {
    id: 'route',
    label: '仅路线',
    hint: '只要一张铺满画面的卫星轨迹图',
    body: { map: true, city: true, title: false, sub: false, badge: false, hero: false, stats: false, conv: false, footer: false },
  },
  {
    id: 'mapdata',
    label: '路线 + 数据',
    hint: '无标题，路线配总里程与六项指标',
    body: { map: true, city: true, title: false, sub: false, badge: false, hero: true, stats: true, conv: false, footer: false },
  },
  {
    id: 'data',
    label: '数据卡',
    hint: '不要地图，数据 + 淡路线线稿底纹',
    body: { map: false, city: false, title: true, sub: true, badge: false, hero: true, stats: true, conv: true, footer: true },
  },
  {
    id: 'text',
    label: '文字卡',
    hint: '只要标题、日期与一句换算',
    body: { map: false, city: false, title: true, sub: true, badge: false, hero: false, stats: false, conv: true, footer: true },
  },
];

export function presetBody(id: Exclude<PosterPreset, 'custom'>): Body {
  return { ...POSTER_PRESETS.find((p) => p.id === id)!.body };
}

export function presetOf(o: PosterOptions): PosterPreset {
  for (const p of POSTER_PRESETS) {
    const b = p.body;
    if (
      b.map === o.map &&
      b.city === o.city &&
      b.title === o.title &&
      b.sub === o.sub &&
      b.badge === o.badge &&
      b.hero === o.hero &&
      b.stats === o.stats &&
      b.conv === o.conv &&
      b.footer === o.footer
    )
      return p.id;
  }
  return 'custom';
}

export function visibleToggleCount(o: PosterOptions): number {
  return TOGGLE_META.filter((t) => o[t.key]).length;
}

export interface PosterScene {
  rides: Ride[];
  totals: Totals;
  mode: ViewMode;
  active: Ride | null;
}

export interface PosterInput extends PosterScene {
  colorBy: ColorBy;
  options: PosterOptions;
  /** 背景为 photo 时铺底的照片（本地 object URL 加载，不上传） */
  photo?: HTMLImageElement | null;
  /** 轨迹主色（路线、光晕、透明底与动画共用） */
  trackColor?: string;
}

/* ======================= 常量与基础绘制 ======================= */

const S = 2;
const BG = '#07090B';
const INK = '#F3F6EF';
const MUT = 'rgba(243,246,239,0.55)';
const DIM = 'rgba(243,246,239,0.38)';
const VOLT = '#D6FF3F';
const PAD = 72;

const F_BEBAS = (px: number) => `400 ${px}px "Bebas Neue", "Arial Narrow", Impact, sans-serif`;
const F_CN = (w: number, px: number) =>
  `${w} ${px}px "PingFang SC", "Microsoft YaHei", "Source Han Sans SC", "Noto Sans SC", sans-serif`;
const F_LAT = (w: number, px: number) => `${w} ${px}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;

let fontsReady = false;
async function ensureFonts() {
  if (fontsReady) return;
  try {
    await Promise.all([
      document.fonts.load('400 100px "Bebas Neue"'),
      document.fonts.load('400 24px "Bebas Neue"'),
      document.fonts.ready,
    ]);
  } catch {
    /* 字体加载失败时退回系统字体 */
  }
  fontsReady = true;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

interface TextOpts {
  font: string;
  fill: string;
  align?: CanvasTextAlign;
  ls?: number;
  alpha?: number;
}

function txt(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, o: TextOpts) {
  ctx.save();
  ctx.font = o.font;
  ctx.fillStyle = o.fill;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'alphabetic';
  if (o.alpha != null) ctx.globalAlpha = o.alpha;
  if (o.ls) (ctx as any).letterSpacing = `${o.ls}px`;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function textW(ctx: CanvasRenderingContext2D, text: string, font: string, ls = 0): number {
  ctx.save();
  ctx.font = font;
  if (ls) (ctx as any).letterSpacing = `${ls}px`;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

/** 大号数字 + 小单位，返回总宽度 */
function statText(
  ctx: CanvasRenderingContext2D,
  value: string,
  unit: string,
  x: number,
  y: number,
  numPx: number,
  unitPx: number,
  numColor = INK,
  unitColor = 'rgba(243,246,239,0.55)',
): number {
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = F_BEBAS(numPx);
  ctx.fillStyle = numColor;
  ctx.fillText(value, x, y);
  const w = ctx.measureText(value).width;
  let uw = 0;
  if (unit) {
    const gap = unitPx * 0.34;
    ctx.font = F_BEBAS(unitPx);
    ctx.fillStyle = unitColor;
    ctx.fillText(unit, x + w + gap, y);
    uw = gap + ctx.measureText(unit).width;
  }
  ctx.restore();
  return w + uw;
}

/** 按可用宽度自动缩字号，返回 { px, width } */
function fitStat(
  ctx: CanvasRenderingContext2D,
  value: string,
  unit: string,
  basePx: number,
  unitPx: number,
  maxW: number,
  minPx: number,
): { px: number; unitPx: number; width: number } {
  let px = basePx;
  let up = unitPx;
  const measure = (p: number, u: number) => {
    const w = textW(ctx, value, F_BEBAS(p));
    const uw = unit ? u * 0.34 + textW(ctx, unit, F_BEBAS(u)) : 0;
    return w + uw;
  };
  let w = measure(px, up);
  while (w > maxW && px > minPx) {
    px -= 6;
    up = Math.max(20, Math.round(up * 0.93));
    w = measure(px, up);
  }
  return { px, unitPx: up, width: w };
}

function grainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const c = document.createElement('canvas');
  c.width = 140;
  c.height = 140;
  const g = c.getContext('2d')!;
  const img = g.createImageData(140, 140);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 100 + Math.random() * 90;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return ctx.createPattern(c, 'repeat');
}

/** 日期区间：不带年份，如 12.03 — 12.22 */
function dateRange(totals: Totals): string {
  if (!totals.rides) return '';
  const a = new Date(totals.dateStart);
  const b = new Date(totals.dateEnd);
  const y1 = a.getFullYear();
  const y2 = b.getFullYear();
  const s1 = fmtDotDate(totals.dateStart);
  const s2 = fmtDotDate(totals.dateEnd);
  return y1 === y2 ? `${s1} — ${s2}` : `${s1} — ${y2}.${s2}`;
}

function subLine(t: Totals): string {
  return `${dateRange(t)} · ${t.rides} 次出发 · ${t.activeDays} 个骑行日`;
}

/** 数据来源：把常见平台整理成“平台 / 码表”的可读名称 */
function sourceLine(rides: Ride[]): string {
  const devs = Array.from(new Set(rides.map((r) => r.device).filter(Boolean)));
  const labels = devs.slice(0, 3).map((d) => (/GEOID|CC\d{3}/i.test(d) ? `顽鹿运动 / ${d}` : d));
  const more = devs.length > 3 ? ` 等 ${devs.length} 个来源` : '';
  if (labels.length) return `数据来源 · ${labels.join(' · ')}${more}`;
  const kinds = Array.from(new Set(rides.map((r) => r.source))).join(' / ');
  return `数据来源 · ${kinds} 轨迹文件`;
}

function viewTagOf(o: PosterOptions, t: Totals, mode: ViewMode, active: Ride | null): string {
  void o;
  return mode === 'single' && active ? `单次骑行 · ${fmtDotDate(active.startMs)}` : `${t.rides} 条轨迹叠加`;
}

function fmtDurShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}H ${String(m).padStart(2, '0')}M`;
  return `${m}M ${String(s % 60).padStart(2, '0')}S`;
}

/* ======================= 布局计划 ======================= */

export interface Plan {
  headerBottom: number;
  panelTop: number;
  fadeStart: number;
  heroTop?: number;
  statsTop?: number;
  convTop?: number;
  footerY: number;
  badgeTop: number;
  mapPadding: { top: number; bottom: number; left: number; right: number };
}

export const STORY_H = 1920;
export const SQUARE_H = 1080;

export function planFor(o: PosterOptions, story: boolean, H: number): Plan {
  return story ? planStory(o, H) : planSquare(o, H);
}

function planStory(o: PosterOptions, H: number): Plan {
  let headerBottom = 0;
  if (o.title) headerBottom = o.sub ? 294 : 232;
  else if (o.sub) headerBottom = 150;
  const badgeTop = o.title ? 104 : 44;

  let y = 0;
  const rel: { hero?: number; stats?: number; conv?: number } = {};
  if (o.hero) {
    rel.hero = y;
    y += 238;
  }
  if (o.stats) {
    rel.stats = y;
    y += 240;
  }
  if (o.conv) {
    rel.conv = y;
    y += 72;
  }
  const flowH = y;
  const footH = o.footer ? 58 : 0;
  const empty = flowH === 0 && !o.footer;

  let panelTop: number;
  let fadeStart: number;
  let flowTop: number;
  if (o.map) {
    panelTop = empty ? H : H - (30 + flowH + footH + 26);
    flowTop = panelTop + 30;
    fadeStart = Math.max(headerBottom + 40, panelTop - 230);
  } else {
    panelTop = H;
    fadeStart = H;
    const regionTop = headerBottom + 24;
    const regionBottom = H - (o.footer ? 96 : 44);
    flowTop = regionTop + Math.max(0, regionBottom - regionTop - flowH) * 0.45;
  }

  return {
    headerBottom,
    panelTop,
    fadeStart,
    heroTop: rel.hero != null ? flowTop + rel.hero : undefined,
    statsTop: rel.stats != null ? flowTop + rel.stats : undefined,
    convTop: rel.conv != null ? flowTop + rel.conv : undefined,
    footerY: H - 44,
    badgeTop,
    mapPadding: {
      top: headerBottom > 0 ? headerBottom + 30 : 64,
      bottom: panelTop < H ? H - panelTop + 36 : 64,
      left: 78,
      right: 78,
    },
  };
}

function planSquare(o: PosterOptions, H: number): Plan {
  let headerBottom = 0;
  if (o.title) headerBottom = o.sub ? 226 : 180;
  else if (o.sub) headerBottom = 142;
  const badgeTop = o.title ? 106 : 42;

  let y = 0;
  const rel: { hero?: number; stats?: number; conv?: number } = {};
  if (o.hero) {
    rel.hero = y;
    y += o.stats ? 186 : 160;
  } else if (o.stats) {
    rel.stats = y;
    y += 188;
  }
  if (o.conv) {
    rel.conv = y;
    y += 70;
  }
  const flowH = y;
  const footH = o.footer ? 50 : 0;
  const empty = flowH === 0 && !o.footer;

  let panelTop: number;
  let fadeStart: number;
  let flowTop: number;
  if (o.map) {
    panelTop = empty ? H : H - (24 + flowH + footH + 22);
    flowTop = panelTop + 24;
    fadeStart = Math.max(headerBottom + 30, panelTop - 150);
  } else {
    panelTop = H;
    fadeStart = H;
    const regionTop = headerBottom + 20;
    const regionBottom = H - (o.footer ? 88 : 40);
    flowTop = regionTop + Math.max(0, regionBottom - regionTop - flowH) * 0.45;
  }

  return {
    headerBottom,
    panelTop,
    fadeStart,
    heroTop: rel.hero != null ? flowTop + rel.hero : undefined,
    statsTop: rel.stats != null ? flowTop + rel.stats : undefined,
    convTop: rel.conv != null ? flowTop + rel.conv : undefined,
    footerY: H - 34,
    badgeTop,
    mapPadding: {
      top: headerBottom > 0 ? headerBottom + 14 : 54,
      bottom: panelTop < H ? H - panelTop + 26 : 54,
      left: 86,
      right: 86,
    },
  };
}

/* ======================= 地图抓取：路线周边卫星光晕 ======================= */

export interface MapHaloCapture {
  /** 只在轨迹周围保留影像的卫星底图（周围透明） */
  halo: HTMLCanvasElement;
  /** 路线附近的城市标注候选（按等级、距离排序） */
  labels: CityLabel[];
}

/** 光晕的宽度与羽化：两条叠画，近处实、远处软 */
const HALO_WIDE = 168;
const HALO_BLUR = 42;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function nextFrames(n = 2) {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
}

/** 等卫星瓦片真的加载完成：已有成功瓦片且没有排队中的瓦片，再多等两帧让 WebGL 画进缓冲 */
async function waitSatelliteTiles(map: maplibregl.Map, timeout: number, minLoaded = 1) {
  const t0 = performance.now();
  let st = satelliteTileStats(map);
  while (performance.now() - t0 < timeout) {
    st = satelliteTileStats(map);
    if (st.pending === 0 && map.areTilesLoaded()) {
      if (st.loaded >= minLoaded) {
        map.triggerRepaint();
        await nextFrames(2);
        return satelliteTileStats(map);
      }
      // 瓦片全部失败：立刻返回，交给调用方决定是否重建源重试
      if (st.errored > 0 && st.total > 0) return st;
    }
    await sleep(100);
  }
  return satelliteTileStats(map);
}

/**
 * 渲染一张卫星底图，并按轨迹位置做柔边遮罩，只留下路线周围的影像。
 * - withTracks=true：地图上同时绘制轨迹与起终点（海报用，轨迹直接进成图）
 * - withTracks=false：只取卫星影像（动画导出用，轨迹由动画帧另行绘制）
 */
export async function captureHaloMap(opts: {
  list: Ride[];
  mode: ViewMode;
  active: Ride | null;
  colorBy: ColorBy;
  trackColor: string;
  W: number;
  H: number;
  padding: { top: number; bottom: number; left: number; right: number };
  view?: PosterView | null;
  withTracks: boolean;
  pixelRatio?: number;
  maxZoom: number;
  /** 不传则按当前缩放自适应 */
  labelMaxDist?: number;
  /** 顶部标题与底部数据区的淡出范围（避免光晕压到文字下面） */
  fade?: { topEnd: number; fadeStart: number; panelTop: number };
}): Promise<MapHaloCapture | null> {
  const { list, mode, active, colorBy, trackColor, W, H, padding, view, withTracks, maxZoom, fade } = opts;
  if (!list.length) return null;
  const pr = opts.pixelRatio ?? 2;
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-9999px;top:0;width:${W}px;height:${H}px;pointer-events:none;`;
  document.body.appendChild(holder);
  const map = new maplibregl.Map({
    container: holder,
    style: buildStyle(false, { alphaBg: true }),
    center: [110, 22],
    zoom: 5,
    pixelRatio: pr,
    attributionControl: false,
    interactive: false,
    fadeDuration: 0,
    preserveDrawingBuffer: true,
    maxZoom: 18,
    minZoom: 3,
  });
  try {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(to);
        resolve();
      };
      // 样式就绪即可定位（不必等第一批瓦片），瓦片是否到位由下面的 waitSatelliteTiles 判断
      const to = setTimeout(finish, 6000);
      map.once('style.load', finish);
      map.once('load', finish);
    });

    // 0) 先把镜头定到最终取景，再等卫星瓦片；轨迹层放到瓦片之后，避免大堆轨迹拖慢瓦片
    const bb = bboxOf(list);
    if (bb) map.fitBounds(bb, { padding, duration: 0, maxZoom });
    applyPosterView(map, view);

    // 0.5) 必须等卫星瓦片真的加载出来再截图：有成功瓦片且没有排队中的瓦片
    let tiles = await waitSatelliteTiles(map, 18000);
    if (tiles.loaded === 0) {
      // 第一轮瓦片全部失败/超时：重建卫星源再给一次机会（弱网或偶发请求失败）
      reloadSatelliteLayer(map);
      map.triggerRepaint();
      await sleep(400);
      tiles = await waitSatelliteTiles(map, 14000);
    }
    if (tiles.loaded === 0) return null; // 一张卫星瓦片都没拿到，交给调用方退回纯轨迹

    if (withTracks) {
      initTrackLayers(map);
      setTrackData(map, list, mode, active, colorBy, trackColor);
      await nextFrames(1);
      const tr0 = performance.now();
      while (performance.now() - tr0 < 15000) {
        if (map.isSourceLoaded('tracks') && map.loaded()) break;
        await sleep(100);
      }
      map.triggerRepaint();
      await nextFrames(2);
    }

    // 1) 拷贝整幅卫星底图（设备像素）
    const src = map.getCanvas();
    const full = document.createElement('canvas');
    full.width = src.width;
    full.height = src.height;
    const fctx = full.getContext('2d')!;
    fctx.drawImage(src, 0, 0);

    // 2) 把轨迹投影到画布逻辑坐标（1080 宽口径），供遮罩与城市标注共用
    const lines: [number, number][][] = [];
    const trackPx: [number, number][] = [];
    for (const r of list) {
      let cur: [number, number][] = [];
      let prevSeg: number | undefined;
      for (const pt of r.pts) {
        const p = map.project([pt.lon, pt.lat]);
        const seg = pt.seg ?? 0;
        if (prevSeg != null && seg !== prevSeg) {
          if (cur.length >= 2) lines.push(cur);
          cur = [];
        }
        cur.push([p.x, p.y]);
        trackPx.push([p.x, p.y]);
        prevSeg = seg;
      }
      if (cur.length >= 2) lines.push(cur);
    }

    // 3) 遮罩：沿轨迹描粗线并模糊，外圈淡、内圈实
    const mask = document.createElement('canvas');
    mask.width = W;
    mask.height = H;
    const mctx = mask.getContext('2d')!;
    mctx.lineJoin = 'round';
    mctx.lineCap = 'round';
    mctx.strokeStyle = '#fff';
    const drawMask = (width: number, blur: number, alpha: number) => {
      mctx.save();
      mctx.filter = `blur(${blur}px)`;
      mctx.lineWidth = width;
      mctx.globalAlpha = alpha;
      for (const line of lines) {
        mctx.beginPath();
        mctx.moveTo(line[0][0], line[0][1]);
        for (let i = 1; i < line.length; i++) mctx.lineTo(line[i][0], line[i][1]);
        mctx.stroke();
      }
      mctx.restore();
    };
    drawMask(HALO_WIDE, HALO_BLUR, 0.55);
    drawMask(HALO_WIDE * 0.56, HALO_BLUR * 0.45, 1);

    fctx.save();
    fctx.globalCompositeOperation = 'destination-in';
    fctx.drawImage(mask, 0, 0, full.width, full.height);
    fctx.restore();

    // 3.5) 顶部标题 / 底部数据区把光晕淡出去（深色底、透明底、照片底都受用）
    if (fade) {
      const k = full.width / W;
      fctx.save();
      fctx.setTransform(k, 0, 0, k, 0, 0);
      fctx.globalCompositeOperation = 'destination-out';
      if (fade.topEnd > 0) {
        const g = fctx.createLinearGradient(0, 0, 0, fade.topEnd);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(0.5, 'rgba(0,0,0,0.82)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        fctx.fillStyle = g;
        fctx.fillRect(0, 0, W, fade.topEnd);
      }
      if (fade.panelTop < H) {
        const start = Math.max(0, Math.min(fade.fadeStart, fade.panelTop - 24));
        const g = fctx.createLinearGradient(0, start, 0, fade.panelTop);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.6, 'rgba(0,0,0,0.72)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        fctx.fillStyle = g;
        fctx.fillRect(0, start, W, fade.panelTop - start);
        fctx.fillStyle = '#000';
        fctx.fillRect(0, fade.panelTop, W, H - fade.panelTop);
      }
      fctx.restore();
    }

    // 4) 城市名：画面内、离轨迹不算太远的（城市优先，区县补位）。
    //    视野越近，允许的名字离路线越远一些，免得放大到城市级别时反而一个名字都没有
    const z = map.getZoom();
    const labelMaxDist = opts.labelMaxDist ?? Math.min(620, Math.max(230, 230 + Math.max(0, z - 7) * 55));
    const labels = nearbyCityLabels(
      (lon, lat) => {
        const p = map.project([lon, lat]);
        return { x: p.x, y: p.y };
      },
      W,
      H,
      trackPx,
      { maxDistPx: labelMaxDist, max: 90 },
    );

    return { halo: full, labels };
  } catch {
    return null;
  } finally {
    map.remove();
    holder.remove();
  }
}

/** 在海报上画城市名：白点 + 名字，自动避让重叠，限制数量 */
export function drawCityLabels(
  ctx: CanvasRenderingContext2D,
  labels: CityLabel[],
  opts: { W: number; H: number; top?: number; bottom?: number; max?: number },
) {
  if (!labels.length) return;
  const { W, H, top = 0, bottom = H, max = 8 } = opts;
  const placed: [number, number, number, number][] = [];
  let count = 0;
  ctx.save();
  ctx.textBaseline = 'middle';
  for (const c of labels) {
    if (count >= max) break;
    if (c.y < top + 22 || c.y > bottom - 22) continue;
    const fs = c.rank === 1 ? 24 : c.rank === 2 ? 20 : 18;
    const weight = c.rank === 1 ? 700 : c.rank === 2 ? 600 : 500;
    ctx.font = F_CN(weight, fs);
    (ctx as any).letterSpacing = c.rank === 1 ? '1.4px' : '0.8px';
    const tw = ctx.measureText(c.name).width;
    const left = c.x + 10;
    const right = left + 10 + tw;
    if (right > W - PAD + 12) continue;
    const rect: [number, number, number, number] = [left - 8, c.y - fs * 0.8, right + 6, c.y + fs * 0.8];
    if (placed.some((q) => !(rect[2] < q[0] || rect[0] > q[2] || rect[3] < q[1] || rect[1] > q[3]))) continue;
    placed.push(rect);
    count++;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 1;
    // 城市点位
    ctx.beginPath();
    ctx.arc(left, c.y, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.stroke();
    // 名称
    ctx.font = F_CN(weight, fs);
    (ctx as any).letterSpacing = c.rank === 1 ? '1.4px' : '0.8px';
    ctx.textAlign = 'left';
    ctx.fillStyle = c.rank === 1 ? 'rgba(255,255,255,0.96)' : c.rank === 2 ? 'rgba(243,246,239,0.88)' : 'rgba(243,246,239,0.76)';
    ctx.fillText(c.name, left + 11, c.y + 1);
    ctx.restore();
  }
  ctx.restore();
}

/* ======================= 纯文字底纹：路线线稿 ======================= */

/** Web 墨卡托：与 MapLibre 相同口径，view 取景下让线稿和卫星图落在同一位置 */
function mercatorProject(view: PosterView, W: number, H: number) {
  const zoom = Math.min(22, Math.max(0, view.zoom));
  const world = 512 * Math.pow(2, zoom);
  const merY = (lat: number) => {
    const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  const cx = ((view.lon + 180) / 360) * world;
  const cy = merY(view.lat) * world;
  return {
    X: (lon: number) => W / 2 + (((lon + 180) / 360) * world - cx),
    Y: (lat: number) => H / 2 + (merY(lat) * world - cy),
  };
}

function drawRouteLineArt(
  ctx: CanvasRenderingContext2D,
  rides: Ride[],
  W: number,
  H: number,
  view?: PosterView | null,
  color = VOLT,
) {
  const pts = rides.flatMap((r) => r.pts);
  if (pts.length < 2) return;
  let X: (lon: number) => number;
  let Y: (lat: number) => number;
  if (view && Number.isFinite(view.lon) && Number.isFinite(view.lat) && Number.isFinite(view.zoom)) {
    const proj = mercatorProject(view, W, H);
    X = proj.X;
    Y = proj.Y;
  } else {
    let w = 180,
      e = -180,
      s = 90,
      n = -90;
    for (const p of pts) {
      if (p.lon < w) w = p.lon;
      if (p.lon > e) e = p.lon;
      if (p.lat < s) s = p.lat;
      if (p.lat > n) n = p.lat;
    }
    const lat0 = (s + n) / 2;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const ky = 110540;
    const spanX = Math.max(1, (e - w) * kx);
    const spanY = Math.max(1, (n - s) * ky);
    // 完整收纳所有轨迹再略放大，多地点叠加时也不会把某段裁到画外
    const pad = 100;
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY) * 1.12;
    const cx = ((w + e) / 2 - w) * kx;
    const cy = ((s + n) / 2 - s) * ky;
    const X0 = (lon: number) => W / 2 + ((lon - w) * kx - cx) * scale;
    const Y0 = (lat: number) => H / 2 - ((lat - s) * ky - cy) * scale;
    X = X0;
    Y = Y0;
  }

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const stroke = (width: number, color: string, alpha: number, blur: number) => {
    ctx.save();
    ctx.filter = `blur(${blur}px)`;
    for (const r of rides) {
      ctx.beginPath();
      let prevSeg: number | undefined;
      let pen = false;
      for (const p of r.pts) {
        const seg = p.seg ?? 0;
        if (!pen || (prevSeg != null && seg !== prevSeg)) {
          ctx.moveTo(X(p.lon), Y(p.lat));
        } else {
          ctx.lineTo(X(p.lon), Y(p.lat));
        }
        pen = true;
        prevSeg = seg;
      }
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.stroke();
    }
    ctx.restore();
  };
  // 外发光 + 细线两层（颜色跟随主色）
  stroke(16, color, 0.1, 6);
  stroke(5, color, 0.14, 1.5);
  stroke(2, color, 0.36, 0);
  ctx.restore();
}

/* ======================= 文字块绘制 ======================= */

function drawHeader(ctx: CanvasRenderingContext2D, o: PosterOptions, story: boolean, t: Totals) {
  if (!o.title && !o.sub) return;
  const right = 1080 - PAD;
  if (o.title) {
    const barY = story ? 78 : 80;
    const ebY = story ? 88 : 90;
    const ebPx = story ? 21 : 19;
    ctx.fillStyle = VOLT;
    rr(ctx, PAD, barY, story ? 34 : 30, 4, 2);
    ctx.fill();
    txt(ctx, 'ANNUAL CYCLING REPORT', PAD + (story ? 48 : 44), ebY, { font: F_LAT(600, ebPx), fill: VOLT, ls: 4.2 });
    txt(ctx, 'VELO / YEARBOOK', right, ebY, { font: F_LAT(600, story ? 18 : 16), fill: DIM, align: 'right', ls: 3.2 });
    txt(ctx, '我的骑行年报', PAD - (story ? 3 : 2), story ? 206 : 162, { font: F_CN(900, story ? 94 : 72), fill: INK, ls: story ? 2 : 1.6 });
    if (o.sub) txt(ctx, subLine(t), PAD, story ? 264 : 204, { font: F_CN(500, story ? 26 : 22), fill: 'rgba(243,246,239,0.74)', ls: 0.6 });
  } else if (o.sub) {
    txt(ctx, subLine(t), PAD, story ? 128 : 114, { font: F_CN(500, story ? 26 : 22), fill: 'rgba(243,246,239,0.8)', ls: 0.6 });
  }
}

function drawBadge(ctx: CanvasRenderingContext2D, text: string, right: number, top: number, fontPx: number) {
  ctx.save();
  ctx.font = F_CN(500, fontPx);
  const tw = ctx.measureText(text).width + fontPx * 1.8;
  const h = fontPx * 2;
  ctx.fillStyle = 'rgba(8,11,14,0.55)';
  rr(ctx, right - tw, top, tw, h, h / 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  txt(ctx, text, right - tw / 2, top + h * 0.68, { font: F_CN(500, fontPx), fill: 'rgba(243,246,239,0.88)', align: 'center' });
}

interface Tok {
  s?: string;
  n?: string;
}

function drawTokens(ctx: CanvasRenderingContext2D, toks: Tok[], x: number, y: number, numPx: number, txtPx: number) {
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const base = 'rgba(243,246,239,0.82)';
  for (const tk of toks) {
    if (tk.n != null) {
      ctx.font = F_BEBAS(numPx);
      ctx.fillStyle = VOLT;
      ctx.fillText(tk.n, x, y);
    } else if (tk.s != null) {
      ctx.font = F_CN(500, txtPx);
      ctx.fillStyle = base;
      ctx.fillText(tk.s, x, y);
    }
    x += ctx.measureText(tk.n != null ? tk.n : (tk.s ?? '')).width;
  }
  ctx.restore();
}

function tokenList(t: Totals, conv: ReturnType<typeof conversions>, compact: boolean): Tok[] {
  if (compact) {
    return [
      { s: '≈ ' },
      { n: conv.everest.toFixed(2) },
      { s: ' 座珠峰  ·  ' },
      { n: fmtInt(conv.laps) },
      { s: ' 圈操场  ·  ' },
      { n: fmtInt(conv.burgers) },
      { s: ' 个巨无霸' },
    ];
  }
  return [
    { s: '≈ ' },
    { n: conv.everest.toFixed(2) },
    { s: ' 座珠峰   ·   ' },
    { n: fmtInt(conv.laps) },
    { s: ' 圈操场   ·   ' },
    { n: conv.days.toFixed(2) },
    { s: ' 个昼夜   ·   ' },
    { n: fmtInt(conv.burgers) },
    { s: ' 个巨无霸' },
  ];
}

function statsCells(t: Totals): { value: string; unit: string; label: string }[] {
  return [
    { value: fmtInt(t.ascentM), unit: 'M', label: '累计爬升 ASCENT' },
    { value: fmtDurShort(t.movingSec), unit: '', label: '移动时长 RIDE TIME' },
    { value: fmtNum(t.avgSpd, 1), unit: 'KM/H', label: '平均速度 AVG SPEED' },
    { value: t.avgHr > 0 ? fmtInt(t.avgHr) : '—', unit: t.avgHr > 0 ? 'BPM' : '', label: '平均心率 AVG HR' },
    { value: fmtInt(t.kcal), unit: 'KCAL', label: '消耗热量 ENERGY' },
    { value: t.longest ? fmtNum(t.longest.distM / 1000, 1) : '—', unit: t.longest ? 'KM' : '', label: '最长单次 LONGEST' },
  ];
}

function hairline(ctx: CanvasRenderingContext2D, y: number) {
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(PAD, y, 1080 - PAD * 2, 1);
}

/* ======================= 竖版 9:16 ======================= */

function drawStoryBody(
  ctx: CanvasRenderingContext2D,
  o: PosterOptions,
  plan: Plan,
  t: Totals,
  conv: ReturnType<typeof conversions>,
  rides: Ride[],
  active: Ride | null,
  mode: ViewMode,
  satellite: boolean,
) {
  const right = 1080 - PAD;
  const cells = statsCells(t);

  if (o.hero && plan.heroTop != null) {
    const top = plan.heroTop;
    txt(ctx, 'TOTAL DISTANCE / 年度总里程', PAD, top + 20, { font: F_LAT(600, 20), fill: MUT, ls: 2.6 });
    const fit = fitStat(ctx, fmtNum(t.distM / 1000, 1), 'KM', 236, 54, 1080 - PAD * 2 + 4, 120);
    const bigW = statText(ctx, fmtNum(t.distM / 1000, 1), 'KM', PAD - 4, top + 216, fit.px, fit.unitPx, INK, VOLT);

    // 右侧小换算：空间不够就不画，避免压到大数字
    if (o.conv) {
      const l1 = `≈ ${fmtInt(conv.laps)} 圈标准操场`;
      const l2 = `≈ ${conv.earth.toFixed(3)} 圈地球`;
      const rw = Math.max(textW(ctx, l1, F_CN(500, 24)), textW(ctx, l2, F_CN(500, 24)));
      if (PAD - 4 + bigW + 36 + rw <= 1080 - PAD) {
        txt(ctx, l1, right, top + 104, { font: F_CN(500, 24), fill: 'rgba(243,246,239,0.7)', align: 'right' });
        txt(ctx, l2, right, top + 146, { font: F_CN(500, 24), fill: 'rgba(243,246,239,0.7)', align: 'right' });
      }
    }
  }

  if (o.stats && plan.statsTop != null) {
    const top = plan.statsTop;
    hairline(ctx, top);
    const cols = [PAD, 388, 704];
    for (let i = 0; i < 6; i++) {
      const cx = cols[i % 3];
      const base = i < 3 ? top + 82 : top + 180;
      const fit = fitStat(ctx, cells[i].value, cells[i].unit, 56, 25, 290, 34);
      statText(ctx, cells[i].value, cells[i].unit, cx, base, fit.px, fit.unitPx, INK, 'rgba(243,246,239,0.5)');
      txt(ctx, cells[i].label, cx, base + 34, { font: F_CN(500, 18), fill: MUT, ls: 0.5 });
    }
  }

  if (o.conv && plan.convTop != null) {
    const top = plan.convTop;
    if (o.hero || o.stats) hairline(ctx, top);
    drawTokens(ctx, tokenList(t, conv, false), PAD, top + 52, 31, 24);
  }

  if (o.footer) {
    txt(ctx, sourceLine(rides), PAD, plan.footerY, { font: F_CN(400, 18), fill: DIM, ls: 0.4 });
    if (!satellite) txt(ctx, 'VELO YEARBOOK', right, plan.footerY, { font: F_LAT(600, 16), fill: DIM, align: 'right', ls: 2.6 });
  }

  if (o.badge && o.map) {
    drawBadge(ctx, viewTagOf(o, t, mode, active), right, plan.badgeTop, 19);
  }
}

/* ======================= 方版 1:1 ======================= */

function drawSquareBody(
  ctx: CanvasRenderingContext2D,
  o: PosterOptions,
  plan: Plan,
  t: Totals,
  conv: ReturnType<typeof conversions>,
  rides: Ride[],
  active: Ride | null,
  mode: ViewMode,
  satellite: boolean,
) {
  const right = 1080 - PAD;
  const cells = statsCells(t);
  const kmTxt = fmtNum(t.distM / 1000, 1);

  if (o.hero && plan.heroTop != null) {
    const top = plan.heroTop;
    txt(ctx, 'TOTAL DISTANCE / 年度总里程', PAD, top + 18, { font: F_LAT(600, 18), fill: MUT, ls: 2.4 });
    const maxW = o.stats ? 500 : 1080 - PAD * 2;
    const fit = fitStat(ctx, kmTxt, 'KM', 168, 40, maxW, 100);
    statText(ctx, kmTxt, 'KM', PAD - 3, top + 152, fit.px, fit.unitPx, INK, VOLT);

    // 右侧 2×2 迷你指标
    if (o.stats) {
      const rx = [596, 808];
      const items = [cells[0], cells[1], cells[2], cells[4]];
      items.forEach((c, i) => {
        const x = rx[i % 2];
        const base = top + (i < 2 ? 72 : 148);
        const f = fitStat(ctx, c.value, c.unit, 44, 20, 196, 28);
        statText(ctx, c.value, c.unit, x, base, f.px, f.unitPx, INK, 'rgba(243,246,239,0.5)');
        txt(ctx, c.label.split(' ')[0], x, base + 27, { font: F_CN(500, 15), fill: MUT, ls: 0.4 });
      });
    }
  } else if (o.stats && plan.statsTop != null) {
    const top = plan.statsTop;
    hairline(ctx, top);
    const cols = [PAD, 388, 704];
    for (let i = 0; i < 6; i++) {
      const cx = cols[i % 3];
      const base = i < 3 ? top + 72 : top + 146;
      const f = fitStat(ctx, cells[i].value, cells[i].unit, 48, 22, 290, 30);
      statText(ctx, cells[i].value, cells[i].unit, cx, base, f.px, f.unitPx, INK, 'rgba(243,246,239,0.5)');
      txt(ctx, cells[i].label.split(' ')[0], cx, base + 27, { font: F_CN(500, 15), fill: MUT, ls: 0.4 });
    }
  }

  if (o.conv && plan.convTop != null) {
    const top = plan.convTop;
    if (o.hero || o.stats) hairline(ctx, top);
    drawTokens(ctx, tokenList(t, conv, true), PAD, top + 46, 27, 21);
  }

  if (o.footer) {
    txt(ctx, sourceLine(rides), PAD, plan.footerY, { font: F_CN(400, 16), fill: DIM });
    if (!satellite) txt(ctx, 'VELO YEARBOOK', right, plan.footerY, { font: F_LAT(600, 14), fill: DIM, align: 'right', ls: 2.2 });
  }

  if (o.badge && o.map) {
    drawBadge(ctx, viewTagOf(o, t, mode, active), right, plan.badgeTop, 17);
  }
}

/* ======================= 可复用的背景与文字层 ======================= */

/** 是否有任何文字/数据块（决定照片底需要多重的压暗、角标是否影响观感） */
export function hasTextBlocks(o: PosterOptions): boolean {
  return o.title || o.sub || o.hero || o.stats || o.conv || o.footer || (o.badge && o.map);
}

/** 深色底：渐变 + 可选路线线稿底纹 + 微光 + 暗角 */
export function paintDarkBackdrop(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  rides: Ride[],
  lineArt: boolean,
  view?: PosterView | null,
  color = VOLT,
) {
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bgGrad.addColorStop(0, '#0C1219');
  bgGrad.addColorStop(0.5, '#07090B');
  bgGrad.addColorStop(1, '#050708');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  if (lineArt) drawRouteLineArt(ctx, rides, W, H, view, color);

  const glow = ctx.createRadialGradient(W * 0.16, H * 0.12, 0, W * 0.16, H * 0.12, W * 1.05);
  glow.addColorStop(0, 'rgba(214,255,63,0.1)');
  glow.addColorStop(0.55, 'rgba(214,255,63,0.02)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const vg = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.3, W / 2, H * 0.46, Math.max(W, H) * 0.8);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

/** 卫星底图上：顶部压暗、底部渐隐进面板、暗角 */
export function paintSatelliteFades(ctx: CanvasRenderingContext2D, plan: Plan, W: number, H: number) {
  if (plan.headerBottom > 0) {
    const topEnd = Math.min(H, plan.headerBottom + 150);
    const topFade = ctx.createLinearGradient(0, 0, 0, topEnd);
    topFade.addColorStop(0, 'rgba(4,6,8,0.86)');
    topFade.addColorStop(0.5, 'rgba(4,6,8,0.42)');
    topFade.addColorStop(1, 'rgba(4,6,8,0)');
    ctx.fillStyle = topFade;
    ctx.fillRect(0, 0, W, topEnd);
  }
  if (plan.panelTop < H) {
    const fadeStart = Math.min(plan.fadeStart, plan.panelTop - 40);
    const g = ctx.createLinearGradient(0, fadeStart, 0, plan.panelTop);
    g.addColorStop(0, 'rgba(7,9,11,0)');
    g.addColorStop(0.55, 'rgba(7,9,11,0.7)');
    g.addColorStop(1, BG);
    ctx.fillStyle = g;
    ctx.fillRect(0, fadeStart, W, plan.panelTop - fadeStart);
    ctx.fillStyle = BG;
    ctx.fillRect(0, plan.panelTop, W, H - plan.panelTop);
  }
  const vh = plan.panelTop;
  const vig = ctx.createRadialGradient(W / 2, vh * 0.46, Math.min(W, vh) * 0.25, W / 2, vh * 0.46, Math.max(W, vh) * 0.78);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, vh);
}

/** 照片以 cover 方式铺满画布（不拉伸变形） */
export function drawPhotoCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement | HTMLCanvasElement, W: number, H: number) {
  const iw = (img as any).naturalWidth || (img as any).width || 0;
  const ih = (img as any).naturalHeight || (img as any).height || 0;
  if (!iw || !ih) return;
  const k = Math.max(W / iw, H / ih);
  const dw = iw * k;
  const dh = ih * k;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/** 照片上的压暗：有文字时更重保证可读，只有路线时轻一点保留照片质感 */
export function paintPhotoScrim(ctx: CanvasRenderingContext2D, plan: Plan, W: number, H: number, strong: boolean) {
  if (strong) {
    ctx.fillStyle = 'rgba(5,7,9,0.24)';
    ctx.fillRect(0, 0, W, H);
    if (plan.headerBottom > 0) {
      const end = Math.min(H, plan.headerBottom + 150);
      const g = ctx.createLinearGradient(0, 0, 0, end);
      g.addColorStop(0, 'rgba(4,6,8,0.78)');
      g.addColorStop(0.55, 'rgba(4,6,8,0.34)');
      g.addColorStop(1, 'rgba(4,6,8,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, end);
    }
    if (plan.panelTop < H) {
      const start = Math.max(0, Math.min(plan.fadeStart, plan.panelTop - 60));
      const g = ctx.createLinearGradient(0, start, 0, H);
      g.addColorStop(0, 'rgba(5,7,9,0)');
      g.addColorStop(0.5, 'rgba(5,7,9,0.56)');
      g.addColorStop(1, 'rgba(5,7,9,0.93)');
      ctx.fillStyle = g;
      ctx.fillRect(0, start, W, H - start);
    } else {
      const g = ctx.createLinearGradient(0, H * 0.72, 0, H);
      g.addColorStop(0, 'rgba(5,7,9,0)');
      g.addColorStop(1, 'rgba(5,7,9,0.72)');
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.72, W, H * 0.28);
    }
    const v = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.3, W / 2, H * 0.46, Math.max(W, H) * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.36)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = 'rgba(5,7,9,0.1)';
    ctx.fillRect(0, 0, W, H);
    const v = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.34, W / 2, H * 0.46, Math.max(W, H) * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }
}

/** 颗粒质感（只用于深色底，透明/照片底不能加） */
export function drawGrain(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const pat = grainPattern(ctx);
  if (!pat) return;
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/**
 * 文字 + 数据层（海报、动画帧共用）。
 * satellite=true 表示画面里使用了 Esri 卫星影像，需要带一行影像版权；
 * shadow=true 用于透明底/照片底，给文字加一层柔和投影保证叠在照片上也读得清。
 */
export function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  o: PosterOptions,
  plan: Plan,
  story: boolean,
  scene: PosterScene,
  opts: { satellite?: boolean; shadow?: boolean | 'hard' } = {},
) {
  const satellite = !!opts.satellite;
  const conv = conversions(scene.totals);
  ctx.save();
  if (opts.shadow === 'hard') {
    // GIF 只有 1-bit 透明，柔和投影会被量化成脏边；改成贴字的硬描边阴影
    ctx.shadowColor = 'rgba(0,0,0,0.95)';
    ctx.shadowBlur = 2.5;
    ctx.shadowOffsetY = 1.5;
  } else if (opts.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 3;
  }
  drawHeader(ctx, o, story, scene.totals);
  if (story) drawStoryBody(ctx, o, plan, scene.totals, conv, scene.rides, scene.active, scene.mode, satellite);
  else drawSquareBody(ctx, o, plan, scene.totals, conv, scene.rides, scene.active, scene.mode, satellite);

  if (satellite && o.map) {
    const H = story ? STORY_H : SQUARE_H;
    if (!o.footer) {
      txt(ctx, 'Imagery © Esri, Maxar', 1080 - 20, H - (story ? 22 : 16), {
        font: F_LAT(500, 11),
        fill: 'rgba(243,246,239,0.34)',
        align: 'right',
        ls: 0.4,
      });
    } else {
      txt(ctx, '影像 © Esri · Maxar', 1080 - PAD, plan.footerY, {
        font: F_CN(400, story ? 15 : 13),
        fill: 'rgba(243,246,239,0.3)',
        align: 'right',
        ls: 0.3,
      });
    }
  }
  ctx.restore();
}

/* ======================= 主入口 ======================= */

export interface PosterResult {
  canvas: HTMLCanvasElement;
  /** 是否成功把卫星影像铺进了海报 */
  satellite: boolean;
  /** 开了「路线周边地图」但卫星瓦片没加载出来（已退回纯轨迹线稿） */
  mapFailed: boolean;
}

export async function renderPoster(input: PosterInput): Promise<PosterResult> {
  await ensureFonts();
  const { rides, totals: t, mode, active, colorBy, options: o, photo } = input;
  const trackColor = input.trackColor || VOLT;
  const story = o.format === 'story';
  const W = 1080;
  const H = story ? STORY_H : SQUARE_H;
  const plan = planFor(o, story, H);

  const darkBg = o.bg === 'dark';
  const transparentBg = o.bg === 'clear';
  const photoBg = o.bg === 'photo' && !!photo;
  const light = transparentBg || photoBg;
  const list = mode === 'single' && active ? [active] : rides;
  const view = o.view ?? null;

  // 路线周边卫星光晕（抓取失败时为 null，退回纯矢量轨迹）
  const cap = o.map
    ? await captureHaloMap({
        list,
        mode,
        active,
        colorBy,
        trackColor,
        W,
        H,
        padding: plan.mapPadding,
        view,
        withTracks: true,
        pixelRatio: 2,
        maxZoom: mode === 'single' ? 15.2 : 12.6,
        fade: {
          topEnd: plan.headerBottom > 0 ? plan.headerBottom + 70 : 60,
          fadeStart: plan.fadeStart,
          panelTop: plan.panelTop,
        },
      })
    : null;
  const halo = cap?.halo ?? null;
  const satellite = !!halo && o.map;

  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);

  // 透明底：完全不铺底色（保持 canvas 的 alpha 通道）
  if (!light) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
  }

  // 背景层
  if (darkBg) {
    // 深色渐变 + 微光 + 暗角；有卫星光晕时它作为垫底
    paintDarkBackdrop(ctx, W, H, [], false);
  }
  if (photoBg && photo) {
    drawPhotoCover(ctx, photo, W, H);
    paintPhotoScrim(ctx, plan, W, H, hasTextBlocks(o));
  }

  // 路线周边地图 / 轨迹
  if (satellite && halo) {
    ctx.drawImage(halo, 0, 0, W, H);
    if (darkBg) paintSatelliteFades(ctx, plan, W, H);
    if (o.city) drawCityLabels(ctx, cap!.labels, { W, H, top: plan.headerBottom, bottom: plan.panelTop, max: 8 });
  } else {
    // 关闭地图 / 抓取失败 / 透明矢量：用路线线稿（带主色）兜底
    drawRouteLineArt(ctx, list, W, H, view, trackColor);
  }

  // 文字与数据层
  drawTextLayer(
    ctx,
    o,
    plan,
    story,
    { rides, totals: t, mode, active },
    { satellite, shadow: light },
  );

  // 颗粒只加在深色底
  if (!light) drawGrain(ctx, W, H);

  return { canvas, satellite, mapFailed: o.map && !satellite };
}
