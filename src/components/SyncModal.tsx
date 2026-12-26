import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Ride } from '../types';
import { fmtDotDate, fmtNum } from '../lib/util';
import {
  PROVIDERS,
  type ImportProgress,
  type ProviderId,
  type SyncRow,
  type SyncUser,
} from '../lib/providers';

interface Props {
  open: boolean;
  provider: ProviderId | null;
  onClose: () => void;
  onImported: (provider: ProviderId, rides: Ride[], year: number, info: { failed: number; firstError?: string }) => void;
}

type Phase = 'checking' | 'offline' | 'login' | 'listing' | 'ready' | 'importing';

const FIRST_YEAR = 2015;

export default function SyncModal({ open, provider, onClose, onImported }: Props) {
  const P = PROVIDERS[provider ?? 'onelap'];
  const [phase, setPhase] = useState<Phase>('checking');
  const [offlineKind, setOfflineKind] = useState<'file' | 'net'>('net');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [user, setUser] = useState<SyncUser | null>(null);
  const [mock, setMock] = useState(false);
  const [rows, setRows] = useState<SyncRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [year, setYear] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [prog, setProg] = useState<ImportProgress | null>(null);
  const seq = useRef(0);

  /* 打开或切换平台时探测本机助手与登录状态 */
  useEffect(() => {
    if (!open || !provider) return;
    setError('');
    setProg(null);
    setPassword('');
    setUser(null);
    setRows(null);
    setTruncated(false);
    setYear(null);
    setMock(false);
    void probe(provider);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, provider]);

  /* Esc 关闭（导入中不允许） */
  useEffect(() => {
    if (!open || !provider) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'importing') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, provider, phase, onClose]);

  async function probe(pid: ProviderId) {
    const my = ++seq.current;
    setPhase('checking');
    setRows(null);
    setTruncated(false);
    setYear(null);
    if (window.location.protocol === 'file:') {
      setOfflineKind('file');
      setPhase('offline');
      return;
    }
    try {
      const st = await PROVIDERS[pid].status();
      if (my !== seq.current) return;
      setUser(st.user);
      setMock(st.mock);
      if (st.loggedIn && st.user) {
        await loadRows(pid, my);
      } else {
        setPhase('login');
      }
    } catch {
      if (my !== seq.current) return;
      setOfflineKind('net');
      setPhase('offline');
    }
  }

  async function loadRows(pid: ProviderId, my: number) {
    setPhase('listing');
    setError('');
    const now = new Date();
    // end_date 不能晚于今天：部分接口校验会以 422 拒绝未来日期
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const to = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    try {
      const res = await PROVIDERS[pid].list(`${FIRST_YEAR}-01-01`, to);
      if (my !== seq.current) return;
      setRows(res.rows);
      setTruncated(res.truncated);
      const counts = new Map<number, number>();
      for (const r of res.rows) {
        if (r.startMs == null) continue;
        const y = new Date(r.startMs).getFullYear();
        counts.set(y, (counts.get(y) ?? 0) + 1);
      }
      const ys = Array.from(counts.keys()).sort((a, b) => b - a);
      const thisYear = now.getFullYear();
      setYear(ys.includes(thisYear) ? thisYear : ys[0] ?? null);
      setPhase('ready');
    } catch (e) {
      if (my !== seq.current) return;
      setRows(null);
      setError((e as Error).message || '读取骑行记录失败');
      setPhase('ready');
    }
  }

  async function submitLogin(e: FormEvent) {
    e.preventDefault();
    if (loginBusy || !provider) return;
    if (!account.trim() || !password) {
      setError('请填写账号和密码');
      return;
    }
    const pid = provider;
    const my = ++seq.current;
    setLoginBusy(true);
    setError('');
    try {
      const res = await PROVIDERS[pid].login(account.trim(), password);
      if (my !== seq.current) return;
      setUser(res.user);
      setMock(res.mock);
      setPassword('');
      await loadRows(pid, my);
    } catch (err) {
      if (my !== seq.current) return;
      setError((err as Error).message || '登录失败');
      setPhase('login');
    } finally {
      setLoginBusy(false);
    }
  }

  async function doLogout() {
    if (!provider) return;
    ++seq.current;
    try {
      await PROVIDERS[provider].logout();
    } catch {
      /* 忽略：本地会话已清理即可 */
    }
    setUser(null);
    setRows(null);
    setYear(null);
    setError('');
    setMock(false);
    setPhase('login');
  }

  /* 派生：按年统计 / 当前选中年的记录 */
  const yearsHint = useMemo(() => {
    if (!rows) return null;
    const m = new Map<number, number>();
    for (const r of rows) {
      if (r.startMs == null) continue;
      const y = new Date(r.startMs).getFullYear();
      m.set(y, (m.get(y) ?? 0) + 1);
    }
    return Array.from(m.entries())
      .map(([y, c]) => ({ year: y, count: c }))
      .sort((a, b) => b.year - a.year);
  }, [rows]);

  const selectedRows = useMemo(() => {
    if (!rows || year == null) return [];
    return rows
      .filter((r) => r.startMs != null && new Date(r.startMs).getFullYear() === year)
      .sort((a, b) => (a.startMs as number) - (b.startMs as number));
  }, [rows, year]);

  const selectedKm = useMemo(() => {
    const withKm = selectedRows.filter((r) => typeof r.distKm === 'number');
    if (!withKm.length) return null;
    return withKm.reduce((s, r) => s + (r.distKm as number), 0);
  }, [selectedRows]);

  const recent = useMemo(() => [...selectedRows].reverse().slice(0, 4), [selectedRows]);

  async function startImport() {
    if (!provider || !year || !selectedRows.length || phase === 'importing') return;
    const pid = provider;
    const y = year;
    setError('');
    setPhase('importing');
    setProg({ done: 0, total: selectedRows.length, name: selectedRows[0].name, failed: 0 });
    const res = await PROVIDERS[pid].importRows(selectedRows, (p) => setProg(p));
    if (!res.rides.length) {
      setPhase('ready');
      setError(`这 ${selectedRows.length} 条骑行都没能导入：${res.errors[0] ?? '未知原因'}`);
      return;
    }
    onImported(pid, res.rides, y, { failed: res.errors.length, firstError: res.errors[0] });
  }

  if (!open || !provider) return null;

  const closable = phase !== 'importing';

  return (
    <div
      className="ol-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && closable) onClose();
      }}
    >
      <div className="ol-card" role="dialog" aria-modal="true" aria-label={`从${P.appName}导入`}>
        <div className="ol-head">
          <div>
            <span className="ol-eyebrow">{P.eyebrow}</span>
            <h3>从{P.appName}导入</h3>
          </div>
          <button className="ol-x" aria-label="关闭" disabled={!closable} onClick={onClose}>
            ×
          </button>
        </div>

        {phase === 'checking' && (
          <div className="ol-state">
            <div className="spinner" />
            <p>正在连接本机同步助手…</p>
          </div>
        )}

        {phase === 'offline' && (
          <div className="ol-body">
            <div className="ol-alert">
              {offlineKind === 'file'
                ? '当前是直接双击打开的本地页面，浏览器不允许它访问平台接口。'
                : '没有检测到本机同步助手（127.0.0.1:8787）。'}
            </div>
            <div className="ol-guide">
              <b>怎么开启在线同步</b>
              <ol>
                <li>
                  打开项目文件夹 <code>velo-yearbook</code>
                </li>
                <li>
                  双击 <code>启动数据同步.bat</code>（需要电脑装有 Node.js）
                </li>
                <li>
                  浏览器会自动打开 <code>http://127.0.0.1:8787</code>，点顶栏「数据」→「增加数据」→ 选「{P.appName}」登录
                </li>
              </ol>
              <p>
                账号密码只会发给<strong>你自己电脑上的小助手</strong>，由它直接请求平台官方接口；不经过任何第三方，也不会上传到别处。
              </p>
            </div>
            <div className="ol-actions">
              <button className="btn ghost lg" onClick={() => void probe(provider)}>
                重新检测
              </button>
              <button className="btn primary lg" onClick={onClose}>
                先关闭
              </button>
            </div>
          </div>
        )}

        {phase === 'login' && (
          <form className="ol-body" onSubmit={submitLogin}>
            {mock && <div className="ol-mock">本机助手处于模拟模式（测试用），不会真的访问{P.appName}。</div>}
            {error && <div className="ol-alert err">{error}</div>}
            <div className="ol-field">
              <label htmlFor="ol-account">{P.accountLabel}</label>
              <input
                id="ol-account"
                type="text"
                autoComplete="username"
                placeholder={P.accountPlaceholder}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                disabled={loginBusy}
                autoFocus
              />
            </div>
            <div className="ol-field">
              <label htmlFor="ol-password">密码</label>
              <input
                id="ol-password"
                type="password"
                autoComplete="current-password"
                placeholder={P.passwordPlaceholder}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loginBusy}
              />
            </div>
            <button className="btn primary lg ol-submit" type="submit" disabled={loginBusy}>
              {loginBusy ? '正在登录…' : '登录并读取骑行记录'}
            </button>
            <div className="ol-note">
              <p>
                账号密码只发送到<strong>本机 127.0.0.1 的小助手</strong>，由它代你登录{P.appName}官方接口；密码不保存、登录状态只存在助手内存里，关掉助手窗口即失效。
              </p>
              <p>{P.loginHint}</p>
            </div>
          </form>
        )}

        {phase === 'listing' && (
          <div className="ol-state">
            <div className="spinner" />
            <p>已连接 {user?.name ?? P.appName}，正在读取骑行记录…</p>
            <span>首次读取时平台会先整理云端记录，可能需要十几秒</span>
          </div>
        )}

        {phase === 'ready' && (
          <div className="ol-body">
            <div className="ol-user">
              <div>
                <span className="ol-user-tag">已连接{P.appName}账号</span>
                <b>{user?.name || '骑友'}</b>
                <em>{user?.account}</em>
              </div>
              <button className="linkish" onClick={() => void doLogout()}>
                退出登录
              </button>
            </div>
            {mock && <div className="ol-mock">本机助手处于模拟模式（测试用），不会真的访问{P.appName}。</div>}
            {error && <div className="ol-alert err">{error}</div>}

            {rows === null ? (
              <>
                <div className="ol-empty">
                  {error ? '这次没有读到骑行记录，可以重试或重新登录。' : '没有读到记录。'}
                </div>
                <div className="ol-actions">
                  <button
                    className="btn ghost lg"
                    onClick={() => {
                      const my = ++seq.current;
                      void loadRows(provider, my);
                    }}
                  >
                    重新读取
                  </button>
                  <button className="btn primary lg" onClick={() => void doLogout()}>
                    重新登录
                  </button>
                </div>
              </>
            ) : yearsHint && yearsHint.length ? (
              <>
                <div className="ol-label">选择要导入的年份</div>
                <div className="ol-years">
                  {yearsHint.map((y) => (
                    <button key={y.year} className={`ol-year ${year === y.year ? 'on' : ''}`} onClick={() => setYear(y.year)}>
                      <b>{y.year}</b>
                      <span>{y.count} 次</span>
                    </button>
                  ))}
                </div>
                {truncated && <div className="ol-hint">记录很多，这里只列出了最近的一部分。</div>}

                <div className="ol-preview">
                  <div className="ol-preview-head">
                    <span>
                      <b>{year}</b> 年 · <b>{selectedRows.length}</b> 条骑行
                      {selectedKm != null ? ` · 约 ${fmtNum(selectedKm, 0)} km` : ''}
                    </span>
                    <span>导入后自动合并到下面年报</span>
                  </div>
                  {recent.length > 0 && (
                    <ul className="ol-recent">
                      {recent.map((r) => (
                        <li key={r.id}>
                          <i />
                          <span>
                            {r.startMs != null ? fmtDotDate(r.startMs) : '--.--'} · {r.name}
                          </span>
                          <em>{r.distKm != null ? `${fmtNum(r.distKm, 1)} km` : ''}</em>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="ol-actions">
                  <button className="btn ghost lg" onClick={onClose}>
                    取消
                  </button>
                  <button className="btn primary lg" disabled={!selectedRows.length} onClick={() => void startImport()}>
                    导入 {year} 年全部 {selectedRows.length} 条骑行
                  </button>
                </div>
                <div className="ol-note">
                  <p>
                    数据由本机助手从{P.appName}读取，再由本页在浏览器里解析；只导入你选中的这一年，重复导入同一年不会产生重复记录，也不会覆盖其他来源的数据。
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="ol-empty">这个账号下没有查到 {FIRST_YEAR} 年以来的骑行记录。换文件导入也可以继续。</div>
                <div className="ol-actions">
                  <button className="btn ghost lg" onClick={onClose}>
                    关闭
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {phase === 'importing' && prog && (
          <div className="ol-body">
            <div className="ol-import-head">
              <div className="spinner" />
              <div>
                <b>
                  正在同步 {year} 年骑行… {prog.done} / {prog.total}
                </b>
                <span>
                  读取并解析：{prog.name}
                  {prog.failed ? ` · 已有 ${prog.failed} 条跳过` : ''}
                </span>
              </div>
            </div>
            <div className="ol-progress">
              <i style={{ width: `${prog.total ? Math.round((prog.done / prog.total) * 100) : 0}%` }} />
            </div>
            <div className="ol-note">
              <p>导入过程中请不要关闭这个窗口。全部读取并解析完成后会自动合并到年报里。</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
