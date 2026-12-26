import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView, { type AnimState, type SatStatus } from './components/MapView';
import ColorDots from './components/ColorDots';
import DataModal from './components/DataModal';
import PosterAdjust from './components/PosterAdjust';
import SyncModal from './components/SyncModal';
import { HistChart, MonthlyChart, ProfileChart, ZonesChart } from './components/Charts';
import { computeTotals, conversions, type Totals } from './lib/stats';
import {
  POSTER_PRESETS,
  STORY_H,
  SQUARE_H,
  TOGGLE_META,
  planFor,
  presetBody,
  presetOf,
  renderPoster,
  type PosterBg,
  type PosterFormat,
  type PosterOptions,
  type PosterPreset,
  type PosterToggle,
} from './lib/poster';
import { exportAnimation } from './lib/animExport';
import { loadSampleRides } from './lib/sample';
import { parseRideFile } from './lib/parse';
import { PROVIDERS, batchKeyOf, groupSources, type ProviderId } from './lib/providers';
import { legendStops } from './lib/mapLayers';
import type { ColorBy, Ride, ViewMode } from './types';
import {
  fmtClock,
  fmtDotDate,
  fmtDur,
  fmtInt,
  fmtKm,
  fmtNum,
  weekday,
  withAlpha,
} from './lib/util';

interface PosterState {
  url: string;
  format: 'story' | 'square';
  key: string;
}

const COLOR_OPTIONS: { id: ColorBy; label: string; unit: string }[] = [
  { id: 'speed', label: '速度', unit: 'km/h' },
  { id: 'hr', label: '心率', unit: 'bpm' },
  { id: 'ele', label: '海拔', unit: 'm' },
  { id: 'solid', label: '单色', unit: '' },
];

function latestOf(rides: Ride[]): Ride {
  return rides.reduce((a, b) => (b.startMs > a.startMs ? b : a));
}

export default function App() {
  const [rides, setRides] = useState<Ride[]>(loadSampleRides);
  const [dataset, setDataset] = useState<'sample' | 'imported'>('sample');
  const [mode, setMode] = useState<ViewMode>('single');
  const [colorBy, setColorBy] = useState<ColorBy>('speed');
  const [trackColor, setTrackColor] = useState('#D6FF3F');
  const [satelliteOn, setSatelliteOn] = useState(true);
  const [satStatus, setSatStatus] = useState<SatStatus>('loading');
  const [animSameColor, setAnimSameColor] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(() => latestOf(loadSampleRides()).id);
  const [animating, setAnimating] = useState(false);
  const [anim, setAnim] = useState<AnimState | null>(null);
  const [busy, setBusy] = useState<{ done: number; total: number; name: string } | null>(null);
  const [toast, setToast] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [syncProvider, setSyncProvider] = useState<ProviderId | null>(null);
  const [poster, setPoster] = useState<PosterState | null>(null);
  const [posterBusy, setPosterBusy] = useState(false);
  const [posterMapFailed, setPosterMapFailed] = useState(false);
  const [posterOpts, setPosterOpts] = useState<PosterOptions>(() => ({ format: 'story', bg: 'dark', view: null, ...presetBody('full') }));
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [photo, setPhoto] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const photoRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);
  photoRef.current = photo;
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [animDur, setAnimDur] = useState(8);
  const [animBusy, setAnimBusy] = useState<{ kind: 'gif' | 'webm'; progress: number; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const posterRef = useRef<PosterState | null>(null);
  posterRef.current = poster;
  const posterSeq = useRef(0);
  const genRef = useRef<() => Promise<void>>(async () => {});
  const firstReady = useRef(false);

  const resetView = useCallback(() => {
    setAdjustOpen(false);
    setPosterOpts((o) => (o.view ? { ...o, view: null } : o));
  }, []);

  const retrySatellite = useCallback(() => {
    setSatelliteOn(false);
    window.setTimeout(() => setSatelliteOn(true), 150);
  }, []);

  const totals = useMemo(() => computeTotals(rides), [rides]);
  const conv = useMemo(() => conversions(totals), [totals]);
  const sortedDesc = useMemo(() => [...rides].sort((a, b) => b.startMs - a.startMs), [rides]);
  const sources = useMemo(() => groupSources(rides), [rides]);
  const realCount = useMemo(() => rides.filter((r) => r.origin !== 'sample').length, [rides]);
  const selected = rides.find((r) => r.id === selectedId) ?? rides[0];
  const active = mode === 'single' ? selected ?? null : null;
  const maxDist = Math.max(...rides.map((r) => r.distM), 1);

  const posterKey = `${mode}|${selected?.id ?? ''}|${colorBy}|${trackColor}|${format_poster_key(rides)}|${posterOpts.bg}|${photo?.url ?? ''}|${JSON.stringify(posterOpts)}`;
  const posterStale = !!poster && poster.key !== posterKey;
  const preset = presetOf(posterOpts);
  const adjustPlan = useMemo(() => {
    const story = posterOpts.format === 'story';
    return planFor(posterOpts, story, story ? STORY_H : SQUARE_H);
  }, [posterOpts]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 5200);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* ---------- 拖拽导入 ---------- */
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragOver(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragOver(false);
      if (e.dataTransfer?.files?.length) void handleFiles(Array.from(e.dataTransfer.files));
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  });

  async function handleFiles(files: File[]) {
    const arr = files.filter((f) => /\.(fit|gpx|xml)$/i.test(f.name));
    if (!arr.length) {
      setToast('请选择 .fit 或 .gpx 文件');
      return;
    }
    const ok: Ride[] = [];
    const errs: string[] = [];
    for (let i = 0; i < arr.length; i++) {
      setBusy({ done: i, total: arr.length, name: arr[i].name });
      try {
        ok.push(await parseRideFile(arr[i]));
      } catch (e) {
        errs.push(`${arr[i].name}（${(e as Error).message || '解析失败'}）`);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    setBusy(null);
    if (!ok.length) {
      setToast(`没有解析成功的文件：${errs[0] ?? '未知错误'}`);
      return;
    }
    const tagged = ok.map((r) => ({ ...r, origin: 'file' as const, batchKey: 'file' }));
    setRides((prev) => {
      const m = new Map(prev.filter((r) => r.origin !== 'sample').map((r) => [r.id, r]));
      tagged.forEach((r) => m.set(r.id, r));
      return Array.from(m.values()).sort((a, b) => a.startMs - b.startMs);
    });
    setDataset('imported');
    setSelectedId(latestOf(tagged).id);
    setMode('overlay');
    setAnimating(false);
    setAnim(null);
    resetView();
    const devs = Array.from(new Set(tagged.map((r) => r.device).filter(Boolean)));
    setToast(
      `已导入 ${tagged.length} 条本地骑行${devs.length ? ` · 识别为 ${devs.slice(0, 3).join(' / ')}` : ''}，共 ${fmtNum(
        tagged.reduce((s, r) => s + r.distM, 0) / 1000,
        0,
      )} km${errs.length ? `；${errs.length} 个文件失败：${errs[0]}` : ''}`,
    );
  }

  function handleProviderImported(provider: ProviderId, list: Ride[], year: number, info: { failed: number; firstError?: string }) {
    setSyncProvider(null);
    const batchKey = `${provider}:${year}`;
    const tagged = list.map((r) => ({ ...r, origin: provider, batchKey }));
    setRides((prev) => {
      const m = new Map(prev.filter((r) => r.origin !== 'sample').map((r) => [r.id, r]));
      tagged.forEach((r) => m.set(r.id, r));
      return Array.from(m.values()).sort((a, b) => a.startMs - b.startMs);
    });
    setDataset('imported');
    setSelectedId(latestOf(tagged).id);
    setMode('overlay');
    setAnimating(false);
    setAnim(null);
    resetView();
    const km = tagged.reduce((sum, r) => sum + r.distM, 0) / 1000;
    setToast(
      `已从${PROVIDERS[provider].appName}同步 ${tagged.length} 条骑行（${year} 年）· ${fmtNum(km, 0)} km${
        info.failed ? ` · ${info.failed} 条未成功（${info.firstError ? info.firstError.slice(0, 26) : '解析失败'}）` : ''
      }`,
    );
  }

  function restoreSample(opts?: { silent?: boolean }) {
    const silent = !!opts?.silent;
    const rs = loadSampleRides().map((r) => ({ ...r, origin: 'sample' as const, batchKey: 'sample' }));
    setRides(rs);
    setDataset('sample');
    setSelectedId(latestOf(rs).id);
    setMode('overlay');
    setAnimating(false);
    setAnim(null);
    resetView();
    if (!silent) setToast('已恢复示例数据（12 月 · 5 次骑行）');
  }

  function removeSource(key: string) {
    const target = sources.find((s) => s.key === key);
    if (!target) return;
    const rest = rides.filter((r) => batchKeyOf(r) !== key);
    if (!rest.length) {
      restoreSample({ silent: true });
      setToast(`已移除「${target.label}」，已切回示例数据`);
      return;
    }
    setRides(rest);
    setDataset(rest.some((r) => r.origin !== 'sample') ? 'imported' : 'sample');
    if (!rest.some((r) => r.id === selectedId)) {
      setSelectedId(latestOf(rest).id);
      if (mode === 'single') setMode('overlay');
    }
    setAnimating(false);
    setAnim(null);
    resetView();
    setToast(`已移除「${target.label}」共 ${target.count} 条骑行`);
  }

  function removeRide(id: string) {
    const target = rides.find((r) => r.id === id);
    if (!target) return;
    const rest = rides.filter((r) => r.id !== id);
    if (!rest.length) {
      restoreSample({ silent: true });
      setToast('已移除最后一条骑行，已切回示例数据');
      return;
    }
    setRides(rest);
    setDataset(rest.some((r) => r.origin !== 'sample') ? 'imported' : 'sample');
    if (selectedId === id) {
      setSelectedId(latestOf(rest).id);
      if (mode === 'single') setMode('overlay');
    }
    setAnimating(false);
    setAnim(null);
    resetView();
    setToast(`已移除 ${fmtDotDate(target.startMs)} 的骑行`);
  }

  function selectRide(id: string) {
    setSelectedId(id);
    setMode('single');
    setAnimating(false);
    setAnim(null);
    resetView();
  }

  function backToOverlay() {
    setMode('overlay');
    setAnimating(false);
    setAnim(null);
    resetView();
  }

  /* ---------- 海报 ---------- */
  const generatePoster = useCallback(async () => {
    const seq = ++posterSeq.current;
    setPosterBusy(true);
    try {
      const res = await renderPoster({
        rides,
        totals,
        mode,
        active,
        colorBy,
        options: posterOpts,
        photo: photo?.img ?? null,
        trackColor,
      });
      const { canvas, mapFailed } = res;
      setPosterMapFailed(mapFailed);
      if (seq !== posterSeq.current) return;
      const blob = await new Promise<Blob | null>((rs) => canvas.toBlob(rs, 'image/png'));
      if (!blob) throw new Error('画布导出失败');
      if (seq !== posterSeq.current) return;
      const url = URL.createObjectURL(blob);
      const prev = posterRef.current;
      if (prev) URL.revokeObjectURL(prev.url);
      setPoster({ url, format: posterOpts.format, key: posterKey });
      if (mapFailed) {
        setToast('卫星底图瓦片这次没加载出来，已先退回纯轨迹海报；请检查网络 / 代理后点「重出海报」');
      }
    } catch (e) {
      if (seq === posterSeq.current) setToast(`海报生成失败：${(e as Error).message || '未知错误'}`);
    } finally {
      if (seq === posterSeq.current) setPosterBusy(false);
    }
  }, [rides, totals, mode, active, colorBy, trackColor, posterOpts, posterKey, photo]);
  genRef.current = generatePoster;

  // 首次稍等片刻自动出图；之后版式、预设、开关、视角、配色一变就防抖重渲染
  useEffect(() => {
    const delay = firstReady.current ? 320 : 1700;
    const id = window.setTimeout(() => {
      firstReady.current = true;
      void genRef.current();
    }, delay);
    return () => window.clearTimeout(id);
  }, [posterKey]);

  useEffect(
    () => () => {
      if (posterRef.current) URL.revokeObjectURL(posterRef.current.url);
      if (photoRef.current) URL.revokeObjectURL(photoRef.current.url);
    },
    [],
  );

  function pickPhoto(file: File) {
    if (!/^image\//.test(file.type)) {
      setToast('请选择图片文件（jpg / png / webp）');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const prev = photoRef.current;
      if (prev) URL.revokeObjectURL(prev.url);
      setPhoto({ url, img });
      setPosterOpts((o) => ({ ...o, bg: 'photo' }));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setToast('这张图片没能加载，换一张试试');
    };
    img.src = url;
  }

  function removePhoto() {
    const prev = photoRef.current;
    if (prev) URL.revokeObjectURL(prev.url);
    setPhoto(null);
    setPosterOpts((o) => (o.bg === 'photo' ? { ...o, bg: 'dark' } : o));
  }

  function setBg(bg: PosterBg) {
    setAdjustOpen(false);
    if (bg === 'photo' && !photo) {
      photoInputRef.current?.click();
      return;
    }
    setPosterOpts((o) => ({ ...o, bg }));
  }

  async function runAnimExport(kind: 'gif' | 'webm') {
    if (animBusy) return;
    if (kind === 'webm' && posterOpts.bg === 'clear') {
      setToast('透明底动画请导出 GIF；WebM 请切到深色底或我的照片');
      return;
    }
    setAnimBusy({ kind, progress: 0, label: '正在准备动画帧' });
    try {
      if (animating) setAnimating(false);
      const res = await exportAnimation({
        rides,
        totals,
        mode,
        active,
        colorBy,
        options: posterOpts,
        photo: photo?.img ?? null,
        trackColor,
        sameColor: animSameColor,
        format: kind,
        durationSec: animDur,
        onProgress: (p, label) => setAnimBusy({ kind, progress: p, label: label || '正在合成动画' }),
      });
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setToast(`已导出 ${res.filename}（${res.width}×${res.height}，${(res.blob.size / 1048576).toFixed(1)} MB）`);
    } catch (e) {
      setToast(`动画导出失败：${(e as Error).message || '未知错误'}`);
    } finally {
      setAnimBusy(null);
    }
  }

  function applyPreset(id: Exclude<PosterPreset, 'custom'>) {
    setAdjustOpen(false);
    setPosterOpts((o) => ({ ...o, ...presetBody(id) }));
  }

  function toggleOpt(key: PosterToggle) {
    setPosterOpts((o) => {
      // 关掉地图时城市名也一起收起来；重新打开地图时默认带城市名
      if (key === 'map') {
        const on = !o.map;
        return { ...o, map: on, city: on };
      }
      return { ...o, [key]: !o[key] };
    });
  }

  /** 改主色：单次模式下自动切到「单色」，否则看不到颜色变化 */
  const pickColor = useCallback(
    (c: string) => {
      setTrackColor(c);
      if (mode === 'single') setColorBy('solid');
    },
    [mode],
  );

  function setFormat(format: PosterFormat) {
    setAdjustOpen(false);
    setPosterOpts((o) => (o.format === format ? o : { ...o, format }));
  }

  function downloadPoster() {
    if (!poster) return;
    const a = document.createElement('a');
    a.href = poster.url;
    const bgName = posterOpts.bg === 'clear' ? '透明底' : posterOpts.bg === 'photo' ? '照片底' : '深色底';
    a.download = `骑行年报_${poster.format === 'story' ? '竖版' : '方版'}_${bgName}.png`;
    a.click();
  }

  const onAnimTick = useCallback((s: AnimState) => setAnim(s), []);
  const onAnimEnd = useCallback(() => {
    setAnimating(false);
  }, []);

  const maxHr = totals.maxHr;
  const stops = legendStops(colorBy, selected ?? null, trackColor);

  return (
    <div className="app">
      {/* ---------- 顶栏 ---------- */}
      <header className="nav">
        <div className="nav-inner">
          <div className="brand">
            <svg className="brand-mark" viewBox="0 0 28 28" aria-hidden>
              <path d="M3 19c5-1 8-4 11-8s6-6 11-7" fill="none" stroke="#D6FF3F" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M3 24c5-1 8-4 11-8s6-6 11-7" fill="none" stroke="#D6FF3F" strokeWidth="2.4" strokeLinecap="round" opacity="0.45" />
              <path d="M11 25c3.5-.6 6-2.6 8-5.4" fill="none" stroke="#FF6A3D" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
            <span className="brand-name">
              VELO<span>YEARBOOK</span>
            </span>
          </div>
          <div className="nav-right">
            {dataset === 'imported' && (
              <button className="btn ghost" onClick={() => restoreSample()}>
                恢复示例
              </button>
            )}
            <button className="btn ghost sync-nav" onClick={() => setDataOpen(true)} title="管理已导入的数据来源：增加顽鹿 / 黑鸟 / 本地文件，或移除已有数据">
              <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
                <ellipse cx="10" cy="5" rx="6" ry="2.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path
                  d="M4 5v5c0 1.44 2.69 2.6 6 2.6s6-1.16 6-2.6V5M4 10v5c0 1.44 2.69 2.6 6 2.6s6-1.16 6-2.6v-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
              </svg>
              数据
              {realCount > 0 && <em className="sync-count">{realCount}</em>}
            </button>
            <button className="btn primary" onClick={() => fileRef.current?.click()}>
              <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
                <path d="M10 3v9m0 0l-3.5-3.5M10 12l3.5-3.5M4 16h12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              导入 FIT / GPX
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".fit,.gpx,.xml"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length) void handleFiles(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </header>

      <main>
        {/* ---------- 英雄区 ---------- */}
        <section className="hero">
          <div className="hero-map">
            <MapView
              rides={rides}
              mode={mode}
              active={active}
              colorBy={colorBy}
              trackColor={trackColor}
              satellite={satelliteOn}
              onSatStatus={setSatStatus}
              animSameColor={animSameColor}
              focusKey={`${mode}-${selected?.id}-${rides.length}`}
              animating={animating}
              onAnimTick={onAnimTick}
              onAnimEnd={onAnimEnd}
            />

            <div className="hero-head">
              <div className="chip">
                <i />
                CYCLING YEARBOOK
              </div>
              <h1>
                把这一年的路，
                <br />
                叠成一张图。
              </h1>
              <p className="hero-sub">
                {totals.rides} 次出发 · {fmtNum(totals.distM / 1000, 1)} km · {fmtDur(totals.movingSec)}
                {mode === 'single' && selected ? ` · 正在看 ${fmtDotDate(selected.startMs)} ${selected.title}` : ''}
              </p>
            </div>

            <div className="map-tools">
              <div className="seg glass-pill">
                <button className={mode === 'overlay' ? 'on' : ''} onClick={backToOverlay}>
                  全年叠加
                </button>
                <button className={mode === 'single' ? 'on' : ''} onClick={() => selectRide(selected.id)}>
                  单次轨迹
                </button>
              </div>
              <button
                className={`btn glass-pill sat-toggle ${satelliteOn ? 'on' : ''}`}
                onClick={() => setSatelliteOn((v) => !v)}
                title="开关地图上的卫星影像与城市名称"
              >
                {satelliteOn ? '卫星底图 · 开' : '卫星底图 · 关'}
              </button>
              {satelliteOn && satStatus === 'failed' && (
                <button className="btn glass-pill sat-warn" onClick={retrySatellite} title="卫星瓦片没有加载出来，点击重试">
                  卫星瓦片加载失败 · 点此重试
                </button>
              )}
              {mode === 'single' && (
                <>
                  <div className="seg glass-pill">
                    {COLOR_OPTIONS.map((o) => (
                      <button key={o.id} className={colorBy === o.id ? 'on' : ''} onClick={() => setColorBy(o.id)}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <button
                    className={`btn play glass-pill ${animating ? 'playing' : ''}`}
                    onClick={() => {
                      if (animating) {
                        setAnimating(false);
                      } else {
                        setAnim(null);
                        setAnimating(true);
                      }
                    }}
                  >
                    {animating ? '■ 停止回放' : '▶ 轨迹回放'}
                  </button>
                </>
              )}
              {mode === 'overlay' && (
                <button
                  className={`btn play glass-pill ${animating ? 'playing' : ''}`}
                  onClick={() => {
                    if (animating) {
                      setAnimating(false);
                    } else {
                      setAnim(null);
                      setAnimating(true);
                    }
                  }}
                >
                  {animating ? '■ 停止同发' : '▶ 年度同发'}
                </button>
              )}
            </div>

            <div className="legend">
              {mode === 'single' ? (
                <>
                  <span className="legend-title">
                    {colorBy === 'solid'
                      ? '轨迹着色 · 单色'
                      : `轨迹着色 · ${COLOR_OPTIONS.find((c) => c.id === colorBy)?.label}（${COLOR_OPTIONS.find((c) => c.id === colorBy)?.unit}）`}
                  </span>
                  <div className="legend-bar">
                    {colorBy === 'solid' ? (
                      <span style={{ background: trackColor }} />
                    ) : (
                      stops.map((s, i) => <span key={i} style={{ background: s.color }} />)
                    )}
                  </div>
                  <div className="legend-labels">
                    {colorBy === 'solid' ? (
                      <span>当前主色</span>
                    ) : (
                      <>
                        {stops.map((s, i) => (
                          <span key={i}>{s.label}</span>
                        ))}
                        <em>{COLOR_OPTIONS.find((c) => c.id === colorBy)?.unit}</em>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <span className="legend-title">{rides.length} 条轨迹叠加 · 越多重合越亮</span>
                  <div className="legend-bar overlay-bar">
                    <span style={{ background: withAlpha(trackColor, 0.28) }} />
                    <span style={{ background: withAlpha(trackColor, 0.62) }} />
                    <span style={{ background: trackColor }} />
                  </div>
                  <div className="legend-labels">
                    <span>一次</span>
                    <span>多次</span>
                    <span>高频</span>
                  </div>
                </>
              )}
              <div className="legend-color">
                <span>轨迹颜色</span>
                <ColorDots value={trackColor} onChange={pickColor} />
              </div>
            </div>

            {anim && animating && (
              <div className="anim-hud glass-pill">
                <span className="ah-dot" />
                {anim.sync ? (
                  <>
                    <span className="ah-km">{anim.count} 条路线同时出发</span>
                    <span>进度 {Math.round(anim.progress * 100)}%</span>
                    <span>累计 {fmtNum(anim.distKm, 0)} km</span>
                  </>
                ) : (
                  <>
                    <span className="ah-km">{fmtNum(anim.distKm, 1)} km</span>
                    <span>{fmtNum(anim.spd, 1)} km/h</span>
                    <span>{anim.hr ? `${anim.hr} bpm` : '— bpm'}</span>
                    <span>海拔 {Math.round(anim.ele)} m</span>
                  </>
                )}
                <i style={{ width: `${anim.progress * 100}%` }} />
              </div>
            )}

            <div className="hero-stats glass">
              <div className="hs-item">
                <div className="hs-label">总里程 · DISTANCE</div>
                <div className="hs-value">
                  {fmtNum(totals.distM / 1000, 1)}
                  <small>km</small>
                </div>
              </div>
              <div className="hs-item">
                <div className="hs-label">总爬升 · ASCENT</div>
                <div className="hs-value">
                  {fmtInt(totals.ascentM)}
                  <small>m</small>
                </div>
              </div>
              <div className="hs-item">
                <div className="hs-label">骑行时长 · TIME</div>
                <div className="hs-value">
                  {fmtDur(totals.movingSec).split(' ')[0]}
                  <small>{fmtDur(totals.movingSec).split(' ')[1]}</small>
                </div>
              </div>
              <div className="hs-item">
                <div className="hs-label">平均速度 · SPEED</div>
                <div className="hs-value">
                  {fmtNum(totals.avgSpd, 1)}
                  <small>km/h</small>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- 关键指标 ---------- */}
        <section className="sec">
          <SectionHead
            index="01"
            eyebrow="OVERVIEW"
            title="这一年，你骑出了什么"
            desc="数据全部来自骑行文件本身；爬升、均速与心率已按去噪和时间加权口径重新计算，和码表原始读数可能略有出入。"
          />
          <div className="metric-grid">
            <MetricCard i="01" label="总里程" en="DISTANCE" value={fmtNum(totals.distM / 1000, 1)} unit="km" note={`≈ 绕地球 ${conv.earth.toFixed(3)} 圈`} />
            <MetricCard
              i="02"
              label="总爬升"
              en="ASCENT"
              value={fmtInt(totals.ascentM)}
              unit="m"
              note={totals.deviceAscentM ? `码表原始读数 ${fmtInt(totals.deviceAscentM)} m，已做平滑去噪` : '按海拔平滑 + 阈值累计'}
            />
            <MetricCard i="03" label="骑行时长" en="RIDE TIME" value={fmtDur(totals.movingSec)} unit="" note={`≈ ${conv.days.toFixed(2)} 个昼夜`} />
            <MetricCard i="04" label="平均速度" en="AVG SPEED" value={fmtNum(totals.avgSpd, 1)} unit="km/h" note={`最快单次 ${fmtNum(totals.fastest?.avgSpd ?? 0, 1)} km/h`} />
            <MetricCard
              i="05"
              label="平均心率"
              en="AVG HR"
              value={totals.avgHr > 0 ? fmtInt(totals.avgHr) : '—'}
              unit={totals.avgHr > 0 ? 'bpm' : ''}
              note={maxHr > 0 ? `最高冲上 ${maxHr} bpm` : '这份数据里没有心率记录'}
            />
            <MetricCard i="06" label="消耗热量" en="ENERGY" value={fmtInt(totals.kcal)} unit="kcal" note={`≈ ${fmtInt(conv.burgers)} 个巨无霸汉堡`} />
          </div>

          <div className="conv-strip">
            <div className="conv-item">
              <b>{conv.everest.toFixed(2)}</b>
              <span>座珠峰</span>
              <em>累计爬升 ÷ 珠峰高度</em>
            </div>
            <div className="conv-item">
              <b>{fmtInt(conv.laps)}</b>
              <span>圈标准操场</span>
              <em>一圈 400 米</em>
            </div>
            <div className="conv-item">
              <b>{conv.days.toFixed(2)}</b>
              <span>个昼夜不眠</span>
              <em>移动时长连续换算</em>
            </div>
            <div className="conv-item">
              <b>{fmtInt(conv.burgers)}</b>
              <span>个巨无霸</span>
              <em>约 550 kcal / 个</em>
            </div>
          </div>
        </section>

        {/* ---------- 骑行档案 ---------- */}
        <section className="sec">
          <SectionHead
            index="02"
            eyebrow="RIDE ARCHIVE"
            title="每一次出发，都算数"
            desc="点选任意一条，地图会飞到那次骑行，并把轨迹按速度（或心率、海拔）重新着色；也可以「轨迹回放」看一遍当时的路线。"
          />
          <div className="archive">
            <div className="ride-list">
              {sortedDesc.map((r) => {
                const on = mode === 'single' && selected?.id === r.id;
                return (
                  <div className="ride-card-wrap" key={r.id}>
                    <button className={`ride-card ${on ? 'on' : ''}`} onClick={() => selectRide(r.id)}>
                      <div className="rc-date">
                        <b>{fmtDotDate(r.startMs)}</b>
                        <span>
                          {weekday(r.startMs)} · {r.title}
                        </span>
                      </div>
                      <div className="rc-main">
                        <div className="rc-top">
                          <span className="rc-km">{fmtKm(r.distM, 1)}</span>
                          <span className="rc-unit">km</span>
                          <span className="rc-meta">
                            爬升 {r.ascentM} m · 均速 {fmtNum(r.avgSpd, 1)} · 均心 {r.avgHr > 0 ? r.avgHr : '—'}
                          </span>
                        </div>
                        <div className="rc-bar">
                          <i style={{ width: `${Math.max(4, (r.distM / maxDist) * 100)}%` }} />
                        </div>
                      </div>
                      <div className="rc-time">
                        <b>{fmtDur(r.movingSec).split(' ')[0]}</b>
                        <span>{fmtClock(r.startMs)} 出发</span>
                      </div>
                    </button>
                    <button
                      className="rc-del"
                      title="移除这条骑行"
                      aria-label="移除这条骑行"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRide(r.id);
                      }}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
              <div className="ride-list-note">
                共 {rides.length} 次 · 最长 {totals.longest ? fmtKm(totals.longest.distM, 1) : '—'} km · 最快均速{' '}
                {totals.fastest ? fmtNum(totals.fastest.avgSpd, 1) : '—'} km/h
              </div>
            </div>

            <div className="ride-detail">
              {selected && (
                <>
                  <div className="rd-head">
                    <div>
                      <div className="rd-title">
                        {fmtDotDate(selected.startMs)} <span>{selected.title}</span>
                      </div>
                      <div className="rd-sub">
                        {fmtClock(selected.startMs)} 出发 · 总耗时 {fmtDur(selected.elapsedSec)} · 平均气温{' '}
                        {selected.avgTemp != null ? `${Math.round(selected.avgTemp)}°C` : '—'} · 数据源 {selected.source}
                        {selected.device ? ` / ${selected.device}` : ''}
                      </div>
                    </div>
                    {mode === 'overlay' ? (
                      <button className="btn ghost sm" onClick={() => selectRide(selected.id)}>
                        在图上单看这次
                      </button>
                    ) : (
                      <button className="btn ghost sm" onClick={backToOverlay}>
                        回到叠加视图
                      </button>
                    )}
                  </div>
                  <ProfileChart ride={selected} />
                  <div className="rd-stats">
                    <div>
                      <span>里程</span>
                      <b>{fmtKm(selected.distM, 1)} km</b>
                    </div>
                    <div>
                      <span>爬升 / 下降</span>
                      <b>
                        {selected.ascentM} / {selected.descentM} m
                      </b>
                    </div>
                    <div>
                      <span>平均 / 最高速度</span>
                      <b>
                        {fmtNum(selected.avgSpd, 1)} / {fmtNum(selected.maxSpd, 1)} km/h
                      </b>
                    </div>
                    <div>
                      <span>平均 / 最高心率</span>
                      <b>{selected.avgHr > 0 ? `${selected.avgHr} / ${selected.maxHr} bpm` : '—'}</b>
                    </div>
                    <div>
                      <span>消耗热量</span>
                      <b>{fmtInt(selected.kcal)} kcal</b>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>

        {/* ---------- 年度节律 ---------- */}
        <section className="sec">
          <SectionHead
            index="03"
            eyebrow="RHYTHM"
            title="你的骑行，长什么样"
            desc="月度里程看节奏，心率区间看强度，速度分布看风格。导入一整年的数据后，这些图表才会真正填满。"
          />
          <div className="rhythm">
            <div className="card">
              <div className="card-head">
                <h3>月度里程</h3>
                <span>MONTHLY DISTANCE</span>
              </div>
              <MonthlyChart totals={totals} />
            </div>
            <div className="card">
              <div className="card-head">
                <h3>心率区间</h3>
                <span>HEART RATE ZONES</span>
              </div>
              <ZonesChart totals={totals} />
            </div>
            <div className="card">
              <div className="card-head">
                <h3>速度分布</h3>
                <span>SPEED PROFILE</span>
              </div>
              <HistChart totals={totals} />
            </div>
          </div>
        </section>

        {/* ---------- 海报工坊 ---------- */}
        <section className="sec" id="poster">
          <SectionHead
            index="04"
            eyebrow="POSTER STUDIO"
            title="把这一年，做成一张海报"
            desc="竖版 9:16 适合朋友圈长图，方版 1:1 适合九宫格单图。预设只管风格，开关逐项增减：只要路线、只要数据、不要标题都行。还能选透明底（PNG 直接叠到自己的照片上）、上传照片铺底，或把所有路线导出成「同时出发」的动画。"
          />
          <div className="poster-grid">
            <div className="poster-stage">
              {poster ? (
                <div className={`poster-shot ${posterStale ? 'stale' : ''} ${adjustOpen ? 'adjusting' : ''}`}>
                  <img src={poster.url} alt="骑行年度海报" className={posterOpts.bg === 'clear' ? 'alpha-bg' : ''} />
                  {!adjustOpen && (
                    <button className="pz-open" onClick={() => setAdjustOpen(true)} title="缩放、拖动海报里的路线画面，按你的构图导出">
                      <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden>
                        <path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        <circle cx="10" cy="10" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
                      </svg>
                      调整画面
                    </button>
                  )}
                  {adjustOpen && (
                    <PosterAdjust
                      rides={rides}
                      mode={mode}
                      active={active}
                      colorBy={colorBy}
                      transparent={posterOpts.bg !== 'dark'}
                      satellite={posterOpts.map && posterOpts.bg === 'dark'}
                      trackColor={trackColor}
                      photoUrl={posterOpts.bg === 'photo' && photo ? photo.url : null}
                      padTop={adjustPlan.mapPadding.top}
                      padBottom={adjustPlan.mapPadding.bottom}
                      padLeft={adjustPlan.mapPadding.left}
                      padRight={adjustPlan.mapPadding.right}
                      initialView={posterOpts.view ?? null}
                      onApply={(v) => {
                        setPosterOpts((o) => ({ ...o, view: v }));
                        setAdjustOpen(false);
                        setToast('已应用画面位置，正在重出海报…');
                      }}
                      onCancel={() => setAdjustOpen(false)}
                    />
                  )}
                </div>
              ) : (
                <div className="poster-empty">
                  <div className="pe-ring" />
                  <p>{posterBusy ? '正在渲染高清地图…' : '点击右侧「生成海报」'}</p>
                  <span>首次生成需要几秒钟加载卫星瓦片</span>
                </div>
              )}
              {posterBusy && poster && !animBusy && !adjustOpen && (
                <div className="poster-loading">
                  <div className="spinner" />
                  正在重新渲染…
                </div>
              )}
              {animBusy && (
                <div className="poster-loading anim-loading">
                  <div className="spinner" />
                  <div className="al-box">
                    <b>{animBusy.kind === 'gif' ? '正在合成 GIF 动图' : '正在录制 WebM 视频'}</b>
                    <span>{animBusy.label}</span>
                    <div className="al-bar">
                      <i style={{ width: `${Math.round(animBusy.progress * 100)}%` }} />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="poster-side">
              <div className="ps-block">
                <div className="ps-label">版式</div>
                <div className="fmt-row">
                  <button className={`fmt ${posterOpts.format === 'story' ? 'on' : ''}`} onClick={() => setFormat('story')}>
                    <i className="fmt-shape story" />
                    <div>
                      <b>竖版长图</b>
                      <span>1080 × 1920</span>
                    </div>
                  </button>
                  <button className={`fmt ${posterOpts.format === 'square' ? 'on' : ''}`} onClick={() => setFormat('square')}>
                    <i className="fmt-shape square" />
                    <div>
                      <b>方版单图</b>
                      <span>1080 × 1080</span>
                    </div>
                  </button>
                </div>
              </div>

              <div className="ps-block">
                <div className="ps-label">背景</div>
                <div className="seg-row">
                  <button className={`pill3 ${posterOpts.bg === 'dark' ? 'on' : ''}`} onClick={() => setBg('dark')}>
                    深色底
                  </button>
                  <button className={`pill3 ${posterOpts.bg === 'clear' ? 'on' : ''}`} onClick={() => setBg('clear')}>
                    透明底
                  </button>
                  <button className={`pill3 ${posterOpts.bg === 'photo' ? 'on' : ''}`} onClick={() => setBg('photo')}>
                    {photo ? '我的照片' : '上传照片'}
                  </button>
                </div>
                {photo && (
                  <div className="photo-row">
                    <img src={photo.url} alt="背景照片" />
                    <div className="photo-meta">
                      <b>{posterOpts.bg === 'photo' ? '照片正在铺底' : '照片已就绪'}</b>
                      <div>
                        <button className="linkish" onClick={() => photoInputRef.current?.click()}>
                          更换
                        </button>
                        <button className="linkish" onClick={removePhoto}>
                          移除
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                <div className="preset-hint">
                  {posterOpts.bg === 'clear' && '透明底：不铺底色，只导出轨迹与文字（自动加投影）；开启「路线周边地图」时路线周围还会带一圈卫星光晕。PNG 可直接叠到自己的照片或视频上。'}
                  {posterOpts.bg === 'dark' && '深色底：经典暗色海报；开启「路线周边地图」时只在轨迹周围铺一层卫星影像与城市名，不用整张底图，导出为不透明图。'}
                  {posterOpts.bg === 'photo' && '照片底：照片铺满画面并自动压暗，路线与文字叠在上面；动画建议用 WebM（GIF 只有 256 色）；不想露脸可配「仅路线」。'}
                </div>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) pickPhoto(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="ps-block">
                <div className="ps-label">轨迹颜色</div>
                <ColorDots value={trackColor} onChange={pickColor} />
                <div className="preset-hint">
                  路线的统一主色，地图、海报、透明底和动画共用。单次骑行按速度 / 心率 / 海拔着色时走渐变色，点色块会自动切到「单色」。
                </div>
              </div>

              <div className="ps-block">
                <div className="ps-label">画面位置</div>
                <div className="pz-side">
                  <button className="btn ghost sm2" disabled={!poster || !!animBusy} onClick={() => setAdjustOpen((v) => !v)}>
                    {adjustOpen ? '结束调整' : '调整画面（缩放 / 拖动）'}
                  </button>
                  <button
                    className="btn ghost sm2"
                    disabled={!posterOpts.view || !!animBusy}
                    onClick={() => {
                      setPosterOpts((o) => ({ ...o, view: null }));
                      setToast('已恢复默认取景，正在重出海报…');
                    }}
                  >
                    重置取景
                  </button>
                </div>
                <div className="preset-hint">
                  {posterOpts.view
                    ? `已自定义取景：缩放 ${posterOpts.view.zoom.toFixed(1)} · 导出的 PNG 与动画都会沿用这个画面。`
                    : '想放大路线、或把路线挪到海报里更合适的位置：点「调整画面」，在预览上拖动、滚轮缩放，再点「应用画面」重出海报。'}
                </div>
              </div>

              <div className="ps-block">
                <div className="ps-label">风格预设</div>
                <div className="preset-row">
                  {POSTER_PRESETS.map((p) => (
                    <button key={p.id} className={`preset ${preset === p.id ? 'on' : ''}`} title={p.hint} onClick={() => applyPreset(p.id)}>
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="preset-hint">
                  {preset === 'custom' ? '自定义组合 · 想留哪块就留哪块' : POSTER_PRESETS.find((p) => p.id === preset)?.hint}
                </div>

                <div className="ps-label mt">内容开关</div>
                <div className="sw-grid">
                  {TOGGLE_META.map((t) => {
                    const disabled = (t.key === 'badge' || t.key === 'city') && !posterOpts.map;
                    return (
                      <button
                        key={t.key}
                        className={`sw ${posterOpts[t.key] ? 'on' : ''}`}
                        disabled={disabled}
                        title={t.hint}
                        onClick={() => toggleOpt(t.key)}
                      >
                        <i />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ps-block">
                <div className="ps-label">动画导出 · 路线同时出发</div>
                <div className="dur-row">
                  <span>时长</span>
                  {[6, 8, 12].map((sec) => (
                    <button key={sec} className={`pill3 sm ${animDur === sec ? 'on' : ''}`} onClick={() => setAnimDur(sec)}>
                      {sec} 秒
                    </button>
                  ))}
                </div>
                <div className="dur-row">
                  <span>同发配色</span>
                  <button className={`pill3 sm ${!animSameColor ? 'on' : ''}`} onClick={() => setAnimSameColor(false)}>
                    多色区分
                  </button>
                  <button className={`pill3 sm ${animSameColor ? 'on' : ''}`} onClick={() => setAnimSameColor(true)}>
                    统一主色
                  </button>
                </div>
                <div className="anim-btns">
                  <button
                    className="btn ghost sm2"
                    disabled={!!animBusy}
                    title="GIF 动图（12.5 帧 / 秒；透明底自动保留透明通道）"
                    onClick={() => void runAnimExport('gif')}
                  >
                    下载 GIF 动图
                  </button>
                  <button
                    className="btn ghost sm2"
                    disabled={!!animBusy || posterOpts.bg === 'clear'}
                    title={posterOpts.bg === 'clear' ? '透明底请用 GIF；WebM 请切到深色底或我的照片' : '30 帧 / 秒的 WebM 视频'}
                    onClick={() => void runAnimExport('webm')}
                  >
                    下载 WebM 视频
                  </button>
                </div>
                <div className="preset-hint">
                  所有路线从各自起点按同一节奏生长，文字与数据保持不动；可选「多色区分」或「统一主色」。透明底动画只支持 GIF（1-bit 透明、实色轨迹，不带卫星光晕）；WebM 是 30 帧流畅视频，仅用于深色底或照片底。
                </div>
              </div>

              <div className="ps-actions">
                <button className="btn primary lg" disabled={posterBusy || !!animBusy} onClick={() => void generatePoster()}>
                  {posterBusy ? '生成中…' : poster ? '按当前设置重出海报' : '生成海报'}
                </button>
                <button className="btn ghost lg" disabled={!poster || posterBusy || !!animBusy} onClick={downloadPoster}>
                  下载 PNG{posterOpts.bg === 'clear' ? '（透明）' : ''}
                </button>
              </div>
              {posterStale && !posterBusy && (
                <div className="ps-warn">当前预览还是上一次的设置，点「按当前设置重出海报」刷新。</div>
              )}
              {posterMapFailed && !posterBusy && (
                <div className="ps-warn">
                  这次卫星底图瓦片没加载出来，海报已退回纯轨迹线稿。请检查网络或代理后点「按当前设置重出海报」重试。
                </div>
              )}
              <div className="ps-note">
                小提示：切换版式、背景、预设或任意开关都会自动重新渲染。照片只在本机浏览器里读取，不会上传；FIT / GPX 同样全程本地解析。
              </div>
            </div>
          </div>
        </section>

        <footer className="foot">
          <div className="foot-left">
            <span className="brand-name small">
              VELO<span>YEARBOOK</span>
            </span>
            <p>本地解析 FIT / GPX · 顽鹿运动账号同步（本机助手） · 卫星底图 Esri World Imagery</p>
          </div>
          <div className="foot-right">
            {totals.rides > 0 && (
              <span>
                已收录 {totals.rides} 次骑行 · 数据只保存在本机浏览器
              </span>
            )}
          </div>
        </footer>
      </main>

      {/* ---------- 浮层 ---------- */}
      {dragOver && (
        <div className="drop-veil">
          <div className="drop-box">
            <b>松手，导入骑行文件</b>
            <span>支持 .fit（Garmin / 迈金 / 顽鹿 / 黑鸟 / 行者…）与 .gpx，可一次拖入多个</span>
          </div>
        </div>
      )}
      {busy && (
        <div className="busy-pill">
          <div className="spinner sm" />
          正在解析 {busy.done + 1}/{busy.total} · {busy.name}
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
      <DataModal
        open={dataOpen}
        onClose={() => setDataOpen(false)}
        sources={sources}
        totalRides={rides.length}
        onRemoveSource={removeSource}
        onAddProvider={(p) => {
          setDataOpen(false);
          setSyncProvider(p);
        }}
        onAddFiles={() => {
          setDataOpen(false);
          fileRef.current?.click();
        }}
      />
      <SyncModal provider={syncProvider} open={!!syncProvider} onClose={() => setSyncProvider(null)} onImported={handleProviderImported} />
    </div>
  );
}

function format_poster_key(rides: Ride[]): string {
  return rides.map((r) => r.id).join(',');
}

function SectionHead({ index, eyebrow, title, desc }: { index: string; eyebrow: string; title: string; desc: string }) {
  return (
    <div className="sec-head">
      <div className="sec-index">
        <span>{index}</span>
        <em>{eyebrow}</em>
      </div>
      <h2>{title}</h2>
      <p>{desc}</p>
    </div>
  );
}

function MetricCard({ i, label, en, value, unit, note }: { i: string; label: string; en: string; value: string; unit: string; note: string }) {
  return (
    <div className="metric">
      <div className="metric-top">
        <span className="metric-i">{i}</span>
        <span className="metric-en">{en}</span>
      </div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      <div className="metric-note">{note}</div>
    </div>
  );
}

export type { Totals };
