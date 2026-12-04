// Canvas2D 兼容渲染器：接口与 WebGPURenderer 对齐，Sky 页面可无感切换。

import { renderSky2DScene, applyPost2D } from './canvas2d';
import { fnv1a } from './hash';
import type { RenderInput, RenderStats, BenchmarkResult } from './webgpuRenderer';

type StatsListener = (s: RenderStats) => void;
type ErrorListener = (message: string) => void;

export class Canvas2DRenderer {
  readonly kind = 'canvas2d' as const;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private off: HTMLCanvasElement | null = null;
  private octx: CanvasRenderingContext2D | null = null;
  private input: RenderInput | null = null;
  private raf = 0;
  private running = false;
  private lastFrameTs = 0;
  private statsAccMs = 0;
  private statsFrames = 0;
  private lastStatsAt = 0;
  private fpsEma = 60;
  private benchmark: { until: number; frames: number; frameMs: number[]; resolve: (r: BenchmarkResult) => void } | null = null;

  onStats: StatsListener | null = null;
  onError: ErrorListener | null = null;

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D 上下文不可用');
    this.ctx = ctx;
    this.off = document.createElement('canvas');
    this.octx = this.off.getContext('2d');
    if (!this.octx) throw new Error('离屏 Canvas2D 不可用');
    this.resize();
  }

  resize(): void {
    const canvas = this.canvas;
    if (!canvas || !this.off) return;
    const cssW = canvas.clientWidth || canvas.parentElement?.clientWidth || 640;
    const cssH = canvas.clientHeight || canvas.parentElement?.clientHeight || 640;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(160, Math.round(cssW * dpr));
    const h = Math.max(160, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      this.off.width = w;
      this.off.height = h;
    }
  }

  setInput(input: RenderInput): void {
    this.input = input;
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
  }

  private emitStats(): void {
    const fps = this.statsAccMs > 0 ? (this.statsFrames * 1000) / this.statsAccMs : this.fpsEma;
    this.onStats?.({
      fps: Math.round(fps * 10) / 10,
      frameMs: Math.round((this.statsAccMs / Math.max(1, this.statsFrames)) * 10) / 10,
      scale: 1,
      steps: 0,
      width: this.canvas?.width ?? 0,
      height: this.canvas?.height ?? 0,
      tier: 'Canvas2D 兼容',
    });
    this.statsAccMs = 0;
    this.statsFrames = 0;
  }

  private renderFrame(): void {
    const { ctx, octx, off, canvas, input } = this;
    if (!ctx || !octx || !off || !canvas || !input) return;
    const W = canvas.width;
    const H = canvas.height;
    renderSky2DScene(octx, W, H, input);
    applyPost2D(ctx, W, H, input, off);
  }

  runBenchmark(durationMs = 5000): Promise<BenchmarkResult> {
    return new Promise((resolve) => {
      this.benchmark = { until: performance.now() + durationMs, frames: 0, frameMs: [], resolve };
    });
  }

  private finishBenchmark(): void {
    const b = this.benchmark;
    if (!b) return;
    this.benchmark = null;
    const sorted = [...b.frameMs].sort((a, c) => a - c);
    const p1Ms = sorted[Math.floor(sorted.length * 0.01)] ?? sorted[0] ?? 16.7;
    b.resolve({
      durationMs: 5000,
      frames: b.frames,
      avgFps: Math.round((b.frames / 5) * 10) / 10,
      p1Fps: Math.round((1000 / p1Ms) * 10) / 10,
      minFrameMs: Math.round(Math.min(...b.frameMs) * 10) / 10,
      maxFrameMs: Math.round(Math.max(...b.frameMs) * 10) / 10,
      scale: 1,
      steps: 0,
    });
  }

  async captureHash(): Promise<{ hash: string; bytes: number }> {
    const url = this.canvas?.toDataURL('image/png') ?? '';
    return { hash: fnv1a(url), bytes: url.length };
  }

  async captureDataUrl(mime: string = 'image/png', quality?: number): Promise<string> {
    return this.canvas?.toDataURL(mime, quality) ?? '';
  }
}
