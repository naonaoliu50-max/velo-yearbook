import sampleRaw from '../data/sample.json';
import type { Pt, Ride, Sample } from '../types';

/** 把紧凑数组还原成运行时 Ride 对象 */
export function loadSampleRides(): Ride[] {
  const list = (sampleRaw as any).rides as any[];
  return list.map((r) => ({
    ...r,
    origin: 'sample' as const,
    batchKey: 'sample',
    pts: r.p.map(
      (a: number[]): Pt => ({ lon: a[0], lat: a[1], t: a[2], d: a[3], e: a[4], v: a[5], h: a[6], seg: a[7] ?? 0 }),
    ),
    samples: r.s.map((a: number[]): Sample => ({ d: a[0], t: a[1], e: a[2], h: a[3], v: a[4] })),
    p: undefined,
    s: undefined,
  }));
}
