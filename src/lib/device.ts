/**
 * 多平台码表识别：
 * 1) 直接读 FIT 二进制里 file_id 的 manufacturer 编号（fit-file-parser 未必认识新厂商，会把字段丢掉）
 * 2) 结合 product_name / 文件名 / GPX creator 做名称匹配
 * 3) 识别不出时降级为文件名或 "码表"，不影响数据解析
 */

/** FIT SDK manufacturer 枚举（常用品牌） */
export const FIT_MFG: Record<number, string> = {
  1: 'Garmin',
  2: 'Garmin',
  15: 'Garmin', // Dynastream
  32: 'Wahoo',
  48: 'Pioneer',
  69: 'Stages',
  70: 'Sigma',
  107: 'Magene',
  115: 'iGPSPORT',
  123: 'Polar',
  258: 'Lezyne',
  267: 'Bryton',
  289: 'Hammerhead',
  294: 'COROS',
};

export interface FitFileId {
  manufacturer?: number;
  product?: number;
  type?: number;
}

/**
 * 轻量读取 FIT 的 file_id 消息（global message 0）。
 * 只解析定义与第一条 file_id 数据，不依赖第三方库；格式异常时返回 null。
 */
export function readFitFileId(buf: ArrayBuffer): FitFileId | null {
  try {
    const dv = new DataView(buf);
    if (buf.byteLength < 12) return null;
    const headerSize = dv.getUint8(0);
    const dataSize = dv.getUint32(4, true);
    const end = Math.min(buf.byteLength, headerSize + dataSize);
    interface Def {
      arch: number;
      gm: number;
      fields: { num: number; size: number }[];
      size: number;
    }
    const defs: Record<number, Def> = {};
    let pos = headerSize;
    while (pos < end) {
      const hdr = dv.getUint8(pos);
      pos += 1;
      if (hdr & 0x80) {
        // 压缩时间戳头：沿用已有定义，跳过数据
        const local = hdr & 0x0f;
        const def = defs[local];
        if (!def) return null;
        pos += def.size;
        continue;
      }
      const isDef = (hdr & 0x40) !== 0;
      const hasDev = (hdr & 0x20) !== 0;
      const local = hdr & 0x0f;
      if (isDef) {
        pos += 1; // reserved
        const arch = dv.getUint8(pos);
        pos += 1;
        const gm = arch ? dv.getUint16(pos, false) : dv.getUint16(pos, true);
        pos += 2;
        const n = dv.getUint8(pos);
        pos += 1;
        const fields: { num: number; size: number }[] = [];
        let size = 0;
        for (let i = 0; i < n; i++) {
          const num = dv.getUint8(pos);
          const fs = dv.getUint8(pos + 1);
          pos += 3; // num, size, base type
          fields.push({ num, size: fs });
          size += fs;
        }
        if (hasDev) {
          const dn = dv.getUint8(pos);
          pos += 1 + dn * 3;
        }
        defs[local] = { arch, gm, fields, size };
        continue;
      }
      const def = defs[local];
      if (!def) return null;
      if (def.gm === 0) {
        const out: FitFileId = {};
        let off = pos;
        const le = def.arch === 0;
        for (const f of def.fields) {
          if (f.num === 1 && f.size >= 2) out.manufacturer = dv.getUint16(off, le);
          else if (f.num === 2 && f.size >= 2) out.product = dv.getUint16(off, le);
          else if (f.num === 0 && f.size === 1) out.type = dv.getUint8(off);
          off += f.size;
        }
        return out;
      }
      pos += def.size;
    }
    return null;
  } catch {
    return null;
  }
}

export interface DeviceHints {
  /** 已知的品牌名（从厂商编号映射而来）或解析库给出的 manufacturer 字符串 */
  manufacturer?: string;
  productName?: string;
  fileName?: string;
  /** GPX 的 creator / metadata creator */
  creator?: string;
}

const cleanModel = (s: string): string =>
  s
    .replace(/\.(fit|gpx|xml|tcx)$/i, '')
    .replace(/[_\-]\d{3,}$/, '')
    .trim();

export function identifyDevice(h: DeviceHints): string {
  const prodRaw = (h.productName || '').trim();
  const model = cleanModel(prodRaw);
  const all = [prodRaw, h.fileName, h.creator, h.manufacturer].filter(Boolean).join(' ');
  const has = (re: RegExp) => re.test(all);

  // 顽鹿 / 迈金 GEOID（含 CC700 等型号）
  if (has(/geoid|cc\s?\d{3}(?![0-9])|迈金|顽鹿|magene/i)) {
    const cc = all.match(/cc\s?(\d{3})(?![0-9])/i);
    if (cc) return `GEOID CC${cc[1]}`;
    if (/geoid/i.test(model)) return model.toUpperCase().replace(/^GEOID[\s_-]*/i, 'GEOID ');
    return '迈金 Magene';
  }

  // iGPSPORT（iGS10 / iGS320 / iGS630 / iGS800 / BSC 系列）
  if (has(/igpsport|i[-_ ]?gps|\bigs\s?\d{2,3}(?![0-9])|\bbsc\s?\d{2,3}(?![0-9])/i)) {
    if (/^i?\s*gpsport/i.test(model)) return 'iGPSPORT';
    const m = model.match(/^i?gs\s?(\d{2,3})/i);
    if (m) return `iGPSPORT iGS${m[1]}`;
    const m2 = model.match(/bsc[\s_-]?(\d{2,3})/i);
    if (m2) return `iGPSPORT BSC${m2[1]}`;
    const m3 = all.match(/(?:^|[^a-z])i?gs[\s_-]?(\d{2,3})(?![0-9])/i);
    if (m3) return `iGPSPORT iGS${m3[1]}`;
    return 'iGPSPORT';
  }

  // 黑鸟 Blackbird
  if (has(/blackbird|黑鸟/i)) {
    return /blackbird|黑鸟/i.test(model) ? `黑鸟 ${model.replace(/blackbird/i, '').trim() || '码表'}`.trim() : '黑鸟';
  }

  // Garmin
  if (has(/garmin|\bedge\s?\d{3,4}\b|fenix|forerunner|\bepix\b|\bmarq\b|\bvenu\b/i)) {
    if (/edge|fenix|forerunner|epix|marq|venu/i.test(model)) return `Garmin ${model}`;
    const m = all.match(/edge\s?(\d{3,4})/i);
    return m ? `Garmin Edge ${m[1]}` : 'Garmin';
  }

  // Bryton
  if (has(/bryton|rider\s?\d{2,3}\b|rider\s?(s\d+|aero|one|750|450|420)/i)) {
    if (/rider/i.test(model)) return `Bryton ${model}`;
    const m = all.match(/rider\s?(\d{2,3}|s\d+|aero|one)/i);
    return m ? `Bryton Rider ${m[1].toUpperCase()}` : 'Bryton';
  }

  // Wahoo
  if (has(/wahoo|elemnt|\bbolt\b|\broam\b/i)) {
    if (/elemnt/i.test(model)) return `Wahoo ${model}`;
    const m = all.match(/elemnt\s?(bolt|roam|elemnt)?/i);
    return m && m[1] ? `Wahoo ELEMNT ${m[1].toUpperCase()}` : 'Wahoo';
  }

  // XOSS
  if (has(/xoss/i)) return /^g\d/i.test(model) ? `XOSS ${model.toUpperCase()}` : 'XOSS';

  // COROS
  if (has(/coros/i)) return /pace|vertix|dura/i.test(model) ? `COROS ${model}` : 'COROS';

  // Hammerhead
  if (has(/hammerhead|karoo/i)) return /karoo/i.test(model) ? `Hammerhead ${model}` : 'Hammerhead';

  if (has(/lezyne/i)) return 'Lezyne';
  if (has(/polar/i)) return 'Polar';
  if (has(/sigmasport|\bsigma\b|\brox\b/i)) return 'Sigma';
  if (has(/suunto/i)) return 'Suunto';
  if (has(/stages/i)) return 'Stages';
  if (has(/pioneer/i)) return 'Pioneer';

  // 国内 App / 平台
  if (has(/行者|xingzhe/i)) return '行者';
  if (has(/咕咚|gudong/i)) return '咕咚';
  if (/\bkeep\b/i.test(all)) return 'Keep';
  if (has(/zwift/i)) return 'Zwift';
  if (has(/strava/i)) return 'Strava';
  if (has(/komoot/i)) return 'Komoot';
  if (has(/ridewithgps/i)) return 'RideWithGPS';
  if (has(/trainingpeaks/i)) return 'TrainingPeaks';

  // 兜底：产品名可用就用产品名（排除纯数字 / 哈希型串）
  if (
    model &&
    model.length <= 22 &&
    !/^\d+([-_]\d+)?$/.test(model) &&
    !/^[0-9a-f]{12,}$/i.test(model)
  )
    return model;
  return '';
}
