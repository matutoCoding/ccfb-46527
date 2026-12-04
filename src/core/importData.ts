// 用户导入的太阳风 / Kp 数据解析（JSON 或 CSV），在 Web Worker 中调用。

import { hashString32, clamp } from './rng';
import { SEASON_START_MS, SEASON_END_MS } from './time';
import type { SeasonDataset, KpRecord, WindRecord } from './types';

export interface ImportResult {
  dataset: SeasonDataset;
  kpCount: number;
  windCount: number;
  warnings: string[];
}

const KP_KEYS = ['kp', 'kp_index', 'kpindex', 'kp值', 'kp指数'];
const T_KEYS = ['time', 't', 'timestamp', 'date', 'datetime', '时间', '日期', 'utc'];
const SPEED_KEYS = ['speed', 'wind_speed', 'windspeed', 'velocity', 'v', '风速', '太阳风速度'];
const DENSITY_KEYS = ['density', 'rho', 'n', 'proton_density', '密度'];
const BZ_KEYS = ['bz', 'bz_gsm', 'imf_bz', 'bz_nT', 'bz'];
const BT_KEYS = ['bt', 'btotal', 'imf_bt', '磁场强度'];
const TEMP_KEYS = ['temp', 'temperature', 'proton_temp', '温度'];

function pickKey(row: Record<string, unknown>, keys: string[]): string | undefined {
  const norm = new Map<string, string>();
  for (const k of Object.keys(row)) norm.set(k.trim().toLowerCase().replace(/[\s_-]/g, ''), k);
  for (const key of keys) {
    const nk = key.toLowerCase().replace(/[\s_-]/g, '');
    const hit = norm.get(nk);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** 解析时间值：epoch 毫秒/秒、ISO、`YYYY-MM-DD HH:MM`（按北京时间） */
export function parseTimeValue(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    // 秒级时间戳（< 1e12）转毫秒
    return v < 1e12 ? v * 1000 : v;
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      return n < 1e12 ? n * 1000 : n;
    }
    // 纯日期或日期+时间，无时区 => 按北京时间解释
    const m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      const [, y, mo, d, hh, mm, ss] = m;
      const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s);
      const utcMs = Date.UTC(
        Number(y), Number(mo) - 1, Number(d),
        hh ? Number(hh) : 0, mm ? Number(mm) : 0, ss ? Number(ss) : 0,
      );
      return hasZone ? Date.parse(s) : utcMs - 8 * 3600_000;
    }
    const parsed = Date.parse(s);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.\-+eE]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function rowsFromCsv(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitLine = (line: string): string[] => {
    // 支持逗号 / 分号 / 制表符分隔，简单引号处理
    const delim = line.includes('\t') ? '\t' : line.split(';').length > line.split(',').length ? ';' : ',';
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === delim && !inQ) {
        out.push(cur); cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const header = splitLine(lines[0]).map((h) => h.replace(/^"|"$/g, ''));
  return lines.slice(1).map((line) => {
    const cells = splitLine(line);
    const row: Record<string, string> = {};
    header.forEach((h, i) => { row[h] = cells[i] ?? ''; });
    return row;
  });
}

function rowsFromJson(text: string): Array<Record<string, unknown>> {
  const data = JSON.parse(text) as unknown;
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of ['records', 'data', 'series', 'rows', 'list']) {
      if (Array.isArray(obj[key])) return obj[key] as Array<Record<string, unknown>>;
    }
    // 结构化 { kp: [...], wind: [...] }（模板格式）：合并两个序列的行，
    // 同一时刻的 Kp 行与风场行会在解析时按时间汇入各自 Map。
    const seriesArrays = ['kp', 'kpIndex', 'kp_index', 'wind', 'solarWind', 'solar_wind'];
    const merged: Array<Record<string, unknown>> = [];
    for (const key of seriesArrays) {
      if (Array.isArray(obj[key])) {
        for (const item of obj[key] as unknown[]) {
          if (item && typeof item === 'object') merged.push(item as Record<string, unknown>);
        }
      }
    }
    if (merged.length > 0) return merged;
    // 形如 { "2026-12-05T20:00": { kp: 5.2, ... } }
    const entries = Object.entries(obj).filter(([, v]) => typeof v === 'object' && v !== null);
    if (entries.length) {
      return entries.map(([t, v]) => ({ time: t, ...(v as Record<string, unknown>) }));
    }
  }
  throw new Error('JSON 中找不到数据数组（支持 records / kp+wind / 时间键对象等格式）');
}

/** 解析导入文本为标准数据集 */
export function parseImport(text: string, fileName: string): ImportResult {
  const warnings: string[] = [];
  const trimmed = text.trim();
  let rows: Array<Record<string, unknown>>;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      rows = rowsFromJson(trimmed);
    } catch (e) {
      throw new Error(`JSON 解析失败：${(e as Error).message}`);
    }
  } else {
    rows = rowsFromCsv(trimmed).map((r) => ({ ...r }));
  }
  if (rows.length === 0) throw new Error('文件中没有可解析的数据行');

  const kpMap = new Map<number, number>();
  const windMap = new Map<number, WindRecord>();

  for (const row of rows) {
    const tKey = pickKey(row, T_KEYS);
    const t = tKey !== undefined ? parseTimeValue(row[tKey]) : null;
    if (t === null) continue;

    const kpKey = pickKey(row, KP_KEYS);
    if (kpKey !== undefined) {
      const k = num(row[kpKey]);
      if (k !== null) kpMap.set(t, clamp(k, 0, 9));
    }

    const hasWind =
      pickKey(row, SPEED_KEYS) !== undefined ||
      pickKey(row, DENSITY_KEYS) !== undefined ||
      pickKey(row, BZ_KEYS) !== undefined;
    if (hasWind) {
      const w: WindRecord = {
        t,
        speed: num(pickVal(row, SPEED_KEYS)) ?? 410,
        density: num(pickVal(row, DENSITY_KEYS)) ?? 5,
        bz: num(pickVal(row, BZ_KEYS)) ?? -1.5,
        bt: num(pickVal(row, BT_KEYS)) ?? 6,
        temp: num(pickVal(row, TEMP_KEYS)) ?? 110000,
      };
      windMap.set(t, w);
    }
  }

  const kp: KpRecord[] = [...kpMap.entries()].map(([t, kp]) => ({ t, kp })).sort((a, b) => a.t - b.t);
  const wind: WindRecord[] = [...windMap.values()].sort((a, b) => a.t - b.t);

  if (kp.length === 0 && wind.length === 0) {
    throw new Error('未识别到 Kp 或太阳风字段（可下载模板查看格式）');
  }
  if (kp.length > 0 && kp.length < 8) warnings.push('Kp 数据点较少，趋势图可能不够平滑');
  if (wind.length === 0) warnings.push('未检测到太阳风字段，Bz/速度评分使用平静默认值');

  const allT = [...kp.map((r) => r.t), ...wind.map((r) => r.t)];
  const start = Math.min(...allT);
  const end = Math.max(...allT);

  const dataset: SeasonDataset = {
    id: `import-${hashString32(fileName + ':' + kp.length + ':' + wind.length)}`,
    season: `导入 ${fileName}`,
    start: Math.min(start, SEASON_START_MS),
    end: Math.max(end, SEASON_END_MS),
    kp,
    wind,
    storms: [],
    source: 'imported',
    createdAt: Date.now(),
  };
  return { dataset, kpCount: kp.length, windCount: wind.length, warnings };
}

function pickVal(row: Record<string, unknown>, keys: string[]): unknown {
  const k = pickKey(row, keys);
  return k !== undefined ? row[k] : undefined;
}

/** CSV 模板内容 */
export const IMPORT_TEMPLATE_CSV = `time,kp,speed,density,bz,bt,temp
2026-12-05 20:00,5.3,520,8.2,-8.4,11.2,145000
2026-12-05 23:00,6.0,560,9.1,-11.2,13.5,168000
2026-12-06 02:00,6.3,590,10.4,-13.6,15.1,182000
`;

export const IMPORT_TEMPLATE_JSON = JSON.stringify(
  {
    note: '时间可为 ISO 或 "YYYY-MM-DD HH:MM"（按北京时间）；Kp 为 3 小时值，风场为小时值',
    kp: [
      { time: '2026-12-05T20:00:00+08:00', kp: 5.3 },
      { time: '2026-12-05T23:00:00+08:00', kp: 6.0 },
    ],
    wind: [
      { time: '2026-12-05T20:00:00+08:00', speed: 520, density: 8.2, bz: -8.4, bt: 11.2, temp: 145000 },
    ],
  },
  null, 2,
);
