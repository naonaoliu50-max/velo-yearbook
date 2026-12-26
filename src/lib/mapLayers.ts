import type { Map as MlMap } from 'maplibre-gl';
import type { ColorBy, Pt, Ride as RideT } from '../types';
import { hexToRgb, rampColor } from './util';

export const SATELLITE_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];

/** 卫星影像源定义（交互地图、海报光晕、瓦片重载共用） */
export const SAT_SOURCE = {
  type: 'raster' as const,
  tiles: SATELLITE_TILES,
  tileSize: 256,
  maxzoom: 19,
  attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
};

/** 卫星影像图层（低饱和 + 压暗，融进暗色海报） */
export function satLayer() {
  return {
    id: 'sat',
    type: 'raster' as const,
    source: 'sat',
    paint: {
      'raster-saturation': -0.26,
      'raster-contrast': 0.12,
      'raster-brightness-min': 0.02,
      'raster-brightness-max': 0.74,
      'raster-opacity': 0.97,
    },
  };
}

export const VOLT = '#D6FF3F';
export const VOLT_CORE = '#E6FF7A';
export const ORANGE = '#FF6A3D';
const CORE_OVERLAY = '#E9FF8A';

/**
 * 底图样式：
 * - transparent=false：暗色低饱和卫星影像（暗色海报、照片底都不需要它）
 * - transparent=true ：不要卫星底图，只保留可透明输出的轨迹矢量层（透明底海报 / 叠照片动画用）
 */
export function buildStyle(transparent = false, opts: { alphaBg?: boolean } = {}): any {
  if (transparent) {
    return {
      version: 8,
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': 'rgba(0,0,0,0)' } }],
    };
  }
  return {
    version: 8,
    sources: {
      sat: SAT_SOURCE,
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': opts.alphaBg ? 'rgba(0,0,0,0)' : '#070b10' } },
      satLayer(),
    ],
  };
}

/** 统计地图上卫星瓦片的状态：loaded > 0 才算真的有影像可用 */
export function satelliteTileStats(map: MlMap): { loaded: number; errored: number; pending: number; total: number } {
  try {
    const cache = (map as any).style?.sourceCaches?.sat;
    const tiles = cache?._tiles ?? {};
    let loaded = 0;
    let errored = 0;
    let pending = 0;
    const total = Object.keys(tiles).length;
    for (const k of Object.keys(tiles)) {
      const st = tiles[k]?.state;
      if (st === 'loaded') loaded++;
      else if (st === 'errored') errored++;
      else pending++;
    }
    return { loaded, errored, pending, total };
  } catch {
    return { loaded: 0, errored: 0, pending: 0, total: 0 };
  }
}

/** 重建卫星源与图层（瓦片请求失败后强制重新拉取一次） */
export function reloadSatelliteLayer(map: MlMap) {
  try {
    if (map.getLayer('sat')) map.removeLayer('sat');
    if (map.getSource('sat')) map.removeSource('sat');
    if (map.getSource('tracks')) {
      map.addSource('sat', SAT_SOURCE);
      const before = ['tracks-glow', 'tracks-line', 'tracks-top', 'ends-circle'].find((id) => map.getLayer(id));
      map.addLayer(satLayer(), before);
    } else {
      map.addSource('sat', SAT_SOURCE);
      map.addLayer(satLayer());
    }
  } catch {
    /* 重建失败时保持现状，由调用方判断是否可用 */
  }
}

const RAMP_SPEED: [number, string][] = [
  [0, '#3D7BFF'],
  [0.22, '#2FD8FF'],
  [0.48, '#C8FF3D'],
  [0.74, '#FFC53D'],
  [1, '#FF5A2A'],
];
const RAMP_HR: [number, string][] = [
  [0, '#3D8BFF'],
  [0.3, '#3ED6E8'],
  [0.55, '#D6FF3F'],
  [0.78, '#FFB020'],
  [1, '#FF4A2E'],
];
const RAMP_ELE: [number, string][] = [
  [0, '#2E7BFF'],
  [0.35, '#2ED3C6'],
  [0.62, '#D6FF3F'],
  [0.82, '#FFC53D'],
  [1, '#FF6A2A'],
];
const SPEED_DOMAIN: [number, number] = [8, 46];
const HR_DOMAIN: [number, number] = [105, 188];

export function colorScale(colorBy: ColorBy, ride: RideT, solidColor = VOLT): (p: Pt) => string {
  if (colorBy === 'solid') return () => solidColor;
  if (colorBy === 'speed') {
    const [a, b] = SPEED_DOMAIN;
    return (p) => rampColor(RAMP_SPEED, (p.v - a) / (b - a));
  }
  if (colorBy === 'hr') {
    const [a, b] = HR_DOMAIN;
    return (p) => rampColor(RAMP_HR, ((p.h > 0 ? p.h : a) - a) / (b - a));
  }
  const es = ride.samples.length ? ride.samples.map((s) => s.e) : ride.pts.map((p) => p.e);
  const lo = Math.min(...es);
  const hi = Math.max(...es);
  const span = Math.max(hi - lo, 1);
  return (p) => rampColor(RAMP_ELE, (p.e - lo) / span);
}

export function legendStops(colorBy: ColorBy, ride: RideT | null, solidColor = VOLT): { color: string; label: string }[] {
  if (colorBy === 'solid') return [{ color: solidColor, label: '单色' }];
  if (colorBy === 'speed') {
    return [
      { color: '#3D7BFF', label: '8' },
      { color: '#2FD8FF', label: '16' },
      { color: '#C8FF3D', label: '28' },
      { color: '#FFC53D', label: '38' },
      { color: '#FF5A2A', label: '46+' },
    ];
  }
  if (colorBy === 'hr') {
    return [
      { color: '#3D8BFF', label: '105' },
      { color: '#3ED6E8', label: '125' },
      { color: '#D6FF3F', label: '145' },
      { color: '#FFB020', label: '165' },
      { color: '#FF4A2E', label: '188' },
    ];
  }
  const es = ride ? ride.samples.map((s) => s.e) : [];
  const lo = es.length ? Math.round(Math.min(...es)) : 0;
  const hi = es.length ? Math.round(Math.max(...es)) : 100;
  return [
    { color: '#2E7BFF', label: `${lo}m` },
    { color: '#2ED3C6', label: `${Math.round(lo + (hi - lo) * 0.35)}m` },
    { color: '#D6FF3F', label: `${Math.round(lo + (hi - lo) * 0.62)}m` },
    { color: '#FFC53D', label: `${Math.round(lo + (hi - lo) * 0.82)}m` },
    { color: '#FF6A2A', label: `${hi}m` },
  ];
}

/** 轨迹是否出现 GPS 跳点（需要断线） */
function isJump(a: Pt, b: Pt): boolean {
  const dt = Math.max(1, b.t - a.t);
  const dLat = (b.lat - a.lat) * 111320;
  const dLon = (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  const dist = Math.hypot(dLat, dLon);
  return dist > Math.max(400, dt * 30);
}

function pushLine(features: any[], coords: number[][], props: any = {}) {
  if (coords.length >= 2) {
    features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
  }
}

/** 叠加模式：所有轨迹同色，靠 alpha 叠加让重合路段自然变亮 */
export function overlayFC(rides: RideT[], color?: string): any {
  const features: any[] = [];
  const props = color ? { c: color } : {};
  for (const r of rides) {
    let cur: number[][] = [];
    let prev: Pt | null = null;
    for (const p of r.pts) {
      if (prev && (isJump(prev, p) || (p.seg ?? 0) !== (prev.seg ?? 0))) {
        pushLine(features, cur, props);
        cur = [];
      }
      cur.push([p.lon, p.lat]);
      prev = p;
    }
    pushLine(features, cur, props);
  }
  return { type: 'FeatureCollection', features };
}

/** 单次模式：按速度 / 心率 / 海拔连续着色，颜色相同的相邻段合并成一条线 */
export function coloredFC(ride: RideT, colorBy: ColorBy, solidColor = VOLT): any {
  const color = colorScale(colorBy, ride, solidColor);
  const features: any[] = [];
  const Q = 30;
  const bucketOf = (p: Pt) => {
    const col = color(p);
    const [r, g, b] = hexToRgb(col);
    return `${col}|${r + g + b}`;
  };
  let cur: number[][] = [];
  let curBucket = '';
  let prev: Pt | null = null;
  for (const p of ride.pts) {
    const bk = bucketOf(p);
    const segBreak = !!prev && (prev.seg ?? 0) !== (p.seg ?? 0);
    if (prev && (bk !== curBucket || segBreak || isJump(prev, p))) {
      if (cur.length >= 2) {
        // 同段内换色时把断点共享出去，保证线段首尾相接；跨段则彻底断开
        pushLine(features, cur, { c: color(prev) });
      }
      cur = segBreak ? [] : [[prev.lon, prev.lat]];
    }
    cur.push([p.lon, p.lat]);
    curBucket = bk;
    prev = p;
  }
  if (cur.length >= 2 && prev) pushLine(features, cur, { c: color(prev) });
  void Q;
  return { type: 'FeatureCollection', features };
}

export function endPointsFC(ride: RideT | null): any {
  if (!ride || ride.pts.length < 2) return { type: 'FeatureCollection', features: [] };
  const a = ride.pts[0];
  const b = ride.pts[ride.pts.length - 1];
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } },
      { type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } },
    ],
  };
}

/** 叠加模式：每次骑行的起点与终点各放一个点，远景下也能看清出发过哪儿 */
export function overlayEndsFC(rides: RideT[]): any {
  const features: any[] = [];
  for (const r of rides) {
    if (r.pts.length < 2) continue;
    const a = r.pts[0];
    const b = r.pts[r.pts.length - 1];
    features.push({ type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } });
    features.push({ type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } });
  }
  return { type: 'FeatureCollection', features };
}

export function emptyFC(): any {
  return { type: 'FeatureCollection', features: [] };
}

export function bboxOf(rides: RideT[]): [[number, number], [number, number]] | null {
  let w = 180;
  let s = 90;
  let e = -180;
  let n = -90;
  for (const r of rides) {
    for (const p of r.pts) {
      if (p.lon < w) w = p.lon;
      if (p.lon > e) e = p.lon;
      if (p.lat < s) s = p.lat;
      if (p.lat > n) n = p.lat;
    }
  }
  if (w > e) return null;
  return [
    [w, s],
    [e, n],
  ];
}

/** 给地图装上轨迹数据源与图层（交互地图与海报截图共用） */
export function initTrackLayers(map: MlMap) {
  if (!map.getSource('tracks')) {
    map.addSource('tracks', { type: 'geojson', data: emptyFC() });
  }
  if (!map.getSource('dot')) {
    map.addSource('dot', { type: 'geojson', data: emptyFC() });
  }
  if (!map.getSource('ends')) {
    map.addSource('ends', { type: 'geojson', data: emptyFC() });
  }
  const add = (id: string, layer: any) => {
    if (!map.getLayer(id)) map.addLayer(layer);
  };
  add('tracks-glow', {
    id: 'tracks-glow',
    type: 'line',
    source: 'tracks',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['coalesce', ['get', 'c'], VOLT],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4.5, 9, 9, 12, 15, 15, 24, 17, 36],
      'line-blur': 10,
      'line-opacity': 0.24,
    },
  });
  add('tracks-line', {
    id: 'tracks-line',
    type: 'line',
    source: 'tracks',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['coalesce', ['get', 'c'], CORE_OVERLAY],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.9, 9, 2.5, 12, 3.3, 15, 5, 17, 7.5],
      'line-opacity': 0.4,
    },
  });
  add('tracks-top', {
    id: 'tracks-top',
    type: 'line',
    source: 'tracks',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['coalesce', ['get', 'c'], '#FFFFFF'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.9, 17, 1.6],
      'line-opacity': 0.55,
      'line-blur': 0.6,
    },
  });
  add('ends-circle', {
    id: 'ends-circle',
    type: 'circle',
    source: 'ends',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 14, 6.5],
      'circle-color': ['match', ['get', 'k'], 'start', '#0A0D10', ORANGE],
      'circle-stroke-color': ['match', ['get', 'k'], 'start', VOLT, '#FFFFFF'],
      'circle-stroke-width': 2,
    },
  });
  add('dot-glow', {
    id: 'dot-glow',
    type: 'circle',
    source: 'dot',
    paint: { 'circle-radius': 16, 'circle-color': VOLT, 'circle-opacity': 0.28, 'circle-blur': 1 },
  });
  add('dot-core', {
    id: 'dot-core',
    type: 'circle',
    source: 'dot',
    paint: { 'circle-radius': 5, 'circle-color': '#FFFFFF', 'circle-stroke-color': VOLT, 'circle-stroke-width': 2.5 },
  });

  // ---- 年度轨迹「同发」动画图层：底层为完整暗线，亮线是已走过的部分，头部一个发光点 ----
  if (!map.getSource('animBase')) map.addSource('animBase', { type: 'geojson', data: emptyFC() });
  if (!map.getSource('animLive')) map.addSource('animLive', { type: 'geojson', data: emptyFC() });
  if (!map.getSource('animHead')) map.addSource('animHead', { type: 'geojson', data: emptyFC() });
  const al = { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' };
  add('anim-base', {
    id: 'anim-base',
    type: 'line',
    source: 'animBase',
    layout: al,
    paint: {
      'line-color': ['coalesce', ['get', 'c'], '#FFFFFF'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.1, 9, 1.5, 12, 2.2, 15, 3.4, 17, 4.6],
      'line-opacity': 0.18,
    },
  });
  add('anim-glow', {
    id: 'anim-glow',
    type: 'line',
    source: 'animLive',
    layout: al,
    paint: {
      'line-color': ['coalesce', ['get', 'c'], VOLT],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 9, 9, 14, 12, 20, 15, 28, 17, 40],
      'line-blur': 10,
      'line-opacity': 0.32,
    },
  });
  add('anim-live', {
    id: 'anim-live',
    type: 'line',
    source: 'animLive',
    layout: al,
    paint: {
      'line-color': ['coalesce', ['get', 'c'], VOLT],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.4, 9, 3.2, 12, 4.2, 15, 6, 17, 8.5],
      'line-opacity': 0.96,
    },
  });
  add('anim-head-glow', {
    id: 'anim-head-glow',
    type: 'circle',
    source: 'animHead',
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': 15,
      'circle-color': ['coalesce', ['get', 'c'], VOLT],
      'circle-opacity': 0.4,
      'circle-blur': 1,
    },
  });
  add('anim-head-core', {
    id: 'anim-head-core',
    type: 'circle',
    source: 'animHead',
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': 5,
      'circle-color': '#FFFFFF',
      'circle-stroke-color': ['coalesce', ['get', 'c'], VOLT],
      'circle-stroke-width': 2.5,
    },
  });
}

const TRACK_LAYERS = ['tracks-glow', 'tracks-line', 'tracks-top', 'ends-circle'];
const ANIM_LAYERS = ['anim-base', 'anim-glow', 'anim-live', 'anim-head-glow', 'anim-head-core'];

/** 切换普通轨迹图层与同发动画图层（动画期间隐藏常驻轨迹） */
export function setAnimVisible(map: MlMap, on: boolean) {
  const tv = on ? 'none' : 'visible';
  for (const id of TRACK_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', tv);
  const av = on ? 'visible' : 'none';
  for (const id of ANIM_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', av);
}

export function setAnimData(map: MlMap, data: { base: any; live: any; heads: any }) {
  (map.getSource('animBase') as any)?.setData(data.base);
  (map.getSource('animLive') as any)?.setData(data.live);
  (map.getSource('animHead') as any)?.setData(data.heads);
}

export function setAnimProgress(map: MlMap, frame: { live: any; heads: any }) {
  (map.getSource('animLive') as any)?.setData(frame.live);
  (map.getSource('animHead') as any)?.setData(frame.heads);
}

/** flat=true 关闭光晕并加粗实线：给 1-bit 透明的 GIF 导出保持干净边缘 */
export function setAnimFlat(map: MlMap, flat: boolean) {
  if (!map.getLayer('anim-glow')) return;
  map.setPaintProperty('anim-glow', 'line-opacity', flat ? 0 : 0.32);
  map.setPaintProperty('anim-head-glow', 'circle-opacity', flat ? 0 : 0.4);
  // 1-bit 透明的 GIF 里半透明底纹会被整条吞掉，干脆隐藏“未走到”的暗线，只留干净的亮线与头部圆点
  map.setPaintProperty('anim-base', 'line-opacity', flat ? 0 : 0.18);
  map.setPaintProperty(
    'anim-live',
    'line-width',
    flat
      ? ['interpolate', ['linear'], ['zoom'], 6, 2.8, 9, 3.6, 12, 4.8, 15, 6.6, 17, 9]
      : ['interpolate', ['linear'], ['zoom'], 6, 2.4, 9, 3.2, 12, 4.2, 15, 6, 17, 8.5],
  );
  map.setPaintProperty(
    'anim-base',
    'line-width',
    flat
      ? ['interpolate', ['linear'], ['zoom'], 6, 1.3, 9, 1.8, 12, 2.6, 15, 4, 17, 5.4]
      : ['interpolate', ['linear'], ['zoom'], 6, 1.1, 9, 1.5, 12, 2.2, 15, 3.4, 17, 4.6],
  );
}

/** 把用户选的主色同步到各图层（单次渐变轨迹的要素自带 c 属性，会优先用自己的颜色） */
export function applyTrackColor(map: MlMap, color: string) {
  const c = ['coalesce', ['get', 'c'], color];
  if (map.getLayer('tracks-glow')) map.setPaintProperty('tracks-glow', 'line-color', c);
  if (map.getLayer('tracks-line')) map.setPaintProperty('tracks-line', 'line-color', c);
  if (map.getLayer('tracks-top')) map.setPaintProperty('tracks-top', 'line-color', ['coalesce', ['get', 'c'], '#FFFFFF']);
  if (map.getLayer('ends-circle')) {
    map.setPaintProperty('ends-circle', 'circle-stroke-color', ['match', ['get', 'k'], 'start', color, '#FFFFFF']);
  }
  for (const id of ['anim-base', 'anim-glow', 'anim-live']) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', c);
  }
  if (map.getLayer('anim-head-glow')) map.setPaintProperty('anim-head-glow', 'circle-color', c);
  if (map.getLayer('anim-head-core')) {
    map.setPaintProperty('anim-head-core', 'circle-stroke-color', c);
  }
}

export function applyTrackPaint(map: MlMap, mode: 'overlay' | 'single', colorBy: ColorBy, solidColor = VOLT) {
  if (!map.getLayer('tracks-line')) return;
  applyTrackColor(map, solidColor);
  if (mode === 'overlay') {
    map.setPaintProperty('tracks-line', 'line-opacity', 0.5);
    map.setPaintProperty('tracks-line', 'line-width', ['interpolate', ['linear'], ['zoom'], 6, 1.9, 9, 2.5, 12, 3.3, 15, 5, 17, 7.5]);
    map.setPaintProperty('tracks-top', 'line-opacity', 0.55);
    map.setPaintProperty('tracks-top', 'line-width', ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.9, 17, 1.6]);
    map.setPaintProperty('tracks-glow', 'line-opacity', 0.3);
    map.setPaintProperty('tracks-glow', 'line-blur', 10);
  } else {
    map.setPaintProperty('tracks-line', 'line-opacity', 0.96);
    map.setPaintProperty('tracks-line', 'line-width', ['interpolate', ['linear'], ['zoom'], 9, 2.2, 12, 3.4, 15, 5.4, 17, 8]);
    map.setPaintProperty('tracks-top', 'line-opacity', 0.46);
    map.setPaintProperty('tracks-top', 'line-width', ['interpolate', ['linear'], ['zoom'], 11, 0.6, 15, 1.6]);
    map.setPaintProperty('tracks-glow', 'line-opacity', 0.42);
    map.setPaintProperty('tracks-glow', 'line-blur', 14);
  }
  void colorBy;
}

/** 同步轨迹数据到地图（交互地图与海报截图共用） */
export function setTrackData(
  map: MlMap,
  rides: RideT[],
  mode: 'overlay' | 'single',
  active: RideT | null,
  colorBy: ColorBy,
  solidColor = VOLT,
) {
  const src = map.getSource('tracks') as any;
  const ends = map.getSource('ends') as any;
  if (!src || !ends) return;
  if (mode === 'single' && active) {
    src.setData(coloredFC(active, colorBy, solidColor));
    ends.setData(endPointsFC(active));
  } else {
    src.setData(overlayFC(rides, solidColor));
    ends.setData(overlayEndsFC(rides));
  }
  applyTrackPaint(map, mode, colorBy, solidColor);
}
