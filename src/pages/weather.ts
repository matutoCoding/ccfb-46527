// 空间天气页：冬季 Kp / 太阳风 / IMF 趋势、数据导入（JSON/CSV，Worker 解析）、模板下载。

import { h } from '../ui/dom';
import { downloadText } from '../ui/dom';
import { toast } from '../ui/overlay';
import { chip } from '../ui/kit';
import { renderKpChart, renderLineChart } from '../ui/charts';
import { data } from '../app/dataService';
import { datasetStats } from '../core/season';
import { IMPORT_TEMPLATE_CSV, IMPORT_TEMPLATE_JSON } from '../core/importData';
import { SIM_NOW_MS, formatMDHM } from '../core/time';
import type { SeasonDataset } from '../core/types';

type RangeKey = 'all' | '30d' | 'dec';

const RANGES: Array<{ key: RangeKey; label: string; from: number; to: number }> = [
  { key: 'all', label: '全冬季', from: -Infinity, to: Infinity },
  { key: '30d', label: '近 30 天', from: SIM_NOW_MS - 30 * 86400000, to: SIM_NOW_MS + 86400000 },
  { key: 'dec', label: '12 月', from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 0, 1) },
];

function sliceDs(ds: SeasonDataset, from: number, to: number): SeasonDataset {
  return {
    ...ds,
    start: Math.max(ds.start, from),
    end: Math.min(ds.end, to),
    kp: ds.kp.filter((r) => r.t >= from && r.t <= to),
    wind: ds.wind.filter((r) => r.t >= from && r.t <= to),
    storms: ds.storms.filter((s) => s.peak >= from && s.peak <= to),
  };
}

export function mountWeather(_params: URLSearchParams, root: HTMLElement): () => void {
  let range: RangeKey = 'all';

  const fileInput = h('input', {
    type: 'file',
    accept: '.json,.csv,.txt,application/json,text/csv',
    style: { display: 'none' },
    onChange: async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        toast(`Worker 正在解析 ${file.name}…`, 'info', 1800);
        const res = await data.importWeather(file.name, text);
        toast(`导入成功：Kp ${res.kpCount} 点、风场 ${res.windCount} 条${res.warnings.length ? '；' + res.warnings[0] : ''}`, 'success', 5200);
        render();
      } catch (err) {
        toast(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error', 6000);
      } finally {
        fileInput.value = '';
      }
    },
  });

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '☀️' }), '空间天气'),
      h('p', { class: 'page-desc' },
        '一个冬季（2026-11-01 ~ 2027-03-31）的确定性测试数据：1208 个 3 小时 Kp 栅格、3624 条小时级太阳风/IMF 记录、9 个标定磁暴。可导入自己的 JSON/CSV（Worker 解析处理），趋势图与预报评分实时联动。'),
    ),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn btn-primary', onClick: () => fileInput.click() }, '📥 导入太阳风 / Kp'),
      h('button', {
        class: 'btn',
        onClick: () => downloadText('aurora-kp-wind-template.csv', IMPORT_TEMPLATE_CSV, 'text/csv'),
      }, 'CSV 模板'),
      h('button', {
        class: 'btn',
        onClick: () => downloadText('aurora-weather-template.json', IMPORT_TEMPLATE_JSON, 'application/json'),
      }, 'JSON 模板'),
      h('button', {
        class: 'btn btn-ghost',
        onClick: async () => {
          await data.useSynthetic();
          toast('已恢复内置确定性冬季数据', 'success');
          render();
        },
      }, '↺ 恢复内置数据'),
    ),
  );
  root.appendChild(head);
  root.appendChild(fileInput);

  const sourceBar = h('div', { class: 'card card-tight flex items-center gap-12', style: { flexWrap: 'wrap' } });
  root.appendChild(sourceBar);

  const statGrid = h('div', { class: 'stat-grid mt-16' });
  root.appendChild(statGrid);

  const rangeSeg = h('div', { class: 'seg mt-16' });
  for (const r of RANGES) {
    rangeSeg.appendChild(h('button', {
      class: r.key === range ? 'active' : '',
      onClick: () => { range = r.key; renderCharts(); rangeSeg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', RANGES[i].key === range)); },
    }, r.label));
  }
  root.appendChild(rangeSeg);

  const kpCard = h('div', { class: 'card mt-16', id: 'kp-chart-card' });
  const windCard = h('div', { class: 'card mt-16' });
  const bzCard = h('div', { class: 'card mt-16' });
  const bottomGrid = h('div', { class: 'grid grid-2 mt-16' },
    h('div', { class: 'card' }, h('div', { class: 'section-title' }, '⚡ 标定磁暴过程')),
    h('div', { class: 'card' }, h('div', { class: 'section-title' }, '📥 数据格式说明')),
  );
  root.append(kpCard, windCard, bzCard, bottomGrid);

  function renderSourceAndStats(): void {
    const ds = data.dataset;
    const st = datasetStats(ds);
    sourceBar.replaceChildren(
      h('span', { class: `chip ${ds.source === 'synthetic' ? 'green' : 'cyan'}` }, ds.source === 'synthetic' ? '● 内置确定性模拟冬季' : `● 已导入：${ds.season}`),
      h('span', { class: 'small muted' }, `数据处理线程：Web Worker · 持久化：IndexedDB（weather 存储）`),
      h('span', { style: { marginLeft: 'auto' } },
        chip(`Kp ${ds.kp.length} 点`), chip(`风场 ${ds.wind.length} 条`), chip(`磁暴 ${ds.storms.length} 个`)),
    );
    statGrid.replaceChildren(
      stat('Kp 峰值', st.kpMax.toFixed(1), st.kpMax >= 8 ? 'red' : st.kpMax >= 6 ? 'amber' : 'green', `全季平均 ${st.kpAvg.toFixed(2)}`),
      stat('Kp ≥ 5 栅格', String(st.kpGe5Slots), 'amber', `占比 ${((st.kpGe5Slots / Math.max(1, ds.kp.length)) * 100).toFixed(1)}%`),
      stat('太阳风平均速度', `${Math.round(st.windSpeedAvg)}`, 'cyan', 'km/s'),
      stat('Bz 最低值', `${st.bzMin.toFixed(1)}`, 'red', 'nT（强南向注入）'),
      stat('季节跨度', '151', 'violet', '天 · 2026-11-01 ~ 2027-03-31'),
      stat('场景现在', formatMDHM(SIM_NOW_MS), 'green', '2026-12-05 20:00 北京'),
    );
  }

  function stat(label: string, value: string, tone: string, foot: string): HTMLElement {
    return h('div', { class: 'stat' },
      h('div', { class: 'stat-label', text: label }),
      h('div', { class: `stat-value ${tone}`, text: value }),
      h('div', { class: 'stat-foot', text: foot }),
    );
  }

  function renderCharts(): void {
    const r = RANGES.find((x) => x.key === range)!;
    const view = sliceDs(data.dataset, r.from, r.to);
    renderKpChart(kpCard, view, SIM_NOW_MS, 'Kp 指数趋势（3 小时制，颜色=活动等级；虚线为场景现在，暗色柱为预报段）');

    windCard.replaceChildren(h('div', { class: 'section-title' }, '太阳风速度与质子数密度（小时）'));
    const speedPts = view.wind.map((w) => ({ t: w.t, v: w.speed }));
    const densityPts = view.wind.map((w) => ({ t: w.t, v: w.density }));
    renderLineChart(windCard, '太阳风速度 km/s（左轴） · 密度 cm⁻³（右轴）', [
      { label: '速度 km/s', color: '#56d6ff', points: speedPts, axis: 'left', domain: [280, 980] },
      { label: '密度 cm⁻³', color: '#9a8cff', points: densityPts, axis: 'right', domain: [0, 30] },
    ], { nowMs: SIM_NOW_MS });

    bzCard.replaceChildren(h('div', { class: 'section-title' }, '行星际磁场 Bz（nT，负值南向 = 利于极光）'));
    const bzPts = view.wind.map((w) => ({ t: w.t, v: w.bz }));
    renderLineChart(bzCard, 'IMF Bz（nT）', [
      { label: 'Bz', color: '#ff7a6b', points: bzPts, domain: [-22, 12] },
    ], { nowMs: SIM_NOW_MS });
  }

  function renderBottom(): void {
    const stormCard = bottomGrid.children[0] as HTMLElement;
    const fmt = (t: number): string => formatMDHM(t);
    const list = h('div', {});
    for (const s of data.dataset.storms) {
      list.appendChild(h('div', { class: 'list-row', style: { cursor: 'default', marginBottom: '8px' } },
        h('div', { class: 'stat-value', style: { fontSize: '17px', minWidth: '56px', color: s.peakKp >= 8 ? 'var(--red)' : 'var(--amber)' }, text: `Kp${s.peakKp.toFixed(1)}` }),
        h('div', { class: 'grow' },
          h('div', { class: 'title small', text: `${fmt(s.start)} → ${fmt(s.end)}` }),
          h('div', { class: 'meta', text: s.note }),
        ),
      ));
    }
    stormCard.appendChild(list);

    const helpCard = bottomGrid.children[1] as HTMLElement;
    helpCard.appendChild(h('div', { class: 'kv-grid mt-12' },
      h('dt', { text: 'CSV 列' }), h('dd', { text: 'time,kp,speed,density,bz,bt,temp' }),
      h('dt', { text: '时间格式' }), h('dd', { text: 'ISO 8601 或 YYYY-MM-DD HH:MM（按北京）' }),
      h('dt', { text: '字段别名' }), h('dd', { text: 'kp/Kp指数、speed/风速、bz、density/密度…' }),
      h('dt', { text: '处理位置' }), h('dd', { text: 'Web Worker（解析 + 校验 + 聚合）' }),
      h('dt', { text: '持久化' }), h('dd', { text: 'IndexedDB weather 存储，刷新不丢' }),
    ));
    helpCard.appendChild(h('p', { class: 'small faint mt-12', text: '导入数据会立即成为趋势图与预报评分的数据源；「恢复内置数据」可随时切回确定性冬季。所有测试数据由固定种子生成，可重复。' }));
  }

  function render(): void {
    renderSourceAndStats();
    renderCharts();
    // 底部卡片只重建一次内容
    const stormCard = bottomGrid.children[0] as HTMLElement;
    const helpCard = bottomGrid.children[1] as HTMLElement;
    stormCard.replaceChildren(h('div', { class: 'section-title' }, '⚡ 标定磁暴过程'));
    helpCard.replaceChildren(h('div', { class: 'section-title' }, '📥 数据格式说明'));
    renderBottom();
  }

  render();
  return () => {};
}
