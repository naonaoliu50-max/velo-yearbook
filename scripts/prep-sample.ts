import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseFitBuffer } from '../src/lib/parse';
import type { Ride } from '../src/types';

const dir = join(process.cwd(), 'public', 'sample');

async function main() {
  const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.fit')).sort();
  const out: any[] = [];

  for (const f of files) {
  const buf = readFileSync(join(dir, f));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const ride = await parseFitBuffer(ab, f);
  console.log(
    `${f}: pts=${ride.pts.length} samples=${ride.samples.length} dist=${(ride.distM / 1000).toFixed(2)}km ascent=${ride.ascentM} avgHr=${ride.avgHr} kcal=${ride.kcal}`,
  );
  out.push(compact(ride));
}

const target = join(process.cwd(), 'src', 'data', 'sample.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify({ rides: out }));
console.log('written', target, 'all rides:', out.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

function compact(r: Ride) {
  return {
    id: r.id,
    file: r.file,
    startMs: r.startMs,
    movingSec: r.movingSec,
    elapsedSec: r.elapsedSec,
    distM: Math.round(r.distM),
    ascentM: r.ascentM,
    descentM: r.descentM,
    deviceAscentM: r.deviceAscentM,
    avgSpd: +r.avgSpd.toFixed(2),
    maxSpd: +r.maxSpd.toFixed(1),
    avgHr: r.avgHr,
    maxHr: r.maxHr,
    kcal: r.kcal,
    avgTemp: r.avgTemp,
    hrZonesSec: r.hrZonesSec.map((x) => Math.round(x)),
    spdHistSec: r.spdHistSec.map((x) => Math.round(x)),
    title: r.title,
    source: r.source,
    device: r.device,
    p: r.pts.map((p) => [
      +p.lon.toFixed(6),
      +p.lat.toFixed(6),
      +p.t.toFixed(1),
      +p.d.toFixed(1),
      +p.e.toFixed(1),
      +p.v.toFixed(1),
      Math.round(p.h),
      p.seg ?? 0,
    ]),
    s: r.samples.map((s) => [+s.d.toFixed(3), Math.round(s.t), +s.e.toFixed(1), Math.round(s.h), +s.v.toFixed(1)]),
  };
}
