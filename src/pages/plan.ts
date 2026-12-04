// 行程规划页：选择观测点与日期区间，Worker 逐夜扫描 20 分钟网格给出最佳时段/方位/评分，
// 可保存为行程单（IndexedDB）并导出文本。

import { h } from '../ui/dom';
import { downloadText } from '../ui/dom';
import { toast, confirmDialog, openModal } from '../ui/overlay';
import { chip } from '../ui/kit';
import { scoreRing, renderLineChart } from '../ui/charts';
import { data } from '../app/dataService';
import { store } from '../app/store';
import { goPage } from '../ui/router';
import { listDateKeys, shiftDateKey, formatDateCN, formatHM } from '../core/time';
import type { GeoPoint, NightWindow, Itinerary } from '../core/types';

export function mountPlan(params: URLSearchParams, root: HTMLElement): () => void {
  const qPoint = params.get('point') ?? store.get().selectedPointId;
  const qDate = params.get('date');

  let pointId = data.points.some((p) => p.id === qPoint) ? qPoint : data.points[0].id;
  let startKey = qDate ?? '2026-12-05';
  let endKey = qDate ? shiftDateKey(qDate, 4) : '2026-12-11';
  let windows: NightWindow[] = [];
  let busy = false;
  let alive = true;

  const pointSelect = h('select', { class: 'input' });
  for (const p of data.points) pointSelect.appendChild(h('option', { value: p.id, text: `${p.name}（${p.region}）` }));
  pointSelect.value = pointId;

  const startI = h('input', { type: 'date', class: 'input', value: startKey });
  const endI = h('input', { type: 'date', class: 'input', value: endKey });

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '🗓️' }), '行程规划'),
      h('p', { class: 'page-desc' }, '按夜给出最佳出发时段、方位与综合评分：评分融合磁纬几何、Kp、Bz、云量、月光、光污染与黑夜程度（Worker 计算，结果缓存 IndexedDB）。建议把高分夜排在行程核心，低分夜作为机动。'),
    ),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn btn-primary', id: 'plan-run', onClick: () => void run() }, '🔍 生成夜间预报'),
      h('button', { class: 'btn', id: 'save-itinerary', onClick: () => openSaveItinerary() }, '💾 保存为行程单'),
    ),
  );
  root.appendChild(head);

  const controlCard = h('div', { class: 'card' },
    h('div', { class: 'input-row' },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '观测点'), pointSelect),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '开始日期（傍晚）'), startI),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '结束日期'), endI),
    ),
    h('div', { class: 'flex gap-8 items-center', style: { flexWrap: 'wrap' } },
      quickChip('未来 5 夜', '2026-12-05', '2026-12-09'),
      quickChip('未来 7 夜', '2026-12-05', '2026-12-11'),
      quickChip('含 12·18 强暴', '2026-12-17', '2026-12-20'),
      quickChip('含 1·21 最强', '2027-01-20', '2027-01-23'),
      h('span', { class: 'small faint', style: { marginLeft: 'auto' }, text: '单次最多 14 夜' }),
    ),
  );
  root.appendChild(controlCard);

  const heatHost = h('div', { class: 'mt-16' });
  const curveHost = h('div', { class: 'card mt-16', hidden: true });
  const listHost = h('div', { class: 'mt-16' });
  const itinHost = h('div', { class: 'card mt-20' });
  root.append(heatHost, curveHost, listHost, itinHost);

  function quickChip(label: string, s: string, e: string): HTMLElement {
    return h('button', {
      class: 'btn btn-sm',
      onClick: () => { startKey = s; endKey = e; startI.value = s; endI.value = e; void run(); },
    }, label);
  }

  pointSelect.addEventListener('change', () => { pointId = pointSelect.value; store.set({ selectedPointId: pointId }); void run(); });
  startI.addEventListener('change', () => { startKey = startI.value; });
  endI.addEventListener('change', () => { endKey = endI.value; });

  function renderLoading(): void {
    heatHost.replaceChildren(h('div', { class: 'card center muted', style: { padding: '26px' }, text: 'Worker 正在逐夜扫描（每夜 55 个时刻 × 七项评分）…' }));
    listHost.replaceChildren();
    curveHost.hidden = true;
  }

  async function run(): Promise<void> {
    if (busy) return;
    if (!startKey || !endKey || startKey > endKey) { toast('请选择有效的日期区间', 'error'); return; }
    let keys = listDateKeys(startKey, endKey);
    if (keys.length > 14) {
      keys = keys.slice(0, 14);
      endKey = keys[keys.length - 1];
      endI.value = endKey;
      toast('区间超过 14 夜，已截断为前 14 夜', 'info');
    }
    busy = true;
    renderLoading();
    const point = data.point(pointId);
    try {
      windows = await data.windowsFor(point, keys);
      if (!alive) return;
      renderHeat(point);
      renderCurve(point);
      renderNightCards(point);
    } catch (err) {
      heatHost.replaceChildren(h('div', { class: 'card error-card', text: '预报计算失败：' + (err instanceof Error ? err.message : String(err)) }));
    } finally {
      busy = false;
    }
  }

  function renderHeat(point: GeoPoint): void {
    const best = [...windows].sort((a, b) => b.score - a.score)[0];
    const strip = h('div', { class: 'heat-strip' });
    windows.forEach((w, idx) => {
      const color = w.score >= 75 ? 'var(--green)' : w.score >= 55 ? 'var(--amber)' : w.score >= 40 ? '#fb923c' : 'var(--red)';
      strip.appendChild(h('div', {
        class: 'heat-cell',
        onClick: () => { document.getElementById(`night-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
        title: w.summary,
      },
        h('div', { class: 'd', text: w.dateKey.slice(5).replace('-', '/') }),
        h('div', { class: 's', style: { color }, text: String(w.score) }),
        h('div', { class: 'w', text: `${formatHM(w.bestStart)}–${formatHM(w.bestEnd)}` }),
      ));
    });
    heatHost.replaceChildren(
      h('div', { class: 'card' },
        h('div', { class: 'section-title' }, '📊 夜评分总览',
          h('span', { class: 'sub' }, `${point.name} · ${formatDateCN(windows[0].dateKey)} 起 ${windows.length} 夜`)),
        strip,
        h('div', { class: 'flex items-center gap-8 mt-12', style: { flexWrap: 'wrap' } },
          chip(`最佳夜：${formatDateCN(best.dateKey)}（${best.score} 分）`, 'green'),
          chip(`最佳时段 ${formatHM(best.bestStart)}–${formatHM(best.bestEnd)}`),
          chip(`方位 ${best.azLabel} ${best.azDeg}°`),
          h('button', { class: 'btn btn-sm btn-primary', style: { marginLeft: 'auto' }, onClick: () => goPage('/sky', { point: point.id, t: String(best.peakAt) }) }, '🌠 打开最佳夜预演'),
        ),
      ),
    );
  }

  async function renderCurve(point: GeoPoint): Promise<void> {
    const best = [...windows].sort((a, b) => b.score - a.score)[0];
    curveHost.hidden = false;
    curveHost.replaceChildren(h('div', { class: 'center muted small', text: 'Worker 计算评分曲线中…' }));
    const curve = await data.curveFor(point, best.dateKey);
    if (!alive) return;
    renderLineChart(curveHost, `最佳夜评分曲线 · ${formatDateCN(best.dateKey)}（20 分钟网格）`, [
      { label: '综合评分', color: '#46f2a0', points: curve.map((c) => ({ t: c.t, v: c.score })), domain: [0, 100] },
      { label: '云量%', color: '#8fa6c8', points: curve.map((c) => ({ t: c.t, v: Math.round(c.cloud * 100) })), domain: [0, 100] },
    ]);
  }

  function renderNightCards(point: GeoPoint): void {
    listHost.replaceChildren();
    windows.forEach((w, idx) => {
      const card = h('div', { class: 'night-card', id: `night-${idx}` },
        h('div', { class: 'night-date' },
          h('div', { class: 'md', text: w.dateKey.slice(5).replace('-', '/') }),
          h('div', { class: 'wk', text: formatDateCN(w.dateKey).split(' ')[1] }),
        ),
        h('div', { class: 'night-main' },
          h('div', { class: 'night-title' },
            formatDateCN(w.dateKey),
            w.score >= 75 ? chip('推荐', 'green') : w.score >= 55 ? chip('可出行', 'amber') : chip('条件差', 'red'),
            chip(`Kp 峰 ${w.peakKp}`),
          ),
          h('div', { class: 'night-window', text: `⏰ ${formatHM(w.bestStart)} – ${formatHM(w.bestEnd)}（峰值 ${formatHM(w.peakAt)}）北京` }),
          h('p', { class: 'night-summary', text: w.summary }),
          h('div', { class: 'night-meta' },
            chip(`🧭 ${w.azLabel} ${w.azDeg}° / 仰角 ${w.elDeg}°`, 'cyan'),
            chip(`☁️ 云量 ${w.avgCloud}%`, w.avgCloud < 40 ? 'green' : w.avgCloud < 70 ? 'amber' : 'red'),
            chip(`🌙 ${w.moonIllum < 0.25 ? '月光弱' : `月照 ${(w.moonIllum * 100).toFixed(0)}%`}${w.moonUp ? '·月在天上' : '·月不落/已落'}`),
            chip(`💡 Bortle ${point.bortle}`),
          ),
        ),
        h('div', { class: 'night-right' },
          scoreRing(w.score, 72),
          h('div', { class: 'flex gap-8' },
            h('button', { class: 'btn btn-sm btn-primary', onClick: () => goPage('/sky', { point: point.id, t: String(w.peakAt) }) }, '预演'),
            h('button', { class: 'btn btn-sm', onClick: () => exportNight(w, point) }, '导出'),
          ),
        ),
      );
      listHost.appendChild(card);
    });
  }

  function exportNight(w: NightWindow, point: GeoPoint): void {
    const text = [
      `极光观测夜计划 — ${point.name}`,
      `日期：${formatDateCN(w.dateKey)}（夜晚）`,
      `最佳时段（北京）：${formatHM(w.bestStart)} – ${formatHM(w.bestEnd)}，峰值约 ${formatHM(w.peakAt)}`,
      `综合评分：${w.score}/100`,
      `最佳方位：${w.azLabel}（${w.azDeg}°），建议仰角约 ${w.elDeg}°`,
      `峰值 Kp：${w.peakKp}｜平均云量：${w.avgCloud}%｜月相照明：${(w.moonIllum * 100).toFixed(0)}%`,
      `评分分项：几何 ${w.components.geo} / Kp ${w.components.kp} / Bz ${w.components.bz} / 云 ${w.components.cloud} / 月 ${w.components.moon} / 光害 ${w.components.light} / 黑夜 ${w.components.darkness}`,
      `建议：${w.summary}`,
      '',
      '由 极光天穹 Aurora Sky Lab 生成（确定性测试数据 + 演示偶极磁模型）',
    ].join('\n');
    downloadText(`aurora-night-${w.dateKey}-${point.id}.txt`, text);
    toast('夜计划已导出为文本', 'success');
  }

  function openSaveItinerary(): void {
    if (windows.length === 0) { toast('请先生成夜间预报', 'error'); return; }
    const point = data.point(pointId);
    const nameI = h('input', { class: 'input', value: `${point.name}追光团 ${startKey.slice(5)} ~ ${endKey.slice(5)}` });
    const preview = h('div', { class: 'small muted', style: { lineHeight: 1.9 } });
    for (const w of windows) {
      preview.appendChild(h('div', { text: `· ${formatDateCN(w.dateKey)}：${formatHM(w.bestStart)}–${formatHM(w.bestEnd)}，评分 ${w.score}，${w.azLabel}` }));
    }
    const form = h('div', {},
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '行程单名称'), nameI),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, `包含 ${windows.length} 个夜晚`), preview),
    );
    openModal('保存行程单', form, [
      { label: '取消', variant: 'ghost' },
      {
        label: '保存到 IndexedDB',
        variant: 'primary',
        onClick: async (m) => {
          const it: Itinerary = {
            id: uidIt(),
            name: nameI.value.trim() || `${point.name}行程`,
            pointId: point.id,
            pointName: point.name,
            startDate: startKey,
            endDate: endKey,
            nights: windows.map((w) => w.dateKey),
            createdAt: Date.now(),
          };
          await data.saveItinerary(it);
          m.close();
          toast('行程单已保存', 'success');
          renderItineraries();
        },
      },
    ]);
  }

  function uidIt(): string {
    return `it-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  }

  function renderItineraries(): void {
    itinHost.replaceChildren(h('div', { class: 'section-title' }, `🧳 我的行程单（${data.itineraries.length}）`));
    if (data.itineraries.length === 0) {
      itinHost.appendChild(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '🗂️' }), h('div', { text: '还没有保存的行程单' })));
      return;
    }
    for (const it of data.itineraries) {
      const row = h('div', { class: 'list-row', style: { cursor: 'default' } },
        h('div', { style: { fontSize: '26px' }, text: '🧳' }),
        h('div', { class: 'grow' },
          h('div', { class: 'title' }, it.name, chip(`${it.nights.length} 晚`, 'cyan')),
          h('div', { class: 'meta', text: `${it.pointName} · ${it.startDate} ~ ${it.endDate}` }),
        ),
        h('button', {
          class: 'btn btn-sm',
          onClick: () => {
            const text = [
              `行程单：${it.name}`, `观测点：${it.pointName}`, `区间：${it.startDate} ~ ${it.endDate}（${it.nights.length} 晚）`, '',
              ...it.nights.map((k) => {
                const w = windows.find((x) => x.dateKey === k);
                return w ? `· ${k}：${formatHM(w.bestStart)}–${formatHM(w.bestEnd)} 评分${w.score} ${w.azLabel}` : `· ${k}`;
              }),
              '', '由 极光天穹 Aurora Sky Lab 导出',
            ].join('\n');
            downloadText(`${it.name}.txt`, text);
            toast('行程单已导出', 'success');
          },
        }, '导出'),
        h('button', {
          class: 'btn btn-sm btn-primary',
          onClick: () => { pointId = it.pointId; pointSelect.value = it.pointId; startKey = it.startDate; endKey = it.endDate; startI.value = it.startDate; endI.value = it.endDate; void run(); },
        }, '载入'),
        h('button', {
          class: 'icon-btn danger',
          attrs: { 'aria-label': '删除行程单' },
          onClick: async () => {
            const ok = await confirmDialog('删除行程单', `确定删除「${it.name}」吗？`);
            if (!ok) return;
            await data.removeItinerary(it.id);
            toast('行程单已删除', 'success');
            renderItineraries();
          },
        }, '🗑'),
      );
      itinHost.appendChild(row);
    }
  }

  renderItineraries();
  void run();

  return () => { alive = false; };
}
