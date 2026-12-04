// 极光帘幕场的 CPU 参考实现。
// 与 src/render/wgsl.ts 中的 auroraAt() 使用同一套：
//   整数哈希 -> 三线性值噪声 -> fBm -> 椭圆锚点波浪 -> 高斯纬度/高度剖面 -> 丝状调制。
// WebGPU 片元着色器是它的 GPU 镜像；Canvas2D 回退、照片生成、形态指纹都直接用本模块。
// 所有输入都是纯数据，无墙钟、无随机、无外部状态。

import { hashString32, clamp } from './rng';
import { fbm3 } from './noise';
import { ovalAtKp } from './geo';
import { SEASON_START_MS } from './time';
import { LAYER } from './types';

export const FIELD_SALT = 0xa17a2026;

/** 由观测点 id 派生场种子：同一点永远同一场，不同点互不相同 */
export function fieldSeedForPoint(pointId: string): number {
  return (hashString32(pointId) ^ FIELD_SALT) >>> 0;
}

/** 仿真时刻 -> 自季节起点的小时数（着色器 u.time 同一量） */
export function simTimeHours(tMs: number): number {
  return (tMs - SEASON_START_MS) / 3600_000;
}

export type RGB = [number, number, number];

function gauss(x: number, sigma: number): number {
  return Math.exp(-(x * x) / (2 * sigma * sigma));
}

/** 大尺度锚点波浪（度），三频 fBm，确定性 */
export function anchorWave(muDeg: number, th: number, seed: number, which: 0 | 1): number {
  if (which === 0) {
    const n = fbm3(muDeg * 0.1, th * 0.1, 1.3, seed, 2);
    return (n - 0.5) * 4.4;
  }
  const n = fbm3(muDeg * 0.13 + 5.2, th * 0.08 + 2.0, 4.1, (seed + 9) >>> 0, 2);
  return (n - 0.5) * 5.2;
}

export interface SheetAnchors {
  /** 主绿色帘幕中心磁纬 */
  greenMain: number;
  /** 极侧次绿色帘幕中心磁纬 */
  greenSecondary: number;
  /** 红色高层弧中心磁纬 */
  red: number;
}

export function sheetAnchors(muDeg: number, th: number, kp: number, seed: number): SheetAnchors {
  const ov = ovalAtKp(kp);
  return {
    greenMain: ov.greenCenter + anchorWave(muDeg, th, seed, 0) * 1.6,
    greenSecondary: ov.greenCenter + 3.4 + anchorWave(muDeg, th, seed, 1) * 2.2,
    red: ov.redCenter + anchorWave(muDeg + 30, th, (seed + 31) >>> 0, 1) * 1.0,
  };
}

/**
 * 场采样：给定磁坐标 (lam, mu) 与高度 h(km)，返回线性 HDR 发射色。
 * 与 WGSL `auroraAt` 必须保持公式一致。mask 为图层位掩码。
 */
export function auroraAt(
  lamDeg: number,
  muDeg: number,
  hKm: number,
  th: number,
  kp: number,
  seed: number,
  mask: number,
): RGB {
  const anchors = sheetAnchors(muDeg, th, kp, seed);
  let r = 0;
  let g = 0;
  let b = 0;

  // ---- 主绿色帘幕（557.7nm，峰值约 122km，底部 106km 带明亮下缘）----
  if (mask & LAYER.GREEN) {
    const gLat = gauss(lamDeg - anchors.greenMain, 0.42);
    const hProf = gauss(hKm - 122, 30);
    const fringe = gauss(hKm - 106, 9) * 1.15;
    const rayN = Math.pow(fbm3(muDeg * 3.4, hKm * 0.012 + th * 0.06, th * 0.30, (seed + 13) >>> 0, 2), 2.1);
    const fold = 0.5 + 0.5 * fbm3(muDeg * 0.5, hKm * 0.01, th * 0.09, (seed + 3) >>> 0, 2);
    const dens = gLat * (hProf + fringe) * (0.22 + 1.15 * rayN) * fold;
    r += 0.12 * dens * 3.0;
    g += 1.0 * dens * 3.0;
    b += 0.45 * dens * 3.0;

    // 极侧次帘幕（更弱、更高一点）
    const gLat2 = gauss(lamDeg - anchors.greenSecondary, 0.8);
    const hProf2 = gauss(hKm - 140, 46);
    const ray2 = Math.pow(fbm3(muDeg * 1.7 + 11, hKm * 0.007 + th * 0.04, th * 0.2, (seed + 17) >>> 0, 2), 1.5);
    const dens2 = gLat2 * hProf2 * (0.3 + 0.8 * ray2) * 0.6;
    r += 0.12 * dens2 * 2.0;
    g += 0.95 * dens2 * 2.0;
    b += 0.45 * dens2 * 2.0;

    // 椭圆内弥漫绿色辉光
    const ov = ovalAtKp(kp);
    const bandG = gauss(lamDeg - ov.greenCenter, ov.greenWidth * 0.9);
    const glowG = bandG * gauss(hKm - 140, 90) * 0.1;
    r += 0.1 * glowG * 1.5;
    g += 1.0 * glowG * 1.5;
    b += 0.4 * glowG * 1.5;
  }

  // ---- 蓝紫底部（N2 427.8nm 等，约 90-105km）----
  if (mask & LAYER.BLUE) {
    const gLat = gauss(lamDeg - anchors.greenMain, 0.7);
    const blueProf = gauss(hKm - 92, 10);
    const rayN = fbm3(muDeg * 2.6, hKm * 0.02 + th * 0.06, th * 0.3, (seed + 41) >>> 0, 2);
    const db = gLat * blueProf * rayN * 1.1;
    r += 0.3 * db;
    g += 0.25 * db;
    b += 1.0 * db * 1.4;
  }

  // ---- 红色高层弧（630.0nm，200-430km，赤道侧延伸；平滑弧状辉光）----
  if (mask & LAYER.RED) {
    const gR = gauss(lamDeg - anchors.red, 1.25);
    const hR = gauss(hKm - 285, 72);
    const capR = gauss(hKm - 385, 105) * 0.25;
    const rayR = Math.pow(fbm3(muDeg * 1.3, hKm * 0.006 + th * 0.03, th * 0.18, (seed + 27) >>> 0, 2), 1.5);
    const densR = gR * (hR + capR) * (0.45 + 0.75 * rayR);
    r += 1.0 * densR * 0.32;
    g += 0.16 * densR * 0.32;
    b += 0.07 * densR * 0.32;

    const ov = ovalAtKp(kp);
    const bandR = gauss(lamDeg - ov.redCenter, 3.6);
    const glowR = bandR * gauss(hKm - 310, 110) * 0.07;
    r += 1.0 * glowR * 0.4;
    g += 0.13 * glowR * 0.4;
    b += 0.06 * glowR * 0.4;
  }

  return [r, g, b];
}

export interface FieldFingerprint {
  /** 8 位十六进制形态指纹 */
  hash: string;
  /** 磁纬剖面量化值（0..255），用于比对/展示 */
  profile: number[];
  anchors: SheetAnchors;
  seed: number;
  th: number;
}

/**
 * 形态指纹：沿观测点磁子午面（μ = 观测磁经）、在绿色峰值高度采样磁纬剖面。
 * 同一 (seed, t, kp, 地点磁坐标, mask) 必然得到同一指纹 —— 可在 UI 与测试中复现验证。
 */
export function fieldFingerprint(input: {
  seed: number;
  tMs: number;
  kp: number;
  magLat: number;
  magLon: number;
  mask?: number;
}): FieldFingerprint {
  const mask = input.mask ?? LAYER.GREEN | LAYER.RED | LAYER.BLUE;
  const th = simTimeHours(input.tMs);
  const profile: number[] = [];
  const lamStart = input.magLat - 8;
  const lamEnd = input.magLat + 16;
  const steps = 49;
  for (let i = 0; i < steps; i++) {
    const lam = lamStart + ((lamEnd - lamStart) * i) / (steps - 1);
    const c = auroraAt(lam, input.magLon, 140, th, input.kp, input.seed, mask);
    const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    profile.push(clamp(Math.round(lum * 46), 0, 255));
  }
  const anchors = sheetAnchors(input.magLon, th, input.kp, input.seed);

  // FNV-1a over profile bytes + key scalars
  let h = 0x811c9dc5 >>> 0;
  const mixByte = (byte: number): void => {
    h ^= byte & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  for (const v of profile) mixByte(v);
  for (const key of [input.seed, Math.round(th * 4096), Math.round(input.kp * 3), Math.round(input.magLat * 100), Math.round(input.magLon * 100)]) {
    const u = key >>> 0;
    mixByte(u & 0xff); mixByte((u >>> 8) & 0xff); mixByte((u >>> 16) & 0xff); mixByte((u >>> 24) & 0xff);
  }
  return { hash: h.toString(16).padStart(8, '0').toUpperCase(), profile, anchors, seed: input.seed, th };
}

/** 指纹的人类可读短码（UI 展示用） */
export function fingerprintShort(fp: FieldFingerprint): string {
  return `AF-${fp.hash.slice(0, 4)}-${fp.hash.slice(4)}`;
}
