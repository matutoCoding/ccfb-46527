// Canvas2D 天空绘制：WebGPU 不可用时的兼容渲染路径，同时是历史示意照片的生成器。
// 与 WebGPU 路径共用 core/auroraField.ts 的确定性场模型与同一套投影约定，
// 因此同一参数下两条路径的帘幕布局/锚点一致（绘制方式为丝带+射线近似体渲染）。

import { clamp, Rng } from '../core/rng';
import { auroraAt, sheetAnchors, simTimeHours } from '../core/auroraField';
import { azElToEnu } from '../core/geo';
import { LAYER } from '../core/types';
import type { RenderInput } from './webgpuRenderer';

type Vec3 = { e: number; n: number; u: number };

function vdot(a: Vec3, b: Vec3): number {
  return a.e * b.e + a.n * b.n + a.u * b.u;
}
function vcross(a: Vec3, b: Vec3): Vec3 {
  return { e: a.n * b.u - a.u * b.n, n: a.u * b.e - a.e * b.u, u: a.e * b.n - a.n * b.e };
}
function vnorm(a: Vec3): Vec3 {
  const l = Math.hypot(a.e, a.n, a.u) || 1;
  return { e: a.e / l, n: a.n / l, u: a.u / l };
}

export interface Projected {
  x: number;
  y: number;
  visible: boolean;
}

/** 方向 -> 画布坐标（与 WGSL rayForPixel 的投影互逆一致） */
export function projectDirection(d: Vec3, W: number, H: number, inp: RenderInput): Projected {
  if (inp.projection === 'fisheye') {
    const el = Math.asin(clamp(d.u, -1, 1));
    if (el < -0.02) return { x: 0, y: 0, visible: false };
    const rho = clamp(1 - el / (Math.PI / 2), 0, 1);
    const az = Math.atan2(d.e, d.n);
    const R = 0.5 * Math.min(W, H);
    return {
      x: W / 2 + rho * Math.sin(az) * R,
      y: H / 2 - rho * Math.cos(az) * R,
      visible: true,
    };
  }
  const f = azElToEnu(inp.camAz, inp.camEl);
  const r = vnorm({ e: f.n, n: -f.e, u: 0 });
  const up = vcross(r, f);
  const cz = vdot(d, f);
  if (cz <= 0.03) return { x: 0, y: 0, visible: false };
  const tanHalf = Math.tan(inp.camFov / 2);
  const aspect = W / H;
  const ndcX = vdot(d, r) / cz / tanHalf / aspect;
  const ndcY = vdot(d, up) / cz / tanHalf;
  return { x: W / 2 + ndcX * (H / 2), y: H / 2 - ndcY * (H / 2), visible: true };
}

/** 磁坐标 + 高度 -> 相对观测者的 ENU 方向（km 尺度仅用于方向） */
function magPointDirection(lamDeg: number, muDeg: number, hKm: number, inp: RenderInput): Vec3 {
  const phiM = (inp.magLat * Math.PI) / 180;
  const mN = (lamDeg - inp.magLat) * 111.32;
  const mE = (muDeg - inp.magLon) * 111.32 * Math.max(Math.cos(phiM), 0.35);
  const sd = Math.sin(inp.declRad);
  const cd = Math.cos(inp.declRad);
  const E = mE * cd + mN * sd;
  const N = -mE * sd + mN * cd;
  return vnorm({ e: E, n: N, u: hKm });
}

function cssColor(c: [number, number, number], alpha: number): string {
  const r = Math.round(clamp(c[0], 0, 1) * 255);
  const g = Math.round(clamp(c[1], 0, 1) * 255);
  const b = Math.round(clamp(c[2], 0, 1) * 255);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
}

/** 绘制不含曝光后处理的场景到 ctx */
export function renderSky2DScene(ctx: CanvasRenderingContext2D, W: number, H: number, inp: RenderInput): void {
  const th = simTimeHours(inp.t);
  const mask = inp.mask;
  const day = clamp((Math.sin(inp.sunEl) + 0.12) / 0.22, 0, 1);

  // ---- 天空底色（纵向渐变近似） ----
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  if (day > 0.5) {
    sky.addColorStop(0, '#2f5f9e');
    sky.addColorStop(0.6, '#7fa8d4');
    sky.addColorStop(1, '#c9dcef');
  } else {
    sky.addColorStop(0, '#04070f');
    sky.addColorStop(0.55, '#071022');
    sky.addColorStop(1, '#0c1a33');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // 暮光暖光
  const sunDir = azElToEnu(inp.sunAz, inp.sunEl);
  const sunProj = projectDirection(sunDir, W, H, inp);
  if (sunProj.visible) {
    const tw = clamp(1 - Math.abs(inp.sunEl) / 0.28, 0, 1);
    const rg = ctx.createRadialGradient(sunProj.x, sunProj.y, 0, sunProj.x, sunProj.y, W * 0.5);
    rg.addColorStop(0, `rgba(255,120,50,${0.35 * tw})`);
    rg.addColorStop(1, 'rgba(255,120,50,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }

  // ---- 星星（确定性，种子派生） ----
  if (mask & LAYER.STARS && day < 0.6) {
    const rng = new Rng((inp.seed ^ 0x57a2) >>> 0);
    ctx.save();
    for (let i = 0; i < 320; i++) {
      const az = rng.range(0, Math.PI * 2);
      const el = rng.range(0.03, Math.PI / 2);
      const d = azElToEnu(az, el);
      const p = projectDirection(d, W, H, inp);
      if (!p.visible || p.x < -10 || p.x > W + 10 || p.y < -10 || p.y > H + 10) continue;
      const bright = rng.next();
      const tw = 0.7 + 0.3 * Math.sin(th * 5 + i * 1.7);
      const a = (0.25 + 0.75 * bright) * tw * (1 - day) * (1 - inp.moonIllum * Math.max(0, Math.sin(inp.moonEl)) * 0.7);
      const rad = 0.5 + bright * 1.5;
      ctx.fillStyle = `rgba(${210 + rng.int(0, 45)},${220 + rng.int(0, 35)},255,${clamp(a, 0, 1)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- 月亮 ----
  if (mask & LAYER.MOON) {
    const md = azElToEnu(inp.moonAz, inp.moonEl);
    const p = projectDirection(md, W, H, inp);
    if (p.visible) {
      const r = Math.max(10, W * 0.0115 * (W / 900));
      const glow = ctx.createRadialGradient(p.x, p.y, r * 0.4, p.x, p.y, r * 9);
      glow.addColorStop(0, `rgba(190,205,255,${0.35 * inp.moonIllum})`);
      glow.addColorStop(1, 'rgba(190,205,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(p.x - r * 10, p.y - r * 10, r * 20, r * 20);
      const bodyA = 0.25 + 0.75 * inp.moonIllum;
      const mg = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, r * 0.1, p.x, p.y, r);
      mg.addColorStop(0, `rgba(245,248,255,${bodyA})`);
      mg.addColorStop(1, `rgba(200,214,245,${bodyA * 0.9})`);
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---- 极光丝带 + 射线（核心） ----
  if (mask & (LAYER.GREEN | LAYER.RED | LAYER.BLUE)) {
    drawAuroraRibbons(ctx, W, H, inp, th);
  }

  // ---- 云层（覆盖在极光之前的视觉层，遮挡后方） ----
  if (mask & LAYER.CLOUDS && inp.cloud > 0.02) {
    drawClouds2D(ctx, W, H, inp);
  }

  // ---- 城市光污染辉光 ----
  if (mask & LAYER.CITY) {
    const b01 = clamp((inp.bortle - 1) / 8, 0, 1);
    const gy = inp.projection === 'fisheye' ? H * 0.92 : horizonY(inp, W, H);
    const rg = ctx.createRadialGradient(W / 2, gy, 0, W / 2, gy, W * 0.55);
    rg.addColorStop(0, `rgba(255,150,60,${0.28 * b01})`);
    rg.addColorStop(0.5, `rgba(255,120,40,${0.1 * b01})`);
    rg.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, gy - H * 0.5, W, H * 0.7);
  }

  // ---- 地面 / 树线 / 雪地 ----
  if (mask & LAYER.GROUND) {
    drawGround2D(ctx, W, H, inp);
  }
}

function horizonY(inp: RenderInput, W: number, H: number): number {
  // 相机朝 camAz、仰角 0（真实地平线方向）在画布上的 y 坐标
  const p = projectDirection(azElToEnu(inp.camAz, 0), W, H, inp);
  return p.visible ? p.y : H * 0.72;
}

interface RibbonSpec {
  key: 'greenMain' | 'greenSecondary' | 'red';
  color: [number, number, number];
  hBottom: number;
  hTop: number;
  hFringe: number;
  widthPx: number;
  rayEvery: number;
}

const RIBBONS: RibbonSpec[] = [
  { key: 'greenMain', color: [0.16, 1.0, 0.45], hBottom: 92, hTop: 185, hFringe: 106, widthPx: 3.2, rayEvery: 2 },
  { key: 'greenSecondary', color: [0.12, 0.9, 0.5], hBottom: 110, hTop: 215, hFringe: 130, widthPx: 2.0, rayEvery: 3 },
  { key: 'red', color: [1.0, 0.18, 0.08], hBottom: 210, hTop: 440, hFringe: 300, widthPx: 2.6, rayEvery: 2 },
];

function anchorLam(key: RibbonSpec['key'], mu: number, th: number, kp: number, seed: number): number {
  const a = sheetAnchors(mu, th, kp, seed);
  return a[key];
}

function drawAuroraRibbons(ctx: CanvasRenderingContext2D, W: number, H: number, inp: RenderInput, th: number): void {
  const muMin = -180;
  const muMax = 180;
  const step = 2.2;
  const samples: number[] = [];
  for (let mu = muMin; mu <= muMax + 0.01; mu += step) samples.push(mu);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  for (const rib of RIBBONS) {
    const layerBit = rib.key === 'red' ? LAYER.RED : LAYER.GREEN;
    if (!(inp.mask & layerBit)) continue;

    const bottom: Projected[] = [];
    const top: Projected[] = [];
    const fringe: Projected[] = [];
    for (const mu of samples) {
      const lam = anchorLam(rib.key, mu, th, inp.kp, inp.seed);
      bottom.push(projectDirection(magPointDirection(lam, mu, rib.hBottom, inp), W, H, inp));
      top.push(projectDirection(magPointDirection(lam, mu, rib.hTop, inp), W, H, inp));
      fringe.push(projectDirection(magPointDirection(lam, mu, rib.hFringe, inp), W, H, inp));
    }

    // 丝带主体多边形（底部链 + 顶部链反向）
    let minY = H;
    let maxY = 0;
    let cx = 0;
    let cy = 0;
    let n = 0;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < samples.length; i++) {
      const b = bottom[i];
      if (!b.visible) continue;
      if (!started) { ctx.moveTo(b.x, b.y); started = true; }
      else ctx.lineTo(b.x, b.y);
      cx += b.x; cy += b.y; n++;
      minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    }
    for (let i = samples.length - 1; i >= 0; i--) {
      const t = top[i];
      if (t.visible) ctx.lineTo(t.x, t.y);
    }
    ctx.closePath();
    if (started && n > 2) {
      const grad = ctx.createLinearGradient(cx / n, maxY, cx / n, minY - H * 0.12);
      grad.addColorStop(0, cssColor(rib.color, rib.key === 'red' ? 0.34 : 0.42));
      grad.addColorStop(0.45, cssColor(rib.color, rib.key === 'red' ? 0.16 : 0.2));
      grad.addColorStop(1, cssColor(rib.color, 0));
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // 垂直射线（丝状结构，强度取自 CPU 场采样）
    for (let i = 0; i < samples.length; i += rib.rayEvery) {
      const mu = samples[i];
      const lam = anchorLam(rib.key, mu, th, inp.kp, inp.seed);
      const b = projectDirection(magPointDirection(lam, mu, rib.hBottom + 6, inp), W, H, inp);
      const t = projectDirection(magPointDirection(lam, mu, rib.hTop - 10, inp), W, H, inp);
      if (!b.visible || !t.visible) continue;
      const em = auroraAt(lam, mu, rib.hFringe, th, inp.kp, inp.seed, inp.mask);
      const intensity = clamp(rib.key === 'red' ? em[0] / 2.2 : em[1] / 2.6, 0.05, 1);
      const segs = 5;
      for (let s = 0; s < segs; s++) {
        const f0 = s / segs;
        const f1 = (s + 1) / segs;
        const x0 = b.x + (t.x - b.x) * f0;
        const y0 = b.y + (t.y - b.y) * f0;
        const x1 = b.x + (t.x - b.x) * f1;
        const y1 = b.y + (t.y - b.y) * f1;
        const segA = intensity * (0.55 + 0.45 * Math.sin(f0 * Math.PI)) * (1 - f0 * 0.55);
        ctx.strokeStyle = cssColor(rib.color, segA * 0.5);
        ctx.lineWidth = rib.widthPx * (0.6 + intensity * 0.9) * (1 - f0 * 0.4);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // 明亮下缘（带辉光）
    ctx.beginPath();
    let fStarted = false;
    for (let i = 0; i < samples.length; i++) {
      const p = fringe[i];
      if (!p.visible) continue;
      if (!fStarted) { ctx.moveTo(p.x, p.y); fStarted = true; }
      else ctx.lineTo(p.x, p.y);
    }
    if (fStarted) {
      ctx.shadowColor = cssColor(rib.color, 0.9);
      ctx.shadowBlur = 18;
      ctx.strokeStyle = cssColor(rib.color, rib.key === 'red' ? 0.55 : 0.8);
      ctx.lineWidth = rib.widthPx + 1.2;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
  }

  // 蓝紫底部光带
  if (inp.mask & LAYER.BLUE) {
    const muStep = 4;
    ctx.lineWidth = 2.4;
    for (let mu = -180; mu <= 180; mu += muStep) {
      const lam = sheetAnchors(mu, th, inp.kp, inp.seed).greenMain;
      const p0 = projectDirection(magPointDirection(lam, mu, 86, inp), W, H, inp);
      const p1 = projectDirection(magPointDirection(lam, mu, 100, inp), W, H, inp);
      if (!p0.visible || !p1.visible) continue;
      const em = auroraAt(lam, mu, 92, th, inp.kp, inp.seed, inp.mask);
      ctx.strokeStyle = `rgba(120,110,255,${clamp(em[2] * 0.5, 0.05, 0.5)})`;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }
  }
  ctx.restore();
}

function drawClouds2D(ctx: CanvasRenderingContext2D, W: number, H: number, inp: RenderInput): void {
  const rng = new Rng((inp.seed ^ 0xc10d) >>> 0);
  const count = 26;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const cx = rng.range(-0.1, 1.1) * W;
    const cy = rng.range(0.02, 0.7) * H;
    const rx = rng.range(0.14, 0.38) * W;
    const ry = rng.range(0.06, 0.18) * H;
    const a = inp.cloud * rng.range(0.5, 1.0) * 0.92;
    if (a < 0.03) continue;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    const moonLit = inp.moonIllum * Math.max(0, Math.sin(inp.moonEl));
    const cr = Math.round(10 + moonLit * 40);
    const cg = Math.round(16 + moonLit * 46);
    const cb = Math.round(32 + moonLit * 60);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`);
    g.addColorStop(0.7, `rgba(${cr},${cg},${cb},${a * 0.5})`);
    g.addColorStop(1, 'rgba(8,12,24,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawGround2D(ctx: CanvasRenderingContext2D, W: number, H: number, inp: RenderInput): void {
  const baseY = inp.projection === 'fisheye' ? H * 0.985 : horizonY(inp, W, H) + H * 0.01;
  const rng = new Rng((inp.seed ^ 0x9a0d) >>> 0);
  const ridge: number[] = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    ridge.push(baseY + rng.range(-H * 0.02, H * 0.02) - (i % 7 === 0 ? rng.range(0, H * 0.03) : 0));
  }
  ctx.save();
  // 雪地 / 地面
  const g = ctx.createLinearGradient(0, baseY - H * 0.05, 0, H);
  g.addColorStop(0, '#16202e');
  g.addColorStop(0.25, '#0c121c');
  g.addColorStop(1, '#05080d');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, ridge[0]);
  for (let i = 0; i <= steps; i++) ctx.lineTo((i / steps) * W, ridge[i]);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();

  // 树线尖峰
  ctx.fillStyle = '#04070c';
  for (let i = 0; i < 90; i++) {
    const x = (i / 90) * W + rng.range(-6, 6);
    const y = ridge[Math.min(steps, Math.floor((x / W) * steps))];
    const th = rng.range(H * 0.012, H * 0.05);
    const tw = rng.range(4, 12);
    ctx.beginPath();
    ctx.moveTo(x - tw, y + 2);
    ctx.lineTo(x, y - th);
    ctx.lineTo(x + tw, y + 2);
    ctx.closePath();
    ctx.fill();
  }
  // 雪地微光
  ctx.fillStyle = 'rgba(120,150,190,0.05)';
  ctx.fillRect(0, baseY + H * 0.05, W, H * 0.2);
  ctx.restore();
}

/** 后处理：曝光亮度 + 高感颗粒 + 暗角（在已完成的场景上） */
export function applyPost2D(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  inp: RenderInput,
  scene: HTMLCanvasElement,
): void {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  try {
    ctx.filter = `brightness(${clamp(inp.exposureGain, 0.05, 8).toFixed(3)})`;
  } catch {
    /* 旧浏览器忽略 filter */
  }
  ctx.drawImage(scene, 0, 0, W, H);
  ctx.filter = 'none';
  ctx.restore();

  if (inp.grain > 0.02) {
    const rng = new Rng(((inp.seed ^ Math.floor(simTimeHours(inp.t) * 1000)) >>> 0) || 1);
    const dots = Math.floor(900 * inp.grain);
    for (let i = 0; i < dots; i++) {
      const x = rng.range(0, W);
      const y = rng.range(0, H);
      const v = rng.next() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},${rng.range(0.02, 0.09) * inp.grain})`;
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  }

  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

/** 一站式绘制（照片生成用）：内部离屏渲染场景后做后处理 */
export function drawSky2DPhoto(ctx: CanvasRenderingContext2D, W: number, H: number, inp: RenderInput): void {
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const octx = off.getContext('2d');
  if (!octx) throw new Error('Canvas2D 不可用');
  renderSky2DScene(octx, W, H, inp);
  applyPost2D(ctx, W, H, inp, off);
}
