// 历史记录页：观测日志 + 照片对比（滑杆 wipe）+ 新增记录（上传照片压缩入 IndexedDB）。
// 种子照片由天空引擎按 photoParams 生成，可与预演页同一确定性场互相印证。

import { h } from '../ui/dom';
import { toast, openModal, confirmDialog } from '../ui/overlay';
import { chip, ratingChip, RATING_META } from '../ui/kit';
import { data } from '../app/dataService';
import { store } from '../app/store';
import { goPage } from '../ui/router';
import { kpAt } from '../core/season';
import { formatMDHM, formatDateCN, dateKeyLocal } from '../core/time';
import { fieldFingerprint, fingerprintShort } from '../core/auroraField';
import { ovalGeometryForPoint } from '../core/geo';
import type { ObservationRecord } from '../core/types';

/** 图片文件 -> 压缩 JPEG dataURL（最长边 maxDim） */
function fileToJpeg(file: File, maxDim = 1280, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) { URL.revokeObjectURL(url); reject(new Error('Canvas 不可用')); return; }
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
    img.src = url;
  });
}

function compareView(a: ObservationRecord, b: ObservationRecord): HTMLElement {
  const wrap = h('div', { class: 'compare-wrap' });
  const imgA = h('img', { src: a.photo ?? '', alt: a.title });
  const imgB = h('img', { class: 'img-b', src: b.photo ?? '', alt: b.title });
  const labA = h('div', { class: 'compare-label la', text: `A · ${a.title}` });
  const labB = h('div', { class: 'compare-label lb', text: `B · ${b.title}` });
  const handle = h('div', { class: 'compare-handle', attrs: { role: 'slider', 'aria-label': '对比滑块' } });
  wrap.append(imgA, imgB, labA, labB, handle);

  const setPos = (p: number): void => {
    const pos = Math.max(0, Math.min(100, p));
    imgB.style.clipPath = `inset(0 0 0 ${pos}%)`;
    handle.style.left = `${pos}%`;
  };
  setPos(50);
  const move = (clientX: number): void => {
    const r = wrap.getBoundingClientRect();
    setPos(((clientX - r.left) / r.width) * 100);
  };
  wrap.addEventListener('pointerdown', (e) => {
    wrap.setPointerCapture(e.pointerId);
    move(e.clientX);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (e.buttons === 1) move(e.clientX);
  });
  return wrap;
}

export function mountHistory(_params: URLSearchParams, root: HTMLElement): () => void {
  let filterPoint = 'all';
  let filterRating = 'all';
  let query = '';
  let compareA = 'obs-h8';
  let compareB = 'obs-h4';

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '📷' }), '历史观测与照片对比'),
      h('p', { class: 'page-desc' }, '记录每次带团观测的时间、点位、Kp 与结果。内置 8 条跨冬季记录（含「Kp 7.7 却被云系扑空」的教训），示意照片由天空引擎按可复现参数生成；你也可以上传真实照片或从预演页一键存快照。'),
    ),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn btn-primary', onClick: () => openAddForm(renderAll) }, '＋ 新增观测记录'),
    ),
  );
  root.appendChild(head);

  // 统计条
  const statBar = h('div', { class: 'stat-grid' });
  root.appendChild(statBar);

  // 筛选
  const pointFilter = h('select', { class: 'input', style: { maxWidth: '240px' } });
  pointFilter.appendChild(h('option', { value: 'all', text: '全部观测点' }));
  for (const p of data.points) pointFilter.appendChild(h('option', { value: p.id, text: p.name }));
  const ratingFilter = h('select', { class: 'input', style: { maxWidth: '170px' } },
    h('option', { value: 'all', text: '全部结果' }),
    h('option', { value: 'strong', text: '强烈可见' }),
    h('option', { value: 'clear', text: '清晰可见' }),
    h('option', { value: 'faint', text: '微弱' }),
    h('option', { value: 'none', text: '未看到' }),
  );
  const searchI = h('input', { class: 'input', placeholder: '搜索标题 / 备注…', style: { maxWidth: '240px' } });
  pointFilter.addEventListener('change', () => { filterPoint = pointFilter.value; renderGrid(); });
  ratingFilter.addEventListener('change', () => { filterRating = ratingFilter.value; renderGrid(); });
  searchI.addEventListener('input', () => { query = searchI.value.trim(); renderGrid(); });
  root.appendChild(h('div', { class: 'card card-tight flex gap-8 mt-16', style: { flexWrap: 'wrap' } }, pointFilter, ratingFilter, searchI));

  // 对比区
  const compareCard = h('div', { class: 'card mt-16' });
  root.appendChild(compareCard);

  // 记录网格
  const gridHost = h('div', { class: 'obs-grid mt-16' });
  root.appendChild(gridHost);

  function renderStats(): void {
    const obs = data.observations;
    const strong = obs.filter((o) => o.rating === 'strong').length;
    const missed = obs.filter((o) => o.rating === 'none').length;
    const photos = obs.filter((o) => !!o.photo).length;
    statBar.replaceChildren(
      statCell('观测记录', String(obs.length), 'cyan', '含种子与用户记录'),
      statCell('强烈可见', String(strong), 'green', 'rating = strong'),
      statCell('扑空记录', String(missed), 'red', '云/天气教训案例'),
      statCell('照片', String(photos), 'violet', '引擎生成 + 上传'),
    );
  }
  function statCell(label: string, value: string, tone: string, foot: string): HTMLElement {
    return h('div', { class: 'stat' },
      h('div', { class: 'stat-label', text: label }),
      h('div', { class: `stat-value ${tone}`, text: value }),
      h('div', { class: 'stat-foot', text: foot }),
    );
  }

  function obsById(id: string): ObservationRecord | undefined {
    return data.observations.find((o) => o.id === id);
  }

  function renderCompare(): void {
    compareCard.replaceChildren(h('div', { class: 'section-title' }, '🆚 照片对比',
      h('span', { class: 'sub' }, '拖动中间滑杆擦拭对比')));
    const selRow = h('div', { class: 'input-row' });
    const selA = h('select', { class: 'input' });
    const selB = h('select', { class: 'input' });
    for (const o of data.observations) {
      selA.appendChild(h('option', { value: o.id, text: `${formatMDHM(o.t)} · ${o.title}` }));
      selB.appendChild(h('option', { value: o.id, text: `${formatMDHM(o.t)} · ${o.title}` }));
    }
    selA.value = compareA;
    selB.value = compareB;
    selA.addEventListener('change', () => { compareA = selA.value; renderCompareBody(); });
    selB.addEventListener('change', () => { compareB = selB.value; renderCompareBody(); });
    selRow.append(
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '照片 A'), selA),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '照片 B'), selB),
    );
    compareCard.appendChild(selRow);
    const body = h('div', { class: 'mt-12' });
    compareCard.appendChild(body);
    renderCompareBody(body);
  }

  function renderCompareBody(body?: HTMLElement): void {
    const host = body ?? (compareCard.lastElementChild as HTMLElement);
    if (!host) return;
    const a = obsById(compareA);
    const b = obsById(compareB);
    host.replaceChildren();
    if (!a || !b) { host.appendChild(h('div', { class: 'empty-state', text: '请选择两条记录' })); return; }
    if (!a.photo || !b.photo) {
      host.appendChild(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '🖼️' }), h('div', { text: '其中一条记录没有照片（可在详情中查看或从预演页拍照保存）' })));
      return;
    }
    host.appendChild(compareView(a, b));
    // 元数据差异
    const diff = h('div', { class: 'table-wrap mt-12' });
    const table = h('table', { class: 'table' });
    table.appendChild(h('thead', {}, h('tr', {}, h('th', { text: '项' }), h('th', { text: 'A' }), h('th', { text: 'B' }))));
    const tb = h('tbody', {});
    const rows: Array<[string, string, string]> = [
      ['时间（北京）', formatMDHM(a.t), formatMDHM(b.t)],
      ['观测点', a.pointName, b.pointName],
      ['Kp', a.kp.toFixed(1), b.kp.toFixed(1)],
      ['结果', RATING_META[a.rating].label, RATING_META[b.rating].label],
      ['照片来源', a.photoGenerated ? '引擎生成示意' : '真实/快照上传', b.photoGenerated ? '引擎生成示意' : '真实/快照上传'],
    ];
    for (const [k, va, vb] of rows) {
      tb.appendChild(h('tr', {}, h('td', { class: 'faint', text: k }), h('td', { text: va }), h('td', { text: vb })));
    }
    table.appendChild(tb);
    diff.appendChild(table);
    host.appendChild(diff);
    host.appendChild(h('div', { class: 'flex gap-8 mt-12', style: { flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-sm btn-primary', onClick: () => goPage('/sky', { point: a.pointId, t: String(a.t) }) }, '🌠 用 A 的时刻打开预演'),
      h('button', { class: 'btn btn-sm', onClick: () => goPage('/sky', { point: b.pointId, t: String(b.t) }) }, '🌠 用 B 的时刻打开预演'),
    ));
  }

  function renderGrid(): void {
    const list = data.observations.filter((o) => {
      if (filterPoint !== 'all' && o.pointId !== filterPoint) return false;
      if (filterRating !== 'all' && o.rating !== filterRating) return false;
      if (query && !(`${o.title}${o.note}`.toLowerCase().includes(query.toLowerCase()))) return false;
      return true;
    });
    gridHost.replaceChildren();
    if (list.length === 0) {
      gridHost.appendChild(h('div', { class: 'empty-state', style: { gridColumn: '1/-1' } },
        h('div', { class: 'big', text: '🔭' }), h('div', { text: '没有符合筛选条件的记录' })));
      return;
    }
    for (const o of list) {
      const card = h('div', { class: 'card obs-card card-hover', onClick: () => openDetail(o) },
        h('div', { class: 'obs-photo' },
          o.photo ? h('img', { src: o.photo, alt: o.title, loading: 'lazy' }) : h('div', { style: { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '40px' }, text: '🌌' }),
          o.photoGenerated ? h('span', { class: 'chip photo-tag violet', text: '引擎示意照' }) : o.photo ? h('span', { class: 'chip photo-tag cyan', text: '实拍/快照' }) : null,
        ),
        h('div', { class: 'obs-body' },
          h('div', { class: 'obs-title', text: o.title }),
          h('div', { class: 'obs-meta' },
            h('span', { class: 'mono', text: formatMDHM(o.t) }),
            h('span', { text: `📍 ${o.pointName}` }),
            h('span', { class: 'mono', text: `Kp ${o.kp.toFixed(1)}` }),
            ratingChip(o.rating),
          ),
          h('p', { class: 'obs-note', text: o.note }),
          h('div', { class: 'flex gap-8 mt-8' },
            chip(formatDateCN(dateKeyLocal(o.t)).split(' ')[0]),
            o.photoParams ? chip(`指纹 ${fingerprintShort(fieldFingerprint({
              seed: o.photoParams.seed, tMs: o.photoParams.t, kp: o.photoParams.kp,
              magLat: ovalGeometryForPoint(o.photoParams.lat, o.photoParams.lon, o.photoParams.kp).magLat,
              magLon: ovalGeometryForPoint(o.photoParams.lat, o.photoParams.lon, o.photoParams.kp).magLon,
              mask: o.photoParams.mask,
            }))}`, 'green') : null,
          ),
        ),
      );
      gridHost.appendChild(card);
    }
  }

  function openDetail(o: ObservationRecord): void {
    const fp = o.photoParams
      ? fieldFingerprint({
          seed: o.photoParams.seed, tMs: o.photoParams.t, kp: o.photoParams.kp,
          magLat: ovalGeometryForPoint(o.photoParams.lat, o.photoParams.lon, o.photoParams.kp).magLat,
          magLon: ovalGeometryForPoint(o.photoParams.lat, o.photoParams.lon, o.photoParams.kp).magLon,
          mask: o.photoParams.mask,
        })
      : null;
    const content = h('div', {},
      o.photo ? h('img', { src: o.photo, class: 'photo-preview', style: { maxHeight: '320px' }, alt: o.title }) : h('div', { class: 'empty-state mt-12', text: '该记录没有照片' }),
      h('dl', { class: 'kv-grid mt-16' },
        h('dt', { text: '时间' }), h('dd', { text: `${formatDateCN(dateKeyLocal(o.t))} ${formatMDHM(o.t).slice(6)} 北京` }),
        h('dt', { text: '观测点' }), h('dd', { text: o.pointName }),
        h('dt', { text: 'Kp' }), h('dd', { class: 'mono', text: o.kp.toFixed(1) }),
        h('dt', { text: '结果' }), h('dd', {}, ratingChip(o.rating)),
        o.photoParams ? h('dt', { text: '渲染指纹' }) : null,
        fp ? h('dd', { class: 'mono text-green', text: fingerprintShort(fp) }) : null,
      ),
      h('p', { class: 'mt-12', style: { color: 'var(--muted)', fontSize: '14px', lineHeight: 1.8 }, text: o.note }),
      o.photoGenerated ? h('p', { class: 'small faint mt-8', text: '照片由极光天穹 Canvas2D 天空引擎按记录参数（种子/时刻/Kp/云量/月相/图层）确定性生成，可在天空预演页用同一时刻复现。' }) : null,
    );
    openModal(o.title, content, [
      {
        label: '🌠 预演此刻',
        variant: 'primary',
        onClick: (m) => { m.close(); goPage('/sky', { point: o.pointId, t: String(o.t) }); },
      },
      {
        label: '删除记录',
        variant: 'danger',
        onClick: async (m) => {
          m.close();
          const ok = await confirmDialog('删除观测记录', `确定删除「${o.title}」及其照片吗？`);
          if (!ok) return;
          await data.removeObservation(o.id);
          toast('记录已删除', 'success');
          renderAll();
        },
      },
      { label: '关闭', variant: 'ghost' },
    ]);
  }

  function openAddForm(onSaved: () => void): void {
    const titleI = h('input', { class: 'input', placeholder: '如：北极村第三晚绿色大爆发' });
    const pointI = h('select', { class: 'input' });
    for (const p of data.points) pointI.appendChild(h('option', { value: p.id, text: p.name }));
    const selectedId = store.get().selectedPointId;
    pointI.value = data.points.some((p) => p.id === selectedId) ? selectedId : data.points[0].id;
    const dtI = h('input', { type: 'datetime-local', class: 'input', value: toLocalInputNow() });
    const kpI = h('input', { class: 'input', type: 'number', min: '0', max: '9', step: '0.1', value: '3.0' });
    const ratingI = h('select', { class: 'input' },
      h('option', { value: 'strong', text: '强烈可见' }),
      h('option', { value: 'clear', text: '清晰可见', selected: true }),
      h('option', { value: 'faint', text: '微弱' }),
      h('option', { value: 'none', text: '未看到' }),
    );
    const noteI = h('textarea', { class: 'input', placeholder: '当晚云量、月相、团队反应、相机参数…' });
    const fileI = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    const uploadBox = h('div', { class: 'photo-upload', onClick: () => fileI.click() },
      h('div', { style: { fontSize: '26px' }, text: '📷' }),
      h('div', { text: '点击上传照片（自动压缩到 1280px 存入 IndexedDB）' }),
    );
    const previewImg = h('img', { class: 'photo-preview', hidden: true });
    let photoData = '';
    fileI.addEventListener('change', async () => {
      const f = fileI.files?.[0];
      if (!f) return;
      try {
        photoData = await fileToJpeg(f);
        previewImg.src = photoData;
        previewImg.hidden = false;
        uploadBox.style.display = 'none';
      } catch (e) {
        toast('照片处理失败：' + (e instanceof Error ? e.message : String(e)), 'error');
      }
    });
    // 选时间时自动带出数据集 Kp
    const autoKp = (): void => {
      const t = fromLocal(dtI.value);
      if (data.dataset.kp.length) kpI.value = kpAt(data.dataset, t).toFixed(1);
    };
    dtI.addEventListener('change', autoKp);

    const form = h('div', {},
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '标题 *'), titleI),
      h('div', { class: 'form-grid-2' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '观测点'), pointI),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '观测时间（北京）'), dtI),
      ),
      h('div', { class: 'form-grid-2' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Kp'), kpI),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '观测结果'), ratingI),
      ),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '记录备注'), noteI),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '照片（可选）'), uploadBox, fileI, previewImg),
    );

    openModal('新增观测记录', form, [
      { label: '取消', variant: 'ghost' },
      {
        label: '保存记录',
        variant: 'primary',
        onClick: async (m) => {
          if (!titleI.value.trim()) { toast('请填写标题', 'error'); return; }
          const t = fromLocal(dtI.value);
          const point = data.point(pointI.value);
          const rec: ObservationRecord = {
            id: `obs-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
            t,
            pointId: point.id,
            pointName: point.name,
            kp: Math.max(0, Math.min(9, Number(kpI.value) || 0)),
            rating: ratingI.value as ObservationRecord['rating'],
            title: titleI.value.trim(),
            note: noteI.value.trim(),
            photo: photoData || undefined,
            photoGenerated: false,
            createdAt: Date.now(),
          };
          await data.saveObservation(rec);
          m.close();
          toast('观测记录已保存', 'success');
          onSaved();
        },
      },
    ]);
    autoKp();
  }

  function toLocalInputNow(): string {
    const d = new Date(Date.now() + 8 * 3600_000);
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }
  function fromLocal(v: string): number {
    const [date, time] = v.split('T');
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = (time ?? '00:00').split(':').map(Number);
    return Date.UTC(y, m - 1, d, hh - 8, mm || 0);
  }

  function renderAll(): void {
    renderStats();
    renderCompare();
    renderGrid();
  }
  renderAll();
  return () => {};
}
