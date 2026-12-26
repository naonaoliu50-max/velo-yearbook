const R_EARTH = 6371008.8;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

/** 千分位整数 */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function fmtNum(n: number, digits = 1): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 米 → 公里字符串 */
export function fmtKm(m: number, digits = 1): string {
  return fmtNum(m / 1000, digits);
}

/** 秒 → "24h 29m" / "55m 12s" */
export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

export function fmtDurParts(sec: number): { v: string; u: string } {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return { v: `${h}`, u: `H ${String(m).padStart(2, '0')} M` };
  return { v: `${m}`, u: 'MIN' };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function localDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localMonth(ms: number): number {
  return new Date(ms).getMonth() + 1;
}

export function localYear(ms: number): number {
  return new Date(ms).getFullYear();
}

export function fmtDotDate(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}

export function fmtClock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export function weekday(ms: number): string {
  return WEEK[new Date(ms).getDay()];
}

export function rideTitle(ms: number): string {
  const h = new Date(ms).getHours();
  if (h < 5) return '凌晨骑行';
  if (h < 10) return '清晨骑行';
  if (h < 12) return '上午骑行';
  if (h < 14) return '午间骑行';
  if (h < 18) return '午后骑行';
  if (h < 21) return '傍晚骑行';
  return '夜骑';
}

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** hex → rgba() 字符串 */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

/** 把颜色向白色混一点，做高光 / 浅色变体 */
export function lighten(hex: string, k: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex([r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k]);
}

/** 多段色彩插值，stops 为 [位置 0-1, hex] */
export function rampColor(ramp: [number, string][], p: number): string {
  const x = clamp(p, 0, 1);
  for (let i = 0; i < ramp.length - 1; i++) {
    const [p0, c0] = ramp[i];
    const [p1, c1] = ramp[i + 1];
    if (x >= p0 && x <= p1) {
      const k = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return rgbToHex([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
    }
  }
  return ramp[ramp.length - 1][1];
}
