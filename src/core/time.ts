// 时间轴与天文近似（确定性，无墙钟依赖）。
//
// 演示季节固定为 2026-11-01 .. 2027-03-31（一个冬季）。
// 「当前时刻」固定为 2026-12-05 20:00（北京时间）= 2026-12-05 12:00 UTC，
// 使数据集同时包含「已发生」与「预报」段，且当晚正好有活动窗口。

export const BEIJING_OFFSET_MS = 8 * 3600 * 1000;

export const SEASON_START_MS = Date.UTC(2026, 10, 1, 0, 0); // 2026-11-01T00:00Z
export const SEASON_END_MS = Date.UTC(2027, 3, 1, 0, 0); // 2027-04-01T00:00Z（不含）
/** 场景「现在」：2026-12-05 20:00 北京 */
export const SIM_NOW_MS = Date.UTC(2026, 11, 5, 12, 0);

/** 朔月锚点（近似 2026-12-09 14:30 UTC，由 2024-01-11 11:57Z 起 36 个朔望月推得） */
const NEW_MOON_ANCHOR_MS = Date.UTC(2026, 11, 9, 14, 30);
const SYNODIC_MONTH_MS = 29.530588853 * 24 * 3600 * 1000;
const TROPICAL_MONTH_MS = 27.321661 * 24 * 3600 * 1000;

/** 纪元毫秒 -> 北京时区日期键 YYYY-MM-DD */
export function dateKeyLocal(tMs: number): string {
  const d = new Date(tMs + BEIJING_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 日期键 + 北京时刻(小时, 可为小数) -> 纪元毫秒 */
export function localDateTimeToMs(dateKey: string, hourLocal: number): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const hh = Math.floor(hourLocal);
  const mm = Math.floor((hourLocal - hh) * 60);
  return Date.UTC(y, m - 1, d, hh - 8, mm, 0);
}

/** 日期键加减天数 */
export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return dateKeyLocal(Date.UTC(y, m - 1, d) + days * 86400000 - BEIJING_OFFSET_MS + BEIJING_OFFSET_MS);
}

/** 列举 [startKey, endKey] 闭区间日期键 */
export function listDateKeys(startKey: string, endKey: string): string[] {
  const out: string[] = [];
  let cur = startKey;
  let guard = 0;
  while (cur <= endKey && guard < 400) {
    out.push(cur);
    cur = shiftDateKey(cur, 1);
    guard++;
  }
  return out;
}

/** 友好中文日期，如 12月5日 周六 */
export function formatDateCN(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + BEIJING_OFFSET_MS);
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getUTCDay()];
  return `${m}月${d}日 ${week}`;
}

/** 毫秒 -> 北京 HH:MM */
export function formatHM(tMs: number): string {
  const d = new Date(tMs + BEIJING_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** 毫秒 -> 北京 MM-DD HH:MM */
export function formatMDHM(tMs: number): string {
  const d = new Date(tMs + BEIJING_OFFSET_MS);
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${formatHM(tMs)}`;
}

export interface MoonInfo {
  /** 月龄 0..29.53 */
  ageDays: number;
  /** 照明比例 0..1 */
  illumination: number;
  /** 月相中文名 */
  phaseName: string;
  /** 月亮赤纬（弧度，简化轨道） */
  declRad: number;
  /** 当地（北京标准时+经度修正）小时 */
  localSolarHour: number;
  /** 方位角弧度（正北顺时针） */
  azRad: number;
  /** 仰角弧度 */
  elRad: number;
  /** 仰角正弦（用于光照强度） */
  upFactor: number;
}

/** 确定性月相 + 月亮位置（简化模型，视觉与评分用） */
export function moonInfoAt(tMs: number, latDeg: number, lonDeg: number): MoonInfo {
  const cyclePos = (((tMs - NEW_MOON_ANCHOR_MS) % SYNODIC_MONTH_MS) + SYNODIC_MONTH_MS) % SYNODIC_MONTH_MS;
  const ageDays = cyclePos / 86400000;
  const phaseAngle = (2 * Math.PI * ageDays) / (SYNODIC_MONTH_MS / 86400000);
  const illumination = (1 - Math.cos(phaseAngle)) / 2;

  let phaseName: string;
  if (ageDays < 1.5 || ageDays > 28.0) phaseName = '新月';
  else if (ageDays < 6.5) phaseName = '蛾眉月';
  else if (ageDays < 8.5) phaseName = '上弦月';
  else if (ageDays < 13.5) phaseName = '盈凸月';
  else if (ageDays < 16.5) phaseName = '满月';
  else if (ageDays < 21.5) phaseName = '亏凸月';
  else if (ageDays < 23.5) phaseName = '下弦月';
  else phaseName = '残月';

  // 月亮赤纬：近点月周期 + 23.44° 振幅的简化摆动
  const tropicPos = (((tMs - NEW_MOON_ANCHOR_MS) % TROPICAL_MONTH_MS) + TROPICAL_MONTH_MS) % TROPICAL_MONTH_MS;
  const declRad = (23.44 * Math.PI) / 180 * Math.sin((2 * Math.PI * tropicPos) / TROPICAL_MONTH_MS);

  // 当地太阳时（北京时间为东经 120° 标准时，加经度修正；均时差忽略）
  const d = new Date(tMs + BEIJING_OFFSET_MS);
  const beijingHour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const localSolarHour = beijingHour + (lonDeg - 120) / 15;

  // 过中天时刻 ≈ 12:00 + 月龄/29.53*24（新月正午、满月子夜、下弦约 06:00）
  const transitHour = (12 + (ageDays / (SYNODIC_MONTH_MS / 86400000)) * 24) % 24;
  const H = ((localSolarHour - transitHour) * 15 * Math.PI) / 180; // 时角，正西为正
  const phi = (latDeg * Math.PI) / 180;
  const dec = declRad;

  const e = -Math.cos(dec) * Math.sin(H);
  const n = Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * Math.cos(dec) * Math.cos(H);
  const u = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H);
  const len = Math.hypot(e, n, u) || 1;
  const azRad = Math.atan2(e / len, n / len);
  const elRad = Math.asin(Math.max(-1, Math.min(1, u / len)));

  return {
    ageDays,
    illumination,
    phaseName,
    declRad,
    localSolarHour,
    azRad: (azRad + 2 * Math.PI) % (2 * Math.PI),
    elRad,
    upFactor: Math.max(0, Math.sin(elRad)),
  };
}

export interface SunInfo {
  declRad: number;
  azRad: number;
  elRad: number;
  /** 0..1 黑夜程度：太阳 -3° 开始 -> -12° 全黑 */
  darkness: number;
  /** 是否为夜间（太阳高度 <= -6°） */
  isNight: boolean;
}

/** 确定性太阳位置（四季赤纬 + 当地太阳时） */
export function sunInfoAt(tMs: number, latDeg: number, lonDeg: number): SunInfo {
  // 年积日（以季节内日期即可，用 UTC 日期）
  const d = new Date(tMs);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const doy = Math.floor((tMs - yearStart) / 86400000) + 1;
  const declRad = ((-23.44 * Math.PI) / 180) * Math.cos((2 * Math.PI * (doy - 10)) / 365.25);

  const d2 = new Date(tMs + BEIJING_OFFSET_MS);
  const beijingHour = d2.getUTCHours() + d2.getUTCMinutes() / 60;
  const localSolarHour = beijingHour + (lonDeg - 120) / 15;
  const H = ((localSolarHour - 12) * 15 * Math.PI) / 180;
  const phi = (latDeg * Math.PI) / 180;
  const dec = declRad;

  const e = -Math.cos(dec) * Math.sin(H);
  const n = Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * Math.cos(dec) * Math.cos(H);
  const u = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H);
  const len = Math.hypot(e, n, u) || 1;
  const azRad = (Math.atan2(e / len, n / len) + 2 * Math.PI) % (2 * Math.PI);
  const elRad = Math.asin(Math.max(-1, Math.min(1, u / len)));
  const elDeg = (elRad * 180) / Math.PI;
  const darkness = Math.max(0, Math.min(1, (-elDeg - 3) / 9));
  return { declRad, azRad, elRad, darkness, isNight: elDeg <= -6 };
}

/** 夜扫掠区间：日期键 D 的当地 16:00（冬季已近黄昏）~ D+1 的当地 09:00 */
export function nightBounds(dateKey: string): { start: number; end: number } {
  return {
    start: localDateTimeToMs(dateKey, 16),
    end: localDateTimeToMs(shiftDateKey(dateKey, 1), 9),
  };
}
