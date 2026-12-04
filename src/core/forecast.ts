// 夜间最佳时段 / 方位预报引擎（纯函数，可在 Worker 中运行）。
// 评分刻意不只看 Kp：磁纬几何、Kp、Bz、云量、月光、光污染、黑夜程度七项加权，
// 其中云量与几何权重最高 —— 对应「导游只看 Kp，客人一晚上啥也没看到」的真实教训。

import { clamp, compassLabel } from './rng';
import {
  nightBounds,
  moonInfoAt,
  sunInfoAt,
  formatHM,
  type MoonInfo,
} from './time';
import { ovalGeometryForPoint } from './geo';
import { kpAt, windAt, localWeatherAt } from './season';
import type {
  GeoPoint,
  SeasonDataset,
  NightWindow,
  ScoreComponents,
} from './types';

const SCAN_STEP_MS = 20 * 60 * 1000; // 20 分钟

export interface SampleScore {
  t: number;
  score: number;
  components: ScoreComponents;
  kp: number;
  cloud: number;
  moonIllum: number;
  moonUp: boolean;
}

/** 单个时刻的可视条件评分 */
export function scoreAt(
  point: GeoPoint,
  ds: SeasonDataset,
  t: number,
): SampleScore {
  const kp = kpAt(ds, t);
  const wind = windAt(ds, t);
  const wx = localWeatherAt(point, t);
  const moon: MoonInfo = moonInfoAt(t, point.lat, point.lon);
  const sun = sunInfoAt(t, point.lat, point.lon);
  const geo = ovalGeometryForPoint(point.lat, point.lon, kp);

  // 1) 几何：椭圆相对磁纬位置（已在 geo 内做甜区高斯）
  const geoScore = geo.geoScore;

  // 2) 活动强度：Kp 主导 + 速度加成
  const kpScoreKp = clamp(((kp - 1.5) / 6.5) * 100, 4, 100);
  const speedScore = clamp(((wind.speed - 380) / 380) * 100, 0, 100);
  const kpScore = clamp(0.72 * kpScoreKp + 0.28 * speedScore, 0, 100);

  // 3) Bz 南向
  const bzScore = clamp((( -wind.bz + 1.5) / 13) * 100, 0, 100);

  // 4) 云量（最关键的天气否决项之一）
  const cloudScore = clamp(104 - wx.cloud * 108, 0, 100);

  // 5) 月光：照明 × 月亮在地平线上的程度
  const moonPenalty = moon.illumination * moon.upFactor;
  const moonScore = clamp(100 * (1 - 0.88 * moonPenalty), 2, 100);

  // 6) 光污染（Bortle）
  const lightScore = clamp(104 - (point.bortle - 1) * 12.5, 4, 100);

  // 7) 黑夜程度
  const darknessScore = sun.darkness * 100;

  const components: ScoreComponents = {
    geo: Math.round(geoScore),
    kp: Math.round(kpScore),
    bz: Math.round(bzScore),
    cloud: Math.round(cloudScore),
    moon: Math.round(moonScore),
    light: Math.round(lightScore),
    darkness: Math.round(darknessScore),
  };

  const score =
    0.24 * components.geo +
    0.18 * components.kp +
    0.12 * components.bz +
    0.24 * components.cloud +
    0.1 * components.moon +
    0.08 * components.light +
    0.04 * components.darkness;

  return {
    t,
    score: clamp(Math.round(score), 0, 100),
    components,
    kp,
    cloud: wx.cloud,
    moonIllum: moon.illumination,
    moonUp: moon.upFactor > 0.05,
  };
}

/** 扫描一夜，返回 NightWindow */
export function computeNightWindow(point: GeoPoint, dateKey: string, ds: SeasonDataset): NightWindow {
  const { start, end } = nightBounds(dateKey);
  const samples: SampleScore[] = [];
  for (let t = start; t <= end; t += SCAN_STEP_MS) {
    samples.push(scoreAt(point, ds, t));
  }
  // 末尾补端点
  if (samples[samples.length - 1].t < end) samples.push(scoreAt(point, ds, end));

  const globalPeak = samples.reduce((a, b) => (b.score > a.score ? b : a), samples[0]);

  // 最佳时段：在整夜 20 分钟网格上滑动一个约 3.5 小时的核心窗（12 个采样、跨 11 格），
  // 取平均评分最高的窗 —— 给带团排程一个可执行的紧凑时段，而不是「整夜都行」。
  const WINDOW_SAMPLES = 12;
  let bestStartIdx = 0;
  let bestAvg = -1;
  for (let s = 0; s + WINDOW_SAMPLES <= samples.length; s++) {
    let sum = 0;
    for (let k = 0; k < WINDOW_SAMPLES; k++) sum += samples[s + k].score;
    const avg = sum / WINDOW_SAMPLES;
    if (avg > bestAvg) {
      bestAvg = avg;
      bestStartIdx = s;
    }
  }
  const lo = samples[bestStartIdx];
  const hi = samples[bestStartIdx + WINDOW_SAMPLES - 1];
  // 窗内峰值作为方位 / Kp / 月相锚点，保证摘要与推荐时段自洽
  let peak = lo;
  for (let k = 0; k < WINDOW_SAMPLES; k++) {
    const s = samples[bestStartIdx + k];
    if (s.score > peak.score) peak = s;
  }
  void globalPeak;

  const winSamples = samples.filter((s) => s.t >= lo.t && s.t <= hi.t);
  const avgCloud = winSamples.reduce((a, s) => a + s.cloud, 0) / Math.max(1, winSamples.length);
  const peakKp = Math.max(...winSamples.map((s) => s.kp));
  const moonIllum = peak.moonIllum;
  const moonUp = winSamples.some((s) => s.moonUp);

  const geo = ovalGeometryForPoint(point.lat, point.lon, peak.kp);
  const azDeg = geo.suggestedAzDeg;
  const elDeg = geo.suggestedElDeg;

  const summary = buildSummary({
    point, dateKey, lo, hi, peak, avgCloud, peakKp, moonIllum, moonUp, azDeg, elDeg, situation: geo.situation,
  });

  return {
    dateKey,
    nightStart: start,
    nightEnd: end,
    bestStart: lo.t,
    bestEnd: hi.t,
    peakAt: peak.t,
    score: peak.score,
    azDeg: Math.round(azDeg),
    elDeg: Math.round(elDeg),
    azLabel: compassLabel(azDeg),
    peakKp: Math.round(peakKp * 10) / 10,
    avgCloud: Math.round(avgCloud * 100),
    moonIllum: Math.round(moonIllum * 100) / 100,
    moonUp,
    components: peak.components,
    summary,
  };
}

interface SummaryArgs {
  point: GeoPoint;
  dateKey: string;
  lo: SampleScore;
  hi: SampleScore;
  peak: SampleScore;
  avgCloud: number;
  peakKp: number;
  moonIllum: number;
  moonUp: boolean;
  azDeg: number;
  elDeg: number;
  situation: string;
}

function buildSummary(a: SummaryArgs): string {
  const cloudPct = Math.round(a.avgCloud * 100);
  const cloudTxt =
    cloudPct < 20 ? '晴空' : cloudPct < 45 ? '少云' : cloudPct < 70 ? '多云' : '阴云';
  const moonTxt =
    a.moonIllum < 0.2 ? '月光极弱' : a.moonIllum < 0.5 ? '残月月光干扰有限' : a.moonIllum < 0.75 ? '月光较强' : '满月干扰明显';
  const dirTxt =
    a.situation === 'overhead'
      ? '椭圆压顶，帘幕可能出现在天顶及四周'
      : a.situation === 'too-far'
        ? `椭圆仍偏北（方位约 ${Math.round(a.azDeg)}°），仅北方地平线可能有微弱辉光`
        : `主帘幕在${compassLabel(a.azDeg)}方向（方位约 ${Math.round(a.azDeg)}°、仰角约 ${Math.round(a.elDeg)}°）`;
  const advice: string[] = [];
  if (cloudPct >= 70) advice.push('云量过高，建议改期或转移到更晴的观测点');
  else if (cloudPct >= 45) advice.push('云量偏多，抓住云隙窗口');
  if (a.moonIllum >= 0.75 && a.moonUp) advice.push('大月亮会压暗极光，可等月落或降低预期');
  if (a.point.bortle >= 5) advice.push('建议离开县城灯光区，前往 Bortle 2-3 的郊外点位');
  if (a.peakKp >= 7) advice.push('强活动窗口，红色高层弧也可能出现，务必带广角相机');
  if (advice.length === 0) advice.push('条件组合良好，提前 30 分钟到位适应黑暗');

  return (
    `${formatHM(a.lo.t)}–${formatHM(a.hi.t)}（峰值约 ${formatHM(a.peak.t)}），` +
    `峰值 Kp ${a.peakKp.toFixed(1)}、${cloudTxt}（云量 ${cloudPct}%）、${moonTxt}；` +
    `${dirTxt}。综合评分 ${a.peak.score}。${advice.join('；')}。`
  );
}

/** 批量计算日期区间内每一夜的窗口（行程规划用） */
export function computePlanRange(
  point: GeoPoint,
  dateKeys: string[],
  ds: SeasonDataset,
): NightWindow[] {
  return dateKeys.map((k) => computeNightWindow(point, k, ds));
}

/** 评分曲线（天空页迷你曲线 / 调试用） */
export function scoreCurve(point: GeoPoint, dateKey: string, ds: SeasonDataset): SampleScore[] {
  const { start, end } = nightBounds(dateKey);
  const out: SampleScore[] = [];
  for (let t = start; t <= end; t += SCAN_STEP_MS) out.push(scoreAt(point, ds, t));
  return out;
}
