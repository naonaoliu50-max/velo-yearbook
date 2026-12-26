import maplibregl from 'maplibre-gl';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import type { ColorBy, Ride, ViewMode } from '../types';
import type { Totals } from './stats';
import {
  bboxOf,
  buildStyle,
  initTrackLayers,
  setAnimFlat,
  setAnimProgress,
  setAnimVisible,
} from './mapLayers';
import { buildAnimBase, buildAnimFrame, rideColorMap } from './anim';
import {
  SQUARE_H,
  STORY_H,
  applyPosterView,
  captureHaloMap,
  drawCityLabels,
  drawPhotoCover,
  drawTextLayer,
  hasTextBlocks,
  paintDarkBackdrop,
  paintPhotoScrim,
  paintSatelliteFades,
  planFor,
  type MapHaloCapture,
  type PosterOptions,
} from './poster';

export interface AnimExportInput {
  rides: Ride[];
  totals: Totals;
  mode: ViewMode;
  active: Ride | null;
  colorBy: ColorBy;
  options: PosterOptions;
  photo: HTMLImageElement | null;
  /** 轨迹主色（同发统一配色时所有路线都用它） */
  trackColor?: string;
  /** 同发是否统一用主色（false = 每条路线一种颜色） */
  sameColor?: boolean;
  format: 'gif' | 'webm';
  durationSec?: number;
  onProgress?: (p: number, label?: string) => void;
}

export interface AnimExportResult {
  blob: Blob;
  filename: string;
  ext: 'gif' | 'webm';
  width: number;
  height: number;
}

/** 把 RGBA 像素编码为一帧 GIF 索引图：透明 GIF 走 1-bit alpha，第 0 号色固定留给透明 */
function encodeTransparentFrame(data: Uint8ClampedArray, count: number) {
  let n = 0;
  for (let i = 0; i < count; i++) if (data[i * 4 + 3] >= 128) n++;
  const opaque = new Uint8ClampedArray(Math.max(1, n) * 4);
  let k = 0;
  for (let i = 0; i < count; i++) {
    if (data[i * 4 + 3] >= 128) {
      opaque[k * 4] = data[i * 4];
      opaque[k * 4 + 1] = data[i * 4 + 1];
      opaque[k * 4 + 2] = data[i * 4 + 2];
      opaque[k * 4 + 3] = 255;
      k++;
    }
  }
  const pal = quantize(opaque, 255, { format: 'rgb565' });
  const palette = [[0, 0, 0], ...pal];
  const opaqueIdx = applyPalette(opaque, pal, 'rgb565');
  const index = new Uint8Array(count);
  let oi = 0;
  for (let i = 0; i < count; i++) {
    if (data[i * 4 + 3] >= 128) index[i] = opaqueIdx[oi++] + 1;
    else index[i] = 0;
  }
  return { palette, index };
}

function encodeOpaqueFrame(data: Uint8ClampedArray) {
  const palette = quantize(data, 256, { format: 'rgb565' });
  const index = applyPalette(data, palette, 'rgb565');
  return { palette, index };
}

/** 等 MapLibre 把新数据真正画到画布上（导出逐帧时用） */
function nextRender(map: maplibregl.Map): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      map.off('render', finish);
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(finish, 180);
    map.once('render', finish);
    map.triggerRepaint();
  });
}

export async function exportAnimation(input: AnimExportInput): Promise<AnimExportResult> {
  const { rides, totals, colorBy, options: o, photo, format, durationSec = 8, onProgress } = input;
  const story = o.format === 'story';
  const W = 1080;
  const H = story ? STORY_H : SQUARE_H;
  const plan = planFor(o, story, H);

  const transparent = o.bg === 'clear';
  const photoBg = o.bg === 'photo' && !!photo;
  const light = transparent || photoBg;
  if (format === 'webm' && transparent) {
    throw new Error('透明底动画请导出 GIF；WebM 视频请选深色底或我的照片');
  }

  const trackColor = input.trackColor || '#D6FF3F';
  const list = [...rides].sort((a, b) => a.startMs - b.startMs);
  if (!list.length) throw new Error('没有可用的骑行数据');
  const colors = rideColorMap(list, input.sameColor ? trackColor : null);

  // 导出像素尺寸（逻辑坐标仍是 1080 × H，通过 pixelRatio 缩到目标宽度）
  // 带文字/数据的 GIF 用 540 宽，纯路线 GIF 用 432 宽控制体积；视频统一 720
  const hasText = hasTextBlocks(o);
  const outW = format === 'gif' ? (hasText ? 540 : 432) : 720;
  const outH = Math.round((outW * H) / W);
  const scale = outW / W;
  const flat = format === 'gif' && transparent;
  // 透明 GIF 只有 1-bit 透明，卫星光晕会被量化成毛边，所以这种组合只保留干净的矢量轨迹
  const haloOn = o.map && !flat;
  const useSatellite = haloOn;
  // GIF 透明底：文字用硬阴影保证 1-bit 透明下仍边缘干净、可读
  const textShadow: boolean | 'hard' = transparent && format === 'gif' ? 'hard' : light;

  // 动画统一按“全年所有路线同时出发”处理画面与角标
  const scene = { rides, totals, mode: 'overlay' as ViewMode, active: null };
  const strongScrim = hasTextBlocks(o);

  // 路线周边卫星光晕（与动画地图分开抓取，只有影像、不带轨迹；没有它就直接跳过）
  const haloPromise: Promise<MapHaloCapture | null> = haloOn
    ? captureHaloMap({
        list,
        mode: 'overlay',
        active: null,
        colorBy,
        trackColor,
        W,
        H,
        padding: plan.mapPadding,
        view: o.view ?? null,
        withTracks: false,
        pixelRatio: 2,
        maxZoom: 12.6,
        fade: {
          topEnd: plan.headerBottom > 0 ? plan.headerBottom + 70 : 60,
          fadeStart: plan.fadeStart,
          panelTop: plan.panelTop,
        },
      })
    : Promise.resolve(null);

  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-9999px;top:0;width:${W}px;height:${H}px;pointer-events:none;`;
  document.body.appendChild(holder);
  const map = new maplibregl.Map({
    container: holder,
    style: buildStyle(true),
    center: [110, 22],
    zoom: 5,
    pixelRatio: scale,
    attributionControl: false,
    interactive: false,
    fadeDuration: 0,
    preserveDrawingBuffer: true,
    maxZoom: 18,
    minZoom: 3,
  });

  try {
    await new Promise<void>((resolve) => {
      const to = setTimeout(resolve, 9000);
      map.once('load', () => {
        clearTimeout(to);
        resolve();
      });
    });
    initTrackLayers(map);
    setAnimVisible(map, true);
    if (flat) setAnimFlat(map, true);
    (map.getSource('animBase') as any)?.setData(flat ? { type: 'FeatureCollection', features: [] } : buildAnimBase(list, colors));

    const bb = bboxOf(list);
    if (bb) map.fitBounds(bb, { padding: plan.mapPadding, duration: 0, maxZoom: 12.6 });
    applyPosterView(map, o.view);

    // 等瓦片/首帧稳定
    await new Promise<void>((resolve) => {
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        clearTimeout(to);
        map.off('idle', fin);
        resolve();
      };
      const to = setTimeout(fin, useSatellite ? 9000 : 2500);
      map.once('idle', fin);
      setTimeout(() => {
        if (map.loaded()) fin();
      }, useSatellite ? 1600 : 500);
    });

    const mapCanvas = map.getCanvas();

    // 光晕缩到输出尺寸，逐帧绘制时不用反复缩放 4K 大图
    const haloRes = await haloPromise;
    let haloSmall: HTMLCanvasElement | null = null;
    if (haloRes?.halo) {
      haloSmall = document.createElement('canvas');
      haloSmall.width = outW;
      haloSmall.height = outH;
      haloSmall.getContext('2d')!.drawImage(haloRes.halo, 0, 0, outW, outH);
    }
    const labelList = haloSmall && o.city && haloRes ? haloRes.labels : [];

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d', { willReadFrequently: format === 'gif' })!;

    const compose = (progress: number) => {
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, outW, outH);
      octx.save();
      octx.scale(scale, scale);

      // 1) 底层：照片 / 深色渐变 / 透明
      if (photoBg && photo) {
        drawPhotoCover(octx, photo, W, H);
        paintPhotoScrim(octx, plan, W, H, strongScrim);
      } else if (!transparent) {
        paintDarkBackdrop(octx, W, H, [], false);
      }

      // 2) 路线周边的卫星光晕（整条路线是静态的，不随动画生长）
      if (haloSmall) {
        octx.drawImage(haloSmall, 0, 0, W, H);
        if (o.bg === 'dark') paintSatelliteFades(octx, plan, W, H);
      }

      // 3) 轨迹帧：透明画布上只有正在生长的路线
      octx.drawImage(mapCanvas, 0, 0, W, H);

      // 4) 城市名（静态）
      if (labelList.length) {
        drawCityLabels(octx, labelList, { W, H, top: plan.headerBottom, bottom: plan.panelTop, max: 8 });
      }

      // 5) 文字与数据层（固定不动，路线在下面生长）
      if (!(progress < 0)) {
        drawTextLayer(octx, o, plan, story, scene, { satellite: !!haloSmall, shadow: textShadow });
      }
      octx.restore();
    };

    const applyProgress = async (p: number) => {
      setAnimProgress(map, buildAnimFrame(list, p, colors));
      await nextRender(map);
    };

    const baseName = `骑行年报_${story ? '竖版' : '方版'}_${o.bg === 'clear' ? '透明' : o.bg === 'photo' ? '照片底' : '深色底'}`;

    if (format === 'gif') {
      onProgress?.(0, '正在准备动画帧');
      const frameMs = 80; // 12.5 fps
      const frames = Math.max(2, Math.round((durationSec * 1000) / frameMs));
      const gif = GIFEncoder();
      const count = outW * outH;
      for (let i = 0; i < frames; i++) {
        const p = i / (frames - 1);
        await applyProgress(p);
        compose(p);
        const img = octx.getImageData(0, 0, outW, outH);
        const opts: any = { delay: frameMs };
        if (transparent) {
          const { palette, index } = encodeTransparentFrame(img.data, count);
          opts.palette = palette;
          opts.transparent = true;
          opts.transparentIndex = 0;
          if (i === 0) opts.repeat = 0;
          gif.writeFrame(index, outW, outH, opts);
        } else {
          const { palette, index } = encodeOpaqueFrame(img.data);
          opts.palette = palette;
          if (i === 0) opts.repeat = 0;
          gif.writeFrame(index, outW, outH, opts);
        }
        onProgress?.((i + 1) / frames, `正在合成动图 ${i + 1}/${frames}`);
        // 让出主线程，界面进度条能动
        if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      gif.finish();
      const blob = new Blob([gif.bytes()], { type: 'image/gif' });
      return { blob, filename: `${baseName}.gif`, ext: 'gif', width: outW, height: outH };
    }

    // ---------- WebM 视频：按真实时间轴播放 + MediaRecorder 录制 ----------
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    );
    if (!mime) throw new Error('当前浏览器不支持 WebM 录制');
    await applyProgress(0);
    compose(0);
    const stream = out.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 9_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });
    rec.start(100);
    const durMs = durationSec * 1000;
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const loop = (now: number) => {
        const p = Math.min(1, (now - t0) / durMs);
        setAnimProgress(map, buildAnimFrame(list, p, colors));
        compose(p);
        onProgress?.(p, `正在录制视频 ${Math.round(p * 100)}%`);
        if (p < 1) requestAnimationFrame(loop);
        else resolve();
      };
      requestAnimationFrame(loop);
    });
    await new Promise((r) => setTimeout(r, 160));
    rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: 'video/webm' });
    return { blob, filename: `${baseName}.webm`, ext: 'webm', width: outW, height: outH };
  } finally {
    map.remove();
    holder.remove();
  }
}
