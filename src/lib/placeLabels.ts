import { CITIES } from '../data/cities';

export interface CityLabel {
  name: string;
  /** 画布逻辑像素坐标（1080 宽口径） */
  x: number;
  y: number;
  /** 1 = 直辖市 / 省会 / 重点城市，2 = 其他地级市 */
  rank: number;
  /** 到最近轨迹点的像素距离 */
  dist: number;
}

/**
 * 把「延边朝鲜族自治州」「陵水黎族自治县」「大兴安岭地区」这类名字缩短成可读的城市名，
 * 方便在画面上排标签。
 */
export function shortCityName(name: string): string {
  let s = name.trim();
  if (!s) return s;
  const ethnic =
    /(?:蒙古|回|藏|维吾尔|苗|彝|壮|布依|朝鲜|满|侗|瑶|白|土家|哈尼|哈萨克|傣|黎|傈僳|佤|畲|高山|拉祜|水|东乡|纳西|景颇|柯尔克孜|土|达斡尔|仫佬|羌|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|塔吉克|怒|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|京|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺)族$/;
  // 自治州 / 自治县：反复剥掉「XX族」直到露出地名
  if (/自治[州县]$/.test(s)) {
    let core = s.replace(/自治[州县]$/, '');
    for (let i = 0; i < 4; i++) {
      const next = core.replace(ethnic, '');
      if (next === core) break;
      core = next;
    }
    if (core.length >= 2) s = core;
  } else if (/地区$|盟$/.test(s) && s.length > 3) {
    s = s.replace(/地区$|盟$/, '');
  }
  if (s.endsWith('市') && s.length > 2) s = s.slice(0, -1);
  if (/(林区|特区|矿区)$/.test(s) && s.length > 3) s = s.slice(0, -2);
  else if (/[区县旗]$/.test(s) && s.length > 2) s = s.slice(0, -1);
  return s;
}

/**
 * 找出「画面内、且离轨迹足够近」的候选城市，按等级 + 距离排序返回。
 * 只负责挑候选和排序，具体摆放与防重叠由绘制端决定。
 */
export function nearbyCityLabels(
  project: (lon: number, lat: number) => { x: number; y: number },
  W: number,
  H: number,
  trackPx: [number, number][],
  opts: { margin?: number; maxDistPx?: number; max?: number } = {},
): CityLabel[] {
  const margin = opts.margin ?? 36;
  const maxDist = opts.maxDistPx ?? 170;
  const max = opts.max ?? 60;
  const out: CityLabel[] = [];
  if (!trackPx.length) return out;
  const districtD2 = maxDist * maxDist * 0.5;
  // 轨迹点很多时先粗采样，够判断远近
  const step = Math.max(1, Math.ceil(trackPx.length / 700));
  const pts: [number, number][] = [];
  for (let i = 0; i < trackPx.length; i += step) pts.push(trackPx[i]);

  for (const [rawName, lon, lat, rank] of CITIES) {
    const p = project(lon, lat);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.x < margin || p.x > W - margin || p.y < margin || p.y > H - margin) continue;
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i][0] - p.x;
      const dy = pts[i][1] - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        if (best < 400) break;
      }
    }
    // 区县名字只在更近的范围内出现，城市名可以更远一点
    if (best > (rank >= 3 ? districtD2 : maxDist * maxDist)) continue;
    out.push({ name: shortCityName(rawName), x: p.x, y: p.y, rank, dist: Math.sqrt(best) });
  }
  out.sort((a, b) => a.rank - b.rank || a.dist - b.dist);
  // 同名区县（如多个城市都有「鼓楼」）只留一个，避免画面里出现重复标注
  const picked: CityLabel[] = [];
  const seen = new Set<string>();
  for (const c of out) {
    if (seen.has(c.name)) continue;
    seen.add(c.name);
    picked.push(c);
    if (picked.length >= max) break;
  }
  return picked;
}
