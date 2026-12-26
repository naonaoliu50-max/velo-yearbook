import type { Ride } from '../types';
import { localMonth, localYear } from './util';

export interface ZoneRow {
  z: number;
  name: string;
  desc: string;
  minPct: number;
  maxPct: number;
  sec: number;
  pct: number;
  color: string;
}

export interface HistBucket {
  from: number;
  to: number;
  sec: number;
  pct: number;
}

export interface Totals {
  rides: number;
  distM: number;
  ascentM: number;
  deviceAscentM: number;
  movingSec: number;
  elapsedSec: number;
  kcal: number;
  avgSpd: number;
  avgHr: number;
  maxHr: number;
  maxSpd: number;
  avgDistM: number;
  longest: Ride | null;
  fastest: Ride | null;
  climber: Ride | null;
  months: { m: number; distM: number; rides: number }[];
  activeDays: number;
  spanDays: number;
  year: number;
  hrZones: ZoneRow[];
  speedHist: HistBucket[];
  dateStart: number;
  dateEnd: number;
  weightKg: number;
}

export const ZONE_DEFS: { z: number; name: string; desc: string; min: number; max: number; color: string }[] = [
  { z: 1, name: '恢复', desc: '热身 · 轻松巡航', min: 0.5, max: 0.6, color: '#3D8BFF' },
  { z: 2, name: '有氧', desc: '耐力基础', min: 0.6, max: 0.7, color: '#3ED6E8' },
  { z: 3, name: '节奏', desc: '稳态输出', min: 0.7, max: 0.8, color: '#D6FF3F' },
  { z: 4, name: '阈值', desc: '乳酸阈值', min: 0.8, max: 0.9, color: '#FFB020' },
  { z: 5, name: '无氧', desc: '高强冲刺', min: 0.9, max: 1.1, color: '#FF5A3C' },
];

export const SPEED_BIN = 5;
export const SPEED_BINS = 11; // 0 - 55 km/h, 5 km/h 一档

export function maxHeartRateOf(rides: Ride[]): number {
  let m = 0;
  for (const r of rides) m = Math.max(m, r.maxHr || 0);
  // 没有心率表数据时退回 190 的通用估计
  return m > 100 ? m : 190;
}

export function computeTotals(rides: Ride[]): Totals {
  const empty: Totals = {
    rides: 0,
    distM: 0,
    ascentM: 0,
    deviceAscentM: 0,
    movingSec: 0,
    elapsedSec: 0,
    kcal: 0,
    avgSpd: 0,
    avgHr: 0,
    maxHr: 0,
    maxSpd: 0,
    avgDistM: 0,
    longest: null,
    fastest: null,
    climber: null,
    months: Array.from({ length: 12 }, (_, i) => ({ m: i + 1, distM: 0, rides: 0 })),
    activeDays: 0,
    spanDays: 0,
    year: new Date().getFullYear(),
    hrZones: ZONE_DEFS.map((z) => ({ z: z.z, name: z.name, desc: z.desc, minPct: z.min, maxPct: z.max, sec: 0, pct: 0, color: z.color })),
    speedHist: Array.from({ length: SPEED_BINS }, (_, i) => ({ from: i * SPEED_BIN, to: (i + 1) * SPEED_BIN, sec: 0, pct: 0 })),
    dateStart: 0,
    dateEnd: 0,
    weightKg: 75,
  };
  if (!rides.length) return empty;

  const sorted = [...rides].sort((a, b) => a.startMs - b.startMs);
  const t = { ...empty, rides: rides.length } as Totals;
  t.months = empty.months.map((m) => ({ ...m }));
  t.hrZones = empty.hrZones.map((z) => ({ ...z }));
  t.speedHist = empty.speedHist.map((h) => ({ ...h }));

  let hrW = 0;
  let hrSum = 0;
  let deviceAsc = 0;
  const days = new Set<string>();

  for (const r of sorted) {
    t.distM += r.distM;
    t.ascentM += r.ascentM;
    if (r.deviceAscentM != null) deviceAsc += r.deviceAscentM;
    t.movingSec += r.movingSec;
    t.elapsedSec += r.elapsedSec;
    t.kcal += r.kcal;
    t.maxHr = Math.max(t.maxHr, r.maxHr);
    t.maxSpd = Math.max(t.maxSpd, r.maxSpd);
    // 平均心率按移动时长加权
    if (r.avgHr > 0) {
      hrSum += r.avgHr * r.movingSec;
      hrW += r.movingSec;
    }
    const m = localMonth(r.startMs);
    t.months[m - 1].distM += r.distM;
    t.months[m - 1].rides += 1;
    days.add(`${localYear(r.startMs)}-${m}-${new Date(r.startMs).getDate()}`);

    // 心率区间 & 速度分布：直接累加每条骑行按秒统计好的时长
    for (let i = 0; i < 5; i++) t.hrZones[i].sec += r.hrZonesSec?.[i] ?? 0;
    for (let i = 0; i < t.speedHist.length; i++) t.speedHist[i].sec += r.spdHistSec?.[i] ?? 0;
  }

  t.deviceAscentM = deviceAsc;
  t.avgSpd = t.movingSec > 0 ? (t.distM / t.movingSec) * 3.6 : 0;
  t.avgHr = hrW > 0 ? Math.round(hrSum / hrW) : 0;
  t.avgDistM = t.distM / rides.length;
  t.longest = sorted.reduce((a, b) => (b.distM > a.distM ? b : a));
  t.fastest = sorted.reduce((a, b) => (b.avgSpd > a.avgSpd ? b : a));
  t.climber = sorted.reduce((a, b) => (b.ascentM > a.ascentM ? b : a));
  t.activeDays = days.size;
  t.dateStart = sorted[0].startMs;
  t.dateEnd = sorted[sorted.length - 1].startMs;
  t.spanDays = Math.max(1, Math.round((t.dateEnd - t.dateStart) / 86400000) + 1);
  t.year = localYear(t.dateEnd);

  const zoneTotal = t.hrZones.reduce((s, z) => s + z.sec, 0);
  for (const z of t.hrZones) z.pct = zoneTotal > 0 ? z.sec / zoneTotal : 0;
  const histTotal = t.speedHist.reduce((s, h) => s + h.sec, 0);
  for (const h of t.speedHist) h.pct = histTotal > 0 ? h.sec / histTotal : 0;

  return t;
}

/** 具象换算：把干巴巴的数字翻译成有画面感的对比 */
export function conversions(t: Totals) {
  const everest = 8848.86;
  const earth = 40075;
  const trackLap = 0.4; // 标准操场一圈 400m
  const burger = 550; // 巨无霸约 550 kcal
  const days = t.movingSec / 86400;
  return {
    everest: t.ascentM / everest,
    laps: t.distM / 1000 / trackLap,
    earth: t.distM / 1000 / earth,
    days,
    burgers: t.kcal / burger,
  };
}

export function hrZoneLabel(z: ZoneRow, maxHr: number): string {
  const lo = Math.round(z.minPct * maxHr);
  const hi = Math.round(z.maxPct * maxHr);
  return `${lo}–${hi}`;
}
