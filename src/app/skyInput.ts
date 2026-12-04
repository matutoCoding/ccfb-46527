// 把页面控件状态 + 观测点 + 数据集解析为渲染器统一输入 RenderInput。
// 这是「UI 状态 → 纯渲染参数」的唯一转换点，保证 WebGPU / Canvas2D / 照片三条路径一致。

import { dateKeyLocal, moonInfoAt, sunInfoAt } from '../core/time';
import { ovalGeometryForPoint } from '../core/geo';
import { kpAt, localWeatherAt } from '../core/season';
import { fieldSeedForPoint } from '../core/auroraField';
import { exposureGain, grainAmount, type CameraParams } from '../core/camera';
import { ALL_LAYERS, type GeoPoint, type SeasonDataset, type SkyParams } from '../core/types';
import type { RenderInput } from '../render/webgpuRenderer';

export interface SkyControlState {
  /** 仿真时刻 epoch ms */
  time: number;
  kpMode: 'data' | 'manual';
  kpManual: number;
  cloudMode: 'data' | 'manual';
  cloudManual: number; // 0..1
  bortleMode: 'point' | 'manual';
  bortleManual: number;
  mask: number;
  projection: SkyParams['projection'];
  camAz: number; // rad
  camEl: number; // rad
  camFov: number; // rad
  quality: SkyParams['quality'];
}

export function defaultControlState(time: number): SkyControlState {
  return {
    time,
    kpMode: 'data',
    kpManual: 5,
    cloudMode: 'data',
    cloudManual: 0.2,
    bortleMode: 'point',
    bortleManual: 4,
    mask: ALL_LAYERS,
    projection: 'fisheye',
    camAz: 0,
    camEl: (12 * Math.PI) / 180,
    camFov: (62 * Math.PI) / 180,
    quality: 'auto',
  };
}

export function resolveKp(state: SkyControlState, ds: SeasonDataset): number {
  return state.kpMode === 'manual' ? state.kpManual : kpAt(ds, state.time);
}

export function resolveCloud(state: SkyControlState, point: GeoPoint): number {
  return state.cloudMode === 'manual' ? state.cloudManual : localWeatherAt(point, state.time).cloud;
}

export function resolveBortle(state: SkyControlState, point: GeoPoint): number {
  return state.bortleMode === 'manual' ? state.bortleManual : point.bortle;
}

export function buildRenderInput(
  point: GeoPoint,
  ds: SeasonDataset,
  camera: CameraParams,
  state: SkyControlState,
): RenderInput {
  const kp = resolveKp(state, ds);
  const cloud = resolveCloud(state, point);
  const bortle = resolveBortle(state, point);
  const geo = ovalGeometryForPoint(point.lat, point.lon, kp);
  const moon = moonInfoAt(state.time, point.lat, point.lon);
  const sun = sunInfoAt(state.time, point.lat, point.lon);
  return {
    seed: fieldSeedForPoint(point.id),
    t: state.time,
    kp: Math.round(kp * 100) / 100,
    cloud: Math.round(cloud * 1000) / 1000,
    moonIllum: Math.round(moon.illumination * 1000) / 1000,
    bortle,
    mask: state.mask,
    exposureGain: exposureGain(camera),
    grain: grainAmount(camera),
    projection: state.projection,
    camAz: state.camAz,
    camEl: state.camEl,
    camFov: state.camFov,
    quality: state.quality,
    declRad: geo.declRad,
    magLat: geo.magLat,
    magLon: geo.magLon,
    moonAz: moon.azRad,
    moonEl: moon.elRad,
    sunAz: sun.azRad,
    sunEl: sun.elRad,
  };
}

/** 当前时刻所属的夜晚日期键（傍晚日期） */
export function tonightKey(timeMs: number): string {
  // 凌晨 0-9 点属于「前一个傍晚」的夜
  const d = new Date(timeMs + 8 * 3600_000);
  if (d.getUTCHours() < 10) {
    return dateKeyLocal(timeMs - 12 * 3600_000);
  }
  return dateKeyLocal(timeMs);
}
