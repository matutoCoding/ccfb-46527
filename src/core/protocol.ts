// 主线程与天气 Worker 之间的消息协议。

import type { GeoPoint, SeasonDataset, NightWindow } from './types';

export type WorkerRequest =
  | { id: number; type: 'generate-season' }
  | { id: number; type: 'parse-import'; fileName: string; text: string }
  | {
      id: number;
      type: 'compute-windows';
      point: GeoPoint;
      dateKeys: string[];
      dataset: SeasonDataset;
    }
  | {
      id: number;
      type: 'compute-curve';
      point: GeoPoint;
      dateKey: string;
      dataset: SeasonDataset;
    };

export type WorkerResponse =
  | { id: number; ok: true; kind: 'season'; dataset: SeasonDataset }
  | { id: number; ok: true; kind: 'import'; dataset: SeasonDataset; kpCount: number; windCount: number; warnings: string[] }
  | { id: number; ok: true; kind: 'windows'; windows: NightWindow[] }
  | { id: number; ok: true; kind: 'curve'; curve: Array<{ t: number; score: number; kp: number; cloud: number }> }
  | { id: number; ok: false; error: string };

/** 去掉 id 字段的可辨识联合（分布式 Omit，供客户端构造请求） */
export type WorkerRequestInput = WorkerRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;
