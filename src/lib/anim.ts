import type { Pt, Ride } from '../types';

/** 年度同发动画：每条骑行一种颜色（不足时循环） */
export const RIDE_PALETTE = ['#D6FF3F', '#49D6FF', '#FF7A45', '#FF5CB8', '#FFD23F', '#7CFFB2', '#B79BFF', '#FFFFFF'];

export function rideColorAt(index: number): string {
  return RIDE_PALETTE[index % RIDE_PALETTE.length];
}

export function rideColorMap(rides: Ride[], forced?: string | null): Map<string, string> {
  const m = new Map<string, string>();
  rides.forEach((r, i) => m.set(r.id, forced || rideColorAt(i)));
  return m;
}

function lineFeature(coords: number[][], c: string) {
  return { type: 'Feature', properties: { c }, geometry: { type: 'LineString', coordinates: coords } };
}

/** 底图暗线：全部骑行的完整路线，同发动画里作为“还没走到”的参照 */
export function buildAnimBase(rides: Ride[], colors?: Map<string, string>): any {
  const features: any[] = [];
  for (const r of rides) {
    const c = colors?.get(r.id) ?? RIDE_PALETTE[0];
    let cur: number[][] = [];
    let prevSeg: number | undefined;
    let started = false;
    for (const p of r.pts) {
      const seg = p.seg ?? 0;
      if (started && seg !== prevSeg) {
        if (cur.length >= 2) features.push(lineFeature(cur, c));
        cur = [];
      }
      cur.push([p.lon, p.lat]);
      prevSeg = seg;
      started = true;
    }
    if (cur.length >= 2) features.push(lineFeature(cur, c));
  }
  return { type: 'FeatureCollection', features };
}

/**
 * 同发动画的单帧数据：progress ∈ [0,1]，每条路线按自身全程的同一比例推进，
 * 所以所有路线同时出发、同时到达终点；头部为一个发光点。
 */
export function buildAnimFrame(rides: Ride[], progress: number, colors?: Map<string, string>): { live: any; heads: any } {
  const p = Math.max(0, Math.min(1, progress));
  const liveF: any[] = [];
  const headF: any[] = [];
  for (const r of rides) {
    const pts = r.pts;
    const n = pts.length;
    if (n < 2) continue;
    const c = colors?.get(r.id) ?? RIDE_PALETTE[0];
    const idxF = p * (n - 1);
    const full = Math.min(n - 1, Math.floor(idxF));
    const frac = idxF - full;
    const seq: Pt[] = pts.slice(0, full + 1);
    let headLon: number;
    let headLat: number;
    if (full >= n - 1) {
      const last = pts[n - 1];
      headLon = last.lon;
      headLat = last.lat;
    } else {
      const a = pts[full];
      const b = pts[full + 1];
      if ((a.seg ?? 0) === (b.seg ?? 0)) {
        headLon = a.lon + (b.lon - a.lon) * frac;
        headLat = a.lat + (b.lat - a.lat) * frac;
        // 用临时点承载插值头部，保持分段标记与 a 一致
        seq.push({ ...a, lon: headLon, lat: headLat });
      } else {
        // 跨过暂停 / 丢星段：头停在断点，等时间推进到下一段起点再跳过去，不在空中拉线
        headLon = a.lon;
        headLat = a.lat;
      }
    }
    let cur: number[][] = [];
    let prevSeg: number | undefined;
    let started = false;
    for (const pt of seq) {
      const seg = pt.seg ?? 0;
      if (started && seg !== prevSeg) {
        if (cur.length >= 2) liveF.push(lineFeature(cur, c));
        cur = [];
      }
      cur.push([pt.lon, pt.lat]);
      prevSeg = seg;
      started = true;
    }
    if (cur.length >= 2) liveF.push(lineFeature(cur, c));
    headF.push({ type: 'Feature', properties: { c }, geometry: { type: 'Point', coordinates: [headLon, headLat] } });
  }
  return {
    live: { type: 'FeatureCollection', features: liveF },
    heads: { type: 'FeatureCollection', features: headF },
  };
}

/** 同发动画中“已推进里程”的展示值（按各路线等进度加权） */
export function syncedDistanceKm(rides: Ride[], progress: number): number {
  let total = 0;
  for (const r of rides) total += r.distM;
  return (total * Math.max(0, Math.min(1, progress))) / 1000;
}
