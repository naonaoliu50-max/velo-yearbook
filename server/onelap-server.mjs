#!/usr/bin/env node
/**
 * 顽鹿运动（OneLap）本地同步助手
 *
 * 为什么需要它：浏览器里的静态页面无法跨域直接访问顽鹿官方接口，
 * 这个零依赖的 Node 小服务只监听 127.0.0.1，替页面完成三件事：
 *   1. 账号密码登录顽鹿（密码只在内存中做一次 MD5，不落盘）
 *   2. 按年份读取骑行记录列表
 *   3. 下载原始 FIT 文件，交给页面本地解析
 *
 * 用法：node server/onelap-server.mjs [--open]
 * 环境变量：PORT（默认 8787）、ONELAP_MOCK=1（模拟模式，联调测试用）
 */
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8787);
const HOST = '127.0.0.1';
const MOCK = process.env.ONELAP_MOCK === '1';
const UA =
  process.env.ONELAP_UA ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 2026-12 起：www.onelap.cn/api/login 签发的 token 访问 /api/otm/* 会 403（Authorization fail），
// 必须用 otm.onelap.cn/api/login 签发的 token 才能读取记录列表、详情和下载 FIT。
const LOGIN_URL = 'https://otm.onelap.cn/api/login';
const OTM = 'https://otm.onelap.cn/api/otm/ride_record';
const FALLBACK = 'https://u.onelap.cn/api/otm/ride_record';
const ALLOWED_HOSTS = new Set(['www.onelap.cn', 'otm.onelap.cn', 'u.onelap.cn']);

const MAX_BODY = 64 * 1024;
const MAX_UPSTREAM = 48 * 1024 * 1024;

/** 仅保存在内存里的登录会话，关闭助手即失效 */
let session = null; // { token, uid, name, account, at }

class SyncError extends Error {
  constructor(message, { stop = false, status = 502 } = {}) {
    super(message);
    this.stop = stop;
    this.status = status;
  }
}

/* ---------------- 上游请求 ---------------- */

/** 从错误响应里摘一小段可读提示（不包含请求头 / 令牌） */
function briefError(buf) {
  if (!buf || !buf.length) return '';
  let text = buf.toString('utf8', 0, Math.min(buf.length, 600));
  try {
    const j = JSON.parse(text);
    const m = j.error ?? j.msg ?? j.message;
    if (typeof m === 'string') text = m;
  } catch {
    /* 非 JSON 就截原文 */
  }
  text = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `：${text.slice(0, 120)}` : '';
}

function upstream(urlStr, { method = 'GET', token, body, multipart = false, timeoutMs = 35000, label = '' } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      reject(new SyncError('内部地址拼接错误'));
      return;
    }
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) {
      reject(new SyncError('拒绝访问非顽鹿官方地址', { stop: true }));
      return;
    }
    const headers = { 'User-Agent': UA, Accept: '*/*' };
    if (token) {
      if (/[\r\n]/.test(token)) {
        reject(new SyncError('登录令牌格式异常', { stop: true }));
        return;
      }
      headers.Authorization = token;
    }
    let payload = null;
    if (body !== undefined) {
      if (multipart) {
        const boundary = '----velo' + crypto.randomBytes(16).toString('hex');
        payload = Buffer.concat([
          ...Object.entries(body).map(([k, v]) =>
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
          ),
          Buffer.from(`--${boundary}--\r\n`),
        ]);
        headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
      } else {
        payload = Buffer.from(JSON.stringify(body));
        headers['Content-Type'] = 'application/json';
      }
      headers['Content-Length'] = String(payload.length);
    }
    const req = https.request(
      {
        protocol: 'https:',
        hostname: u.hostname,
        port: 443,
        path: u.pathname + u.search,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          res.resume();
          reject(new SyncError('顽鹿接口返回了重定向，已停止请求', { stop: true }));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_UPSTREAM) {
            req.destroy();
            reject(new SyncError('顽鹿返回内容过大，已停止'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const detail = briefError(buf);
          const when = label ? `${label}时` : '';
          if (status === 401) {
            return reject(new SyncError(`${when}登录已失效，请重新登录${detail}`, { stop: true, status: 401 }));
          }
          if (status === 403) {
            return reject(new SyncError(`顽鹿拒绝了${label || '本次'}请求（403）${detail}`, { stop: true }));
          }
          if (status === 429) {
            return reject(new SyncError(`请求过于频繁（429）${detail}，请稍后再试`, { stop: true, status: 429 }));
          }
          if (status < 200 || status >= 300) {
            return reject(new SyncError(`顽鹿${label ? label + '接口' : '接口'}返回 HTTP ${status}${detail}`));
          }
          resolve(buf);
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new SyncError(`${label ? label + '时' : ''}连接顽鹿超时，请检查网络后重试`));
    });
    req.on('error', (e) =>
      reject(new SyncError(`${label ? label + '时' : ''}无法连接顽鹿：${e.code || e.message || '网络错误'}`)),
    );
    if (payload) req.write(payload);
    req.end();
  });
}

function parseJson(buf) {
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new SyncError('顽鹿返回了非 JSON 内容，接口可能已变化');
  }
}

function apiMessage(payload) {
  const raw = payload?.error ?? payload?.msg ?? payload?.message ?? '';
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    try {
      return JSON.stringify(raw).slice(0, 180);
    } catch {
      return '';
    }
  }
  return '';
}

function checked(payload, what = '') {
  if (!payload || typeof payload !== 'object') throw new SyncError('顽鹿响应结构无法识别');
  const code = payload.code;
  if (code === -2) throw new SyncError('顽鹿触发了风控，请稍后再试（不要连续重试）', { stop: true, status: 429 });
  if (code !== 0 && code !== 200 && code !== '0' && code !== '200') {
    const msg = apiMessage(payload);
    const e = new SyncError(`顽鹿${what ? `「${what}」` : ''}接口未返回成功（code=${code}${msg ? `：${msg.slice(0, 140)}` : ''}）`);
    e.code = code;
    e.business = true;
    throw e;
  }
  return payload.data;
}

/* ---------------- 模拟模式（联调测试用，不访问顽鹿） ---------------- */

const SAMPLE_DIR = path.join(ROOT, 'public', 'sample');
function mockRows() {
  let files = [];
  try {
    files = fs.readdirSync(SAMPLE_DIR).filter((f) => f.toLowerCase().endsWith('.fit')).sort();
  } catch {
    files = [];
  }
  return files.map((f, i) => {
    const m = f.match(/_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})_/);
    const startMs = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : new Date(2026, 11, 3 + i).getTime();
    return { id: `mock-${i + 1}`, name: `模拟骑行 ${i + 1}`, startMs, distKm: null, durSec: null, file: f };
  });
}

/* ---------------- 顽鹿接口流程 ---------------- */

function maskAccount(v) {
  const s = String(v || '');
  if (s.length <= 4) return s;
  if (s.length <= 7) return s.slice(0, 2) + '****' + s.slice(-2);
  return s.slice(0, 3) + '****' + s.slice(-4);
}

function friendlyLoginError(payload) {
  const code = payload?.code;
  const raw = String(payload?.error || '').toLowerCase();
  if (raw.includes('not exist')) return '账号不存在，请检查手机号 / 账号';
  if (raw.includes('password') || raw.includes('密码')) return '密码不正确，请检查后重试';
  if (code === 404) return '账号或密码不正确，请检查后重试（若平时用验证码登录，需先在顽鹿里设置过密码）';
  if (code === -2) return '顽鹿触发了风控，请稍后再试';
  const hint = payload?.error ? `（${String(payload.error).slice(0, 80)}）` : '';
  return `登录失败：顽鹿返回 code=${code ?? '未知'}${hint}`;
}

async function login(account, password) {
  if (MOCK) {
    if (!account || !password) throw new SyncError('账号和密码不能为空', { status: 400 });
    session = { token: 'mock-token', uid: 'mock-uid', name: '模拟骑友', account, at: Date.now() };
    return session;
  }
  const hashed = crypto.createHash('md5').update(password, 'utf8').digest('hex');
  const buf = await upstream(LOGIN_URL, {
    method: 'POST',
    multipart: true,
    body: { account, password: hashed },
    timeoutMs: 25000,
    label: '登录',
  });
  const payload = parseJson(buf);
  if (payload?.code !== 0 && payload?.code !== 200) {
    throw new SyncError(friendlyLoginError(payload), { status: 400 });
  }
  let data = payload.data;
  if (Array.isArray(data)) data = data[0];
  if (!data || typeof data.token !== 'string' || !data.token) {
    throw new SyncError('登录成功但没有拿到访问令牌：该账号可能需要验证码登录，或尚未设置密码', { status: 400 });
  }
  const info = data.userinfo && typeof data.userinfo === 'object' ? data.userinfo : {};
  const firstVal = (...vals) => vals.find((v) => typeof v === 'string' || typeof v === 'number');
  const uid = firstVal(info.uid, info.id, info.user_id, data.uid, data.uid === 0 ? 0 : undefined, '');
  const nameRaw = firstVal(info.nickname, info.nick_name, info.nickName, info.name, info.username, info.mobile, '');
  session = {
    token: data.token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
    uid: String(uid ?? ''),
    name: String(nameRaw || '骑友'),
    account,
    at: Date.now(),
  };
  return session;
}

function requireSession() {
  if (!session) throw new SyncError('尚未登录，请先登录顽鹿账号', { status: 401 });
  return session;
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.id ?? row.activity_id ?? row.record_id ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) return null;
  let startMs = null;
  // 顽鹿列表项的时间字段不稳定：可能缺 start_time，created_at 可能是 1970 占位值
  const timeKeys = ['start_riding_time', 'startRidingTime', 'start_time', 'started_at', 'createdAt', 'created_at', 'timestamp'];
  for (const key of timeKeys) {
    const v = row[key];
    if (v == null || v === '') continue;
    let ms = NaN;
    if (typeof v === 'number' || /^\d{10,13}$/.test(String(v).trim())) {
      const n = Number(v);
      ms = n > 9999999999 ? n : n * 1000;
    } else {
      const t = String(v).trim();
      if (t.startsWith('1970-01-01')) continue;
      // 顽鹿返回的是北京时间墙钟时间（不带时区），统一按 +08:00 解释
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) ms = Date.parse(t + 'T00:00:00+08:00');
      else {
        const iso = t.includes('T') ? t : t.replace(' ', 'T');
        ms = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? Date.parse(iso) : Date.parse(iso + '+08:00');
      }
    }
    if (Number.isFinite(ms) && ms > Date.UTC(1990, 0, 1)) {
      startMs = ms;
      break;
    }
  }
  let distKm = null;
  if (typeof row.distance_km === 'number' && Number.isFinite(row.distance_km)) distKm = row.distance_km;
  else if (typeof row.totalDistance === 'number' && Number.isFinite(row.totalDistance)) distKm = row.totalDistance / 1000;
  else if (typeof row.total_distance === 'number' && Number.isFinite(row.total_distance)) distKm = row.total_distance / 1000;
  let durSec = null;
  for (const k of ['time', 'duration', 'duration_seconds', 'riding_time', 'total_time']) {
    const v = row[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 60 * 60 * 48) {
      durSec = v;
      break;
    }
  }
  const nameRaw = row.name ?? row.title ?? row.remark ?? '';
  const name = String(nameRaw || '顽鹿骑行').replace(/\s+/g, ' ').slice(0, 60);
  return { id, name, startMs, distKm, durSec };
}

/** 拉取一个日期区间内的全部记录（自动翻页，最多 20 页 / 1000 条） */
async function fetchRange(token, from, to) {
  const rows = [];
  const seen = new Set();
  let truncated = false;
  for (let page = 1; page <= 20; page++) {
    // 2026-12 抓包：分页参数只认 query string，放 JSON body 会被忽略（永远第 1 页）
    const qs = new URLSearchParams({
      page: String(page),
      limit: '50',
      start_date: from,
      end_date: to,
    });
    const data = checked(
      parseJson(
        await upstream(OTM + '/list?' + qs.toString(), {
          method: 'POST',
          token,
          // 分页走 query；日期同时带上，兼容服务端从 body 读取日期的旧行为
          body: { start_date: from, end_date: to },
          label: '读取骑行列表',
        }),
      ),
      '读取骑行列表',
    );
    if (!data || !Array.isArray(data.list)) throw new SyncError('骑行列表响应结构已变化');
    for (const raw of data.list) {
      const item = normalizeRow(raw);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        rows.push(item);
      }
    }
    const more = !!(data.pagination && data.pagination.has_more);
    if (!more || !data.list.length) break;
    if (page === 20) truncated = true;
  }
  return { rows, truncated };
}

async function listRides(from, to) {
  if (MOCK) {
    const a = new Date(from + 'T00:00:00').getTime();
    const b = new Date(to + 'T23:59:59.999').getTime();
    const rows = mockRows()
      .filter((r) => r.startMs >= a && r.startMs <= b)
      .map(({ file, ...rest }) => rest);
    return { rows, truncated: false, imported: 0 };
  }
  const s = requireSession();

  // 先让顽鹿把 App 侧最新记录整理进可查询的索引（最多 3 轮）。
  // 只有风控 / 登录失效 / 限流才中断；其余失败（例如预导入接口参数校验 422）不阻塞读列表。
  let imported = 0;
  for (let i = 0; i < 3; i++) {
    try {
      const data = checked(
        parseJson(
          await upstream(OTM + '/capability_list', {
            method: 'POST',
            token: s.token,
            body: { uid: s.uid },
            label: '预导入记录',
          }),
        ),
        '预导入',
      );
      const sync = data && data.sync ? data.sync : {};
      const ins = Number(sync.inserted);
      const total = Number(sync.total);
      if (Number.isFinite(ins)) imported += ins;
      if (!Number.isFinite(ins) || !Number.isFinite(total) || ins <= 0 || ins < total) break;
    } catch (e) {
      if (e instanceof SyncError && e.stop) throw e;
      break;
    }
  }

  // 先按整段日期查询；若被参数校验拒绝（如时间跨度限制），退回按年逐段查询
  try {
    const res = await fetchRange(s.token, from, to);
    return { rows: res.rows, truncated: res.truncated, imported };
  } catch (e) {
    if (!(e instanceof SyncError) || e.stop) throw e;
    const firstYear = Number(from.slice(0, 4));
    const lastYear = Number(to.slice(0, 4));
    if (!Number.isFinite(firstYear) || !Number.isFinite(lastYear) || lastYear - firstYear < 1) throw e;

    const rows = [];
    const seen = new Set();
    let truncated = false;
    let fallbackErr = null;
    for (let y = lastYear; y >= firstYear; y--) {
      const a = `${y}-01-01` < from ? from : `${y}-01-01`;
      const b = `${y}-12-31` > to ? to : `${y}-12-31`;
      try {
        const res = await fetchRange(s.token, a, b);
        truncated = truncated || res.truncated;
        for (const r of res.rows) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            rows.push(r);
          }
        }
      } catch (err) {
        if (err instanceof SyncError && err.stop) throw err;
        fallbackErr = err;
        // 最新一年都失败就不必再空跑其余年份，直接报更准确的原因
        if (!rows.length && y === lastYear) throw err;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!rows.length && fallbackErr) throw fallbackErr;
    rows.sort((x, y) => (x.startMs ?? 0) - (y.startMs ?? 0));
    return { rows, truncated, imported };
  }
}

/* ---------------- FIT 下载与完整性校验 ---------------- */

function crc16(buf) {
  let crc = 0;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

function validateFit(buf) {
  if (!buf || buf.length < 14 || buf.toString('latin1', 8, 12) !== '.FIT' || (buf[0] !== 12 && buf[0] !== 14)) {
    throw new SyncError('下载到的内容不是有效的 FIT 文件');
  }
  const header = buf[0];
  const dataSize = buf.readUInt32LE(4);
  const end = header + dataSize;
  if (end + 2 !== buf.length) throw new SyncError('FIT 文件长度异常');
  if (header === 14 && !(buf[12] === 0 && buf[13] === 0) && crc16(buf.subarray(0, header)) !== 0) {
    throw new SyncError('FIT 文件头部校验失败');
  }
  if (crc16(buf.subarray(0, end)) !== buf.readUInt16LE(end)) throw new SyncError('FIT 文件校验失败');
}

/** 从详情/列表里收集可能的 FIT 文件标识（fileKey，或 fit_url 的路径部分） */
function fitKeyCandidates(rec) {
  const out = [];
  const add = (v) => {
    if (typeof v !== 'string') return;
    const t = v.trim();
    if (t && t.length <= 512 && !out.includes(t)) out.push(t);
  };
  if (!rec || typeof rec !== 'object') return out;
  add(rec.fileKey);
  add(rec.file_key);
  add(rec.fitKey);
  add(rec.fit_key);
  for (const k of ['fit_url', 'fitUrl', 'durl']) {
    const v = rec[k];
    if (typeof v !== 'string' || !v.trim()) continue;
    const t = v.trim();
    if (t.startsWith('geo/')) {
      add(t);
      continue;
    }
    try {
      const u = new URL(t);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        const p = u.pathname.replace(/^\/+/, '');
        if (p) add(decodeURIComponent(p));
      }
    } catch {
      if (!t.includes('://')) add(t);
    }
  }
  return out;
}

/** 只接受顽鹿的对象存储键形态：geo/... 或 ONELAP_xxx.st/fit 文件，不接受任意 URL */
function looksLikeFitKey(v) {
  return (
    /^geo\/[^\s]+$/i.test(v) ||
    /^ONELAP_\d+-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.(?:st|fit)$/i.test(v) ||
    /^MATCH_\d{6,}-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-log\.st$/i.test(v)
  );
}

async function downloadFit(recordId) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(recordId)) throw new SyncError('记录 ID 不合法', { status: 400 });
  if (MOCK) {
    const row = mockRows().find((r) => r.id === recordId);
    if (!row) throw new SyncError('模拟记录不存在', { status: 404 });
    const buf = fs.readFileSync(path.join(SAMPLE_DIR, row.file));
    validateFit(buf);
    return buf;
  }
  const s = requireSession();
  let last = null;

  // 当前（2026-12）唯一稳定可用的路径：先查详情拿 fileKey，再 base64 后请求 fit_content
  try {
    const detail = checked(
      parseJson(await upstream(OTM + '/analysis/' + encodeURIComponent(recordId), { token: s.token, label: '读取骑行详情' })),
    );
    const rec = detail && detail.ridingRecord ? detail.ridingRecord : detail;
    let keys = fitKeyCandidates(rec).filter(looksLikeFitKey);
    if (!keys.length && rec && typeof rec === 'object') {
      // 个别记录 fileKey 形态不同：只要是不含空白的短标识，也按 fileKey 试一次
      const raw = [rec.fileKey, rec.file_key, rec.fitKey].find(
        (v) => typeof v === 'string' && v.trim() && !/\s/.test(v) && !v.includes('://') && v.length <= 300,
      );
      if (raw) keys = [raw.trim()];
    }
    for (const key of keys) {
      try {
        const encoded = encodeURIComponent(Buffer.from(key, 'utf8').toString('base64'));
        const buf = await upstream(OTM + '/analysis/fit_content/' + encoded, { token: s.token, label: '下载 FIT' });
        validateFit(buf);
        return buf;
      } catch (e) {
        if (e instanceof SyncError && e.stop) throw e;
        last = e;
      }
    }
  } catch (e) {
    if (e instanceof SyncError && e.stop) throw e;
    last = e;
  }

  // 回退：按记录 ID 直接取（旧接口形态，现可能返回 500）
  for (const base of [OTM, FALLBACK]) {
    try {
      const buf = await upstream(base + '/analysis/fit_content/' + encodeURIComponent(recordId), {
        token: s.token,
        label: '下载 FIT',
      });
      validateFit(buf);
      return buf;
    } catch (e) {
      if (e instanceof SyncError && e.stop) throw e;
      last = e;
    }
  }
  throw last || new SyncError('无法下载该条骑行的 FIT 原始文件');
}

/* ---------------- 黑鸟单车（Blackbird） ---------------- */

const BB_ORIGIN = 'https://www.blackbirdsport.com';
const BB_HOST = 'www.blackbirdsport.com';
/** 仅保存在内存里的黑鸟会话（Cookie），关闭助手即失效 */
let bbSession = null; // { cookie, name, account, at }

/** 黑鸟专用底层请求：不跟随重定向，返回 Set-Cookie 交由调用方处理 */
function bbRaw(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      reject(new SyncError('内部地址拼接错误'));
      return;
    }
    if (u.protocol !== 'https:' || u.hostname !== BB_HOST) {
      reject(new SyncError('拒绝访问非黑鸟官方地址', { stop: true }));
      return;
    }
    const req = https.request(
      {
        protocol: 'https:',
        hostname: u.hostname,
        port: 443,
        path: u.pathname + u.search,
        method,
        timeout: timeoutMs,
        headers: {
          'User-Agent': UA,
          Accept: '*/*',
          ...headers,
          ...(body ? { 'Content-Length': String(body.length) } : {}),
        },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_UPSTREAM) {
            req.destroy();
            reject(new SyncError('黑鸟返回内容过大，已停止'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            setCookies: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [],
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new SyncError('连接黑鸟超时，请检查网络后重试'));
    });
    req.on('error', (e) => reject(new SyncError(`无法连接黑鸟：${e.code || e.message || '网络错误'}`)));
    if (body) req.write(body);
    req.end();
  });
}

function absorbCookies(jar, setCookies) {
  for (const sc of setCookies || []) {
    const first = String(sc).split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const k = first.slice(0, eq).trim();
    const v = first.slice(eq + 1).trim();
    const expired = /max-age=0\b/i.test(sc) || /expires=thu, 01 jan 1970/i.test(sc);
    if (!v || expired) jar.delete(k);
    else jar.set(k, v);
  }
}

function cookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function parseMaybeJson(buf) {
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return null;
  }
}

function requireBb() {
  if (!bbSession || !bbSession.cookie) throw new SyncError('尚未登录黑鸟账号，请先登录', { status: 401 });
  return bbSession;
}

function bbPublicUser() {
  if (!bbSession) return null;
  return { name: bbSession.name || '骑友', account: maskAccount(bbSession.account) };
}

async function bbLogin(account, password) {
  if (MOCK) {
    if (!account || !password) throw new SyncError('账号和密码不能为空', { status: 400 });
    bbSession = { cookie: 'mock=1', name: '黑鸟模拟骑友', account, at: Date.now() };
    return bbSession;
  }
  const jar = new Map();
  // 先取一次登录页拿初始会话（失败不阻塞表单登录）
  try {
    const pre = await bbRaw(BB_ORIGIN + '/auth/login', { headers: { Accept: 'text/html' } });
    absorbCookies(jar, pre.setCookies);
  } catch {
    /* ignore */
  }
  const form = new URLSearchParams({ username: account, password, 'remember-me': 'true' }).toString();
  const res = await bbRaw(BB_ORIGIN + '/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: BB_ORIGIN,
      Referer: BB_ORIGIN + '/auth/login',
      Accept: 'text/html,application/xhtml+xml',
    },
    body: Buffer.from(form),
  });
  absorbCookies(jar, res.setCookies);
  const loc = String(res.headers.location || '');
  if (res.status >= 300 && res.status < 400) {
    if (loc.includes('error')) throw new SyncError('黑鸟账号或密码不正确，请检查后重试', { status: 400 });
  } else if (res.status === 200) {
    const text = res.body.toString('utf8', 0, Math.min(res.body.length, 20000));
    if (text.includes('name="password"')) throw new SyncError('黑鸟账号或密码不正确，请检查后重试', { status: 400 });
  } else if (res.status === 429) {
    throw new SyncError('黑鸟请求过于频繁（429），请稍后再试', { status: 429 });
  } else {
    throw new SyncError(`黑鸟登录接口返回 HTTP ${res.status}${briefError(res.body)}`, { status: 400 });
  }
  const cookie = cookieHeader(jar);
  if (!cookie) throw new SyncError('黑鸟登录未返回会话 Cookie，请稍后再试', { status: 400 });
  const userRes = await bbRaw(BB_ORIGIN + '/api/user', {
    headers: { Cookie: cookie, Referer: BB_ORIGIN + '/', Accept: 'application/json, text/plain, */*' },
  });
  absorbCookies(jar, userRes.setCookies);
  const uj = userRes.status === 200 ? parseMaybeJson(userRes.body) : null;
  if (!uj || (uj.status && uj.status !== 'ok')) {
    throw new SyncError(
      '黑鸟登录未成功：账号密码可能不正确，或该账号只能通过微信 / QQ 等第三方方式登录（需先在黑鸟设置密码）',
      { status: 400 },
    );
  }
  const info = uj.content && typeof uj.content === 'object' ? uj.content : uj.data && typeof uj.data === 'object' ? uj.data : uj;
  const name = String(info.nickname || info.userName || info.name || '骑友').slice(0, 40);
  bbSession = { cookie: cookieHeader(jar), name, account, at: Date.now() };
  return bbSession;
}

async function bbApi(pathWithQuery) {
  const s = requireBb();
  const res = await bbRaw(BB_ORIGIN + pathWithQuery, {
    headers: {
      Cookie: s.cookie,
      Referer: BB_ORIGIN + '/',
      Accept: 'application/json, text/plain, */*',
    },
  });
  if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
    throw new SyncError('黑鸟登录已失效，请重新登录', { stop: true, status: 401 });
  }
  if (res.status === 429) throw new SyncError('黑鸟请求过于频繁（429），请稍后再试', { stop: true, status: 429 });
  if (res.status !== 200) throw new SyncError(`黑鸟接口返回 HTTP ${res.status}${briefError(res.body)}`);
  const json = parseMaybeJson(res.body);
  if (!json || typeof json !== 'object') throw new SyncError('黑鸟返回了非 JSON 内容，接口可能已变化');
  return json;
}

function bbStartMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d{10,13}$/.test(String(v).trim())) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const ms = n > 9999999999 ? n : n * 1000;
    return ms > Date.UTC(1990, 0, 1) ? ms : null;
  }
  const t = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t)) {
    const iso = t.replace(' ', 'T');
    const ms = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? Date.parse(iso) : Date.parse(iso + '+08:00');
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function normalizeBbRow(item) {
  if (!item || typeof item !== 'object') return null;
  const numId = Number(item.recordId ?? item.id ?? 0);
  if (!Number.isFinite(numId) || numId <= 0) return null;
  const startMs = bbStartMs(item.startTime ?? item.start_time ?? item.beginTime ?? item.begin_time);
  const distM = Number(item.distance ?? item.totalDistance ?? NaN);
  const durSec = Number(item.duration ?? item.time ?? NaN);
  const name = String(item.title || item.name || '黑鸟骑行').replace(/\s+/g, ' ').slice(0, 60) || '黑鸟骑行';
  return {
    id: String(Math.trunc(numId)),
    name,
    startMs,
    distKm: Number.isFinite(distM) ? distM / 1000 : null,
    durSec: Number.isFinite(durSec) && durSec >= 0 ? durSec : null,
  };
}

async function bbList(from, to) {
  if (MOCK) {
    const a = Date.parse(from + 'T00:00:00+08:00');
    const b = Date.parse(to + 'T23:59:59.999+08:00');
    const rows = mockRows()
      .filter((r) => r.startMs >= a && r.startMs <= b)
      .map(({ file, ...r }) => ({ ...r, id: r.id.replace(/^mock-/, 'bb-mock-'), name: `黑鸟${r.name}` }));
    return { rows, truncated: false, imported: 0 };
  }
  requireBb();
  const a = Date.parse(from + 'T00:00:00+08:00');
  const b = Date.parse(to + 'T23:59:59.999+08:00');
  const rows = [];
  const seen = new Set();
  let lastId = 0;
  let truncated = false;
  for (let page = 1; page <= 30; page++) {
    const data = await bbApi(`/api/records?lastRecordId=${lastId}&pageSize=100`);
    const arr = Array.isArray(data.content)
      ? data.content
      : Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.records)
          ? data.records
          : null;
    if (!arr) throw new SyncError('黑鸟记录列表响应结构无法识别');
    if (!arr.length) break;
    const before = lastId;
    for (const item of arr) {
      const row = normalizeBbRow(item);
      const nid = Number(item && (item.recordId ?? item.id));
      if (Number.isFinite(nid) && nid > 0) lastId = nid;
      if (!row || seen.has(row.id)) continue;
      seen.add(row.id);
      if (row.startMs != null && row.startMs >= a && row.startMs <= b) rows.push(row);
    }
    if (arr.length < 100 || lastId === before) break;
    if (page === 30) truncated = true;
    await new Promise((r) => setTimeout(r, 160));
  }
  rows.sort((x, y) => (y.startMs ?? 0) - (x.startMs ?? 0));
  return { rows, truncated, imported: 0 };
}

/* 坐标：黑鸟轨迹是 GCJ-02（火星坐标），叠加到 WGS-84 卫星底图前需纠偏 */
const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;
function gcjOutOfChina(lat, lon) {
  return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
}
function gcjTransLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}
function gcjTransLon(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  return ret;
}
function wgs84ToGcj02(lat, lon) {
  let dLat = gcjTransLat(lon - 105.0, lat - 35.0);
  let dLon = gcjTransLon(lon - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - GCJ_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * Math.PI);
  dLon = (dLon * 180.0) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [lat + dLat, lon + dLon];
}
function gcj02ToWgs84(lat, lon) {
  if (gcjOutOfChina(lat, lon)) return [lat, lon];
  let wLat = lat;
  let wLon = lon;
  for (let i = 0; i < 5; i++) {
    const [gLat, gLon] = wgs84ToGcj02(wLat, wLon);
    wLat -= gLat - lat;
    wLon -= gLon - lon;
  }
  return [wLat, wLon];
}

async function bbRide(recordId) {
  if (MOCK) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(recordId)) throw new SyncError('黑鸟记录 ID 不合法', { status: 400 });
    const all = mockRows();
    const idx = Math.max(0, Math.min(all.length - 1, (Number(recordId.replace(/^\D+/, '')) || 1) - 1));
    const row = all[idx];
    const startMs = row ? row.startMs : Date.now();
    const points = [];
    const N = 160;
    for (let i = 0; i < N; i++) {
      const th = (i / (N - 1)) * Math.PI * 2;
      points.push([
        i * 2,
        +(20.03 + 0.012 * Math.sin(th) + 0.004 * Math.sin(3 * th)).toFixed(6),
        +(110.34 + 0.018 * (1 - Math.cos(th))).toFixed(6),
        +(12 + 9 * Math.sin(2 * th)).toFixed(1),
        Math.round(140 + 14 * Math.sin(th * 2 + 0.6)),
        +(24 + 7 * Math.sin(2 * th + 1)).toFixed(1),
      ]);
    }
    return { id: recordId, startMs, distM: null, durSec: (N - 1) * 2, kcal: null, points };
  }
  if (!/^\d{1,16}$/.test(recordId)) throw new SyncError('黑鸟记录 ID 不合法', { status: 400 });
  requireBb();
  const json = await bbApi('/api/records/' + recordId + '/data');
  const data = json.content && typeof json.content === 'object' ? json.content : json.data && typeof json.data === 'object' ? json.data : json;
  const track = typeof data.track === 'string' ? data.track : typeof data.points === 'string' ? data.points : '';
  if (!track.trim()) throw new SyncError('这条黑鸟记录里没有可用的轨迹数据');
  const startMs = bbStartMs(data.startTime ?? data.start_time ?? data.beginTime ?? data.begin_time ?? data.date ?? data.time);
  if (!startMs) throw new SyncError('黑鸟记录缺少开始时间，无法解析');
  // 2026 现行 track 固定 9 字段：lat,lon,ele,power(0.01W),hr(bpm),cad(rpm),speed(0.1km/h),offsetSec,reserved
  const points = [];
  let lastOff = -1;
  for (const seg of track.split(';')) {
    const t = seg.trim();
    if (!t) continue;
    const f = t.split(',');
    if (f.length < 7) continue;
    const lat = parseFloat(f[0]);
    const lon = parseFloat(f[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const ele = parseFloat(f[2]);
    const hr = parseFloat(f[4]);
    const spdRaw = parseFloat(f[6]);
    let off = parseFloat(f[7]);
    if (!Number.isFinite(off) || off < 0 || off > 86400 * 3) off = lastOff + 1;
    if (lastOff >= 0 && off <= lastOff) off = lastOff + 1;
    lastOff = off;
    const [wLat, wLon] = gcj02ToWgs84(lat, lon);
    points.push([
      Math.round(off * 10) / 10,
      +wLat.toFixed(6),
      +wLon.toFixed(6),
      Number.isFinite(ele) ? +ele.toFixed(1) : 0,
      Number.isFinite(hr) && hr > 0 ? Math.round(hr) : 0,
      Number.isFinite(spdRaw) && spdRaw > 0 ? +(spdRaw / 10).toFixed(1) : 0,
    ]);
  }
  if (points.length < 2) throw new SyncError('黑鸟轨迹点不足，无法解析');
  const firstPos = (...keys) => {
    for (const k of keys) {
      const v = Number(data[k]);
      if (Number.isFinite(v) && v > 0) return v;
    }
    return null;
  };
  return {
    id: recordId,
    startMs,
    distM: firstPos('distance', 'totalDistance', 'total_distance'),
    durSec: firstPos('duration', 'time', 'ridingTime', 'totalTime'),
    kcal: firstPos('calorie', 'calories', 'kcal', 'energy'),
    points,
  };
}

/* ---------------- 本地 HTTP 服务 ---------------- */

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new SyncError('请求内容过大', { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(new SyncError('读取请求失败', { status: 400 })));
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new SyncError('请求格式有误', { status: 400 });
  }
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendError(res, err) {
  const status = err instanceof SyncError && err.status ? err.status : 502;
  sendJson(res, status, { ok: false, error: err.message || '未知错误' });
}

function publicUser() {
  if (!session) return null;
  return { name: session.name || '骑友', account: maskAccount(session.account) };
}

function findHtml() {
  for (const p of [path.join(ROOT, 'dist', 'index.html'), path.join(ROOT, '骑行年报.html')]) {
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch {
      /* ignore */
    }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const p = u.pathname;
    if (req.method === 'GET' && p === '/') {
      const file = findHtml();
      if (!file) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('未找到页面文件：请先在 velo-yearbook 目录执行 npm run build');
        return;
      }
      const html = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': html.length,
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && p === '/api/health') {
      sendJson(res, 200, { ok: true, mock: MOCK, service: 'velo-onelap-sync' });
      return;
    }
    if (req.method === 'GET' && p === '/api/onelap/status') {
      sendJson(res, 200, { ok: true, loggedIn: !!session, user: publicUser(), mock: MOCK });
      return;
    }
    if (req.method === 'POST' && p === '/api/onelap/login') {
      const body = await readJson(req);
      const account = typeof body.account === 'string' ? body.account.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!account || !password) throw new SyncError('请填写账号和密码', { status: 400 });
      if (account.length > 80 || password.length > 128) throw new SyncError('账号或密码过长', { status: 400 });
      await login(account, password);
      sendJson(res, 200, { ok: true, user: publicUser(), mock: MOCK });
      return;
    }
    if (req.method === 'POST' && p === '/api/onelap/logout') {
      session = null;
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && p === '/api/onelap/list') {
      const body = await readJson(req);
      const from = String(body.from || '');
      const to = String(body.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        throw new SyncError('日期格式应为 YYYY-MM-DD', { status: 400 });
      }
      const a = Date.parse(from + 'T00:00:00Z');
      const b = Date.parse(to + 'T00:00:00Z');
      if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) throw new SyncError('起止日期不合法', { status: 400 });
      if (b - a > 40 * 365 * 86400 * 1000) throw new SyncError('查询范围过大', { status: 400 });
      const data = await listRides(from, to);
      sendJson(res, 200, { ok: true, ...data });
      return;
    }
    if (req.method === 'GET' && p === '/api/blackbird/status') {
      sendJson(res, 200, { ok: true, loggedIn: !!(bbSession && bbSession.cookie), user: bbPublicUser(), mock: MOCK });
      return;
    }
    if (req.method === 'POST' && p === '/api/blackbird/login') {
      const body = await readJson(req);
      const account = typeof body.account === 'string' ? body.account.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!account || !password) throw new SyncError('请填写账号和密码', { status: 400 });
      if (account.length > 80 || password.length > 128) throw new SyncError('账号或密码过长', { status: 400 });
      await bbLogin(account, password);
      sendJson(res, 200, { ok: true, user: bbPublicUser(), mock: MOCK });
      return;
    }
    if (req.method === 'POST' && p === '/api/blackbird/logout') {
      bbSession = null;
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && p === '/api/blackbird/list') {
      const body = await readJson(req);
      const from = String(body.from || '');
      const to = String(body.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        throw new SyncError('日期格式应为 YYYY-MM-DD', { status: 400 });
      }
      const a = Date.parse(from + 'T00:00:00Z');
      const b = Date.parse(to + 'T00:00:00Z');
      if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) throw new SyncError('起止日期不合法', { status: 400 });
      if (b - a > 40 * 365 * 86400 * 1000) throw new SyncError('查询范围过大', { status: 400 });
      const data = await bbList(from, to);
      sendJson(res, 200, { ok: true, ...data });
      return;
    }
    const bbRideMatch = p.match(/^\/api\/blackbird\/ride\/([A-Za-z0-9_-]{1,64})$/);
    if (req.method === 'GET' && bbRideMatch) {
      const ride = await bbRide(bbRideMatch[1]);
      sendJson(res, 200, { ok: true, ride });
      return;
    }
    const fitMatch = p.match(/^\/api\/onelap\/fit\/([A-Za-z0-9_-]{1,160})$/);
    if (req.method === 'GET' && fitMatch) {
      const buf = await downloadFit(fitMatch[1]);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(buf);
      return;
    }
    if (p === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    sendJson(res, 404, { ok: false, error: '接口不存在' });
  } catch (e) {
    if (!res.headersSent) sendError(res, e);
    else res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n端口 ${PORT} 已被占用：可能已有一个同步助手在运行。`);
    console.error(`直接用浏览器打开 http://127.0.0.1:${PORT} ，或先关闭旧窗口后重试。\n`);
  } else {
    console.error('启动失败：', e.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log('┌──────────────────────────────────────────────');
  console.log('│  骑行年报 · 运动数据同步助手（顽鹿 / 黑鸟）');
  console.log(`│  ${url}`);
  if (MOCK) console.log('│  ⚠ 模拟模式 ONELAP_MOCK=1：不会访问顽鹿/黑鸟，仅用于测试');
  console.log('│  账号密码只保存在本进程内存，关闭窗口即清空');
  console.log('└──────────────────────────────────────────────');
  if (process.argv.includes('--open')) {
    try {
      if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, stdio: 'ignore' });
      else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' });
      else spawn('xdg-open', [url], { stdio: 'ignore' });
    } catch {
      /* 打不开浏览器时用户可手动复制地址 */
    }
  }
});
