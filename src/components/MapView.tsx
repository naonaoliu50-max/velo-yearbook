import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { ColorBy, Pt, Ride, ViewMode } from '../types';
import {
  bboxOf,
  buildStyle,
  emptyFC,
  initTrackLayers,
  reloadSatelliteLayer,
  satelliteTileStats,
  setAnimProgress,
  setAnimVisible,
  setTrackData,
} from '../lib/mapLayers';
import { buildAnimBase, buildAnimFrame, rideColorMap, syncedDistanceKm } from '../lib/anim';
import { CITIES } from '../data/cities';
import { shortCityName } from '../lib/placeLabels';

export interface AnimState {
  distKm: number;
  spd: number;
  hr: number;
  ele: number;
  progress: number;
  /** 是否为年度同发（多路线同时推进） */
  sync?: boolean;
  /** 同发路线条数 */
  count?: number;
}

export type SatStatus = 'off' | 'loading' | 'ok' | 'failed';

interface Props {
  rides: Ride[];
  mode: ViewMode;
  active: Ride | null;
  colorBy: ColorBy;
  /** 轨迹主色（叠加以外、单色模式以及同发动画的引线用） */
  trackColor: string;
  /** 是否显示卫星底图与城市名 */
  satellite: boolean;
  /** 报告卫星瓦片是否真正加载成功（外层用于提示网络/代理问题） */
  onSatStatus?: (s: SatStatus) => void;
  /** 同发动画是否统一用主色（false = 每条路线一种颜色） */
  animSameColor?: boolean;
  focusKey: string;
  animating: boolean;
  onAnimTick: (s: AnimState) => void;
  onAnimEnd: () => void;
}

function sampleAt(pts: Pt[], t: number): { lon: number; lat: number; idx: number } {
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = b.t - a.t;
  const k = span > 0 ? Math.max(0, Math.min(1, (t - a.t) / span)) : 0;
  return { lon: a.lon + (b.lon - a.lon) * k, lat: a.lat + (b.lat - a.lat) * k, idx: lo };
}

export default function MapView({
  rides,
  mode,
  active,
  colorBy,
  trackColor,
  satellite,
  onSatStatus,
  animSameColor = false,
  focusKey,
  animating,
  onAnimTick,
  onAnimEnd,
}: Props) {
  const holder = useRef<HTMLDivElement | null>(null);
  const cityRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [satFailed, setSatFailed] = useState(false);
  const tickRef = useRef(onAnimTick);
  const endRef = useRef(onAnimEnd);
  const satCb = useRef(onSatStatus);
  tickRef.current = onAnimTick;
  endRef.current = onAnimEnd;
  satCb.current = onSatStatus;

  useEffect(() => {
    if (!holder.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: holder.current,
      style: buildStyle(),
      center: [110.5, 21.5],
      zoom: 6.4,
      minZoom: 3,
      maxZoom: 18,
      attributionControl: false,
      fadeDuration: 120,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    // 注意：不能等 'load'——只要有一张卫星瓦片请求失败（离线/代理拦截），
    // MapLibre 的 'load' 可能永远不触发，整张地图会连轨迹都不显示。
    // 样式就绪（style.load）就能挂图层；瓦片问题由下面的健康检查单独处理。
    let cancelled = false;
    let inited = false;
    const boot = () => {
      if (cancelled || inited) return;
      inited = true;
      initTrackLayers(map);
      setReady(true);
    };
    if (map.isStyleLoaded()) boot();
    else map.once('style.load', boot);
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(holder.current);
    return () => {
      cancelled = true;
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 数据同步
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setTrackData(map, rides, mode, active, colorBy, trackColor);
  }, [rides, mode, active, colorBy, trackColor, ready]);

  // 卫星底图开关
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getLayer('sat')) return;
    map.setLayoutProperty('sat', 'visibility', satellite ? 'visible' : 'none');
  }, [satellite, ready]);

  // 卫星瓦片健康检查：加载失败时自动重拉一次，仍失败则通知外层提示检查网络/代理
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!satellite) {
      setSatFailed(false);
      satCb.current?.('off');
      return;
    }
    let cancelled = false;
    let retried = false;
    let timer = 0;
    const report = (s: SatStatus) => {
      if (cancelled) return;
      setSatFailed(s === 'failed');
      satCb.current?.(s);
    };
    setSatFailed(false);
    satCb.current?.('loading');

    const evaluate = () => {
      if (cancelled) return;
      const st = satelliteTileStats(map);
      if (st.loaded > 0) {
        report('ok');
        return;
      }
      if (st.pending > 0) {
        timer = window.setTimeout(evaluate, 1200);
        return;
      }
      if (st.errored > 0 && !retried) {
        retried = true;
        reloadSatelliteLayer(map);
        map.triggerRepaint();
        timer = window.setTimeout(evaluate, 1600);
        return;
      }
      report('failed');
    };
    const onIdle = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(evaluate, 120);
    };
    map.on('idle', onIdle);
    timer = window.setTimeout(evaluate, 600);
    const hard = window.setTimeout(() => {
      if (cancelled) return;
      const st = satelliteTileStats(map);
      if (st.loaded > 0) report('ok');
      else if (st.pending === 0) report('failed');
    }, 14000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(hard);
      map.off('idle', onIdle);
    };
  }, [satellite, ready, focusKey]);

  // 城市名标注：跟随地图视口实时摆放，自动避让重叠
  useEffect(() => {
    const map = mapRef.current;
    const layer = cityRef.current;
    if (!map || !ready || !layer) return;
    let raf = 0;
    const render = () => {
      raf = 0;
      if (!satellite || satFailed) {
        layer.replaceChildren();
        return;
      }
      const el = holder.current;
      if (!el) return;
      const W = el.clientWidth;
      const H = el.clientHeight;
      const b = map.getBounds();
      const zoom = map.getZoom();
      const cand: { name: string; x: number; y: number; rank: number }[] = [];
      for (const [name, lon, lat, rank] of CITIES) {
        // 视野很大（跨省）时只标城市，不放区县，免得满屏密密麻麻
        if (rank >= 3 && zoom < 8) continue;
        if (lon < b.getWest() || lon > b.getEast() || lat < b.getSouth() || lat > b.getNorth()) continue;
        const p = map.project([lon, lat]);
        if (p.x < 50 || p.x > W - 50 || p.y < 70 || p.y > H - 160) continue;
        cand.push({ name: shortCityName(name), x: p.x, y: p.y, rank });
      }
      cand.sort((a, c) => a.rank - c.rank);
      const kept: typeof cand = [];
      const rects: [number, number, number, number][] = [];
      for (const c of cand) {
        if (kept.length >= 12) break;
        const fs = c.rank === 1 ? 13 : c.rank === 2 ? 11.5 : 10.5;
        const half = (c.name.length * fs + 20) / 2;
        const r: [number, number, number, number] = [c.x - half, c.y - 11, c.x + half, c.y + 11];
        if (rects.some((q) => !(r[2] < q[0] || r[0] > q[2] || r[3] < q[1] || r[1] > q[3]))) continue;
        rects.push(r);
        kept.push(c);
      }
      const frag = document.createDocumentFragment();
      for (const c of kept) {
        const d = document.createElement('span');
        d.className = `city-tag r${Math.min(2, c.rank)}`;
        d.textContent = c.name;
        d.style.left = `${Math.round(c.x)}px`;
        d.style.top = `${Math.round(c.y)}px`;
        frag.appendChild(d);
      }
      layer.replaceChildren(frag);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(render);
    };
    map.on('move', schedule);
    map.on('resize', schedule);
    schedule();
    return () => {
      map.off('move', schedule);
      map.off('resize', schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ready, satellite, satFailed, mode, active, rides, focusKey]);

  // 视角适配
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const list = mode === 'single' && active ? [active] : rides;
    const bb = bboxOf(list);
    if (!bb) return;
    const mobile = (holder.current?.clientWidth ?? 1000) < 640;
    map.fitBounds(bb, {
      padding:
        mode === 'single'
          ? { top: mobile ? 110 : 96, bottom: mobile ? 170 : 150, left: mobile ? 30 : 80, right: mobile ? 30 : 80 }
          : { top: mobile ? 150 : 110, bottom: mobile ? 190 : 160, left: mobile ? 30 : 70, right: mobile ? 30 : 70 },
      duration: 1100,
      maxZoom: mode === 'single' ? 15.2 : 13.2,
    });
  }, [mode, active, rides, ready, focusKey]);

  // 轨迹回放（单次）与年度同发（多条路线从各自起点同时生长）
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('dot') as any;
    if (!src) return;

    if (!animating) {
      src.setData(emptyFC());
      setAnimVisible(map, false);
      setAnimProgress(map, { live: emptyFC(), heads: emptyFC() });
      (map.getSource('animBase') as any)?.setData(emptyFC());
      return;
    }

    if (mode === 'single' && active) {
      const pts = active.pts;
      const maxT = pts[pts.length - 1].t;
      const duration = 17000;
      const t0 = performance.now();
      let raf = 0;
      let lastTick = 0;
      const step = (now: number) => {
        const progress = Math.min(1, (now - t0) / duration);
        const curT = progress * maxT;
        const s = sampleAt(pts, curT);
        const p = pts[s.idx];
        src.setData({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }],
        });
        if (now - lastTick > 60 || progress === 1) {
          lastTick = now;
          const near = pts[Math.min(pts.length - 1, s.idx + 1)];
          const hr = p.h || near.h || 0;
          tickRef.current({ distKm: p.d / 1000, spd: near.v, hr, ele: p.e, progress });
        }
        if (progress < 1) {
          raf = requestAnimationFrame(step);
        } else {
          endRef.current();
        }
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    }

    // ---- 年度同发：所有骑行从各自起点同时出发、同一进度推进 ----
    const list = [...rides].sort((a, b) => a.startMs - b.startMs);
    if (!list.length) return;
    const colors = rideColorMap(list, animSameColor ? trackColor : null);
    setAnimVisible(map, true);
    (map.getSource('animBase') as any)?.setData(buildAnimBase(list, colors));
    const duration = 17000;
    const t0 = performance.now();
    let raf = 0;
    let lastTick = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - t0) / duration);
      setAnimProgress(map, buildAnimFrame(list, progress, colors));
      if (now - lastTick > 70 || progress === 1) {
        lastTick = now;
        tickRef.current({
          distKm: syncedDistanceKm(list, progress),
          spd: 0,
          hr: 0,
          ele: 0,
          progress,
          sync: true,
          count: list.length,
        });
      }
      if (progress < 1) raf = requestAnimationFrame(step);
      else endRef.current();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [animating, mode, active, rides, ready, animSameColor, trackColor]);

  return (
    <div className="map" ref={holder}>
      <div className="map-cities" ref={cityRef} aria-hidden />
    </div>
  );
}
