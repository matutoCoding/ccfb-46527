// 历史种子照片生成：用 Canvas2D 天空引擎按记录的 PhotoParams 渲染 1280×720 示意照。
// 照片与预演页共用同一确定性场，因此照片里的帘幕就是该参数下引擎会给出的形态。

import { drawSky2DPhoto } from './canvas2d';
import { ovalGeometryForPoint } from '../core/geo';
import { moonInfoAt } from '../core/time';
import { CAMERA_PRESETS, exposureGain, grainAmount } from '../core/camera';
import { fieldSeedForPoint } from '../core/auroraField';
import { LAYER, type PhotoParams } from '../core/types';
import type { RenderInput } from './webgpuRenderer';

export function generatePhotoDataUrl(p: PhotoParams): string {
  const W = 1280;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建照片画布');

  const geo = ovalGeometryForPoint(p.lat, p.lon, p.kp);
  const moon = moonInfoAt(p.t, p.lat, p.lon);
  const cam = CAMERA_PRESETS['dslr-wide'];
  // 高云量（>=70%，如 H7/H8「Kp 再高也扑空」）：照片应为阴天，
  // 关闭极光与星空图层，让厚云+地面剪影讲述「什么都没看到」。
  const overcast = p.cloud >= 0.7;
  const renderMask = overcast
    ? p.mask & ~(LAYER.GREEN | LAYER.RED | LAYER.BLUE | LAYER.STARS)
    : p.mask;
  const input: RenderInput = {
    seed: p.seed || fieldSeedForPoint('photo'),
    t: p.t,
    kp: p.kp,
    cloud: p.cloud,
    moonIllum: p.moonIllum || moon.illumination,
    bortle: p.bortle,
    mask: renderMask,
    exposureGain: exposureGain(cam) * 1.15, // 照片略提亮，模拟长曝成片
    grain: grainAmount(cam) * 0.8,
    projection: 'perspective',
    camAz: (geo.suggestedAzDeg * Math.PI) / 180,
    camEl: (13 * Math.PI) / 180,
    camFov: (60 * Math.PI) / 180,
    quality: 'high',
    declRad: geo.declRad,
    magLat: geo.magLat,
    magLon: geo.magLon,
    moonAz: moon.azRad,
    moonEl: moon.elRad,
    sunAz: 0,
    sunEl: -0.5, // 照片一律按深夜
  };

  drawSky2DPhoto(ctx, W, H, input);
  return canvas.toDataURL('image/jpeg', 0.82);
}
