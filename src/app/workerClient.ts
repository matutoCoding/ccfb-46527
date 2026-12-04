// Worker 客户端：Promise 化请求 / 响应，带超时。
// 若 Worker 构造失败（极特殊环境），DataService 会在主线程直接调用同一批纯函数降级。

import type { WorkerRequest, WorkerResponse, WorkerRequestInput } from '../core/protocol';
import type { GeoPoint, SeasonDataset } from '../core/types';

type Handler = (res: WorkerResponse) => void;

export class WeatherWorkerClient {
  private worker: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, Handler>();
  private failed = false;

  constructor() {
    try {
      this.worker = new Worker(new URL('../worker/weather.worker.ts', import.meta.url), {
        type: 'module',
        name: 'weather-data',
      });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const res = ev.data;
        const h = this.pending.get(res.id);
        if (h) {
          this.pending.delete(res.id);
          h(res);
        }
      };
      this.worker.onerror = (e) => {
        this.failed = true;
        const message = e.message || 'Worker 运行错误';
        for (const [, h] of this.pending) h({ id: -1, ok: false, error: message });
        this.pending.clear();
      };
    } catch {
      this.failed = true;
    }
  }

  get available(): boolean {
    return !this.failed && this.worker !== null;
  }

  private call<T extends WorkerResponse>(req: WorkerRequestInput, timeoutMs = 120000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.worker || this.failed) {
        reject(new Error('Worker 不可用'));
        return;
      }
      const id = this.seq++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Worker 请求超时'));
      }, timeoutMs);
      this.pending.set(id, (res) => {
        clearTimeout(timer);
        if (res.ok) resolve(res as T);
        else reject(new Error(res.error));
      });
      this.worker.postMessage({ ...req, id } as WorkerRequest);
    });
  }

  generateSeason() {
    return this.call<Extract<WorkerResponse, { kind: 'season' }>>({ type: 'generate-season' });
  }

  parseImport(fileName: string, text: string) {
    return this.call<Extract<WorkerResponse, { kind: 'import' }>>({ type: 'parse-import', fileName, text });
  }

  computeWindows(point: GeoPoint, dateKeys: string[], dataset: SeasonDataset) {
    return this.call<Extract<WorkerResponse, { kind: 'windows' }>>({
      type: 'compute-windows',
      point,
      dateKeys,
      dataset,
    });
  }

  computeCurve(point: GeoPoint, dateKey: string, dataset: SeasonDataset) {
    return this.call<Extract<WorkerResponse, { kind: 'curve' }>>({
      type: 'compute-curve',
      point,
      dateKey,
      dataset,
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

let singleton: WeatherWorkerClient | null = null;
export function getWorkerClient(): WeatherWorkerClient {
  if (!singleton) singleton = new WeatherWorkerClient();
  return singleton;
}
