import type { Ride } from '../types';
import { parseFitBuffer } from './parse';

export interface OnelapUser {
  name: string;
  account: string;
}

export interface OnelapRow {
  id: string;
  name: string;
  startMs: number | null;
  distKm: number | null;
  durSec: number | null;
}

export interface OnelapStatus {
  loggedIn: boolean;
  user: OnelapUser | null;
  mock: boolean;
}

export interface ImportProgress {
  done: number;
  total: number;
  name: string;
  failed: number;
}

const BASE = '/api';

async function jsonCall<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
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

export function onelapStatus(): Promise<OnelapStatus> {
  return jsonCall<OnelapStatus>('/onelap/status');
}

export function onelapLogin(account: string, password: string): Promise<{ user: OnelapUser; mock: boolean }> {
  return jsonCall('/onelap/login', { method: 'POST', body: JSON.stringify({ account, password }) });
}

export function onelapLogout(): Promise<{ ok: true }> {
  return jsonCall('/onelap/logout', { method: 'POST', body: '{}' });
}

export function onelapList(from: string, to: string): Promise<{ rows: OnelapRow[]; truncated: boolean; imported: number }> {
  return jsonCall('/onelap/list', { method: 'POST', body: JSON.stringify({ from, to }) });
}

export async function fetchOnelapFit(id: string): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/onelap/fit/${encodeURIComponent(id)}`);
  } catch {
    throw new Error('下载中断，无法连接本机同步助手');
  }
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || ct.includes('application/json')) {
    let msg = `下载失败（${res.status}）`;
    try {
      const j = await res.json();
      if (j && typeof j.error === 'string') msg = j.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.arrayBuffer();
}

/** 逐条下载 FIT 并解析；并发 3，单条失败不影响其余 */
export async function importOnelapRows(
  rows: OnelapRow[],
  onProgress: (p: ImportProgress) => void,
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
        const buf = await fetchOnelapFit(row.id);
        const ride = await parseFitBuffer(buf, `onelap-${row.id}.fit`);
        rides.push(ride);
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
