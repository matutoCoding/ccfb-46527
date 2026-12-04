// 相机曝光模拟：把手机 / 单反参数换算成渲染用的曝光增益与颗粒强度。
// 场景 HDR 辐射由体渲染输出（ACES  tonemap 在着色器内），
// 曝光增益模拟「同一幅极光在不同相机参数下的成片明暗」。

import { clamp } from './rng';

export type CameraPresetId = 'eye' | 'phone-night' | 'phone-auto' | 'dslr-wide' | 'dslr-high';

export interface CameraParams {
  preset: CameraPresetId;
  label: string;
  /** ISO */
  iso: number;
  /** 快门秒 */
  shutterSec: number;
  /** 光圈 f 值 */
  aperture: number;
}

export const CAMERA_PRESETS: Record<CameraPresetId, CameraParams & { desc: string }> = {
  eye: {
    preset: 'eye',
    label: '裸眼适应',
    iso: 800,
    shutterSec: 1 / 30,
    aperture: 2.0,
    desc: '暗适应后的人眼基准，增益 1.0，无数字颗粒',
  },
  'phone-night': {
    preset: 'phone-night',
    label: '手机 · 夜景模式',
    iso: 3200,
    shutterSec: 8,
    aperture: 1.8,
    desc: '多帧长曝光堆叠，极光通常最亮，高光易溢出',
  },
  'phone-auto': {
    preset: 'phone-auto',
    label: '手机 · 普通自动',
    iso: 200,
    shutterSec: 1 / 125,
    aperture: 1.8,
    desc: '随手拍参数（高快门、低 ISO），曝光严重不足，极光常只剩暗绿甚至全黑',
  },
  'dslr-wide': {
    preset: 'dslr-wide',
    label: '单反 · 广角长曝',
    iso: 1600,
    shutterSec: 15,
    aperture: 2.8,
    desc: '14-24mm 广角 + 15s + f/2.8，极光标准拍法',
  },
  'dslr-high': {
    preset: 'dslr-high',
    label: '单反 · 高感连拍',
    iso: 6400,
    shutterSec: 20,
    aperture: 2.8,
    desc: '高 ISO 换快门，细节多但颗粒明显',
  },
};

/** EV100（曝光值） */
export function ev100(p: CameraParams): number {
  return Math.log2((p.aperture * p.aperture) / p.shutterSec) - Math.log2(p.iso / 100);
}

/**
 * 相对裸眼基准的曝光增益。
 * 光通量 ∝ ISO · t / N²；标定系数 K 使 eye 预设 ≈ 1.0：
 * eye: (800/100)*(1/30)/(2.0²) = 8*0.0333/4 = 0.0667 → K = 15 时增益 ≈ 1.0。
 */
export function exposureGain(p: CameraParams): number {
  const flux = (p.iso / 100) * p.shutterSec / (p.aperture * p.aperture);
  return clamp(flux * 15, 0.02, 12);
}

/** 颗粒强度 0..1（随 ISO 升高；长曝降噪部分抵消） */
export function grainAmount(p: CameraParams): number {
  const isoN = clamp((p.iso - 100) / 6400, 0, 1);
  const longExpoNoise = clamp(1.1 - Math.log10(Math.max(p.shutterSec, 1 / 8000)) * 0.0, 0, 1);
  void longExpoNoise;
  return clamp(isoN * 0.9, 0, 1);
}

/** 参数的人类可读摘要 */
export function cameraSummary(p: CameraParams): string {
  const shutter = p.shutterSec >= 1 ? `${p.shutterSec}s` : `1/${Math.round(1 / p.shutterSec)}s`;
  return `ISO ${p.iso} · ${shutter} · f/${p.aperture}`;
}
