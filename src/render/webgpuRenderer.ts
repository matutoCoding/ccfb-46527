// WebGPU 全天空极光渲染器。
// 单 pass 全屏三角形 + 自研 WGSL 体渲染着色器（见 wgsl.ts）。
// 自带：自适应渲染缩放 / 步进数（保 30fps 目标）、FPS 统计、性能采样、帧哈希（复现验证）。

import { SKY_WGSL } from './wgsl';
import { simTimeHours } from '../core/auroraField';
import type { SkyParams } from '../core/types';

export interface RenderInput extends SkyParams {
  /** 磁偏角（弧度） */
  declRad: number;
  magLat: number;
  magLon: number;
  moonAz: number;
  moonEl: number;
  sunAz: number;
  sunEl: number;
}

export interface RenderStats {
  fps: number;
  frameMs: number;
  scale: number;
  steps: number;
  width: number;
  height: number;
  tier: string;
}

export interface BenchmarkResult {
  durationMs: number;
  frames: number;
  avgFps: number;
  p1Fps: number;
  minFrameMs: number;
  maxFrameMs: number;
  scale: number;
  steps: number;
}

type StatsListener = (s: RenderStats) => void;
type ErrorListener = (message: string) => void;

const QUALITY_PRESETS: Record<Exclude<SkyParams['quality'], 'auto'>, { scale: number; steps: number }> = {
  low: { scale: 0.6, steps: 32 },
  medium: { scale: 0.82, steps: 48 },
  high: { scale: 1.0, steps: 64 },
};

function fnv1aString(s: string): string {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export class WebGPURenderer {
  readonly kind = 'webgpu' as const;
  private canvas: HTMLCanvasElement | null = null;
  private device: GPUDevice | null = null;
  private context: GPUCanvasContext | null = null;
  private pipeline: GPURenderPipeline | null = null;
  private uniformBuffer: GPUBuffer | null = null;
  private bindGroup: GPUBindGroup | null = null;
  private format: GPUTextureFormat = 'rgba8unorm';

  private readonly uniformBytes = new ArrayBuffer(128);
  private readonly f32 = new Float32Array(this.uniformBytes);
  private readonly u32 = new Uint32Array(this.uniformBytes);

  private input: RenderInput | null = null;
  private raf = 0;
  private running = false;
  private lastFrameTs = 0;

  // 自适应质量
  private scale = QUALITY_PRESETS.medium.scale;
  private steps = QUALITY_PRESETS.medium.steps;
  private qualityMode: SkyParams['quality'] = 'auto';
  private fpsEma = 60;
  private statsAccMs = 0;
  private statsFrames = 0;
  private lowTicks = 0;
  private highTicks = 0;
  private lastStatsAt = 0;

  onStats: StatsListener | null = null;
  onError: ErrorListener | null = null;

  // 基准测试采样
  private benchmark: {
    start: number;
    until: number;
    frames: number;
    frameMs: number[];
    resolve: (r: BenchmarkResult) => void;
  } | null = null;

  static async isSupported(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      return !!adapter;
    } catch {
      return false;
    }
  }

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('无法请求 WebGPU 适配器（可能未启用硬件加速）');
    const device = await adapter.requestDevice();
    this.device = device;
    this.format = navigator.gpu.getPreferredCanvasFormat();

    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('无法创建 WebGPU 画布上下文');
    this.context = context;
    context.configure({ device, format: this.format, alphaMode: 'opaque' });

    device.addEventListener('uncapturederror', (ev) => {
      const msg = (ev as GPUUncapturedErrorEvent).error?.message ?? 'WebGPU 未捕获错误';
      this.onError?.(msg);
    });

    // 着色器编译检查（提前暴露 WGSL 错误，而不是黑屏）
    const module = device.createShaderModule({ code: SKY_WGSL, label: 'aurora-sky' });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter((m) => m.type === 'error');
    if (errors.length > 0) {
      const text = errors.map((e) => `WGSL ${e.lineNum}:${e.linePos} ${e.message}`).join('\n');
      throw new Error(text);
    }

    const bgl = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
    this.pipeline = device.createRenderPipeline({
      label: 'aurora-raymarch',
      layout,
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });

    this.uniformBuffer = device.createBuffer({
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      label: 'sky-uniforms',
    });
    this.bindGroup = device.createBindGroup({
      layout: bgl,
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer, size: 128 } }],
    });

    this.resize();
  }

  /** 按 CSS 尺寸 × DPR × 渲染缩放设置后备缓冲 */
  resize(): void {
    const canvas = this.canvas;
    if (!canvas || !this.context || !this.device) return;
    const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 640;
    const cssH = canvas.clientHeight || canvas.parentElement?.clientHeight || 640;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.max(160, Math.round(cssW * dpr * this.scale));
    const h = Math.max(160, Math.round(cssH * dpr * this.scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
    }
  }

  setInput(input: RenderInput): void {
    this.input = input;
    if (input.quality !== this.qualityMode) {
      this.qualityMode = input.quality;
      if (input.quality !== 'auto') {
        this.scale = QUALITY_PRESETS[input.quality].scale;
        this.steps = QUALITY_PRESETS[input.quality].steps;
        this.resize();
      } else {
        this.scale = QUALITY_PRESETS.medium.scale;
        this.steps = QUALITY_PRESETS.medium.steps;
        this.resize();
      }
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameTs = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.max(0.1, now - this.lastFrameTs);
      this.lastFrameTs = now;
      this.fpsEma = this.fpsEma * 0.92 + (1000 / dt) * 0.08;
      this.statsAccMs += dt;
      this.statsFrames++;

      if (this.benchmark) {
        this.benchmark.frameMs.push(dt);
        this.benchmark.frames++;
        if (now >= this.benchmark.until) this.finishBenchmark();
      }

      this.renderFrame();

      if (now - this.lastStatsAt > 600) {
        this.lastStatsAt = now;
        this.emitStats();
        this.adaptQuality();
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  dispose(): void {
    this.stop();
    this.uniformBuffer?.destroy();
    this.device?.destroy();
    this.device = null;
  }

  private emitStats(): void {
    const fps = this.statsAccMs > 0 ? (this.statsFrames * 1000) / this.statsAccMs : this.fpsEma;
    this.onStats?.({
      fps: Math.round(fps * 10) / 10,
      frameMs: Math.round((this.statsAccMs / Math.max(1, this.statsFrames)) * 10) / 10,
      scale: Math.round(this.scale * 100) / 100,
      steps: this.steps,
      width: this.canvas?.width ?? 0,
      height: this.canvas?.height ?? 0,
      tier: this.qualityMode === 'auto' ? '自动' : { low: '低', medium: '中', high: '高' }[this.qualityMode],
    });
    this.statsAccMs = 0;
    this.statsFrames = 0;
  }

  /** 自动画质：持续低于 27fps 降缩放/步进；余量充足再回升（目标 ≥30fps） */
  private adaptQuality(): void {
    if (this.qualityMode !== 'auto') return;
    const fps = this.fpsEma;
    if (fps < 27) {
      this.lowTicks++;
      this.highTicks = 0;
      if (this.lowTicks >= 2) {
        this.lowTicks = 0;
        if (this.scale > 0.5) {
          this.scale = Math.max(0.5, Math.round((this.scale - 0.1) * 100) / 100);
          this.steps = this.stepsForScale(this.scale);
          this.resize();
        } else if (this.steps > 28) {
          this.steps = Math.max(28, this.steps - 8);
        }
      }
    } else if (fps > 56) {
      this.highTicks++;
      this.lowTicks = 0;
      if (this.highTicks >= 4 && this.scale < 1) {
        this.highTicks = 0;
        this.scale = Math.min(1, Math.round((this.scale + 0.05) * 100) / 100);
        this.steps = this.stepsForScale(this.scale);
        this.resize();
      }
    } else {
      this.lowTicks = 0;
      this.highTicks = 0;
    }
  }

  private stepsForScale(scale: number): number {
    if (scale >= 0.92) return 64;
    if (scale >= 0.75) return 52;
    if (scale >= 0.6) return 40;
    return 32;
  }

  private packUniforms(inp: RenderInput): void {
    const f = this.f32;
    const u = this.u32;
    const th = simTimeHours(inp.t);
    f[0] = this.canvas?.width ?? 1;
    f[1] = this.canvas?.height ?? 1;
    f[2] = f[0];
    f[3] = f[1];
    f[4] = th;
    u[5] = inp.seed >>> 0; // time_seed.y 的 f32 位模式 = u32 种子（着色器 bitcast）
    f[6] = inp.kp;
    f[7] = this.steps;
    f[8] = inp.declRad;
    f[9] = inp.magLat;
    f[10] = inp.magLon;
    f[11] = inp.projection === 'fisheye' ? 0 : 1;
    f[12] = inp.camAz;
    f[13] = inp.camEl;
    f[14] = Math.tan(inp.camFov / 2);
    f[15] = 0;
    f[16] = inp.cloud;
    f[17] = inp.moonIllum;
    f[18] = inp.moonAz;
    f[19] = inp.moonEl;
    f[20] = inp.sunAz;
    f[21] = inp.sunEl;
    f[22] = inp.bortle;
    f[23] = inp.mask;
    f[24] = inp.exposureGain;
    f[25] = inp.grain;
    f[26] = 0;
    f[27] = 0;
    f[28] = this.scale;
    f[29] = 0;
    f[30] = 0;
    f[31] = 0;
  }

  private renderFrame(): void {
    const device = this.device;
    const context = this.context;
    const pipeline = this.pipeline;
    const ub = this.uniformBuffer;
    const bg = this.bindGroup;
    if (!device || !context || !pipeline || !ub || !bg || !this.input) return;

    this.packUniforms(this.input);
    device.queue.writeBuffer(ub, 0, this.uniformBytes);

    const encoder = device.createCommandEncoder({ label: 'sky-frame' });
    const texture = context.getCurrentTexture();
    const pass = encoder.beginRenderPass({
      label: 'sky-pass',
      colorAttachments: [
        {
          view: texture.createView(),
          clearValue: { r: 0.003, g: 0.005, b: 0.011, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  /** 运行性能采样（毫秒），返回帧率分布 */
  runBenchmark(durationMs = 5000): Promise<BenchmarkResult> {
    return new Promise((resolve) => {
      const now = performance.now();
      this.benchmark = { start: now, until: now + durationMs, frames: 0, frameMs: [], resolve };
    });
  }

  private finishBenchmark(): void {
    const b = this.benchmark;
    if (!b) return;
    this.benchmark = null;
    const sorted = [...b.frameMs].sort((a, c) => a - c);
    const p1Ms = sorted[Math.floor(sorted.length * 0.01)] ?? sorted[0] ?? 16.7;
    const avgMs = b.frameMs.reduce((a, c) => a + c, 0) / Math.max(1, b.frameMs.length);
    b.resolve({
      durationMs: b.until - b.start,
      frames: b.frames,
      avgFps: Math.round((b.frames / ((b.until - b.start) / 1000)) * 10) / 10,
      p1Fps: Math.round((1000 / p1Ms) * 10) / 10,
      minFrameMs: Math.round(Math.min(...b.frameMs, 0) * 10) / 10,
      maxFrameMs: Math.round(Math.max(...b.frameMs, 0) * 10) / 10,
      scale: this.scale,
      steps: this.steps,
    });
  }

  /** 等待 GPU 完成后对当前画布内容取哈希（同参数应恒定） */
  async captureHash(): Promise<{ hash: string; bytes: number }> {
    if (this.device) {
      await this.device.queue.onSubmittedWorkDone();
    }
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const url = this.canvas?.toDataURL('image/png') ?? '';
    return { hash: fnv1aString(url), bytes: url.length };
  }

  /** 导出当前帧图片（拍照按钮） */
  async captureDataUrl(mime: string = 'image/png', quality?: number): Promise<string> {
    if (this.device) await this.device.queue.onSubmittedWorkDone();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return this.canvas?.toDataURL(mime, quality) ?? '';
  }
}
