// 确定性三维值噪声 + fBm。
// 关键：这里的 hash3i 与 src/render/wgsl.ts 中的 hash3i_wgsl 必须逐运算对应，
// 这样 CPU 侧（指纹 / 2D 回退 / 照片生成）与 WebGPU 着色器看到的是同一个场。

import { clamp, lerp } from './rng';

/**
 * 三维整数格点哈希 -> [0,1)。
 * 与 WGSL 版本保持相同的乘法常量与位运算（JS Math.imul 即 32 位有符号乘法，
 * 位模式与 WGSL u32 乘法一致；最后 >>> 0 归一为无符号）。
 */
export function hash3i(ix: number, iy: number, iz: number, seed: number): number {
  let n =
    (Math.imul(ix | 0, 374761393) +
      Math.imul(iy | 0, 668265263) +
      Math.imul(iz | 0, 2147483647) +
      Math.imul(seed | 0, 2246822519)) >>>
    0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** 三维值噪声，输入连续坐标，返回 [0,1] */
export function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = quintic(xf);
  const v = quintic(yf);
  const w = quintic(zf);

  const c000 = hash3i(xi, yi, zi, seed);
  const c100 = hash3i(xi + 1, yi, zi, seed);
  const c010 = hash3i(xi, yi + 1, zi, seed);
  const c110 = hash3i(xi + 1, yi + 1, zi, seed);
  const c001 = hash3i(xi, yi, zi + 1, seed);
  const c101 = hash3i(xi + 1, yi, zi + 1, seed);
  const c011 = hash3i(xi, yi + 1, zi + 1, seed);
  const c111 = hash3i(xi + 1, yi + 1, zi + 1, seed);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);
  const y0 = lerp(x00, x10, v);
  const y1 = lerp(x01, x11, v);
  return lerp(y0, y1, w);
}

/** 分形布朗运动，返回约 [0,1]（归一化） */
export function fbm3(
  x: number,
  y: number,
  z: number,
  seed: number,
  octaves = 4,
  lacunarity = 2.03,
  gain = 0.5,
): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise3(x * freq, y * freq, z * freq, seed + o * 1013);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return clamp(sum / norm, 0, 1);
}

/** 二维值噪声（云、地表等） */
export function valueNoise2(x: number, y: number, seed: number): number {
  return valueNoise3(x, y, 0.371, seed);
}

export function fbm2(x: number, y: number, seed: number, octaves = 5): number {
  return fbm3(x, y, 0.371, seed, octaves);
}
