// 一个冬季（2026-11-01 ~ 2027-03-31）空间天气测试数据的确定性生成器。
// 在 Web Worker 中运行；固定种子 + 固定事件表，任何时候重新生成得到完全相同的数据。

import { Rng, clamp, hashString32 } from './rng';
import { fbm2, hash3i } from './noise';
import { SEASON_START_MS, SEASON_END_MS } from './time';
import type { SeasonDataset, KpRecord, WindRecord, StormEvent, GeoPoint } from './types';

export const SEASON_SEED = 20261101;
export const SEASON_LABEL = '2026-2027';

/** 标定磁暴过程表（时间均为 UTC，峰值均落在 3 小时 Kp 栅格上） */
export const STORM_PLAN: Array<Omit<StormEvent, 'id'>> = [
  {
    start: Date.UTC(2026, 10, 11, 6, 0),
    peak: Date.UTC(2026, 11, 12, 18, 0),
    end: Date.UTC(2026, 11, 13, 12, 0),
    peakKp: 7.3,
    note: '11月中旬冕洞高速流叠加 CME，漠河北极村出现强绿色帘幕（历史记录 H6）',
  },
  {
    start: Date.UTC(2026, 10, 23, 0, 0),
    peak: Date.UTC(2026, 10, 24, 12, 0),
    end: Date.UTC(2026, 10, 25, 18, 0),
    peakKp: 6.0,
    note: '中等活动，漠河上空云系较厚（历史记录 H7 扑空）',
  },
  {
    start: Date.UTC(2026, 11, 3, 6, 0),
    peak: Date.UTC(2026, 11, 3, 15, 0),
    end: Date.UTC(2026, 11, 4, 12, 0),
    peakKp: 7.7,
    note: '强磁暴但漠河遭遇云系，Kp 再高也看不到（历史记录 H8 典型教训）',
  },
  {
    start: Date.UTC(2026, 11, 5, 10, 0),
    peak: Date.UTC(2026, 11, 5, 18, 0),
    end: Date.UTC(2026, 11, 6, 12, 0),
    peakKp: 6.3,
    note: '场景当前窗口：12月5日晚 Kp 上升、Bz 南向，配合晴夜可观测',
  },
  {
    start: Date.UTC(2026, 11, 17, 12, 0),
    peak: Date.UTC(2026, 11, 18, 6, 0),
    end: Date.UTC(2026, 11, 19, 0, 0),
    peakKp: 8.2,
    note: '12月强磁暴，跨年团重点推荐窗口',
  },
  {
    start: Date.UTC(2027, 0, 5, 0, 0),
    peak: Date.UTC(2027, 0, 6, 9, 0),
    end: Date.UTC(2027, 0, 7, 0, 0),
    peakKp: 7.0,
    note: '1月初活动过程',
  },
  {
    start: Date.UTC(2027, 0, 20, 12, 0),
    peak: Date.UTC(2027, 0, 21, 15, 0),
    end: Date.UTC(2027, 0, 23, 0, 0),
    peakKp: 8.7,
    note: '本冬季最强事件，红色高层弧可南压至漠河',
  },
  {
    start: Date.UTC(2027, 1, 13, 6, 0),
    peak: Date.UTC(2027, 1, 14, 12, 0),
    end: Date.UTC(2027, 1, 15, 6, 0),
    peakKp: 6.5,
    note: '情人节前后活动',
  },
  {
    start: Date.UTC(2027, 2, 7, 0, 0),
    peak: Date.UTC(2027, 2, 8, 12, 0),
    end: Date.UTC(2027, 2, 9, 0, 0),
    peakKp: 7.5,
    note: '季末强活动，3月仍有观测价值',
  },
];

const HOUR = 3600_000;
const KP_STEP_MS = 3 * HOUR;

/** 生成完整冬季数据集（确定性） */
export function generateSeasonDataset(createdAt: number = Date.now()): SeasonDataset {
  const rng = new Rng(SEASON_SEED);
  void rng; // 预留：事件级随机扰动统一走哈希，保证顺序无关

  const storms: StormEvent[] = STORM_PLAN.map((s, i) => ({ ...s, id: `storm-${i + 1}` }));

  // ---- Kp：3 小时栅格 ----
  const kp: KpRecord[] = [];
  const slots = Math.round((SEASON_END_MS - SEASON_START_MS) / KP_STEP_MS);
  for (let i = 0; i < slots; i++) {
    const t = SEASON_START_MS + i * KP_STEP_MS;
    const day = (t - SEASON_START_MS) / 86400000;

    // 平静背景 + 27 天太阳自转重现性
    let raw = 1.1 + 2.0 * fbm2(day * 0.22, 3.1, SEASON_SEED + 1);
    raw += 0.85 * Math.max(0, Math.sin((2 * Math.PI * (day - 3)) / 27));

    // 磁暴包络（高斯，上升/下降同宽，峰值对齐栅格）
    for (const s of storms) {
      const widthH = 7.5 + s.peakKp * 0.55;
      const dH = (t - s.peak) / HOUR;
      const env = Math.exp(-(dH * dH) / (2 * widthH * widthH * 0.5));
      raw += (s.peakKp - 2.2) * env;
    }

    // 栅格级确定性抖动
    raw += (hash3i(i, 17, 3, SEASON_SEED) - 0.5) * 0.55;
    const k = clamp(Math.round(raw * 3) / 3, 0, 9);
    kp.push({ t, kp: Number(k.toFixed(2)) });
  }

  // ---- 太阳风 / IMF：小时栅格 ----
  const wind: WindRecord[] = [];
  const hours = Math.round((SEASON_END_MS - SEASON_START_MS) / HOUR);
  for (let j = 0; j < hours; j++) {
    const t = SEASON_START_MS + j * HOUR;
    const day = j / 24;

    let speed = 350 + 95 * fbm2(day * 0.3, 11.7, SEASON_SEED + 21);
    speed += 70 * Math.max(0, Math.sin((2 * Math.PI * (day - 2)) / 27));

    let density = 3.2 + 4.2 * fbm2(day * 0.5, 5.5, SEASON_SEED + 31);
    let bt = 4.2 + 3.2 * fbm2(day * 0.4, 9.1, SEASON_SEED + 41);
    let bz = 1.6 - 3.1 * fbm2(day * 0.6, 2.2, SEASON_SEED + 51);

    for (const s of storms) {
      const dSpeed = (t - (s.peak - 6 * HOUR)) / HOUR;
      const wSpeed = 13;
      const envS = Math.exp(-(dSpeed * dSpeed) / (2 * wSpeed * wSpeed * 0.5));
      speed += (85 + s.peakKp * 11) * envS;

      const dBz = (t - (s.peak + 1 * HOUR)) / HOUR;
      const wBz = 9;
      const envB = Math.exp(-(dBz * dBz) / (2 * wBz * wBz * 0.5));
      bz -= (4.5 + s.peakKp * 1.35) * envB;
      bt += (1.8 + s.peakKp * 0.55) * envB;
      density += (3.5 + s.peakKp * 0.9) * envS;
    }

    speed += (hash3i(j, 7, 13, SEASON_SEED) - 0.5) * 26;
    bz += (hash3i(j, 99, 5, SEASON_SEED) - 0.5) * 2.6;
    density += (hash3i(j, 23, 7, SEASON_SEED) - 0.5) * 1.4;

    wind.push({
      t,
      speed: Math.round(clamp(speed, 280, 980)),
      density: Math.round(clamp(density, 0.5, 30) * 10) / 10,
      bz: Math.round(clamp(bz, -22, 12) * 10) / 10,
      bt: Math.round(clamp(bt, 2, 26) * 10) / 10,
      temp: Math.round(58000 + speed * 92 + fbm2(day * 0.8, 1.9, SEASON_SEED + 61) * 42000),
    });
  }

  return {
    id: 'season-2026-2027-synthetic',
    season: SEASON_LABEL,
    start: SEASON_START_MS,
    end: SEASON_END_MS,
    kp,
    wind,
    storms,
    source: 'synthetic',
    createdAt,
  };
}

/** 二分查找：t 落在 records 中哪两个相邻记录之间 */
function bracketing<T extends { t: number }>(arr: T[], t: number): [T, T, number] {
  if (arr.length === 0) throw new Error('empty series');
  if (t <= arr[0].t) return [arr[0], arr[0], 0];
  const last = arr[arr.length - 1];
  if (t >= last.t) return [last, last, 0];
  let lo = 0;
  let hi = arr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = arr[lo];
  const b = arr[hi];
  return [a, b, clamp((t - a.t) / (b.t - a.t), 0, 1)];
}

/** 任意时刻 Kp（3h 序列线性插值） */
export function kpAt(ds: SeasonDataset, t: number): number {
  if (ds.kp.length === 0) return 0;
  const [a, b, f] = bracketing(ds.kp, t);
  return a.kp + (b.kp - a.kp) * f;
}

/** 任意时刻太阳风参数（小时序列线性插值；导入数据缺风场时给平静默认值） */
export function windAt(ds: SeasonDataset, t: number): WindRecord {
  const fallback: WindRecord = { t, speed: 410, density: 5, bz: -1.5, bt: 6, temp: 110000 };
  if (ds.wind.length === 0) return fallback;
  const [a, b, f] = bracketing(ds.wind, t);
  return {
    t,
    speed: a.speed + (b.speed - a.speed) * f,
    density: a.density + (b.density - a.density) * f,
    bz: a.bz + (b.bz - a.bz) * f,
    bt: a.bt + (b.bt - a.bt) * f,
    temp: a.temp + (b.temp - a.temp) * f,
  };
}

// ---------------------------------------------------------------------------
// 本地天气（云量）：由观测点 id 派生确定性区域天气 + 标定云系/晴窗
// ---------------------------------------------------------------------------

interface CloudSystem {
  center: number;
  widthH: number;
  /** 云量增量（正=云系，负=高压晴窗），0..1 */
  amp: number;
  latRange: [number, number];
  lonRange: [number, number];
}

/** 标定的区域云系与晴窗（解释「只看 Kp 会扑空」） */
export const CLOUD_SYSTEMS: CloudSystem[] = [
  { center: Date.UTC(2026, 10, 24, 20, 0), widthH: 20, amp: 0.62, latRange: [51, 56], lonRange: [119, 126] },
  { center: Date.UTC(2026, 11, 3, 18, 0), widthH: 16, amp: 0.78, latRange: [51.5, 55.5], lonRange: [120, 125] },
  // 12月5日晚的高压晴窗（保证场景当晚是好窗口）
  { center: Date.UTC(2026, 11, 5, 15, 0), widthH: 14, amp: -0.55, latRange: [52, 55.5], lonRange: [121, 124.5] },
  { center: Date.UTC(2026, 11, 18, 2, 0), widthH: 18, amp: 0.5, latRange: [50, 56], lonRange: [118, 127] },
  { center: Date.UTC(2027, 0, 21, 18, 0), widthH: 22, amp: 0.55, latRange: [50, 56], lonRange: [118, 127] },
];

export interface LocalWeather {
  /** 云量 0..1 */
  cloud: number;
  /** 气温 ℃ */
  tempC: number;
  /** 相对湿度 % */
  humidity: number;
  /** 能见度 km */
  visibilityKm: number;
}

/** 观测点在指定时刻的确定性本地天气 */
export function localWeatherAt(point: Pick<GeoPoint, 'id' | 'lat' | 'lon'>, t: number): LocalWeather {
  const seed = hashString32(point.id) ^ 0x9e3779b9;
  const days = (t - SEASON_START_MS) / 86400000;

  // 大尺度云量 regime（按点种子不同），幂次压缩使晴夜偏多
  const n = fbm2(days * 0.3, 1.7, seed >>> 0);
  let cloud = clamp(Math.pow(n, 1.55) * 1.12 + 0.04, 0.02, 1);

  // 标定云系 / 晴窗（按地理范围加权）
  for (const sys of CLOUD_SYSTEMS) {
    const latW = smoothRange(point.lat, sys.latRange[0], sys.latRange[1]);
    const lonW = smoothRange(point.lon, sys.lonRange[0], sys.lonRange[1]);
    if (latW === 0 || lonW === 0) continue;
    const dH = (t - sys.center) / HOUR;
    const env = Math.exp(-(dH * dH) / (2 * sys.widthH * sys.widthH * 0.5));
    cloud += sys.amp * env * latW * lonW;
  }
  cloud = clamp(cloud, 0, 1);

  // 冬季气温：冬至前后最冷
  const cold = Math.exp(-(((days - 50) / 38) ** 2));
  const tempC = Math.round((-15 - 12 * cold + (fbm2(days * 0.7, 8.3, seed + 7) - 0.5) * 7) * 10) / 10;
  const humidity = Math.round(clamp(42 + cloud * 42 + (hash3i(Math.floor(days), 3, 9, seed) - 0.5) * 10, 25, 96));
  const visibilityKm = Math.round(clamp(30 - cloud * 25 - humidity * 0.05, 0.4, 30) * 10) / 10;

  return { cloud, tempC, humidity, visibilityKm };
}

function smoothRange(v: number, lo: number, hi: number): number {
  if (v < lo - 1 || v > hi + 1) return 0;
  const fade = 1.2;
  return clamp(Math.min((v - (lo - fade)) / fade, ((hi + fade) - v) / fade, 1), 0, 1);
}

/** 数据集概览统计（趋势页 / 校验用） */
export function datasetStats(ds: SeasonDataset): {
  kpMax: number;
  kpAvg: number;
  kpGe5Slots: number;
  stormCount: number;
  windSpeedAvg: number;
  bzMin: number;
} {
  if (ds.kp.length === 0) {
    return { kpMax: 0, kpAvg: 0, kpGe5Slots: 0, stormCount: ds.storms.length, windSpeedAvg: 0, bzMin: 0 };
  }
  let sum = 0;
  let max = 0;
  let ge5 = 0;
  for (const r of ds.kp) {
    sum += r.kp;
    if (r.kp > max) max = r.kp;
    if (r.kp >= 5) ge5++;
  }
  let ws = 0;
  let bzMin = 0;
  for (const w of ds.wind) {
    ws += w.speed;
    if (w.bz < bzMin) bzMin = w.bz;
  }
  return {
    kpMax: max,
    kpAvg: sum / ds.kp.length,
    kpGe5Slots: ge5,
    stormCount: ds.storms.length,
    windSpeedAvg: ds.wind.length ? ws / ds.wind.length : 0,
    bzMin,
  };
}
