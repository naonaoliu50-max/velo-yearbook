import type { Ride, RideOrigin } from '../types';
import * as onelap from './onelap';
import * as blackbird from './blackbird';

export type ProviderId = 'onelap' | 'blackbird';

export interface SyncUser {
  name: string;
  account: string;
}

export interface SyncRow {
  id: string;
  name: string;
  startMs: number | null;
  distKm: number | null;
  durSec: number | null;
}

export interface SyncStatus {
  loggedIn: boolean;
  user: SyncUser | null;
  mock: boolean;
}

export interface ImportProgress {
  done: number;
  total: number;
  name: string;
  failed: number;
}

export interface ProviderDef {
  id: ProviderId;
  /** 平台名（页面文案用） */
  appName: string;
  eyebrow: string;
  accountLabel: string;
  accountPlaceholder: string;
  passwordPlaceholder: string;
  /** 登录说明（账号体系 / 限制） */
  loginHint: string;
  status: () => Promise<SyncStatus>;
  login: (account: string, password: string) => Promise<{ user: SyncUser | null; mock: boolean }>;
  logout: () => Promise<unknown>;
  list: (from: string, to: string) => Promise<{ rows: SyncRow[]; truncated: boolean; imported: number }>;
  importRows: (rows: SyncRow[], onProgress: (p: ImportProgress) => void) => Promise<{ rides: Ride[]; errors: string[] }>;
}

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  onelap: {
    id: 'onelap',
    appName: '顽鹿运动',
    eyebrow: 'ONELAP SYNC · 本机直连',
    accountLabel: '顽鹿账号',
    accountPlaceholder: '手机号 / 账号',
    passwordPlaceholder: '顽鹿运动 App 登录密码',
    loginHint:
      '仅支持「账号 + 密码」登录（平时用验证码登录的账号，需要先在顽鹿里设置过密码）。若提示风控或频繁，请隔一会儿再试，不要连续点。',
    status: onelap.onelapStatus,
    login: onelap.onelapLogin,
    logout: onelap.onelapLogout,
    list: onelap.onelapList,
    importRows: onelap.importOnelapRows,
  },
  blackbird: {
    id: 'blackbird',
    appName: '黑鸟单车',
    eyebrow: 'BLACKBIRD SYNC · 本机直连',
    accountLabel: '黑鸟账号',
    accountPlaceholder: '手机号 / 邮箱',
    passwordPlaceholder: '黑鸟登录密码',
    loginHint:
      '使用黑鸟单车官网同款账号密码登录；如果你平时只用微信 / QQ 授权登录黑鸟，需要先在黑鸟官网设置登录密码。轨迹会自动从 GCJ-02 纠偏到卫星底图坐标系。',
    status: blackbird.bbStatus,
    login: blackbird.bbLogin,
    logout: blackbird.bbLogout,
    list: blackbird.bbList,
    importRows: blackbird.bbImportRows,
  },
};

export const PROVIDER_IDS: ProviderId[] = ['onelap', 'blackbird'];

export const ORIGIN_META: Record<RideOrigin, { label: string; color: string }> = {
  sample: { label: '示例数据', color: '#8c979f' },
  file: { label: '本地文件', color: '#49d6ff' },
  onelap: { label: '顽鹿运动', color: '#d6ff3f' },
  blackbird: { label: '黑鸟单车', color: '#ff6a3d' },
};

/** 数据来源分组（按 batchKey 聚合，用于数据管理弹窗） */
export interface SourceInfo {
  key: string;
  label: string;
  origin: RideOrigin;
  count: number;
  km: number;
  years: number[];
}

export function batchKeyOf(ride: Ride): string {
  if (ride.batchKey) return ride.batchKey;
  if (ride.origin) return ride.origin === 'file' ? 'file' : ride.origin;
  return 'file';
}

export function sourceLabel(key: string, origin: RideOrigin, years: number[]): string {
  if (origin === 'sample') return '示例数据';
  if (origin === 'file') {
    const ys = years.length ? ` (${years.length > 1 ? `${Math.min(...years)}–${Math.max(...years)}` : years[0]})` : '';
    return `本地文件${ys}`;
  }
  const m = key.match(/^[a-z]+:(\d{4})$/);
  if (m) return `${ORIGIN_META[origin].label} · ${m[1]} 年`;
  if (years.length) return `${ORIGIN_META[origin].label} · ${Math.min(...years)}–${Math.max(...years)} 年`;
  return ORIGIN_META[origin].label;
}

export function groupSources(rides: Ride[]): SourceInfo[] {
  const m = new Map<string, { origin: RideOrigin; count: number; km: number; years: Set<number> }>();
  for (const r of rides) {
    const origin: RideOrigin = r.origin ?? 'file';
    const key = batchKeyOf(r);
    let g = m.get(key);
    if (!g) {
      g = { origin, count: 0, km: 0, years: new Set<number>() };
      m.set(key, g);
    }
    g.count += 1;
    g.km += r.distM / 1000;
    g.years.add(new Date(r.startMs).getFullYear());
  }
  const rank: Record<RideOrigin, number> = { sample: 0, onelap: 1, blackbird: 2, file: 3 };
  return Array.from(m.entries())
    .map(([key, g]) => {
      const years = Array.from(g.years).sort((a, b) => a - b);
      return { key, label: sourceLabel(key, g.origin, years), origin: g.origin, count: g.count, km: g.km, years };
    })
    .sort((a, b) => rank[a.origin] - rank[b.origin] || Math.min(...b.years.filter((y) => Number.isFinite(y)).concat(0)) - Math.min(...a.years.filter((y) => Number.isFinite(y)).concat(0)));
}
