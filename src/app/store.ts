// 全局 UI 状态（观测点选择、预演时间）。跨页面共享。

import { SIM_NOW_MS } from '../core/time';

export interface AppState {
  selectedPointId: string;
  /** 天空预演的仿真时刻（epoch ms），默认场景现在 */
  skyTime: number;
  /** 预演是否在播放时间 */
  playing: boolean;
}

type Listener = (state: AppState) => void;

class Store {
  private state: AppState = {
    selectedPointId: 'p-mohe-beijicun',
    skyTime: SIM_NOW_MS,
    playing: false,
  };
  private listeners = new Set<Listener>();

  get(): Readonly<AppState> {
    return this.state;
  }

  set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export const store = new Store();
