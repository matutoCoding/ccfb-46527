// 确定性随机与哈希工具。
// 全系统禁止在极光形态相关路径上使用 Math.random / Date.now：
// 同一 (观测点, 时刻, 参数) 必须得到同一帘幕形态。

/** FNV-1a 32 位字符串哈希 —— 用于把观测点 id 映射为场种子 */
export function hashString32(s: string): number {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 把任意 32 位整数混合成另一个 32 位整数（splitmix 风格） */
export function mixU32(x: number): number {
  let n = x >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35) >>> 0;
  return (n ^ (n >>> 16)) >>> 0;
}

/** mulberry32 确定性 PRNG（仅用于数据集生成等离线过程，不进入渲染帧路径） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  private readonly next01: () => number;
  constructor(seed: number) {
    this.next01 = mulberry32(seed);
  }
  /** [0,1) */
  next(): number {
    return this.next01();
  }
  /** [min,max) 浮点 */
  range(min: number, max: number): number {
    return min + this.next01() * (max - min);
  }
  /** [min,max] 整数 */
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next01() * arr.length)];
  }
  /** 近似正态分布（Box-Muller），用于数据扰动 */
  gaussian(mean = 0, sd = 1): number {
    const u = Math.max(1e-9, this.next01());
    const v = this.next01();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
}

/** 角度转弧度 / 弧度转角度 */
export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 平滑阶跃 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 16 方位罗盘标签 */
export function compassLabel(azDeg: number): string {
  const labels = [
    '正北', '北偏东22°', '东北偏北', '东北',
    '东北偏东', '东偏北', '正东', '东偏南',
    '东南偏东', '东南', '东南偏南', '南偏东',
    '正南', '南偏西', '西南', '西偏南',
    '正西', '西偏北', '西北', '西北偏西',
    '北偏西22°', '正北',
  ];
  // 24 分格，每格 15°
  const idx = Math.round(((azDeg % 360) + 360) % 360 / 15) % 24;
  return labels[idx];
}
