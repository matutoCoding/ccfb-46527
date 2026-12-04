// 应用数据服务：串联 IndexedDB 持久层、Web Worker 数据处理与种子数据引导。
// 所有重计算优先走 Worker；Worker 不可用时在主线程调用同一批纯函数降级。

import { db, uid } from '../core/db';
import { getWorkerClient, type WeatherWorkerClient } from './workerClient';
import { generateSeasonDataset } from '../core/season';
import { parseImport } from '../core/importData';
import { computePlanRange, scoreCurve } from '../core/forecast';
import { generatePhotoDataUrl } from '../render/photoGen';
import {
  DEFAULT_POINTS,
  SEED_OBSERVATIONS,
  SEED_ITINERARY,
  buildSeedObservation,
} from '../core/seed';
import { moonInfoAt } from '../core/time';
import { hashString32 } from '../core/rng';
import { ALL_LAYERS } from '../core/types';
import type {
  GeoPoint,
  SeasonDataset,
  ObservationRecord,
  Itinerary,
  NightWindow,
  PhotoParams,
} from '../core/types';

const SYNTH_ID = 'season-2026-2027-synthetic';

export class DataService {
  points: GeoPoint[] = [];
  datasets: SeasonDataset[] = [];
  dataset!: SeasonDataset;
  observations: ObservationRecord[] = [];
  itineraries: Itinerary[] = [];
  worker: WeatherWorkerClient = getWorkerClient();
  activeSource: 'synthetic' | 'imported' = 'synthetic';
  ready = false;

  async init(progress?: (msg: string) => void): Promise<void> {
    // ---- 观测点 ----
    let points = await db.getPoints();
    if (points.length === 0) {
      for (const p of DEFAULT_POINTS) await db.putPoint(p);
      points = [...DEFAULT_POINTS];
    }
    this.points = points;

    // ---- 冬季空间天气数据集 ----
    this.datasets = await db.getWeatherDatasets();
    let synthetic = this.datasets.find((d) => d.id === SYNTH_ID);
    if (!synthetic) {
      progress?.('Worker 正在生成一个冬季（1208 个 Kp 栅格 + 3624 条太阳风）…');
      try {
        const res = await this.worker.generateSeason();
        synthetic = res.dataset;
      } catch {
        synthetic = generateSeasonDataset();
      }
      await db.putWeather(synthetic);
      this.datasets.push(synthetic);
    }

    const activeId = await db.getMeta<string>('activeWeatherId');
    const imported = this.datasets.filter((d) => d.source === 'imported');
    const active =
      (activeId ? this.datasets.find((d) => d.id === activeId) : undefined) ??
      imported[imported.length - 1] ??
      synthetic;
    this.dataset = active;
    this.activeSource = active.source;

    // ---- 历史观测 + 生成示意照片 ----
    this.observations = await db.getObservations();
    if (this.observations.length === 0) {
      progress?.('正在生成 8 条历史观测记录与引擎示意照片…');
      for (const spec of SEED_OBSERVATIONS) {
        const point = this.points.find((p) => p.id === spec.pointId) ?? this.points[0];
        const moon = moonInfoAt(spec.t, point.lat, point.lon);
        const params: PhotoParams = {
          seed: (hashString32(spec.id) ^ 0xa17a2026) >>> 0,
          t: spec.t,
          lat: point.lat,
          lon: point.lon,
          bortle: point.bortle,
          kp: spec.kp,
          cloud: spec.photoCloud,
          moonIllum: moon.illumination,
          mask: ALL_LAYERS,
        };
        const photo = generatePhotoDataUrl(params);
        const rec = buildSeedObservation(spec, point, moon.illumination, photo);
        await db.putObservation(rec);
        this.observations.push(rec);
      }
      this.observations.sort((a, b) => b.t - a.t);
      await db.putItinerary(SEED_ITINERARY);
      this.itineraries = [SEED_ITINERARY];
    } else {
      this.itineraries = await db.getItineraries();
    }

    this.ready = true;
  }

  point(id: string): GeoPoint {
    return this.points.find((p) => p.id === id) ?? this.points[0];
  }

  async savePoint(p: GeoPoint): Promise<void> {
    await db.putPoint(p);
    const i = this.points.findIndex((x) => x.id === p.id);
    if (i >= 0) this.points[i] = p;
    else this.points.push(p);
  }

  async removePoint(id: string): Promise<void> {
    await db.deletePoint(id);
    this.points = this.points.filter((p) => p.id !== id);
  }

  async importWeather(fileName: string, text: string): Promise<{ kpCount: number; windCount: number; warnings: string[] }> {
    let ds: SeasonDataset;
    let kpCount = 0;
    let windCount = 0;
    let warnings: string[] = [];
    try {
      const res = await this.worker.parseImport(fileName, text);
      ds = res.dataset;
      kpCount = res.kpCount;
      windCount = res.windCount;
      warnings = res.warnings;
    } catch (err) {
      if (err instanceof Error && err.message.includes('Worker')) {
        const r = parseImport(text, fileName);
        ds = r.dataset;
        kpCount = r.kpCount;
        windCount = r.windCount;
        warnings = r.warnings;
      } else {
        throw err;
      }
    }
    await db.putWeather(ds);
    await db.putMeta('activeWeatherId', ds.id);
    if (!this.datasets.includes(ds)) this.datasets.push(ds);
    this.dataset = ds;
    this.activeSource = 'imported';
    return { kpCount, windCount, warnings };
  }

  async useSynthetic(): Promise<void> {
    const syn = this.datasets.find((d) => d.id === SYNTH_ID) ?? generateSeasonDataset();
    if (!this.datasets.includes(syn)) {
      this.datasets.push(syn);
      await db.putWeather(syn);
    }
    await db.putMeta('activeWeatherId', syn.id);
    this.dataset = syn;
    this.activeSource = 'synthetic';
  }

  async saveObservation(o: ObservationRecord): Promise<void> {
    await db.putObservation(o);
    const i = this.observations.findIndex((x) => x.id === o.id);
    if (i >= 0) this.observations[i] = o;
    else this.observations.push(o);
    this.observations.sort((a, b) => b.t - a.t);
  }

  async removeObservation(id: string): Promise<void> {
    await db.deleteObservation(id);
    this.observations = this.observations.filter((o) => o.id !== id);
  }

  async saveItinerary(it: Itinerary): Promise<void> {
    await db.putItinerary(it);
    const i = this.itineraries.findIndex((x) => x.id === it.id);
    if (i >= 0) this.itineraries[i] = it;
    else this.itineraries.push(it);
    this.itineraries.sort((a, b) => b.createdAt - a.createdAt);
  }

  async removeItinerary(id: string): Promise<void> {
    await db.deleteItinerary(id);
    this.itineraries = this.itineraries.filter((x) => x.id !== id);
  }

  /** 夜间窗口（带 IndexedDB 缓存） */
  async windowsFor(point: GeoPoint, dateKeys: string[]): Promise<NightWindow[]> {
    const key = `${point.id}|${dateKeys[0]}|${dateKeys[dateKeys.length - 1]}`;
    const cached = await db.getForecastCache(key);
    if (cached && cached.windows.length === dateKeys.length) return cached.windows;
    let windows: NightWindow[];
    try {
      const res = await this.worker.computeWindows(point, dateKeys, this.dataset);
      windows = res.windows;
    } catch {
      windows = computePlanRange(point, dateKeys, this.dataset);
    }
    await db.putForecastCache(key, windows);
    return windows;
  }

  async curveFor(point: GeoPoint, dateKey: string): Promise<Array<{ t: number; score: number; kp: number; cloud: number }>> {
    try {
      const res = await this.worker.computeCurve(point, dateKey, this.dataset);
      return res.curve;
    } catch {
      return scoreCurve(point, dateKey, this.dataset).map((s) => ({
        t: s.t, score: s.score, kp: s.kp, cloud: s.cloud,
      }));
    }
  }

  newId(prefix: string): string {
    return uid(prefix);
  }
}

export const data = new DataService();
