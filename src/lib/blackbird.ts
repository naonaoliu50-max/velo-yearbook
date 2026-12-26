import type { Ride } from '../types';
import { buildRide, type RawMeta, type RawPoint } from './parse';

export interface BbUser {
  name: string;
  account: string;
}

export interface BbRow {
  id: string;
  name: string;
  startMs: number | null;
  distKm: number | null;
  durSec: number | null;
}

export interface BbStatus {
  loggedIn: boolean;
  user: BbUser | null;
  mock: boolean;
}

export interface BbProgress {
  done: number;
  total: number;
  name: string;
  failed: number;
}

interface BbRidePayload {
  id: string;
  startMs: number;
  distM: number | null;
  durSec: number | null;
  kcal: number | null;
  /** [offsetSec, lat(WGS84), lon(WGS84), ele, hr, spdKmh] */
  points: number[][];
}

async function jsonCall<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
  } catch {
    throw new Error('无法连接本机同步助手');
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok === false) {
    throw new Error((data && typeof data.error === 'string' && data.error) || `同步助手返回错误（${res.status}）`);
  }
  return data as T;
}

export function bbStatus(): Promise<BbStatus> {
  return jsonCall<BbStatus>('/blackbird/status');
}

export function bbLogin(account: string, password: string): Promise<{ user: BbUser; mock: boolean }> {
  return jsonCall('/blackbird/login', { method: 'POST', body: JSON.stringify({ account, password }) });
}

export function bbLogout(): Promise<{ ok: true }> {
  return jsonCall('/blackbird/logout', { method: 'POST', body: '{}' });
}

export function bbList(from: string, to: string): Promise<{ rows: BbRow[]; truncated: boolean; imported: number }> {
  return jsonCall('/blackbird/list', { method: 'POST', body: JSON.stringify({ from, to }) });
}

async function bbFetchRide(id: string): Promise<BbRidePayload> {
  const res = await jsonCall<{ ok: true; ride: BbRidePayload }>(`/blackbird/ride/${encodeURIComponent(id)}`);
  return res.ride;
}

/** 把黑鸟返回的轨迹点转成统一 Ride（坐标已由小助手从 GCJ-02 纠偏到 WGS-84） */
function payloadToRide(payload: BbRidePayload): Ride {
  const raw: RawPoint[] = [];
  for (const p of payload.points) {
    if (!Array.isArray(p) || p.length < 3) continue;
    const off = p[0];
    const lat = p[1];
    const lon = p[2];
    if (!Number.isFinite(off) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    raw.push({
      timeMs: payload.startMs + off * 1000,
      lat,
      lon,
      ele: Number.isFinite(p[3]) ? p[3] : undefined,
      hr: Number.isFinite(p[4]) && p[4] > 0 ? p[4] : undefined,
      spd: Number.isFinite(p[5]) && p[5] > 0 ? p[5] : undefined,
    });
  }
  const meta: RawMeta = {
    startMs: payload.startMs,
    movingSec: payload.durSec && payload.durSec > 0 ? payload.durSec : undefined,
    elapsedSec: payload.durSec && payload.durSec > 0 ? payload.durSec : undefined,
    kcal: payload.kcal && payload.kcal > 0 ? payload.kcal : undefined,
  };
  return buildRide(raw, meta, `blackbird-${payload.id}`, 'FIT', '黑鸟单车');
}

/** 逐条读取黑鸟骑行并解析；并发 3，单条失败不影响其余 */
export async function bbImportRows(
  rows: BbRow[],
  onProgress: (p: BbProgress) => void,
): Promise<{ rides: Ride[]; errors: string[] }> {
  const list = rows.filter((r) => r.startMs != null).sort((a, b) => (a.startMs as number) - (b.startMs as number));
  const rides: Ride[] = [];
  const errors: string[] = [];
  let next = 0;
  let done = 0;
  onProgress({ done: 0, total: list.length, name: list[0]?.name ?? '', failed: 0 });
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= list.length) break;
      const row = list[i];
      try {
        const payload = await bbFetchRide(row.id);
        rides.push(payloadToRide(payload));
      } catch (e) {
        errors.push(`${row.name}：${(e as Error).message || '解析失败'}`);
      }
      done++;
      onProgress({ done, total: list.length, name: row.name, failed: errors.length });
      await new Promise((r) => window.setTimeout(r, 0));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, Math.max(1, list.length)) }, worker));
  rides.sort((a, b) => a.startMs - b.startMs);
  return { rides, errors };
}
