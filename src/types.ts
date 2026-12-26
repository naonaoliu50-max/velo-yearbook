export interface Pt {
  lon: number;
  lat: number;
  /** 相对开始时间，秒 */
  t: number;
  /** 累计距离，米 */
  d: number;
  /** 海拔，米 */
  e: number;
  /** 速度，km/h */
  v: number;
  /** 心率，bpm，0 表示无 */
  h: number;
  /** 轨迹分段编号：暂停、丢星或 GPS 跳点后会 +1，渲染时同段相连、跨段断开 */
  seg?: number;
}

/** 距离等分的画像采样点（用于图表 / 区间统计） */
export interface Sample {
  /** 距离，km */
  d: number;
  /** 到达该距离时的累计时间，秒 */
  t: number;
  /** 海拔，m */
  e: number;
  /** 心率，bpm */
  h: number;
  /** 速度，km/h */
  v: number;
}

/** 数据来源：示例 / 本地文件 / 顽鹿运动 / 黑鸟单车 */
export type RideOrigin = 'sample' | 'file' | 'onelap' | 'blackbird';

export interface Ride {
  id: string;
  file: string;
  /** 这条骑行从哪里来（用于数据来源管理与增删） */
  origin?: RideOrigin;
  /** 同一批导入的分组键，如 onelap:2026 / blackbird:2026 / file / sample */
  batchKey?: string;
  /** 开始时间（UTC 毫秒） */
  startMs: number;
  movingSec: number;
  elapsedSec: number;
  distM: number;
  ascentM: number;
  descentM: number;
  deviceAscentM: number | null;
  avgSpd: number;
  maxSpd: number;
  avgHr: number;
  maxHr: number;
  kcal: number;
  avgTemp: number | null;
  pts: Pt[];
  samples: Sample[];
  /** 五个心率区间各自时长（秒），按固定最大心率 190 划分 */
  hrZonesSec: number[];
  /** 速度分布各档时长（秒），0–55 km/h 每 5 km/h 一档 */
  spdHistSec: number[];
  title: string;
  source: 'FIT' | 'GPX';
  device: string;
}

export type ColorBy = 'speed' | 'hr' | 'ele' | 'solid';
export type ViewMode = 'overlay' | 'single';
