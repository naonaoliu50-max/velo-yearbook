import { useEffect, useRef, useState, type CSSProperties } from 'react';
import maplibregl from 'maplibre-gl';
import type { ColorBy, Ride, ViewMode } from '../types';
import { bboxOf, buildStyle, initTrackLayers, setTrackData } from '../lib/mapLayers';
import type { PosterView } from '../lib/poster';

interface Props {
  rides: Ride[];
  mode: ViewMode;
  active: Ride | null;
  colorBy: ColorBy;
  /** 透明底 / 照片底：使用透明矢量轨迹样式 */
  transparent: boolean;
  /** 深色底是否使用卫星底图（关闭「路线周边地图」时只是矢量轨迹） */
  satellite: boolean;
  /** 轨迹主色 */
  trackColor: string;
  /** 照片底时展示照片作为底图参考（可为空） */
  photoUrl: string | null;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  initialView: PosterView | null;
  onApply: (view: PosterView) => void;
  onCancel: () => void;
}

function baseBBox(rides: Ride[], mode: ViewMode, active: Ride | null) {
  return bboxOf(mode === 'single' && active ? [active] : rides);
}

function baseMaxZoom(mode: ViewMode) {
  return mode === 'single' ? 15.2 : 12.6;
}

/** 在弹窗预览区做交互式取景：拖动移动、滚轮 / 双指缩放，确认后由外层重出海报 */
export default function PosterAdjust(props: Props) {
  const { rides, mode, active, colorBy, transparent, satellite, trackColor, photoUrl, padTop, padBottom, padLeft, padRight, onApply, onCancel } = props;
  const holder = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const initialRef = useRef<PosterView | null>(props.initialView);
  const [ready, setReady] = useState(false);
  const [cam, setCam] = useState<PosterView | null>(props.initialView);

  /**
   * 预览框是缩放显示（例如 326px 宽），而最终海报按 1080 逻辑像素出图。
   * 两者要展示同一块地理范围：padding、maxZoom 按比例缩放，zoom 相差 log2(s)，
   * 这样在预览里摆好的构图，导出的海报才会一模一样。
   */
  function scaleInfo() {
    const el = holder.current;
    const s = Math.max(0.05, Math.min(2, (el?.clientWidth || 360) / 1080));
    return {
      s,
      zoomShift: Math.log2(s),
      padding: { top: padTop * s, bottom: padBottom * s, left: padLeft * s, right: padRight * s },
    };
  }

  useEffect(() => {
    if (!holder.current) return;
    const info = scaleInfo();
    const map = new maplibregl.Map({
      container: holder.current,
      style: buildStyle(transparent || !satellite),
      center: [110.5, 21.5],
      zoom: 6,
      minZoom: 2,
      maxZoom: 22,
      attributionControl: false,
      fadeDuration: 100,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    let cancelled = false;
    let done = false;

    const readCam = (): PosterView => {
      const c = map.getCenter();
      return { lon: c.lng, lat: c.lat, zoom: map.getZoom() - info.zoomShift };
    };
    const finishInit = () => {
      if (cancelled || done) return;
      done = true;
      setCam(readCam());
      setReady(true);
    };

    const boot = () => {
      if (cancelled) return;
      initTrackLayers(map);
      setTrackData(map, rides, mode, active, colorBy, trackColor);
      const bb = baseBBox(rides, mode, active);
      const iv = initialRef.current;
      if (iv) {
        map.jumpTo({ center: [iv.lon, iv.lat], zoom: iv.zoom + info.zoomShift });
      } else if (bb) {
        map.fitBounds(bb, { padding: info.padding, duration: 0, maxZoom: baseMaxZoom(mode) + info.zoomShift });
      }
      map.once('idle', finishInit);
      setTimeout(finishInit, 1200);
      setTimeout(finishInit, 2600);
    };
    // 同上：用 style.load 而不是 load，避免卫星瓦片失败时预览一直卡在加载中
    if (map.isStyleLoaded()) boot();
    else map.once('style.load', boot);
    map.on('moveend', () => {
      if (!cancelled) setCam(readCam());
    });
    map.on('zoomend', () => {
      if (!cancelled) setCam(readCam());
    });
    return () => {
      cancelled = true;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rides, mode, active, colorBy, transparent, satellite, trackColor, padTop, padBottom, padLeft, padRight]);

  function zoomBy(delta: number) {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 180 });
  }

  function resetView() {
    const map = mapRef.current;
    const bb = baseBBox(rides, mode, active);
    if (!map || !bb) return;
    const info = scaleInfo();
    map.fitBounds(bb, { padding: info.padding, duration: 260, maxZoom: baseMaxZoom(mode) + info.zoomShift });
  }

  function apply() {
    const map = mapRef.current;
    if (!map) {
      if (cam) onApply(cam);
      return;
    }
    const info = scaleInfo();
    const c = map.getCenter();
    onApply({ lon: c.lng, lat: c.lat, zoom: map.getZoom() - info.zoomShift });
  }

  const wrapStyle: CSSProperties | undefined = photoUrl
    ? {
        backgroundImage: `linear-gradient(rgba(5,7,9,0.42), rgba(5,7,9,0.42)), url(${photoUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : undefined;

  return (
    <div className={`pz-wrap ${photoUrl ? 'has-photo' : transparent ? 'is-clear' : 'is-dark'}`} style={wrapStyle}>
      <div className="pz-map" ref={holder} />
      {!ready && (
        <div className="pz-loading">
          <div className="spinner" />
          正在准备可调整的地图…
        </div>
      )}
      <div className="pz-hud">
        <div className="pz-tip">
          {transparent ? '拖动移动轨迹 · 滚轮 / 双指缩放' : '拖动移动地图 · 滚轮 / 双指缩放'}
          <span>
            {cam ? `中心 ${cam.lon.toFixed(3)}, ${cam.lat.toFixed(3)} · 缩放 ${cam.zoom.toFixed(1)}` : ''}
          </span>
        </div>
        <div className="pz-btns">
          <button className="pz-btn" onClick={() => zoomBy(-0.7)} title="缩小" aria-label="缩小">
            −
          </button>
          <button className="pz-btn" onClick={() => zoomBy(0.7)} title="放大" aria-label="放大">
            ＋
          </button>
          <button className="pz-btn text" onClick={resetView}>
            复位
          </button>
          <button className="pz-btn text" onClick={onCancel}>
            取消
          </button>
          <button className="pz-btn text primary" onClick={apply} disabled={!ready}>
            应用画面
          </button>
        </div>
      </div>
    </div>
  );
}
