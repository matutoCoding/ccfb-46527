// 天空预演页：WebGPU 全天空极光体渲染主界面（WebGPU 不可用时自动降级 Canvas2D）。
// 所有画面参数来自 buildRenderInput（纯数据）；播放/拖动只改仿真时刻，
// 同一 (点, 时刻, 参数) 恒得到同一形态 —— 页内提供指纹比对与帧哈希复现验证。

import { h } from '../ui/dom';
import { toast, openModal } from '../ui/overlay';
import { chip } from '../ui/kit';
import { data } from '../app/dataService';
import { store } from '../app/store';
import { goPage } from '../ui/router';
import {
  defaultControlState,
  buildRenderInput,
  resolveKp,
  resolveCloud,
  type SkyControlState,
} from '../app/skyInput';
import { WebGPURenderer, type RenderInput, type RenderStats } from '../render/webgpuRenderer';
import { Canvas2DRenderer } from '../render/canvas2dRenderer';
import { fieldFingerprint, fingerprintShort, fieldSeedForPoint } from '../core/auroraField';
import { ovalGeometryForPoint } from '../core/geo';
import {
  CAMERA_PRESETS,
  ev100,
  exposureGain,
  grainAmount,
  cameraSummary,
  type CameraParams,
  type CameraPresetId,
} from '../core/camera';
import { dateKeyLocal, formatHM, SIM_NOW_MS } from '../core/time';
import { LAYER, ALL_LAYERS, type GeoPoint, type ObservationRecord } from '../core/types';
import { uid } from '../core/db';

type AnyRenderer = WebGPURenderer | Canvas2DRenderer;

const SPEEDS = [
  { label: '暂停', factor: 0 },
  { label: '10 分钟/秒', factor: 10 * 60_000 / 1000 },
  { label: '1 小时/秒', factor: 3_600_000 / 1000 },
  { label: '6 小时/秒', factor: 21_600_000 / 1000 },
];

const LAYER_UI: Array<{ bit: number; label: string; color: string }> = [
  { bit: LAYER.GREEN, label: '绿色帘幕', color: '#46f2a0' },
  { bit: LAYER.RED, label: '红色高层', color: '#ff5a4d' },
  { bit: LAYER.BLUE, label: '蓝紫底部', color: '#9a8cff' },
  { bit: LAYER.STARS, label: '星空银河', color: '#cfe6ff' },
  { bit: LAYER.MOON, label: '月亮', color: '#e8eeff' },
  { bit: LAYER.CLOUDS, label: '云层', color: '#8fa6c8' },
  { bit: LAYER.CITY, label: '城市光', color: '#ffc24b' },
  { bit: LAYER.GROUND, label: '地面树线', color: '#3f6b52' },
];

function toLocalInput(tMs: number): string {
  const d = new Date(tMs + 8 * 3600_000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
function fromLocalInput(v: string): number {
  const [date, time] = v.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time ?? '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh - 8, mm || 0);
}
function setFill(el: HTMLInputElement): void {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const pct = ((Number(el.value) - min) / (max - min)) * 100;
  el.style.setProperty('--fill', `${pct}%`);
}

export function mountSky(params: URLSearchParams, root: HTMLElement): () => void {
  let alive = true;
  let renderer: AnyRenderer | null = null;
  let modeLabel = '初始化';
  let currentInput: RenderInput | null = null;
  let lastStats: RenderStats | null = null;
  let cleanupRo: (() => void) | null = null;
  let raf = 0;
  let fpTimer = 0;

  const initialPointId = params.get('point') ?? store.get().selectedPointId;
  let point: GeoPoint = data.point(initialPointId);
  const initialT = params.get('t') ? Number(params.get('t')) : store.get().skyTime;

  const controls: SkyControlState = defaultControlState(Number.isFinite(initialT) ? initialT : SIM_NOW_MS);
  // 透视初始朝向 = 当前 Kp 下的最佳方位
  {
    const kp0 = resolveKp(controls, data.dataset);
    const g = ovalGeometryForPoint(point.lat, point.lon, kp0);
    controls.camAz = (g.suggestedAzDeg * Math.PI) / 180;
  }

  let camera: CameraParams = { ...CAMERA_PRESETS['eye'] };
  let playing = false;
  let speedIdx = 1;

  // ---------------- 页面骨架 ----------------
  const pointSelect = h('select', { class: 'input', style: { maxWidth: '240px' } });
  for (const p of data.points) pointSelect.appendChild(h('option', { value: p.id, text: p.name }));
  pointSelect.value = point.id;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, h('span', { class: 'ico', text: '🌠' }), '天空预演 · 全天空极光体渲染'),
      h('p', { class: 'page-desc' },
        '自研 WebGPU 光线步进体渲染：按磁纬度放置极光椭圆，绿（557.7nm）/红（630nm）/蓝紫分层帘幕随仿真时间舞动；叠加月光、云量、城市光与相机曝光。同一观测点 + 同一时刻 + 同一参数，形态恒定可复现。'),
    ),
    h('div', { class: 'page-actions' }, pointSelect,
      h('button', { class: 'btn', onClick: () => goPage('/plan', { point: point.id }) }, '🗓️ 最佳时段'),
      h('button', { class: 'btn btn-primary', id: 'capture-btn', onClick: () => void captureToHistory() }, '📸 拍照存历史'),
    ),
  );
  root.appendChild(head);

  const fpsPill = h('span', { class: 'hud-pill hud-fps', id: 'hud-fps' }, h('b', { text: '--' }), ' FPS');
  const modePill = h('span', { class: 'hud-pill' }, h('b', { id: 'hud-mode', text: '…' }));
  const timePill = h('span', { class: 'hud-pill', id: 'hud-time' }, '🕐 ', h('b', { text: toLocalInput(controls.time).replace('T', ' ') }), ' 北京');
  const seedPill = h('span', { class: 'hud-pill', id: 'hud-seed' });

  const canvasHost = h('div', { style: { position: 'absolute', inset: '0' } });
  const loading = h('div', { class: 'sky-loading' },
    h('div', { class: 'spinner' }),
    h('div', { text: '正在初始化 WebGPU 体渲染管线与确定性场…' }),
    h('div', { class: 'small faint', id: 'loading-detail' }),
  );
  const hint = h('div', { class: 'sky-hint', text: '鱼眼 = 北朝上全天空；切到透视后可拖拽环视' });

  const wrap = h('div', { class: 'sky-canvas-wrap', id: 'sky-wrap' }, canvasHost,
    h('div', { class: 'sky-hud tl' }, timePill, seedPill),
    h('div', { class: 'sky-hud tr' }, modePill, fpsPill),
    loading, hint,
  );

  const stage = h('div', { class: 'card sky-stage' }, wrap);

  // ---------------- 控件面板 ----------------
  const timeInput = h('input', { type: 'datetime-local', class: 'input', step: '60', value: toLocalInput(controls.time) });
  const playBtn = h('button', { class: 'play-btn', id: 'play-btn', attrs: { 'aria-label': '播放/暂停' }, text: '▶' });
  const speedSeg = h('div', { class: 'seg' });
  SPEEDS.forEach((s, i) => {
    speedSeg.appendChild(h('button', {
      class: i === speedIdx ? 'active' : '',
      onClick: () => {
        speedIdx = i;
        if (s.factor === 0) setPlaying(false);
        else { setPlaying(true); }
        speedSeg.querySelectorAll('button').forEach((b, j) => b.classList.toggle('active', j === i));
      },
    }, s.label));
  });
  const nowBtn = h('button', { class: 'btn btn-sm', onClick: () => { controls.time = SIM_NOW_MS; timeInput.value = toLocalInput(controls.time); setPlaying(false); } }, '回到场景现在');

  const kpSlider = h('input', { type: 'range', min: '0', max: '9', step: '0.1', value: String(controls.kpManual) });
  setFill(kpSlider);
  const kpVal = h('span', { class: 'val', text: controls.kpManual.toFixed(1) });
  const kpSeg = h('div', { class: 'seg' },
    h('button', { class: 'active', dataset: { mode: 'data' }, onClick: () => setKpMode('data') }, '跟随数据'),
    h('button', { dataset: { mode: 'manual' }, onClick: () => setKpMode('manual') }, '手动 Kp'),
  );

  const cloudSlider = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(controls.cloudManual * 100)) });
  setFill(cloudSlider);
  const cloudVal = h('span', { class: 'val', text: `${Math.round(controls.cloudManual * 100)}%` });
  const cloudSeg = h('div', { class: 'seg' },
    h('button', { class: 'active', dataset: { mode: 'data' }, onClick: () => setCloudMode('data') }, '气象数据'),
    h('button', { dataset: { mode: 'manual' }, onClick: () => setCloudMode('manual') }, '手动云量'),
  );

  const bortleSlider = h('input', { type: 'range', min: '1', max: '9', step: '1', value: String(controls.bortleManual) });
  setFill(bortleSlider);
  const bortleVal = h('span', { class: 'val', text: `B${controls.bortleManual}` });
  const bortleSeg = h('div', { class: 'seg' },
    h('button', { class: 'active', dataset: { mode: 'point' }, onClick: () => setBortleMode('point') }, '用观测点等级'),
    h('button', { dataset: { mode: 'manual' }, onClick: () => setBortleMode('manual') }, '手动覆盖'),
  );

  const projSeg = h('div', { class: 'seg' },
    h('button', { class: 'active', dataset: { proj: 'fisheye' }, onClick: () => setProjection('fisheye') }, '🌐 全天空鱼眼'),
    h('button', { dataset: { proj: 'perspective' }, onClick: () => setProjection('perspective') }, '🎥 透视环视'),
  );
  const fovSlider = h('input', { type: 'range', min: '40', max: '95', step: '1', value: '62' });
  setFill(fovSlider);
  const fovVal = h('span', { class: 'val', text: '62°' });

  const layerGrid = h('div', { class: 'layer-grid' });
  const layerButtons = new Map<number, HTMLElement>();
  for (const l of LAYER_UI) {
    const btn = h('button', {
      class: `layer-toggle on`,
      onClick: () => {
        controls.mask = controls.mask & l.bit ? controls.mask & ~l.bit : controls.mask | l.bit;
        syncLayerButtons();
      },
    }, h('span', { class: 'swatch', style: { background: l.color, boxShadow: `0 0 8px ${l.color}88` } }), l.label);
    layerButtons.set(l.bit, btn);
    layerGrid.appendChild(btn);
  }
  function syncLayerButtons(): void {
    for (const l of LAYER_UI) {
      const btn = layerButtons.get(l.bit)!;
      const on = (controls.mask & l.bit) !== 0;
      btn.classList.toggle('on', on);
      btn.classList.toggle('off', !on);
    }
  }

  // 相机
  const camSelect = h('select', { class: 'input' });
  (Object.keys(CAMERA_PRESETS) as CameraPresetId[]).forEach((id) => {
    camSelect.appendChild(h('option', { value: id, text: CAMERA_PRESETS[id].label }));
  });
  camSelect.appendChild(h('option', { value: 'custom', text: '自定义参数' }));
  camSelect.value = 'eye';
  const isoSlider = h('input', { type: 'range', min: '0', max: '100', step: '1', value: isoIndex(camera.iso) });
  setFill(isoSlider);
  const isoVal = h('span', { class: 'val', text: `ISO ${camera.iso}` });
  const shutterSelect = h('select', { class: 'input' });
  const SHUTTERS = [1 / 8000, 1 / 4000, 1 / 2000, 1 / 1000, 1 / 500, 1 / 250, 1 / 125, 1 / 60, 1 / 30, 1 / 15, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 15, 20, 30];
  for (const s of SHUTTERS) {
    shutterSelect.appendChild(h('option', { value: String(s), text: s >= 1 ? `${s}s` : `1/${Math.round(1 / s)}s`, selected: s === camera.shutterSec }));
  }
  const aperSelect = h('select', { class: 'input' });
  for (const f of [1.4, 1.8, 2, 2.8, 4, 5.6, 8, 11, 16]) {
    aperSelect.appendChild(h('option', { value: String(f), text: `f/${f}`, selected: f === camera.aperture }));
  }
  const camReadout = h('div', { class: 'fingerprint-box mt-8', style: { borderColor: 'rgba(86,214,255,.25)', color: '#bfe9ff' } });
  function updateCamReadout(): void {
    camReadout.textContent = `${cameraSummary(camera)} · EV100 ${ev100(camera).toFixed(1)} · 曝光增益 ×${exposureGain(camera).toFixed(2)} · 颗粒 ${(grainAmount(camera) * 100).toFixed(0)}%`;
  }
  updateCamReadout();

  const qualitySeg = h('div', { class: 'seg' },
    h('button', { class: 'active', dataset: { q: 'auto' }, onClick: () => setQuality('auto') }, '自动'),
    h('button', { dataset: { q: 'low' }, onClick: () => setQuality('low') }, '低'),
    h('button', { dataset: { q: 'medium' }, onClick: () => setQuality('medium') }, '中'),
    h('button', { dataset: { q: 'high' }, onClick: () => setQuality('high') }, '高'),
  );
  const benchBtn = h('button', { class: 'btn btn-sm', id: 'bench-btn', onClick: () => void runBenchmark() }, '⏱ 5 秒性能采样');
  const benchOut = h('div', { class: 'small muted mt-8', id: 'bench-out', text: '自动画质会按帧率自适应缩放/步进，目标中端显卡 ≥30 FPS' });

  const fpBox = h('div', { class: 'fingerprint-box', id: 'fp-box' });
  const verifyBtn = h('button', { class: 'btn btn-sm btn-primary', onClick: () => void runReproVerify() }, '🔁 复现验证（指纹 + 帧哈希）');

  const controlsCard = h('div', { class: 'card controls-card' },
    section('观测点', pointSelect, pointInfoLine()),
    section('仿真时间', h('div', { class: 'field' }, timeInput),
      h('div', { class: 'play-row mt-8' }, playBtn, speedSeg),
      h('div', { class: 'flex gap-8 mt-8' }, nowBtn)),
    section('Kp 活动', kpSeg, sliderRow('Kp', kpSlider, kpVal), h('div', { class: 'small faint mt-8', id: 'kp-resolved' })),
    section('云量', cloudSeg, sliderRow('Cloud', cloudSlider, cloudVal)),
    section('光污染', bortleSeg, sliderRow('Bortle', bortleSlider, bortleVal)),
    section('投影与视角', projSeg, h('div', { class: 'field mt-8' }, h('span', { class: 'field-label' }, '垂直视场 FOV', fovVal), fovSlider)),
    section('图层开关', layerGrid),
    section('相机曝光模拟', camSelect,
      h('div', { class: 'form-grid-2 mt-8' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'ISO（对数）', isoVal), isoSlider),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '快门'), shutterSelect),
      ),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '光圈'), aperSelect),
      camReadout,
      h('p', { class: 'small faint mt-8' }, '曝光增益作用于 HDR 体渲染结果后再 ACES  tonemap；高 ISO 叠加确定性颗粒。切换预设可对比裸眼 / 手机夜景 / 单反长曝。')),
    section('性能', qualitySeg, h('div', { class: 'flex gap-8 mt-8' }, benchBtn), benchOut),
    section('可复现性', fpBox, verifyBtn),
  );

  const layout = h('div', { class: 'grid grid-sky' }, stage, controlsCard);
  root.appendChild(layout);

  function pointInfoLine(): HTMLElement {
    const mag = ((): { lat: number; decl: number } => {
      const g = ovalGeometryForPoint(point.lat, point.lon, resolveKp(controls, data.dataset));
      return { lat: g.magLat, decl: (g.declRad * 180) / Math.PI };
    })();
    return h('div', { class: 'small faint mt-8', id: 'point-info' },
      `${point.region} · ${point.lat.toFixed(2)}N ${point.lon.toFixed(2)}E · 海拔 ${point.altitudeM}m · 磁纬 ${mag.lat.toFixed(1)}° · 磁偏角 ${mag.decl.toFixed(1)}°`);
  }

  function section(title: string, ...children: Node[]): HTMLElement {
    return h('div', { class: 'control-group' }, h('h4', { text: title }), ...children);
  }
  function sliderRow(_label: string, slider: HTMLInputElement, val: HTMLElement): HTMLElement {
    return h('div', { class: 'field mt-8' }, h('span', { class: 'field-label' }, '', val), slider);
  }

  // ---------------- 控件行为 ----------------
  function setPlaying(v: boolean): void {
    playing = v;
    playBtn.textContent = v ? '⏸' : '▶';
    store.set({ playing: v });
  }
  playBtn.addEventListener('click', () => setPlaying(!playing));

  timeInput.addEventListener('input', () => {
    controls.time = fromLocalInput(timeInput.value);
    setPlaying(false);
  });

  kpSlider.addEventListener('input', () => {
    controls.kpManual = Number(kpSlider.value);
    kpVal.textContent = controls.kpManual.toFixed(1);
    setFill(kpSlider);
    if (controls.kpMode === 'manual') updateResolvedLabels();
  });
  cloudSlider.addEventListener('input', () => {
    controls.cloudManual = Number(cloudSlider.value) / 100;
    cloudVal.textContent = `${cloudSlider.value}%`;
    setFill(cloudSlider);
  });
  bortleSlider.addEventListener('input', () => {
    controls.bortleManual = Number(bortleSlider.value);
    bortleVal.textContent = `B${bortleSlider.value}`;
    setFill(bortleSlider);
  });
  fovSlider.addEventListener('input', () => {
    controls.camFov = (Number(fovSlider.value) * Math.PI) / 180;
    fovVal.textContent = `${fovSlider.value}°`;
    setFill(fovSlider);
  });

  function setKpMode(mode: 'data' | 'manual'): void {
    controls.kpMode = mode;
    kpSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    kpSlider.disabled = mode === 'data';
    updateResolvedLabels();
  }
  function setCloudMode(mode: 'data' | 'manual'): void {
    controls.cloudMode = mode;
    cloudSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    cloudSlider.disabled = mode === 'data';
    if (mode === 'data') {
      const c = Math.round(resolveCloud(controls, point) * 100);
      cloudSlider.value = String(c);
      cloudVal.textContent = `${c}%`;
      setFill(cloudSlider);
    }
  }
  function setBortleMode(mode: 'point' | 'manual'): void {
    controls.bortleMode = mode;
    bortleSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    bortleSlider.disabled = mode === 'point';
  }
  function setProjection(p: 'fisheye' | 'perspective'): void {
    controls.projection = p;
    projSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.proj === p));
    hint.textContent = p === 'perspective' ? '拖拽画面环视 · 滚轮/滑块调 FOV' : '鱼眼 = 北朝上全天空（天顶在中心）';
  }
  function setQuality(q: SkyControlState['quality']): void {
    controls.quality = q;
    qualitySeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.q === q));
    renderer?.setInput(buildRenderInput(point, data.dataset, camera, controls));
  }

  pointSelect.addEventListener('change', () => {
    point = data.point(pointSelect.value);
    store.set({ selectedPointId: point.id });
    // 重置透视朝向到新点的最佳方位
    const g = ovalGeometryForPoint(point.lat, point.lon, resolveKp(controls, data.dataset));
    controls.camAz = (g.suggestedAzDeg * Math.PI) / 180;
    const info = root.querySelector('#point-info');
    if (info) info.replaceWith(pointInfoLine());
    seedPill.textContent = '';
    updateFingerprint();
  });

  // 相机控件
  camSelect.addEventListener('change', () => {
    const id = camSelect.value;
    if (id === 'custom') return;
    camera = { ...CAMERA_PRESETS[id as CameraPresetId] };
    isoSlider.value = String(isoIndex(camera.iso));
    isoVal.textContent = `ISO ${camera.iso}`;
    setFill(isoSlider);
    shutterSelect.value = String(camera.shutterSec);
    aperSelect.value = String(camera.aperture);
    updateCamReadout();
  });
  isoSlider.addEventListener('input', () => {
    camera = { ...camera, iso: isoFromIndex(Number(isoSlider.value)) };
    isoVal.textContent = `ISO ${camera.iso}`;
    setFill(isoSlider);
    camSelect.value = 'custom';
    updateCamReadout();
  });
  shutterSelect.addEventListener('change', () => {
    camera = { ...camera, shutterSec: Number(shutterSelect.value) };
    camSelect.value = 'custom';
    updateCamReadout();
  });
  aperSelect.addEventListener('change', () => {
    camera = { ...camera, aperture: Number(aperSelect.value) };
    camSelect.value = 'custom';
    updateCamReadout();
  });

  function isoIndex(iso: number): number {
    return Math.round((Math.log10(iso / 100) / Math.log10(640)) * 100);
  }
  function isoFromIndex(i: number): number {
    return Math.round(100 * Math.pow(640, i / 100) / 50) * 50;
  }

  function updateResolvedLabels(): void {
    const kp = resolveKp(controls, data.dataset);
    const el = root.querySelector('#kp-resolved');
    if (el) el.textContent = `当前生效 Kp = ${kp.toFixed(2)}（${controls.kpMode === 'data' ? '来自冬季数据集插值' : '手动覆盖'}）`;
  }

  // ---------------- 拖拽环视（透视） ----------------
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  wrap.addEventListener('pointerdown', (e: PointerEvent) => {
    if (controls.projection !== 'perspective') return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    wrap.classList.add('dragging');
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    controls.camAz = (controls.camAz + dx * 0.0042) % (Math.PI * 2);
    controls.camEl = Math.max(-0.15, Math.min(1.53, controls.camEl - dy * 0.0042));
  });
  const endDrag = (): void => { dragging = false; wrap.classList.remove('dragging'); };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  // ---------------- 指纹 ----------------
  function updateFingerprint(): void {
    if (!fpBox.isConnected) return;
    const kp = resolveKp(controls, data.dataset);
    const g = ovalGeometryForPoint(point.lat, point.lon, kp);
    const seed = fieldSeedForPoint(point.id);
    const fp = fieldFingerprint({ seed, tMs: controls.time, kp, magLat: g.magLat, magLon: g.magLon, mask: controls.mask });
    seedPill.innerHTML = `种子 <b>${seed.toString(16).toUpperCase().padStart(8, '0')}</b>`;
    fpBox.innerHTML = '';
    fpBox.appendChild(h('div', { class: 'fp-row' }, h('span', { text: '形态指纹' }), h('span', { class: 'fp-ok', text: fingerprintShort(fp) })));
    fpBox.appendChild(h('div', { class: 'fp-row' }, h('span', { text: '主绿帘锚点磁纬' }), h('b', { text: `${fp.anchors.greenMain.toFixed(2)}°` })));
    fpBox.appendChild(h('div', { class: 'fp-row' }, h('span', { text: '红弧锚点磁纬' }), h('b', { text: `${fp.anchors.red.toFixed(2)}°` })));
    fpBox.appendChild(h('div', { class: 'fp-row' }, h('span', { text: '仿真时刻' }), h('b', { text: `${dateKeyLocal(controls.time)} ${formatHM(controls.time)} 北京` })));
    fpBox.appendChild(h('div', { class: 'small mt-8', style: { color: 'var(--faint)' }, text: '指纹由 CPU 参考场对磁纬剖面量化哈希得到；GPU 着色器是同一哈希/噪声模型的镜像。相同输入必然复现。' }));
  }

  async function runReproVerify(): Promise<void> {
    setPlaying(false);
    verifyBtn.textContent = '验证中…';
    try {
      const kp = resolveKp(controls, data.dataset);
      const g = ovalGeometryForPoint(point.lat, point.lon, kp);
      const seed = fieldSeedForPoint(point.id);
      const a = fieldFingerprint({ seed, tMs: controls.time, kp, magLat: g.magLat, magLon: g.magLon, mask: controls.mask });
      const b = fieldFingerprint({ seed, tMs: controls.time, kp, magLat: g.magLat, magLon: g.magLon, mask: controls.mask });
      const cpuOk = a.hash === b.hash;
      let gpuMsg = 'GPU 帧哈希不可用';
      let gpuOk = false;
      if (renderer) {
        const h1 = await renderer.captureHash();
        await new Promise((r) => setTimeout(r, 250));
        const h2 = await renderer.captureHash();
        gpuOk = h1.hash === h2.hash;
        gpuMsg = `帧哈希 ${h1.hash} == ${h2.hash}（${gpuOk ? '一致' : '不一致'}）`;
        // 时间挪走再挪回，应回到同一帧
        const savedT = controls.time;
        controls.time = savedT - 3600_000;
        await new Promise((r) => setTimeout(r, 450));
        controls.time = savedT;
        await new Promise((r) => setTimeout(r, 450));
        const h3 = await renderer.captureHash();
        gpuMsg += `；时间往返后 ${h3.hash === h1.hash ? '回到同一帧 ✓' : '帧不同 ✗'}`;
        gpuOk = gpuOk && h3.hash === h1.hash;
      }
      const ok = cpuOk && gpuOk;
      toast(ok ? '复现验证通过：同参数指纹与帧哈希完全一致' : '复现验证发现差异，请查看面板', ok ? 'success' : 'error', 6000);
      updateFingerprint();
      fpBox.appendChild(h('div', { class: 'mt-8', style: { fontSize: '12px', color: ok ? 'var(--green)' : 'var(--red)', fontFamily: 'var(--mono)' },
        text: `CPU 指纹 ${cpuOk ? '✓' : '✗'} · ${gpuMsg}` }));
    } catch (err) {
      toast('复现验证失败：' + (err instanceof Error ? err.message : String(err)), 'error');
    } finally {
      verifyBtn.textContent = '🔁 复现验证（指纹 + 帧哈希）';
    }
  }

  async function runBenchmark(): Promise<void> {
    if (!renderer) return;
    benchBtn.disabled = true;
    benchOut.textContent = '正在采样 5 秒帧率…';
    try {
      const r = await renderer.runBenchmark(5000);
      const pass = r.avgFps >= 30;
      benchOut.innerHTML = '';
      benchOut.appendChild(h('div', { style: { fontFamily: 'var(--mono)', color: pass ? 'var(--green)' : 'var(--amber)' } },
        `平均 ${r.avgFps} FPS · 1% 低帧 ${r.p1Fps} FPS · 帧时 ${r.minFrameMs}–${r.maxFrameMs}ms`));
      benchOut.appendChild(h('div', { class: 'faint' }, `缩放 ${(r.scale * 100).toFixed(0)}% · 步进 ${r.steps} · ${modeLabel}${pass ? ' · 达到 30FPS 目标' : ' · 已自动降质，可手动选低画质'}`));
      toast(`性能采样：平均 ${r.avgFps} FPS（${pass ? '达标' : '未达 30，自适应已降质'}）`, pass ? 'success' : 'info', 5000);
    } finally {
      benchBtn.disabled = false;
    }
  }

  // ---------------- 拍照存历史 ----------------
  async function captureToHistory(): Promise<void> {
    if (!renderer) return;
    const r = renderer;
    const kp = resolveKp(controls, data.dataset);
    const dataUrl = await r.captureDataUrl('image/jpeg', 0.88).catch(() => r.captureDataUrl());
    const defaultTitle = `预演快照 ${dateKeyLocal(controls.time)} ${formatHM(controls.time)}`;
    const titleI = h('input', { class: 'input', value: defaultTitle });
    const noteI = h('textarea', { class: 'input', placeholder: '记录这次预演的参数与想法…' });
    const ratingI = h('select', { class: 'input' },
      h('option', { value: 'strong', text: '强烈可见' }),
      h('option', { value: 'clear', text: '清晰可见', selected: true }),
      h('option', { value: 'faint', text: '微弱' }),
      h('option', { value: 'none', text: '未看到' }),
    );
    const preview = h('img', { class: 'photo-preview', attrs: { alt: '预演快照' }, src: dataUrl });
    const form = h('div', {},
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '标题'), titleI),
      h('div', { class: 'form-grid-2' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '观测结果'), ratingI),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '当时 Kp'), h('input', { class: 'input', value: kp.toFixed(1), disabled: true })),
      ),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '备注'), noteI),
      preview,
      h('div', { class: 'small faint mt-8' }, `将保存到 IndexedDB 历史记录（${modeLabel} 渲染帧，含可复现参数）`),
    );
    openModal('📸 保存天空预演快照', form, [
      { label: '取消', variant: 'ghost' },
      {
        label: '存入历史',
        variant: 'primary',
        onClick: async (m) => {
          const rec: ObservationRecord = {
            id: uid('obs'),
            t: controls.time,
            pointId: point.id,
            pointName: point.name,
            kp: Math.round(kp * 10) / 10,
            rating: ratingI.value as ObservationRecord['rating'],
            title: titleI.value.trim() || defaultTitle,
            note: noteI.value.trim(),
            photo: dataUrl,
            photoGenerated: false,
            createdAt: Date.now(),
          };
          await data.saveObservation(rec);
          m.close();
          toast('快照已存入历史记录，可在对比页查看', 'success', 4200);
        },
      },
    ]);
  }

  // ---------------- 渲染器启动 ----------------
  function bindStats(r: AnyRenderer): void {
    r.onStats = (s: RenderStats) => {
      lastStats = s;
      const cls = s.fps >= 50 ? 'good' : s.fps >= 30 ? 'mid' : 'bad';
      fpsPill.className = `hud-pill hud-fps ${cls}`;
      fpsPill.querySelector('b')!.textContent = String(s.fps);
      modePill.querySelector('b')!.textContent = `${r.kind === 'webgpu' ? 'WebGPU' : 'Canvas2D'} · ${s.tier}`;
    };
    r.onError = (msg) => {
      console.error('[sky renderer error]', msg);
      toast('WebGPU 渲染出错，已切换 Canvas2D 兼容渲染', 'error', 5000);
      void switchToCanvas2D();
    };
  }

  async function createRenderer(useWebgpu: boolean): Promise<AnyRenderer | null> {
    const canvas = h('canvas', { id: 'sky-canvas' }) as HTMLCanvasElement;
    canvasHost.replaceChildren(canvas);
    if (useWebgpu) {
      const r = new WebGPURenderer();
      try {
        await r.init(canvas);
        return r;
      } catch (err) {
        console.warn('WebGPU 初始化失败，降级 Canvas2D：', err);
        r.dispose();
        return null;
      }
    }
    const r = new Canvas2DRenderer();
    await r.init(canvas);
    return r;
  }

  async function switchToCanvas2D(): Promise<void> {
    if (renderer?.kind === 'canvas2d') return;
    renderer?.dispose();
    const r = await createRenderer(false);
    if (!r || !alive) return;
    renderer = r;
    modeLabel = 'Canvas2D 兼容';
    bindStats(r);
    r.setInput(buildRenderInput(point, data.dataset, camera, controls));
    r.start();
    loading.remove();
    updateFingerprint();
  }

  void (async () => {
    const force2d = params.get('renderer') === '2d';
    const gpuOk = !force2d && (await WebGPURenderer.isSupported());
    if (!alive) return;
    let r: AnyRenderer | null = null;
    if (gpuOk) {
      r = await createRenderer(true);
      if (r) modeLabel = 'WebGPU 体渲染';
    }
    if (!r) {
      r = await createRenderer(false);
      modeLabel = 'Canvas2D 兼容';
    }
    if (!alive || !r) return;
    renderer = r;
    bindStats(r);
    const ro = new ResizeObserver(() => r?.resize());
    ro.observe(wrap);
    cleanupRo = () => ro.disconnect();
    r.setInput(buildRenderInput(point, data.dataset, camera, controls));
    r.start();
    seedPill.textContent = '';
    updateFingerprint();
    setKpMode('data');
    setCloudMode('data');
    setBortleMode('point');
    syncLayerButtons();
    setTimeout(() => loading.remove(), 500);

    // 自动化钩子
    (window as unknown as Record<string, unknown>).__auroraSky = {
      get mode() { return renderer?.kind ?? modeLabel; },
      get stats() { return lastStats; },
      get input() { return currentInput; },
      async hash() { return renderer?.captureHash() ?? null; },
      async jpeg() { return renderer?.captureDataUrl('image/jpeg', 0.85) ?? null; },
      setTime(t: number) { controls.time = t; timeInput.value = toLocalInput(t); },
      pause() { setPlaying(false); },
      async benchmark(ms = 4000) { return renderer?.runBenchmark(ms) ?? null; },
    };
  })();

  // ---------------- 主更新循环 ----------------
  let lastNow = performance.now();
  let hudAcc = 0;
  const tick = (now: number): void => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(100, now - lastNow);
    lastNow = now;
    if (playing) {
      controls.time += dt * SPEEDS[speedIdx].factor;
      timeInput.value = toLocalInput(controls.time);
    }
    const input = buildRenderInput(point, data.dataset, camera, controls);
    currentInput = input;
    renderer?.setInput(input);

    hudAcc += dt;
    if (hudAcc > 250) {
      hudAcc = 0;
      timePill.querySelector('b')!.textContent = `${toLocalInput(controls.time).replace('T', ' ')}`;
      if (controls.kpMode === 'data') {
        const kp = resolveKp(controls, data.dataset);
        kpSlider.value = String(kp.toFixed(1));
        kpVal.textContent = kp.toFixed(1);
        setFill(kpSlider);
      }
      updateResolvedLabels();
    }
    fpTimer += dt;
    if (fpTimer > 1000) {
      fpTimer = 0;
      updateFingerprint();
    }
  };
  raf = requestAnimationFrame(tick);

  // 初始滑块状态
  kpSlider.disabled = true;
  cloudSlider.disabled = true;
  bortleSlider.disabled = true;
  setFill(kpSlider); setFill(cloudSlider); setFill(bortleSlider); setFill(fovSlider);

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    cleanupRo?.();
    renderer?.dispose();
    delete (window as unknown as Record<string, unknown>).__auroraSky;
  };
}
