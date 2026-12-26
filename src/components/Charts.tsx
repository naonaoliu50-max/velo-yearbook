import { useMemo, useState } from 'react';
import type { Ride } from '../types';
import type { Totals } from '../lib/stats';
import { clamp, fmtDur, fmtNum } from '../lib/util';

/* ---------------- 月度里程 ---------------- */

export function MonthlyChart({ totals }: { totals: Totals }) {
  const max = Math.max(1, ...totals.months.map((m) => m.distM));
  return (
    <div className="monthly">
      <div className="monthly-bars">
        {totals.months.map((m) => {
          const km = m.distM / 1000;
          const h = km > 0 ? Math.max(8, Math.round((m.distM / max) * 150)) : 0;
          return (
            <div className="mcol" key={m.m} title={km > 0 ? `${m.m} 月 · ${m.rides} 次 · ${fmtNum(km, 1)} km` : `${m.m} 月 · 未骑行`}>
              <div className="mval">{km > 0 ? Math.round(km) : ''}</div>
              <div className="mtrack">
                {h > 0 ? <div className="mbar" style={{ height: h }} /> : <div className="mzero" />}
              </div>
              <div className="mlabel">{m.m}</div>
            </div>
          );
        })}
      </div>
      <div className="chart-foot">
        <span>单位：公里</span>
        <span>{totals.rides} 次骑行 · 分布在 {totals.months.filter((m) => m.rides > 0).length} 个月</span>
      </div>
    </div>
  );
}

/* ---------------- 心率区间 ---------------- */

export function ZonesChart({ totals }: { totals: Totals }) {
  const active = totals.hrZones.filter((z) => z.sec > 0);
  return (
    <div className="zones">
      <div className="zstack">
        {totals.hrZones.map((z) =>
          z.pct > 0 ? (
            <div key={z.z} className="zseg" style={{ width: `${Math.max(z.pct * 100, 1.2)}%`, background: z.color }} title={`Z${z.z} ${z.name} ${Math.round(z.pct * 100)}%`} />
          ) : null,
        )}
      </div>
      <div className="zlist">
        {totals.hrZones.map((z) => (
          <div className="zrow" key={z.z}>
            <span className="zdot" style={{ background: z.color }} />
            <span className="zname">
              Z{z.z} {z.name}
            </span>
            <span className="zrange">
              {Math.round(z.minPct * 190)}–{Math.round(z.maxPct * 190)}
            </span>
            <span className="ztime">{z.sec > 0 ? fmtDur(z.sec) : '—'}</span>
            <span className="zpct">{z.sec > 0 ? `${Math.round(z.pct * 100)}%` : ''}</span>
          </div>
        ))}
      </div>
      <div className="chart-foot">
        <span>共 {active.length} 个区间被点亮</span>
        <span>按最大心率 190 bpm 估算</span>
      </div>
    </div>
  );
}

/* ---------------- 速度分布 ---------------- */

const HIST_COLORS = ['#3D7BFF', '#3B8CF6', '#36A6E8', '#31C2D8', '#5ADCC0', '#A8F07A', '#D6FF3F', '#FFD43D', '#FFAE2B', '#FF7E2E', '#FF5A2A'];

export function HistChart({ totals }: { totals: Totals }) {
  const max = Math.max(0.001, ...totals.speedHist.map((h) => h.pct));
  return (
    <div className="hist">
      <div className="hist-bars">
        {totals.speedHist.map((h, i) => (
          <div className="hcol" key={i} title={`${h.from}–${h.to} km/h · ${Math.round(h.pct * 1000) / 10}%`}>
            <div className="hbar-wrap">
              <div className="hbar" style={{ height: `${Math.max(2, (h.pct / max) * 100)}%`, background: HIST_COLORS[i], opacity: h.pct > 0.002 ? 0.95 : 0.22 }} />
            </div>
            <div className="hlabel">{i % 3 === 0 ? h.from : ''}</div>
          </div>
        ))}
      </div>
      <div className="chart-foot">
        <span>单位：km/h（每 5 km/h 一档）</span>
        <span>按骑行时长占比</span>
      </div>
    </div>
  );
}

/* ---------------- 单次画像 ---------------- */

const VW = 760;
const VH = 250;
const ML = 38;
const MR = 14;
const MT = 14;
const MB = 26;

export function ProfileChart({ ride }: { ride: Ride }) {
  const [idx, setIdx] = useState(-1);
  const sm = ride.samples;

  const geo = useMemo(() => {
    const totalKm = Math.max(0.01, ride.distM / 1000);
    const IW = VW - ML - MR;
    const IH = VH - MT - MB;
    const es = sm.map((s) => s.e);
    const hs = sm.map((s) => s.h).filter((h) => h > 0);
    const vs = sm.map((s) => s.v);
    let eLo = Math.min(...es);
    let eHi = Math.max(...es);
    if (eHi - eLo < 10) {
      eHi += 5;
      eLo -= 5;
    }
    const ePad = (eHi - eLo) * 0.12;
    eLo -= ePad;
    eHi += ePad;
    const hLo = (hs.length ? Math.min(...hs) : 100) - 12;
    const hHi = (hs.length ? Math.max(...hs) : 190) + 10;
    const vHi = Math.max(35, Math.max(...vs) * 1.08);
    const x = (d: number) => ML + (d / totalKm) * IW;
    const yE = (v: number) => MT + IH - ((v - eLo) / (eHi - eLo)) * IH;
    const yH = (v: number) => MT + IH - ((v - hLo) / (hHi - hLo)) * IH;
    const yV = (v: number) => MT + IH - (clamp(v, 0, vHi) / vHi) * IH;
    let line = '';
    let area = '';
    sm.forEach((s, i) => {
      const px = x(s.d).toFixed(1);
      const py = yE(s.e).toFixed(1);
      line += `${i === 0 ? 'M' : 'L'}${px},${py}`;
      area += `${i === 0 ? 'M' : 'L'}${px},${py}`;
    });
    if (sm.length) {
      area += `L${x(sm[sm.length - 1].d).toFixed(1)},${(MT + IH).toFixed(1)}L${x(sm[0].d).toFixed(1)},${(MT + IH).toFixed(1)}Z`;
    }
    let spLine = '';
    sm.forEach((s, i) => {
      spLine += `${i === 0 ? 'M' : 'L'}${x(s.d).toFixed(1)},${yV(s.v).toFixed(1)}`;
    });
    // 心率线在缺失点要断开：逐段重建
    let hrPath = '';
    let pen = false;
    sm.forEach((s) => {
      if (s.h > 0) {
        hrPath += `${pen ? 'L' : 'M'}${x(s.d).toFixed(1)},${yH(s.h).toFixed(1)}`;
        pen = true;
      } else pen = false;
    });
    const ticks = [0, 1, 2, 3, 4].map((k) => ({
      v: eLo + ((eHi - eLo) * k) / 4,
      y: yE(eLo + ((eHi - eLo) * k) / 4),
    }));
    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((p) => ({ p, x: x(totalKm * p), label: (totalKm * p).toFixed(totalKm >= 100 ? 0 : 1) }));
    return { totalKm, IW, IH, x, yE, yH, yV, line, area, hrPath, spLine, ticks, xTicks, eLo, eHi };
  }, [ride, sm]);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!sm.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * VW;
    const k = clamp((px - ML) / geo.IW, 0, 1);
    setIdx(Math.round(k * (sm.length - 1)));
  };

  const cur = idx >= 0 ? sm[idx] : null;
  const readout = [
    { k: '距离', v: cur ? `${fmtNum(cur.d, 1)} km` : `${fmtNum(geo.totalKm, 1)} km`, c: '#FFFFFF' },
    { k: '海拔', v: cur ? `${Math.round(cur.e)} m` : `累计爬升 ${ride.ascentM} m`, c: '#D6FF3F' },
    { k: '心率', v: cur ? (cur.h > 0 ? `${Math.round(cur.h)} bpm` : '—') : ride.avgHr > 0 ? `${ride.avgHr} bpm` : '—', c: '#FF6A3D' },
    { k: '速度', v: cur ? `${fmtNum(cur.v, 1)} km/h` : `${fmtNum(ride.avgSpd, 1)} km/h`, c: '#49D6FF' },
  ];

  return (
    <div className="profile">
      <div className="readout">
        {readout.map((r) => (
          <div className="ro-item" key={r.k}>
            <span className="ro-dot" style={{ background: r.c }} />
            <div>
              <div className="ro-label">{r.k}</div>
              <div className="ro-value">{r.v}</div>
            </div>
          </div>
        ))}
        <div className="ro-hint">{cur ? '正在查看该点' : '在图上移动查看任意位置'}</div>
      </div>
      <svg viewBox={`0 0 ${VW} ${VH}`} className="profile-svg" onMouseMove={onMove} onMouseLeave={() => setIdx(-1)}>
        <defs>
          <linearGradient id="eleFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#D6FF3F" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#D6FF3F" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {geo.ticks.map((t, i) => (
          <g key={i}>
            <line x1={ML} x2={VW - MR} y1={t.y} y2={t.y} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
            <text x={ML - 8} y={t.y + 3.5} textAnchor="end" className="axis-text">
              {Math.round(t.v)}
            </text>
          </g>
        ))}
        <path d={geo.area} fill="url(#eleFill)" />
        <path d={geo.line} fill="none" stroke="rgba(214,255,63,0.75)" strokeWidth="1.6" />
        <path d={geo.spLine} fill="none" stroke="rgba(73,214,255,0.55)" strokeWidth="1.2" strokeDasharray="4 3" />
        {geo.hrPath && <path d={geo.hrPath} fill="none" stroke="#FF6A3D" strokeWidth="1.9" />}
        {geo.xTicks.map((t, i) => (
          <text key={i} x={t.x} y={VH - 8} textAnchor={i === 0 ? 'start' : i === geo.xTicks.length - 1 ? 'end' : 'middle'} className="axis-text">
            {t.label}
          </text>
        ))}
        {idx >= 0 && cur && (
          <g pointerEvents="none">
            <line x1={geo.x(cur.d)} x2={geo.x(cur.d)} y1={MT} y2={MT + geo.IH} stroke="rgba(255,255,255,0.5)" strokeWidth="1" strokeDasharray="3 3" />
            <circle cx={geo.x(cur.d)} cy={geo.yE(cur.e)} r="4" fill="#D6FF3F" stroke="#0A0D10" strokeWidth="2" />
            {cur.h > 0 && <circle cx={geo.x(cur.d)} cy={geo.yH(cur.h)} r="4" fill="#FF6A3D" stroke="#0A0D10" strokeWidth="2" />}
          </g>
        )}
      </svg>
    </div>
  );
}
