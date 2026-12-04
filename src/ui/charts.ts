// 零依赖 SVG 图表：Kp 柱状趋势、太阳风多序列折线，带十字线与 tooltip。

import { h, hs } from './dom';
import { formatMDHM } from '../core/time';
import type { SeasonDataset } from '../core/types';
import { SIM_NOW_MS } from '../core/time';

const KP_COLORS = ['#3b82f6', '#38bdf8', '#34d399', '#a3e635', '#facc15', '#fb923c', '#ef4444'];

export function kpColor(kp: number): string {
  if (kp < 2) return KP_COLORS[0];
  if (kp < 3) return KP_COLORS[1];
  if (kp < 4) return KP_COLORS[2];
  if (kp < 5) return KP_COLORS[3];
  if (kp < 6) return KP_COLORS[4];
  if (kp < 7.5) return KP_COLORS[5];
  return KP_COLORS[6];
}

interface Tip {
  el: HTMLDivElement;
  move: (clientX: number, clientY: number, html: string) => void;
}

function makeTip(host: HTMLElement): Tip {
  const el = h('div', { class: 'chart-tip', style: { display: 'none' } });
  host.appendChild(el);
  return {
    el,
    move(clientX, clientY, html) {
      const r = host.getBoundingClientRect();
      el.innerHTML = html;
      el.style.display = 'block';
      const x = clientX - r.left;
      const y = clientY - r.top;
      el.style.left = `${Math.min(x + 14, r.width - 190)}px`;
      el.style.top = `${Math.max(8, y - 54)}px`;
    },
  };
}

/** Kp 全冬季柱状图 */
export function renderKpChart(host: HTMLElement, ds: SeasonDataset, nowMs: number = SIM_NOW_MS, title?: string): void {
  host.replaceChildren();
  const wrap = h('div', { class: 'chart-block host-relative' });
  if (title) wrap.appendChild(h('div', { class: 'chart-title', text: title }));
  const W = 1080;
  const H = 300;
  const M = { l: 44, r: 16, t: 18, b: 34 };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const t0 = ds.start;
  const t1 = ds.end;
  const xOf = (t: number): number => M.l + ((t - t0) / (t1 - t0)) * iw;
  const yOf = (kp: number): number => M.t + ih - (kp / 9) * ih;

  const svg = hs('svg', {
    class: 'chart-svg',
    attrs: { viewBox: `0 0 ${W} ${H}`, role: 'img' },
    style: { width: '100%', height: 'auto', display: 'block' },
  });

  // 网格 + Y 轴
  for (let k = 0; k <= 9; k += 3) {
    const y = yOf(k);
    svg.appendChild(hs('line', {
      attrs: { x1: M.l, x2: W - M.r, y1: y, y2: y, stroke: 'rgba(148,180,255,0.12)', 'stroke-width': 1 },
    }));
    svg.appendChild(hs('text', {
      attrs: { x: M.l - 8, y: y + 4, fill: '#8fa6c8', 'font-size': 12, 'text-anchor': 'end' },
      text: String(k),
    }));
  }
  // 月份刻度
  const monthStarts = [
    Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1),
    Date.UTC(2027, 1, 1), Date.UTC(2027, 2, 1), Date.UTC(2027, 3, 1),
  ];
  const monthLabels = ['11月', '12月', '1月', '2月', '3月', '4月'];
  monthStarts.forEach((t, i) => {
    const x = xOf(t);
    svg.appendChild(hs('line', {
      attrs: { x1: x, x2: x, y1: M.t, y2: M.t + ih, stroke: 'rgba(148,180,255,0.08)' },
    }));
    svg.appendChild(hs('text', {
      attrs: { x: x + 4, y: H - 12, fill: '#8fa6c8', 'font-size': 12 },
      text: monthLabels[i],
    }));
  });

  // Kp 柱（3h 栅格，柱宽按时间比例）
  const barW = Math.max(1.2, ((3 * 3600_000) / (t1 - t0)) * iw * 0.82);
  for (const r of ds.kp) {
    const x = xOf(r.t) - barW / 2;
    const y = yOf(r.kp);
    svg.appendChild(hs('rect', {
      attrs: {
        x: x.toFixed(2), y: y.toFixed(2), width: barW.toFixed(2),
        height: (M.t + ih - y).toFixed(2),
        fill: kpColor(r.kp), opacity: r.t <= nowMs ? 0.92 : 0.55,
        rx: 0.6,
      },
      dataset: { t: String(r.t), kp: String(r.kp) },
    }));
  }

  // 当前时刻线
  if (nowMs >= t0 && nowMs <= t1) {
    const x = xOf(nowMs);
    svg.appendChild(hs('line', {
      attrs: { x1: x, x2: x, y1: M.t - 6, y2: M.t + ih, stroke: '#7ef0c0', 'stroke-width': 1.6, 'stroke-dasharray': '5 4' },
    }));
    svg.appendChild(hs('text', {
      attrs: { x: x + 5, y: M.t + 8, fill: '#7ef0c0', 'font-size': 12, 'font-weight': 700 },
      text: '场景现在',
    }));
  }

  // 磁暴标注（相邻事件错行，避免扎堆）
  const stormYs = [M.t + 12, M.t + 26, M.t + 40];
  ds.storms.forEach((s, i) => {
    const x = xOf(s.peak);
    svg.appendChild(hs('text', {
      attrs: { x, y: stormYs[i % stormYs.length], fill: '#ffb454', 'font-size': 10.5, 'text-anchor': 'middle' },
      text: `⚡${s.peakKp.toFixed(1)}`,
    }));
  });

  wrap.appendChild(svg);
  host.appendChild(wrap);

  // 悬浮交互
  const tip = makeTip(wrap);
  const hover = h('div', { class: 'chart-hover-line', style: { display: 'none' } });
  wrap.appendChild(hover);
  svg.addEventListener('mousemove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    const t = t0 + ((px - M.l) / iw) * (t1 - t0);
    let best = ds.kp[0];
    let bd = Infinity;
    for (const r of ds.kp) {
      const d = Math.abs(r.t - t);
      if (d < bd) { bd = d; best = r; }
    }
    const hx = (xOf(best.t) / W) * rect.width;
    hover.style.display = 'block';
    hover.style.left = `${rect.left - wrapRect.left + hx}px`;
    hover.style.top = `${rect.top - wrapRect.top + (M.t / H) * rect.height}px`;
    hover.style.height = `${(ih / H) * rect.height}px`;
    tip.move(ev.clientX, ev.clientY,
      `<b>${formatMDHM(best.t)}</b><br/>Kp <b style="color:${kpColor(best.kp)}">${best.kp.toFixed(1)}</b>${best.t <= nowMs ? '（实测段）' : '（预报段）'}`);
  });
  svg.addEventListener('mouseleave', () => {
    tip.el.style.display = 'none';
    hover.style.display = 'none';
  });
}

export interface LineSeries {
  label: string;
  color: string;
  points: Array<{ t: number; v: number }>;
  /** 该序列使用的 Y 域 [min,max]；缺省自动 */
  domain?: [number, number];
  axis?: 'left' | 'right';
}

/** 通用多序列时间折线图（支持左右双 Y 域） */
export function renderLineChart(host: HTMLElement, title: string, series: LineSeries[], opts: { height?: number; nowMs?: number } = {}): void {
  host.replaceChildren();
  const W = 1080;
  const H = opts.height ?? 240;
  const M = { l: 48, r: 48, t: 26, b: 30 };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const allT = series.flatMap((s) => s.points.map((p) => p.t));
  const t0 = Math.min(...allT);
  const t1 = Math.max(...allT);
  const xOf = (t: number): number => M.l + ((t - t0) / (t1 - t0 || 1)) * iw;

  const domains = new Map<string, [number, number]>();
  for (const s of series) {
    if (s.domain) domains.set(s.label, s.domain);
    else {
      const vs = s.points.map((p) => p.v);
      let lo = Math.min(...vs);
      let hi = Math.max(...vs);
      if (lo === hi) { lo -= 1; hi += 1; }
      const pad = (hi - lo) * 0.12;
      domains.set(s.label, [lo - pad, hi + pad]);
    }
  }
  const yOf = (v: number, s: LineSeries): number => {
    const [lo, hi] = domains.get(s.label)!;
    return M.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
  };

  const wrap = h('div', { class: 'chart-block host-relative' });
  wrap.appendChild(h('div', { class: 'chart-title', text: title }));
  const legend = h('div', { class: 'chart-legend' });
  for (const s of series) {
    legend.appendChild(h('span', { class: 'legend-item' },
      h('i', { style: { background: s.color } }), s.label));
  }
  wrap.appendChild(legend);

  const svg = hs('svg', {
    class: 'chart-svg',
    attrs: { viewBox: `0 0 ${W} ${H}`, role: 'img' },
    style: { width: '100%', height: 'auto', display: 'block' },
  });

  // 网格（用第一个左轴序列域）
  const leftSeries = series.find((s) => s.axis !== 'right') ?? series[0];
  const [lLo, lHi] = domains.get(leftSeries.label)!;
  for (let i = 0; i <= 4; i++) {
    const v = lLo + ((lHi - lLo) * i) / 4;
    const y = yOf(v, leftSeries);
    svg.appendChild(hs('line', { attrs: { x1: M.l, x2: W - M.r, y1: y, y2: y, stroke: 'rgba(148,180,255,0.1)' } }));
    svg.appendChild(hs('text', { attrs: { x: M.l - 7, y: y + 4, fill: '#7f95b8', 'font-size': 11, 'text-anchor': 'end' }, text: v.toFixed(0) }));
  }
  const rightSeries = series.find((s) => s.axis === 'right');
  if (rightSeries) {
    const [rLo, rHi] = domains.get(rightSeries.label)!;
    for (let i = 0; i <= 4; i++) {
      const v = rLo + ((rHi - rLo) * i) / 4;
      const y = yOf(v, rightSeries);
      svg.appendChild(hs('text', { attrs: { x: W - M.r + 7, y: y + 4, fill: rightSeries.color, 'font-size': 11 }, text: v.toFixed(0) }));
    }
  }
  // 月份刻度（按数据跨度自适应）
  const spanDays = (t1 - t0) / 86400000;
  const tickDays = spanDays > 120 ? 30 : spanDays > 30 ? 7 : 1;
  for (let t = Math.ceil(t0 / 86400000) * 86400000; t <= t1; t += tickDays * 86400000) {
    const d = new Date(t + 8 * 3600_000);
    const x = xOf(t);
    svg.appendChild(hs('text', {
      attrs: { x, y: H - 8, fill: '#7f95b8', 'font-size': 11, 'text-anchor': 'middle' },
      text: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
    }));
  }

  // 折线 + 面积
  for (const s of series) {
    const pts = s.points;
    if (pts.length === 0) continue;
    const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.t).toFixed(1)},${yOf(p.v, s).toFixed(1)}`).join(' ');
    if (s === leftSeries) {
      const area = `${path} L${xOf(pts[pts.length - 1].t)},${M.t + ih} L${xOf(pts[0].t)},${M.t + ih} Z`;
      svg.appendChild(hs('path', { attrs: { d: area, fill: s.color, opacity: 0.08 } }));
    }
    svg.appendChild(hs('path', {
      attrs: { d: path, fill: 'none', stroke: s.color, 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' },
    }));
  }

  if (opts.nowMs && opts.nowMs >= t0 && opts.nowMs <= t1) {
    const x = xOf(opts.nowMs);
    svg.appendChild(hs('line', { attrs: { x1: x, x2: x, y1: M.t, y2: M.t + ih, stroke: '#7ef0c0', 'stroke-width': 1.4, 'stroke-dasharray': '5 4' } }));
  }

  wrap.appendChild(svg);
  host.appendChild(wrap);

  const tip = makeTip(wrap);
  svg.addEventListener('mousemove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    const t = t0 + ((px - M.l) / iw) * (t1 - t0);
    const rows = series.map((s) => {
      let best = s.points[0];
      let bd = Infinity;
      for (const p of s.points) {
        const d = Math.abs(p.t - t);
        if (d < bd) { bd = d; best = p; }
      }
      return `<div style="color:${s.color}">● ${s.label}: <b>${best.v.toFixed(1)}</b></div>`;
    }).join('');
    tip.move(ev.clientX, ev.clientY, `<b>${formatMDHM(t)}</b>${rows}`);
  });
  svg.addEventListener('mouseleave', () => { tip.el.style.display = 'none'; });
}

/** 评分小条形（规划页夜卡片内可复用） */
export function scoreRing(score: number, size = 64): SVGSVGElement {
  const svg = hs('svg', {
    attrs: { width: size, height: size, viewBox: '0 0 64 64', class: 'score-ring' },
  });
  const r = 26;
  const c = 2 * Math.PI * r;
  const color = score >= 75 ? '#46f2a0' : score >= 55 ? '#facc15' : score >= 40 ? '#fb923c' : '#ef4444';
  svg.appendChild(hs('circle', { attrs: { cx: 32, cy: 32, r, fill: 'none', stroke: 'rgba(148,180,255,0.15)', 'stroke-width': 6 } }));
  svg.appendChild(hs('circle', {
    attrs: {
      cx: 32, cy: 32, r, fill: 'none', stroke: color, 'stroke-width': 6,
      'stroke-linecap': 'round',
      'stroke-dasharray': `${(c * score) / 100} ${c}`,
      transform: 'rotate(-90 32 32)',
    },
  }));
  svg.appendChild(hs('text', {
    attrs: { x: 32, y: 37, fill: '#e8f1ff', 'font-size': 18, 'font-weight': 800, 'text-anchor': 'middle' },
    text: String(score),
  }));
  return svg;
}
