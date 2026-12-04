// 跨页面复用的小型 UI 构件。

import { h } from './dom';
import type { ObservationRecord } from '../core/types';

export type ChipTone = '' | 'green' | 'red' | 'amber' | 'cyan' | 'violet';

export function chip(text: string, tone: ChipTone = ''): HTMLElement {
  return h('span', { class: `chip ${tone}`.trim() }, text);
}

/** Bortle 1..9 光污染点阵 */
export function bortleDots(bortle: number): HTMLElement {
  const wrap = h('span', { class: 'bortle-dots', attrs: { title: `Bortle ${bortle} 级（1 极暗 … 9 城市中心）` } });
  for (let i = 1; i <= 9; i++) {
    wrap.appendChild(h('i', { class: i <= bortle ? `on${bortle <= 3 ? ' dark' : ''}` : '' }));
  }
  return wrap;
}

export const RATING_META: Record<ObservationRecord['rating'], { label: string; tone: ChipTone; cls: string }> = {
  strong: { label: '强烈可见', tone: 'green', cls: 'strong' },
  clear: { label: '清晰可见', tone: 'cyan', cls: 'clear' },
  faint: { label: '微弱 / 仅长曝', tone: 'amber', cls: 'faint' },
  none: { label: '未看到', tone: 'red', cls: 'none' },
};

export function ratingChip(rating: ObservationRecord['rating']): HTMLElement {
  const m = RATING_META[rating];
  return chip(m.label, m.tone);
}

/** 带标签的表单字段容器 */
export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    control,
    hint ? h('span', { class: 'small faint', text: hint }) : null,
  );
}
