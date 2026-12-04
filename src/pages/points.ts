// 观测点页：经纬度/海拔/光污染等级管理 + 东北区域地磁地图（叠加 Kp 椭圆）。

import { h, hs } from '../ui/dom';
import { openModal, confirmDialog, toast } from '../ui/overlay';
import { chip, bortleDots } from '../ui/kit';
import { data } from '../app/dataService';
import { store } from '../app/store';
import { goPage } from '../ui/router';
import { geoToMag, magToGeo, ovalAtKp } from '../core/geo';
import { kpAt } from '../core/season';
import { SIM_NOW_MS } from '../core/time';
import type { GeoPoint } from '../core/types';

// 地图视野（漠河—呼伦贝尔—极光椭圆带南缘；特罗姆瑟在列表中作为高纬对照）
const MAP = { lonMin: 115.5, lonMax: 127.5, latMin: 47, latMax: 66, W: 960, H: 720, M: 46 };

function project(lat: number, lon: number): { x: number; y: number } {
  const iw = MAP.W - MAP.M * 2;
  const ih = MAP.H - MAP.M * 2;
  return {
    x: MAP.M + ((lon - MAP.lonMin) / (MAP.lonMax - MAP.lonMin)) * iw,
    y: MAP.M + (1 - (lat - MAP.latMin) / (MAP.latMax - MAP.latMin)) * ih,
  };
}

function bortleColor(b: number): string {
  if (b <= 2) return '#46f2a0';
  if (b === 3) return '#56d6ff';
  if (b === 4) return '#a3e635';
  if (b === 5) return '#ffc24b';
  return '#ff5a4d';
}

function buildMap(selectedId: string, onSelect: (id: string) => void): SVGSVGElement {
  const svg = hs('svg', { class: 'map-svg', attrs: { viewBox: `0 0 ${MAP.W} ${MAP.H}`, role: 'img', 'aria-label': '观测点区域地图与极光椭圆' } });

  // 背景
  svg.appendChild(hs('rect', { attrs: { x: 0, y: 0, width: MAP.W, height: MAP.H, fill: '#071226' } }));

  // 经纬网
  for (let lon = Math.ceil(MAP.lonMin); lon <= MAP.lonMax; lon++) {
    const p = project(MAP.latMin, lon);
    svg.appendChild(hs('line', { attrs: { x1: p.x, y1: MAP.M, x2: p.x, y2: MAP.H - MAP.M, stroke: 'rgba(126,170,255,.10)' } }));
    svg.appendChild(hs('text', { attrs: { x: p.x + 3, y: MAP.H - 14, fill: '#5f759c', 'font-size': 12 }, text: `${lon}°E` }));
  }
  for (let lat = Math.ceil(MAP.latMin / 2) * 2; lat <= MAP.latMax; lat += 2) {
    const p = project(lat, MAP.lonMin);
    svg.appendChild(hs('line', { attrs: { x1: MAP.M, y1: p.y, x2: MAP.W - MAP.M, y2: p.y, stroke: 'rgba(126,170,255,.10)' } }));
    svg.appendChild(hs('text', { attrs: { x: 8, y: p.y + 4, fill: '#5f759c', 'font-size': 12 }, text: `${lat}°N` }));
  }

  // 黑龙江示意河道（漠河段）
  const riverPts: string[] = [];
  for (let lon = 120.6; lon <= 124.2; lon += 0.25) {
    const lat = 53.35 + 0.28 * Math.sin((lon - 121) * 1.7) + 0.12 * Math.sin(lon * 4.1);
    const p = project(lat, lon);
    riverPts.push(`${riverPts.length === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  svg.appendChild(hs('path', { attrs: { d: riverPts.join(' '), fill: 'none', stroke: 'rgba(86,214,255,.35)', 'stroke-width': 2.2, 'stroke-linecap': 'round' } }));
  svg.appendChild(hs('text', { attrs: { x: project(53.7, 122.8).x, y: project(53.7, 122.8).y, fill: 'rgba(86,214,255,.7)', 'font-size': 12 }, text: '黑龙江' }));

  // 当前 Kp 下的极光椭圆带（磁纬圈反算地理坐标后投影；只画落在地图视野内的连续段）
  const kpNow = kpAt(data.dataset, SIM_NOW_MS);
  const oval = ovalAtKp(kpNow);
  const margin = 2.0;
  const inView = (lat: number, lon: number): boolean =>
    lat >= MAP.latMin - margin && lat <= MAP.latMax + margin &&
    lon >= MAP.lonMin - margin && lon <= MAP.lonMax + margin;
  const bandPaths = (latLow: number, latHigh: number): string[] => {
    interface S { tx: number; ty: number; bx: number; by: number; ok: boolean }
    const samples: S[] = [];
    for (let mu = -180; mu <= 180; mu += 2) {
      const gTop = magToGeo(latHigh, mu);
      const gBot = magToGeo(latLow, mu);
      const pTop = project(gTop.lat, gTop.lon);
      const pBot = project(gBot.lat, gBot.lon);
      samples.push({ tx: pTop.x, ty: pTop.y, bx: pBot.x, by: pBot.y, ok: inView(gTop.lat, gTop.lon) && inView(gBot.lat, gBot.lon) });
    }
    const paths: string[] = [];
    let run: number[] = [];
    const flush = (): void => {
      if (run.length >= 2) {
        const top = run.map((i) => `${samples[i].tx.toFixed(1)},${samples[i].ty.toFixed(1)}`);
        const bot = [...run].reverse().map((i) => `${samples[i].bx.toFixed(1)},${samples[i].by.toFixed(1)}`);
        paths.push(`M${top.join(' L')} L${bot.join(' L')} Z`);
      }
      run = [];
    };
    samples.forEach((s, i) => { if (s.ok) run.push(i); else flush(); });
    flush();
    return paths;
  };
  for (const d of bandPaths(oval.greenEq, oval.greenPole)) {
    svg.appendChild(hs('path', { attrs: { d, fill: 'rgba(70,242,160,.14)', stroke: 'rgba(70,242,160,.6)', 'stroke-width': 1.5 } }));
  }
  for (const d of bandPaths(oval.redEq, oval.redCenter + 1.5)) {
    svg.appendChild(hs('path', { attrs: { d, fill: 'rgba(255,90,77,.09)', stroke: 'rgba(255,90,77,.45)', 'stroke-width': 1.1, 'stroke-dasharray': '6 5' } }));
  }
  // 标签放在漠河所在磁经扇区的椭圆带附近
  const moheMagLon = geoToMag(53.482, 122.347).lon;
  const bandLabelGeo = magToGeo(oval.greenCenter, moheMagLon);
  const labelPos = project(
    Math.min(MAP.latMax - 1.2, Math.max(MAP.latMin + 1, bandLabelGeo.lat + 1.0)),
    Math.min(MAP.lonMax - 6, Math.max(MAP.lonMin + 1, bandLabelGeo.lon - 3.5)),
  );
  svg.appendChild(hs('text', { attrs: { x: labelPos.x, y: labelPos.y, fill: '#7ef0c0', 'font-size': 13, 'font-weight': 700 }, text: `绿色椭圆带 Kp ${kpNow.toFixed(1)}` }));
  svg.appendChild(hs('text', { attrs: { x: labelPos.x, y: labelPos.y + 17, fill: '#ff9a90', 'font-size': 11.5 }, text: '红色高层弧（赤道侧）' }));

  // 观测点标记
  for (const p of data.points) {
    if (p.lat < MAP.latMin - 2 || p.lat > MAP.latMax + 2 || p.lon < MAP.lonMin - 2 || p.lon > MAP.lonMax + 2) continue;
    const pos = project(p.lat, p.lon);
    const selected = p.id === selectedId;
    const color = bortleColor(p.bortle);
    const g = hs('g', {
      class: 'map-point',
      attrs: { transform: `translate(${pos.x},${pos.y})` },
      onClick: () => onSelect(p.id),
      style: { cursor: 'pointer' },
    });
    if (selected) {
      g.appendChild(hs('circle', { attrs: { r: 15, fill: 'none', stroke: color, 'stroke-width': 1.6, opacity: 0.8 } }));
      g.appendChild(hs('circle', { attrs: { r: 20, fill: 'none', stroke: color, 'stroke-width': 1, opacity: 0.35 } }));
    }
    g.appendChild(hs('circle', { attrs: { r: selected ? 7.5 : 6, fill: color, stroke: '#04101c', 'stroke-width': 2 } }));
    g.appendChild(hs('text', {
      attrs: { x: 11, y: 4, fill: selected ? '#ffffff' : '#c6d6f2', 'font-size': 12.5, 'font-weight': selected ? 800 : 600 },
      text: p.name,
    }));
    svg.appendChild(g);
  }

  // 边框
  svg.appendChild(hs('rect', { attrs: { x: MAP.M, y: MAP.M, width: MAP.W - MAP.M * 2, height: MAP.H - MAP.M * 2, fill: 'none', stroke: 'rgba(126,170,255,.25)' } }));
  return svg;
}

function openPointEditor(existing: GeoPoint | null, onSaved: () => void): void {
  const p = existing ?? {
    id: data.newId('p'),
    name: '',
    lat: 53.48,
    lon: 122.35,
    altitudeM: 500,
    bortle: 3,
    region: '黑龙江 · 漠河',
    note: '',
    builtin: false,
    createdAt: Date.now(),
  };

  const nameI = h('input', { class: 'input', value: p.name, placeholder: '如：北极村三号营地' });
  const regionI = h('input', { class: 'input', value: p.region, placeholder: '如：黑龙江 · 漠河' });
  const latI = h('input', { class: 'input', type: 'number', step: '0.0001', value: String(p.lat) });
  const lonI = h('input', { class: 'input', type: 'number', step: '0.0001', value: String(p.lon) });
  const altI = h('input', { class: 'input', type: 'number', step: '1', value: String(p.altitudeM) });
  const bortleI = h('select', { class: 'input' });
  const bortleLabels = [
    '1 · 极致黑暗（最偏远荒野）', '2 · 极暗（优质观星地）', '3 · 乡村夜空',
    '4 · 乡村/郊区过渡', '5 · 郊区', '6 · 明亮郊区', '7 · 郊区/城市过渡',
    '8 · 城市天空', '9 · 城市中心',
  ];
  bortleLabels.forEach((label, i) => bortleI.appendChild(h('option', { value: String(i + 1), text: label, selected: p.bortle === i + 1 })));
  const noteI = h('textarea', { class: 'input', placeholder: '营地条件、交通、朝向、备注…' }, p.note ?? '');

  const form = h('div', {},
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '点位名称 *'), nameI),
    h('div', { class: 'form-grid-2' },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '纬度 *'), latI),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '经度 *'), lonI),
    ),
    h('div', { class: 'form-grid-2' },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '海拔（米）'), altI),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '光污染等级 Bortle'), bortleI),
    ),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '区域'), regionI),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '备注'), noteI),
    h('div', { class: 'small faint' }, '磁纬度与极光椭圆位置将按演示偶极模型自动计算（漠河约 47.7°，特罗姆瑟约 67.6°）。'),
  );

  openModal(existing ? `编辑观测点 · ${existing.name}` : '添加观测点', form, [
    { label: '取消', variant: 'ghost' },
    {
      label: existing ? '保存修改' : '添加点位',
      variant: 'primary',
      onClick: async (m) => {
        const name = nameI.value.trim();
        const lat = Number(latI.value);
        const lon = Number(lonI.value);
        if (!name) { toast('请填写点位名称', 'error'); return; }
        if (!Number.isFinite(lat) || lat < -90 || lat > 90) { toast('纬度需在 -90 ~ 90', 'error'); return; }
        if (!Number.isFinite(lon) || lon < -180 || lon > 180) { toast('经度需在 -180 ~ 180', 'error'); return; }
        const rec: GeoPoint = {
          ...p,
          name,
          region: regionI.value.trim() || '未分区',
          lat, lon,
          altitudeM: Math.round(Number(altI.value) || 0),
          bortle: Number(bortleI.value),
          note: noteI.value.trim(),
        };
        await data.savePoint(rec);
        store.set({ selectedPointId: rec.id });
        m.close();
        toast(`已保存观测点「${name}」`, 'success');
        onSaved();
      },
    },
  ]);
}

export function mountPoints(_params: URLSearchParams, root: HTMLElement): () => void {
  let selectedId = store.get().selectedPointId || data.points[0].id;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '📍' }), '观测点管理'),
      h('p', { class: 'page-desc' }, '录入观测点的经纬度、海拔与 Bortle 光污染等级。地图叠加当前 Kp 下的极光椭圆带（绿=主帘幕，红=高层弧），点击 marker 切换选中点，选择会同步到天空预演与行程规划。'),
    ),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn btn-primary', onClick: () => openPointEditor(null, render) }, '＋ 添加观测点'),
    ),
  );
  root.appendChild(head);

  const layout = h('div', { class: 'grid grid-main-side' });
  root.appendChild(layout);

  const mapCard = h('div', { class: 'card map-card' });
  const listCard = h('div', { class: 'card' });
  layout.append(mapCard, listCard);

  function renderMap(): void {
    mapCard.replaceChildren(
      buildMap(selectedId, (id) => { selectedId = id; store.set({ selectedPointId: id }); renderMap(); renderList(); }),
      h('div', { class: 'map-legend' },
        h('span', {}, h('i', { style: { background: '#46f2a0' } }), 'Bortle 1-2 极暗'),
        h('span', {}, h('i', { style: { background: '#56d6ff' } }), 'Bortle 3 乡村'),
        h('span', {}, h('i', { style: { background: '#ffc24b' } }), 'Bortle 5 郊区'),
        h('span', {}, h('i', { style: { background: '#ff5a4d' } }), 'Bortle 8+ 城市'),
        h('span', { style: { marginLeft: 'auto' }, class: 'faint' }, '椭圆为 Kp 驱动的演示偶极模型'),
      ),
    );
  }

  function renderList(): void {
    listCard.replaceChildren(h('div', { class: 'section-title' }, `观测点（${data.points.length}）`,
      h('span', { class: 'sub' }, '点击卡片选中')));
    for (const p of data.points) {
      const mag = geoToMag(p.lat, p.lon);
      const selected = p.id === selectedId;
      const row = h('div', {
        class: `list-row ${selected ? 'selected' : ''}`,
        onClick: () => { selectedId = p.id; store.set({ selectedPointId: p.id }); renderMap(); renderList(); },
      },
        h('div', {
          style: { width: '42px', height: '42px', borderRadius: '12px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px',
            background: `radial-gradient(circle at 50% 30%, ${bortleColor(p.bortle)}33, rgba(10,18,36,.8))`,
            border: `1px solid ${bortleColor(p.bortle)}55` },
          text: p.bortle <= 3 ? '🏕️' : '🏙️',
        }),
        h('div', { class: 'grow' },
          h('div', { class: 'title' }, p.name, p.builtin ? chip('内置', 'cyan') : chip('自定义', 'violet')),
          h('div', { class: 'meta mono' }, `${p.lat.toFixed(3)}°N, ${p.lon.toFixed(3)}°E · 海拔 ${p.altitudeM}m · 磁纬 ${mag.lat.toFixed(1)}°`),
          h('div', { class: 'flex items-center gap-8 mt-8', style: { flexWrap: 'wrap' } },
            bortleDots(p.bortle),
            h('span', { class: 'small faint', text: `Bortle ${p.bortle} · ${p.region}` }),
          ),
        ),
        h('div', { class: 'flex gap-8', style: { flexDirection: 'column' } },
          h('button', {
            class: 'btn btn-sm btn-primary',
            onClick: (e: Event) => { e.stopPropagation(); goPage('/sky', { point: p.id }); },
          }, '预演'),
          h('button', {
            class: 'btn btn-sm',
            onClick: (e: Event) => { e.stopPropagation(); openPointEditor(p, render); },
          }, '编辑'),
          h('button', {
            class: 'btn btn-sm btn-danger',
            onClick: async (e: Event) => {
              e.stopPropagation();
              const ok = await confirmDialog('删除观测点', `确定删除「${p.name}」吗？相关行程与历史记录不会被删除，但引用将回退到默认点。`);
              if (!ok) return;
              await data.removePoint(p.id);
              if (selectedId === p.id) selectedId = data.points[0]?.id ?? '';
              store.set({ selectedPointId: selectedId });
              toast('观测点已删除', 'success');
              render();
            },
          }, '删除'),
        ),
      );
      listCard.appendChild(row);
    }
  }

  function render(): void {
    renderMap();
    renderList();
  }
  render();
  return () => {};
}
