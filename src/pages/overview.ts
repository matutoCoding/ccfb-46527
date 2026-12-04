// 总览页：场景当前时刻的空间天气要素 + 今夜最佳窗口 + 7 夜热力 + 方法论说明。

import { h } from '../ui/dom';
import { goPage } from '../ui/router';
import { toast } from '../ui/overlay';
import { scoreRing } from '../ui/charts';
import { chip } from '../ui/kit';
import { data } from '../app/dataService';
import { store } from '../app/store';
import { SIM_NOW_MS, dateKeyLocal, formatDateCN, formatHM, moonInfoAt } from '../core/time';
import { kpAt, windAt, localWeatherAt } from '../core/season';
import { ovalGeometryForPoint } from '../core/geo';
import { CAMERA_PRESETS } from '../core/camera';
import { defaultControlState, buildRenderInput } from '../app/skyInput';
import { renderSky2DScene } from '../render/canvas2d';
import { listDateKeys } from '../core/time';
import type { GeoPoint, NightWindow } from '../core/types';

/** 迷你动态天空（Canvas2D，轻量；时间加速流动展示帘幕舞动） */
function mountMiniSky(canvas: HTMLCanvasElement, point: GeoPoint): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const resize = (): void => {
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 360;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const cam = CAMERA_PRESETS['eye'];
  const state = defaultControlState(SIM_NOW_MS);
  state.projection = 'perspective';
  state.camEl = (10 * Math.PI) / 180;
  state.camFov = (66 * Math.PI) / 180;
  state.cloudMode = 'data';
  let raf = 0;
  let t0 = performance.now();
  const loop = (now: number): void => {
    raf = requestAnimationFrame(loop);
    const elapsed = (now - t0) / 1000;
    state.time = SIM_NOW_MS + elapsed * 20 * 60_000; // 1 秒真实 = 20 分钟仿真
    const input = buildRenderInput(point, data.dataset, cam, state);
    renderSky2DScene(ctx, canvas.width, canvas.height, input);
  };
  raf = requestAnimationFrame(loop);
  return () => { cancelAnimationFrame(raf); ro.disconnect(); };
}

export function mountOverview(_params: URLSearchParams, root: HTMLElement): () => void {
  let cleanupMini: (() => void) | null = null;
  let alive = true;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '🌌' }), '极光观测总览'),
      h('p', { class: 'page-desc' },
        '漠河带团追光的决策驾驶舱：Kp 只决定极光椭圆能压到多南，能不能看见还取决于磁纬几何、云量、月光、光污染与黑夜。所有预报由 Worker 基于确定性冬季数据计算，存于 IndexedDB。'),
    ),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn btn-primary btn-lg', onClick: () => goPage('/sky') }, '🌠 进入天空预演'),
      h('button', { class: 'btn btn-lg', onClick: () => goPage('/plan') }, '🗓️ 规划行程'),
    ),
  );
  root.appendChild(head);

  const pointSelect = h('select', { class: 'input', style: { maxWidth: '260px' } });
  for (const p of data.points) {
    pointSelect.appendChild(h('option', { value: p.id, text: `${p.name}（${p.region}）` }));
  }
  pointSelect.value = store.get().selectedPointId;

  // 静态要素卡
  const statGrid = h('div', { class: 'stat-grid mt-16' });
  root.appendChild(statGrid);

  const miniCanvas = h('canvas', { id: 'overview-mini-sky', style: { width: '100%', height: '100%', display: 'block' } });
  const miniWrap = h('div', {
    style: { position: 'relative', aspectRatio: '16/8', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--line)' },
  }, miniCanvas,
    h('div', { class: 'hud-pill', style: { position: 'absolute', left: 10, top: 10, zIndex: 2 } },
      h('span', { class: 'status-dot ok' }), '引擎实时缩略 · 时间加速'));

  const tonightCard = h('div', { class: 'card' });
  const heatCard = h('div', { class: 'card' });
  const lessonCard = h('div', { class: 'card' });
  const stormCard = h('div', { class: 'card' });

  const mainGrid = h('div', { class: 'grid grid-main-side mt-16' },
    h('div', { class: 'grid', style: { gap: '16px' } }, miniWrap, tonightCard, lessonCard),
    h('div', { class: 'grid', style: { gap: '16px' } }, heatCard, stormCard),
  );
  root.appendChild(mainGrid);

  function renderStats(point: GeoPoint): void {
    const t = SIM_NOW_MS;
    const kp = kpAt(data.dataset, t);
    const w = windAt(data.dataset, t);
    const wx = localWeatherAt(point, t);
    const moon = moonInfoAt(t, point.lat, point.lon);
    const geo = ovalGeometryForPoint(point.lat, point.lon, kp);
    statGrid.replaceChildren(
      stat('当前 Kp', kp.toFixed(1), kp >= 6 ? 'green' : kp >= 4 ? 'amber' : 'cyan', `磁纬 ${geo.magLat.toFixed(1)}° · ${geoSituationText(geo.situation)}`),
      stat('IMF Bz', `${w.bz.toFixed(1)}`, w.bz < -5 ? 'green' : w.bz < 0 ? 'amber' : 'red', w.bz < 0 ? '南向磁场 · 利于极光' : '北向磁场 · 活动受限'),
      stat('太阳风速度', `${Math.round(w.speed)}`, 'cyan', `密度 ${w.density.toFixed(1)} cm⁻³ · Bt ${w.bt.toFixed(1)} nT`),
      stat('漠河云量', `${Math.round(wx.cloud * 100)}`, wx.cloud < 0.35 ? 'green' : wx.cloud < 0.7 ? 'amber' : 'red', `气温 ${wx.tempC}℃ · 能见度 ${wx.visibilityKm}km`),
      stat('月相 / 照明', moon.phaseName, 'violet', `${(moon.illumination * 100).toFixed(0)}% · ${formatHM(t)} 北京`),
      stat('椭圆态势', geoSituationText(geo.situation), geo.situation === 'overhead' ? 'green' : 'amber', `建议方位 ${Math.round(geo.suggestedAzDeg)}° · 仰角 ${Math.round(geo.suggestedElDeg)}°`),
    );
  }

  function stat(label: string, value: string, tone: string, foot: string): HTMLElement {
    return h('div', { class: 'stat' },
      h('div', { class: 'stat-label', text: label }),
      h('div', { class: `stat-value ${tone}`, text: value }),
      h('div', { class: 'stat-foot', text: foot }),
    );
  }

  function geoSituationText(s: string): string {
    return { overhead: '压顶', 'north-sky': '北空', 'northern-horizon': '北地平线', 'too-far': '偏北太远', poleward: '极侧' }[s] ?? s;
  }

  async function renderTonight(point: GeoPoint): Promise<void> {
    tonightCard.replaceChildren(h('div', { class: 'section-title' },
      '🎯 今晚最佳窗口',
      h('span', { class: 'sub' }, point.name),
      h('span', { style: { marginLeft: 'auto' } }, pointSelect),
    ), h('div', { class: 'center muted', style: { padding: '30px' }, text: 'Worker 正在扫描整夜 20 分钟网格…' }));

    const key = dateKeyLocal(SIM_NOW_MS);
    const windows = await data.windowsFor(point, [key]);
    if (!alive) return;
    const w: NightWindow = windows[0];
    tonightCard.replaceChildren(
      h('div', { class: 'flex items-center gap-16', style: { flexWrap: 'wrap' } },
        scoreRing(w.score, 84),
        h('div', { class: 'grow', style: { minWidth: '220px' } },
          h('div', { class: 'night-window', style: { fontSize: '17px' },
            text: `${formatHM(w.bestStart)} – ${formatHM(w.bestEnd)}（峰值 ${formatHM(w.peakAt)}）` }),
          h('div', { class: 'muted small mt-8', text: `${formatDateCN(w.dateKey)} · 方位 ${w.azLabel}（${w.azDeg}°）· 仰角约 ${w.elDeg}°` }),
          h('div', { class: 'night-meta mt-8' },
            chip(`峰值 Kp ${w.peakKp}`),
            chip(`云量 ${w.avgCloud}%`, w.avgCloud < 40 ? 'green' : w.avgCloud < 70 ? 'amber' : 'red'),
            chip(`${w.moonIllum < 0.25 ? '月光弱' : `月照 ${(w.moonIllum * 100).toFixed(0)}%`}`, w.moonIllum < 0.25 ? 'green' : 'amber'),
            chip(`Bortle ${point.bortle}`),
          ),
        ),
      ),
      h('p', { class: 'card-tight mt-12', style: { background: 'rgba(4,9,20,.5)', borderRadius: '10px', border: '1px solid var(--line)', fontSize: '13.5px', color: 'var(--muted)' }, text: w.summary }),
      h('div', { class: 'flex gap-8 mt-12', style: { flexWrap: 'wrap' } },
        h('button', { class: 'btn btn-primary', onClick: () => goPage('/sky', { point: point.id, t: String(w.peakAt) }) }, '🌠 用此时刻打开预演'),
        h('button', { class: 'btn', onClick: () => goPage('/plan', { point: point.id }) }, '🗓️ 加入行程规划'),
        h('button', { class: 'btn btn-ghost', onClick: () => toast('提示：评分由 Worker 扫描整夜 37 个时刻得出，可在行程页查看完整夜卡', 'info') }, '评分怎么算？'),
      ),
    );
  }

  async function renderHeat(point: GeoPoint): Promise<void> {
    const keys = listDateKeys('2026-12-05', '2026-12-11');
    heatCard.replaceChildren(h('div', { class: 'section-title' }, '📅 未来 7 夜评分', h('span', { class: 'sub' }, '点击查看行程')));
    heatCard.appendChild(h('div', { class: 'center muted small', text: '计算中…' }));
    const wins = await data.windowsFor(point, keys);
    if (!alive) return;
    const strip = h('div', { class: 'heat-strip' });
    wins.forEach((w) => {
      const color = w.score >= 75 ? 'var(--green)' : w.score >= 55 ? 'var(--amber)' : w.score >= 40 ? '#fb923c' : 'var(--red)';
      strip.appendChild(h('div', {
        class: 'heat-cell',
        onClick: () => goPage('/plan', { point: point.id, date: w.dateKey }),
        title: w.summary,
      },
        h('div', { class: 'd', text: w.dateKey.slice(5).replace('-', '/') }),
        h('div', { class: 's', style: { color }, text: String(w.score) }),
        h('div', { class: 'w', text: `${formatHM(w.bestStart)}起` }),
      ));
    });
    heatCard.replaceChildren(h('div', { class: 'section-title' }, '📅 未来 7 夜评分', h('span', { class: 'sub' }, '点击查看行程')), strip);
  }

  function renderLesson(): void {
    const factors: Array<[string, number, string, string]> = [
      ['磁纬几何 / 椭圆位置', 24, 'var(--green)', 'Kp 决定椭圆南缘，漠河磁纬 47.7°，Kp≈7 绿帘才压顶'],
      ['云量（天气否决项）', 24, 'var(--cyan)', '云盖 80% 时 Kp 再高也全白搭（历史 H7/H8）'],
      ['活动强度 Kp + 太阳风', 18, 'var(--amber)', '只看这一项正是导游的误区'],
      ['IMF Bz 南向', 12, 'var(--violet)', '南向磁场让太阳风能量高效注入'],
      ['月光', 10, 'var(--blue)', '满月高挂会压暗弱极光'],
      ['光污染 Bortle', 8, '#ff9a90', '市区 B5 与郊外 B2 观感差一个量级'],
      ['黑夜程度', 4, 'var(--faint)', '太阳低于 -12° 才进入有效黑夜'],
    ];
    const body = h('div', {});
    for (const [name, w, color, desc] of factors) {
      body.appendChild(h('div', { class: 'mt-8' },
        h('div', { class: 'flex between small' }, h('b', { text: name }), h('span', { class: 'mono faint', text: `权重 ${w}%` })),
        h('div', { style: { height: '7px', borderRadius: '99px', background: 'rgba(126,170,255,.12)', overflow: 'hidden', marginTop: '4px' } },
          h('div', { style: { width: `${w * 3.6}%`, maxWidth: '100%', height: '100%', borderRadius: '99px', background: color } })),
        h('div', { class: 'small faint mt-8', text: desc }),
      ));
    }
    lessonCard.replaceChildren(
      h('div', { class: 'section-title' }, '🧭 为什么「只看 Kp」会扑空？'),
      body,
    );
  }

  function renderStorms(): void {
    const storms = [...data.dataset.storms].sort((a, b) => Math.abs(a.peak - SIM_NOW_MS) - Math.abs(b.peak - SIM_NOW_MS)).slice(0, 6);
    const list = h('div', {});
    for (const s of storms) {
      const past = s.peak < SIM_NOW_MS;
      list.appendChild(h('div', { class: 'list-row', style: { cursor: 'default', marginBottom: '8px' } },
        h('div', { class: 'stat-value', style: { fontSize: '18px', minWidth: '52px', color: s.peakKp >= 8 ? 'var(--red)' : 'var(--amber)' }, text: `Kp${s.peakKp.toFixed(1)}` }),
        h('div', { class: 'grow' },
          h('div', { class: 'title small' }, `${formatDateCN(dateKeyLocal(s.peak))} ${formatHM(s.peak)}`,
            h('span', { class: `chip ${past ? '' : 'green'}` }, past ? '已发生' : '预报段')),
          h('div', { class: 'meta', text: s.note }),
        ),
      ));
    }
    stormCard.replaceChildren(h('div', { class: 'section-title' }, '⚡ 冬季磁暴时间线'), list);
  }

  function refresh(pointId: string): void {
    const point = data.point(pointId);
    store.set({ selectedPointId: pointId });
    renderStats(point);
    void renderTonight(point);
    void renderHeat(point);
  }

  pointSelect.addEventListener('change', () => refresh(pointSelect.value));

  renderLesson();
  renderStorms();
  cleanupMini = mountMiniSky(miniCanvas, data.point(store.get().selectedPointId));
  refresh(store.get().selectedPointId);

  return () => {
    alive = false;
    cleanupMini?.();
  };
}
