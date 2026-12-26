import FitParserMod from 'fit-file-parser';
import type { Pt, Ride, Sample } from '../types';
import { FIT_MFG, identifyDevice, readFitFileId } from './device';
import { haversine, rideTitle } from './util';

export interface RawPoint {
  timeMs: number;
  lat: number;
  lon: number;
  ele?: number;
  /** km/h */
  spd?: number;
  hr?: number;
  /** 设备累计距离，米 */
  dist?: number;
}

export interface RawMeta {
  startMs?: number;
  movingSec?: number;
  elapsedSec?: number;
  distM?: number;
  ascentM?: number;
  kcal?: number;
  avgSpd?: number;
  maxSpd?: number;
  avgHr?: number;
  maxHr?: number;
  avgTemp?: number;
}

const num = (v: any): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** 经典爬升累计算法：只在"确认"走出阈值后计入，避免气压计抖动虚高 */
function climbGain(ele: number[], thr: number): number {
  if (ele.length < 2) return 0;
  let gain = 0;
  let ref = ele[0];
  for (let i = 1; i < ele.length; i++) {
    const x = ele[i];
    if (x > ref) {
      if (x - ref >= thr) {
        gain += x - ref;
        ref = x;
      }
    } else if (ref - x >= thr) {
      ref = x;
    }
  }
  return gain;
}

function smooth(arr: number[], half: number): number[] {
  const n = arr.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + arr[i];
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n - 1, i + half);
    out[i] = (pre[b + 1] - pre[a]) / (b - a + 1);
  }
  return out;
}

function rdpKeep(pts: Pt[], tol: number): Uint8Array {
  const n = pts.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  if (n > 1) keep[n - 1] = 1;
  const kx = 111320 * Math.cos((pts[0].lat * Math.PI) / 180);
  const ky = 110540;
  const lon0 = pts[0].lon;
  const lat0 = pts[0].lat;
  const X = (i: number) => (pts[i].lon - lon0) * kx;
  const Y = (i: number) => (pts[i].lat - lat0) * ky;
  const stack: [number, number][] = [[0, n - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b <= a + 1) continue;
    const ax = X(a);
    const ay = Y(a);
    const dx = X(b) - ax;
    const dy = Y(b) - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const px = X(i) - ax;
      const py = Y(i) - ay;
      let d2: number;
      if (len2 === 0) {
        d2 = px * px + py * py;
      } else {
        const u = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const qx = px - u * dx;
        const qy = py - u * dy;
        d2 = qx * qx + qy * qy;
      }
      if (d2 > maxD) {
        maxD = d2;
        idx = i;
      }
    }
    if (maxD > tol2 && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return keep;
}

/** Douglas-Peucker 抽稀，同时限制最大点数（地图渲染只保留形状） */
export function simplifyPts(pts: Pt[], tol = 2.5, maxPts = 1600): Pt[] {
  if (pts.length <= 2) return pts.slice();
  const keep = rdpKeep(pts, tol);
  const idx: number[] = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) idx.push(i);
  if (idx.length > maxPts) {
    const picked: number[] = [];
    const step = (idx.length - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) picked.push(idx[Math.round(i * step)]);
    return picked.map((i) => pts[i]);
  }
  return idx.map((i) => pts[i]);
}

/** 距离等分画像：360 个采样，供图表和区间统计使用 */
export function buildSamples(pts: Pt[], totalM: number, bins = 360): Sample[] {
  if (totalM <= 0 || pts.length < 2) return [];
  const w = totalM / bins;
  const n = new Array<number>(bins).fill(0);
  const se = new Array<number>(bins).fill(0);
  const sv = new Array<number>(bins).fill(0);
  const sh = new Array<number>(bins).fill(0);
  const nh = new Array<number>(bins).fill(0);
  const st = new Array<number>(bins).fill(0);
  for (const p of pts) {
    const b = Math.max(0, Math.min(bins - 1, Math.floor(p.d / w)));
    n[b]++;
    se[b] += p.e;
    sv[b] += p.v;
    if (p.h > 0) {
      sh[b] += p.h;
      nh[b]++;
    }
    if (p.t > st[b]) st[b] = p.t;
  }
  const out: Sample[] = [];
  let le = pts[0].e;
  let lv = pts[0].v;
  let lh = pts[0].h || 0;
  let lt = 0;
  for (let b = 0; b < bins; b++) {
    if (n[b] > 0) {
      le = se[b] / n[b];
      lv = sv[b] / n[b];
      if (nh[b] > 0) lh = sh[b] / nh[b];
      if (st[b] > lt) lt = st[b];
    }
    out.push({ d: ((b + 0.5) * w) / 1000, t: lt, e: le, h: lh, v: lv });
  }
  return out;
}

export function buildRide(
  rawIn: RawPoint[],
  meta: RawMeta,
  file: string,
  source: 'FIT' | 'GPX',
  device: string,
): Ride {
  const raw = rawIn
    .filter(
      (p) =>
        Number.isFinite(p.timeMs) &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lon) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lon) <= 180 &&
        !(p.lat === 0 && p.lon === 0),
    )
    .sort((a, b) => a.timeMs - b.timeMs);

  const ded: RawPoint[] = [];
  for (const p of raw) {
    if (ded.length && p.timeMs <= ded[ded.length - 1].timeMs) continue;
    ded.push(p);
  }
  if (ded.length < 2) throw new Error('没有可用的 GPS 轨迹点');

  const startMs = meta.startMs ?? ded[0].timeMs;
  const hasDevDist = ded.filter((p) => p.dist != null).length > ded.length * 0.5;

  const pts: Pt[] = [];
  let geoCum = 0;
  let lastDev = 0;
  let maxT = 0;
  for (let i = 0; i < ded.length; i++) {
    const p = ded[i];
    if (i > 0) geoCum += haversine(ded[i - 1].lat, ded[i - 1].lon, p.lat, p.lon);
    let d: number;
    if (hasDevDist && p.dist != null) {
      d = Math.max(p.dist, lastDev);
      lastDev = d;
    } else {
      d = geoCum;
    }
    const t = Math.max(maxT, (p.timeMs - startMs) / 1000);
    maxT = t;
    pts.push({ lon: p.lon, lat: p.lat, t, d, e: p.ele ?? 0, v: p.spd ?? 0, h: p.hr != null ? Math.round(p.hr) : 0 });
  }

  // 分段：长暂停、丢星或 GPS 跳点后另起一段，避免在地图上连出穿越城市的直线
  pts[0].seg = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dt = b.t - a.t;
    const gap = haversine(a.lat, a.lon, b.lat, b.lon);
    const paused = dt > 45 && gap > 40;
    const jumped = gap > Math.max(450, dt * 35);
    b.seg = (a.seg ?? 0) + (paused || jumped ? 1 : 0);
  }

  // 速度缺失时用距离差分补齐
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].v > 0) continue;
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dt = b.t - a.t;
    if (dt > 0) pts[i].v = Math.max(0, ((b.d - a.d) / dt) * 3.6);
  }

  // 海拔平滑 + 爬升/下降
  const ele = pts.map((p) => p.e);
  const hasEle = ele.some((x) => x !== 0);
  const sm = hasEle ? smooth(ele, 4) : ele;
  const ascentM = hasEle ? climbGain(sm, 3.0) : 0;
  const descentM = hasEle ? climbGain(sm.map((x) => -x), 3.0) : 0;

  // 时间加权平均心率
  let hSum = 0;
  let hW = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dt = Math.min(pts[i + 1].t - pts[i].t, 10);
    if (dt > 0 && pts[i].h > 0) {
      hSum += pts[i].h * dt;
      hW += dt;
    }
  }
  const avgHr = meta.avgHr ?? (hW > 0 ? Math.round(hSum / hW) : 0);
  const maxHr = meta.maxHr ?? pts.reduce((m, p) => Math.max(m, p.h), 0);

  // 移动时间
  let movingSec = meta.movingSec && meta.movingSec > 0 ? meta.movingSec : undefined;
  if (movingSec == null) {
    movingSec = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dt = pts[i + 1].t - pts[i].t;
      if (dt <= 10 && pts[i + 1].v >= 1) movingSec += dt;
    }
  }
  const elapsedSec = meta.elapsedSec && meta.elapsedSec > 0 ? meta.elapsedSec : Math.ceil(pts[pts.length - 1].t);

  const totalGeoCum = geoCum;
  const distM = Math.max(pts[pts.length - 1].d, 0) || totalGeoCum;
  const avgSpd = meta.avgSpd && meta.avgSpd > 0 ? meta.avgSpd : movingSec > 0 ? (distM / movingSec) * 3.6 : 0;
  const maxSpd = meta.maxSpd && meta.maxSpd > 0 ? meta.maxSpd : pts.reduce((m, p) => Math.max(m, p.v), 0);
  // 没有热量数据时按骑车 MET 7.5、体重 75kg 估算（海报上会标注为估算口径）
  const estKcal = Math.round(((7.5 * 3.5 * 75) / 200) * (movingSec / 60));
  const kcal = meta.kcal != null && meta.kcal > 0 ? meta.kcal : estKcal;

  const avgTemp = meta.avgTemp ?? null;

  const mapPts = simplifyPts(pts, 2.2, 1600);
  const samples = buildSamples(pts, distM, 360);

  // 心率区间（固定最大心率 190）与速度分布，都按秒计
  const HRMAX = 190;
  const ZONE_EDGES = [0.6, 0.7, 0.8, 0.9];
  const hrZonesSec = [0, 0, 0, 0, 0];
  const spdHistSec = new Array<number>(11).fill(0);
  for (let i = 0; i < pts.length - 1; i++) {
    const dt = pts[i + 1].t - pts[i].t;
    if (dt <= 0 || dt > 10) continue;
    const h = pts[i].h;
    if (h > 0) {
      const pct = h / HRMAX;
      let zi = ZONE_EDGES.findIndex((e) => pct < e);
      if (zi < 0) zi = 4;
      hrZonesSec[zi] += dt;
    }
    const bi = Math.max(0, Math.min(10, Math.floor(pts[i].v / 5)));
    spdHistSec[bi] += dt;
  }

  const id = `${file.replace(/\.[^.]+$/, '')}-${Math.round(startMs / 1000)}`;

  return {
    id,
    file,
    startMs,
    movingSec: Math.round(movingSec),
    elapsedSec: Math.round(elapsedSec),
    distM,
    ascentM: Math.round(ascentM),
    descentM: Math.round(descentM),
    deviceAscentM: meta.ascentM != null ? Math.round(meta.ascentM) : null,
    avgSpd,
    maxSpd,
    avgHr,
    maxHr,
    kcal,
    avgTemp,
    pts: mapPts,
    samples,
    hrZonesSec,
    spdHistSec,
    title: rideTitle(startMs),
    source,
    device,
  };
}

function resolveCtor(mod: any): any {
  let m = mod;
  for (let i = 0; i < 3 && m && typeof m !== 'function'; i++) {
    m = m.default ?? m.FitParser ?? m;
  }
  return m;
}

export async function parseFitBuffer(buf: ArrayBuffer, fileName: string): Promise<Ride> {
  const FitParser = resolveCtor(FitParserMod);
  if (typeof FitParser !== 'function') throw new Error('FIT 解析器初始化失败');
  const parser = new FitParser({
    force: true,
    speedUnit: 'm/s',
    lengthUnit: 'm',
    temperatureUnit: 'C',
    elapsedRecordField: true,
    mode: 'list',
  });
  const data: any = await new Promise((resolve, reject) => {
    try {
      parser.parse(buf, (err: any, d: any) => (err ? reject(err) : resolve(d)));
    } catch (e) {
      reject(e);
    }
  });

  const recs: any[] = Array.isArray(data.records) ? data.records : [];
  const sessions: any[] = Array.isArray(data.sessions) ? data.sessions : [];
  // 多段 / 多运动文件里挑里程最长的一段作为主记录
  const s: any = sessions.length
    ? sessions.reduce((a, b) => ((Number(b?.total_distance) || 0) > (Number(a?.total_distance) || 0) ? b : a))
    : {};
  const raw: RawPoint[] = [];
  for (const r of recs) {
    const lat = num(r.position_lat);
    const lon = num(r.position_long);
    if (lat == null || lon == null) continue;
    const ts = r.timestamp ? new Date(r.timestamp).getTime() : NaN;
    if (!Number.isFinite(ts)) continue;
    const spdMs = num(r.enhanced_speed) ?? num(r.speed);
    raw.push({
      timeMs: ts,
      lat,
      lon,
      ele: num(r.enhanced_altitude) ?? num(r.altitude),
      spd: spdMs != null ? spdMs * 3.6 : undefined,
      hr: num(r.heart_rate),
      dist: num(r.distance),
    });
  }
  if (raw.length < 2) throw new Error('FIT 里没有可用的 GPS 记录');

  // 设备识别：原始 manufacturer 编号 → 解析库的厂商字符串 → product_name / 文件名
  let rawId: { manufacturer?: number } | null = null;
  try {
    rawId = readFitFileId(buf);
  } catch {
    rawId = null;
  }
  const fileId: any = (Array.isArray(data.file_ids) && data.file_ids[0]) || {};
  const mfgFromRaw = rawId?.manufacturer != null ? FIT_MFG[rawId.manufacturer] : undefined;
  const mfgFromParser = typeof fileId.manufacturer === 'string' ? fileId.manufacturer : undefined;
  const device =
    identifyDevice({
      manufacturer: mfgFromParser ?? mfgFromRaw,
      productName: typeof fileId.product_name === 'string' ? fileId.product_name : '',
      fileName,
    }) || '码表';

  const firstTs = raw[0].timeMs;
  const st = s.start_time ? new Date(s.start_time).getTime() : NaN;
  const posNum = (v: any): number | undefined => {
    const n = num(v);
    return n != null && n > 0 ? n : undefined;
  };
  const avgMs = posNum(s.enhanced_avg_speed) ?? posNum(s.avg_speed);
  const maxMs = posNum(s.enhanced_max_speed) ?? posNum(s.max_speed);
  const meta: RawMeta = {
    startMs: Number.isFinite(st) ? st : firstTs,
    movingSec: posNum(s.total_moving_time) ?? posNum(s.total_timer_time),
    elapsedSec: posNum(s.total_elapsed_time) ?? posNum(s.total_timer_time),
    distM: num(s.total_distance),
    ascentM: num(s.total_ascent),
    kcal: num(s.total_calories),
    avgSpd: avgMs != null ? avgMs * 3.6 : undefined,
    maxSpd: maxMs != null ? maxMs * 3.6 : undefined,
    avgHr: posNum(s.avg_heart_rate),
    maxHr: posNum(s.max_heart_rate),
    avgTemp: num(s.avg_temperature),
  };

  return buildRide(raw, meta, fileName, 'FIT', device);
}

function childText(el: Element, name: string): string | null {
  const all = el.getElementsByTagName('*');
  const target = name.toLowerCase();
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName.toLowerCase() === target) return all[i].textContent;
  }
  return null;
}

function gpxCreator(doc: Document): string {
  const root = doc.documentElement;
  const attr = root?.getAttribute?.('creator');
  if (attr) return attr.trim();
  const metas = Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'metadata');
  for (const m of metas) {
    for (const c of Array.from(m.getElementsByTagName('*'))) {
      if (c.localName === 'creator' && c.textContent?.trim()) return c.textContent.trim();
    }
  }
  return '';
}

export function parseGpxText(text: string, fileName: string): Ride {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('GPX 文件格式有误');
  const nodes = Array.from(doc.getElementsByTagName('trkpt'));
  if (nodes.length < 2) throw new Error('GPX 里没有可用的轨迹点');
  const raw: RawPoint[] = [];
  let synth = 0;
  for (const node of nodes) {
    const lat = parseFloat(node.getAttribute('lat') || '');
    const lon = parseFloat(node.getAttribute('lon') || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const timeTxt = childText(node, 'time');
    let timeMs = timeTxt ? Date.parse(timeTxt) : NaN;
    if (!Number.isFinite(timeMs)) timeMs = synth * 1000;
    synth++;
    const ele = parseFloat(childText(node, 'ele') || '');
    const hrTxt = childText(node, 'hr') ?? childText(node, 'heartrate');
    const hr = parseFloat(hrTxt || '');
    const spdTxt = parseFloat(childText(node, 'speed') || '');
    raw.push({
      timeMs,
      lat,
      lon,
      ele: Number.isFinite(ele) ? ele : undefined,
      hr: Number.isFinite(hr) && hr > 0 ? hr : undefined,
      spd: Number.isFinite(spdTxt) && spdTxt > 0 ? spdTxt * 3.6 : undefined,
    });
  }
  const creator = gpxCreator(doc);
  const device = identifyDevice({ creator, fileName }) || 'GPX';
  return buildRide(raw, {}, fileName, 'GPX', device);
}

export async function parseRideFile(file: File): Promise<Ride> {
  const name = file.name;
  const lower = name.toLowerCase();
  if (lower.endsWith('.fit')) {
    const buf = await file.arrayBuffer();
    return parseFitBuffer(buf, name);
  }
  if (lower.endsWith('.gpx')) {
    const text = await file.text();
    return parseGpxText(text, name);
  }
  if (lower.endsWith('.xml')) {
    const text = await file.text();
    return parseGpxText(text, name);
  }
  throw new Error(`不支持的文件类型：${name}`);
}

/** 把 FIT 里的 UTC 开始时间和本地显示对齐后的 epoch 毫秒（仅用于格式化辅助） */
export function rideStartMs(ride: Ride): number {
  return ride.startMs;
}
