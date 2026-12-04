// IndexedDB 持久层：观测点 / 天气数据集 / 预报缓存 / 行程 / 历史观测 / 元信息。
// 所有读写均为 Promise；数据库不可用时（如隐私模式）调用方应能降级到内存。

import type {
  GeoPoint,
  SeasonDataset,
  NightWindow,
  Itinerary,
  ObservationRecord,
} from './types';

const DB_NAME = 'aurora-sky-lab';
const DB_VERSION = 1;

export const STORES = {
  POINTS: 'points',
  WEATHER: 'weather',
  FORECASTS: 'forecasts',
  ITINERARIES: 'itineraries',
  OBSERVATIONS: 'observations',
  META: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryFallback = false;
const memoryStore = new Map<string, unknown>();

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      memoryFallback = true;
      reject(new Error('IndexedDB 不可用，使用内存存储'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.POINTS)) db.createObjectStore(STORES.POINTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.WEATHER)) db.createObjectStore(STORES.WEATHER, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.FORECASTS)) db.createObjectStore(STORES.FORECASTS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORES.ITINERARIES)) db.createObjectStore(STORES.ITINERARIES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.OBSERVATIONS)) db.createObjectStore(STORES.OBSERVATIONS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.META)) db.createObjectStore(STORES.META, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      memoryFallback = true;
      reject(req.error ?? new Error('IndexedDB 打开失败'));
    };
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  ).catch((err) => {
    // 内存降级：仅保证简单键值 API 可用
    if (memoryFallback || (err as Error)?.message?.includes('IndexedDB')) {
      return memoryOp(store, mode, fn) as T;
    }
    throw err;
  });
}

function memoryOp<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): T {
  void fn;
  // 内存模式下由上层直接调用 memory* 系列；这里抛出以提示
  throw new Error(`memory fallback does not support raw tx for ${store}`);
}

export async function idbPut<T extends { id?: string; key?: string }>(store: string, value: T): Promise<void> {
  try {
    await tx(store, 'readwrite', (s) => s.put(value as unknown as object));
  } catch {
    memoryStore.set(`${store}:${(value as { id?: string; key?: string }).id ?? (value as { key?: string }).key}`, value);
  }
}

export async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  try {
    return await tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  } catch {
    return memoryStore.get(`${store}:${key}`) as T | undefined;
  }
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  try {
    return await tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  } catch {
    const prefix = `${store}:`;
    return [...memoryStore.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T);
  }
}

export async function idbDelete(store: string, key: string): Promise<void> {
  try {
    await tx(store, 'readwrite', (s) => s.delete(key));
  } catch {
    memoryStore.delete(`${store}:${key}`);
  }
}

// ---- 领域便捷封装 ----

export const db = {
  async getPoints(): Promise<GeoPoint[]> {
    const all = await idbGetAll<GeoPoint>(STORES.POINTS);
    return all.sort((a, b) => a.createdAt - b.createdAt);
  },
  putPoint(p: GeoPoint): Promise<void> {
    return idbPut(STORES.POINTS, p);
  },
  deletePoint(id: string): Promise<void> {
    return idbDelete(STORES.POINTS, id);
  },

  async getWeatherDatasets(): Promise<SeasonDataset[]> {
    return idbGetAll<SeasonDataset>(STORES.WEATHER);
  },
  putWeather(ds: SeasonDataset): Promise<void> {
    return idbPut(STORES.WEATHER, ds);
  },

  async getForecastCache(key: string): Promise<{ key: string; windows: NightWindow[]; computedAt: number } | undefined> {
    return idbGet(STORES.FORECASTS, key);
  },
  putForecastCache(key: string, windows: NightWindow[]): Promise<void> {
    return idbPut(STORES.FORECASTS, { key, windows, computedAt: Date.now() });
  },

  async getItineraries(): Promise<Itinerary[]> {
    const all = await idbGetAll<Itinerary>(STORES.ITINERARIES);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  putItinerary(it: Itinerary): Promise<void> {
    return idbPut(STORES.ITINERARIES, it);
  },
  deleteItinerary(id: string): Promise<void> {
    return idbDelete(STORES.ITINERARIES, id);
  },

  async getObservations(): Promise<ObservationRecord[]> {
    const all = await idbGetAll<ObservationRecord>(STORES.OBSERVATIONS);
    return all.sort((a, b) => b.t - a.t);
  },
  putObservation(o: ObservationRecord): Promise<void> {
    return idbPut(STORES.OBSERVATIONS, o);
  },
  deleteObservation(id: string): Promise<void> {
    return idbDelete(STORES.OBSERVATIONS, id);
  },

  async getMeta<T>(key: string): Promise<T | undefined> {
    const rec = await idbGet<{ key: string; value: T }>(STORES.META, key);
    return rec?.value;
  },
  putMeta(key: string, value: unknown): Promise<void> {
    return idbPut(STORES.META, { key, value });
  },
};

/** 生成简单唯一 id（不用于形态随机） */
export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
