// 极光天穹 Aurora Sky Lab — 应用入口
// 架构：原生 TS + 哈希路由；数据处理在 Web Worker；预报/记录存 IndexedDB；
// 天空页使用自研 WebGPU 体渲染（Canvas2D 自动降级）。

import './styles/main.css';
import { h } from './ui/dom';
import { startRouter, registerRoute } from './ui/router';
import { data } from './app/dataService';
import { store } from './app/store';
import { toast } from './ui/overlay';
import { WebGPURenderer } from './render/webgpuRenderer';

import { mountOverview } from './pages/overview';
import { mountPoints } from './pages/points';
import { mountWeather } from './pages/weather';
import { mountSky } from './pages/sky';
import { mountPlan } from './pages/plan';
import { mountHistory } from './pages/history';

const NAV_ITEMS: Array<{ path: string; label: string; icon: string; badge?: string }> = [
  { path: '/', label: '总览', icon: '🌌' },
  { path: '/points', label: '观测点', icon: '📍' },
  { path: '/weather', label: '空间天气', icon: '☀️' },
  { path: '/sky', label: '天空预演', icon: '🌠', badge: 'WebGPU' },
  { path: '/plan', label: '行程规划', icon: '🗓️' },
  { path: '/history', label: '历史记录', icon: '📷' },
];

function brandMark(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'brand-mark');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.innerHTML = `
    <defs>
      <linearGradient id="bm-g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#8bffd0"/><stop offset=".55" stop-color="#46f2a0"/><stop offset="1" stop-color="#56d6ff"/>
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="44" height="44" rx="12" fill="rgba(10,20,40,.9)" stroke="rgba(126,170,255,.35)"/>
    <path d="M8 30 C14 18, 18 34, 24 24 S34 14, 40 26" fill="none" stroke="url(#bm-g)" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M8 36 C15 28, 19 38, 25 32 S35 26, 40 33" fill="none" stroke="#ff5a4d" stroke-width="2.2" stroke-linecap="round" opacity=".8"/>
    <circle cx="14" cy="14" r="1.6" fill="#cfe6ff"/><circle cx="33" cy="11" r="1.2" fill="#cfe6ff"/>
    <circle cx="38" cy="18" r="1" fill="#cfe6ff"/>`;
  return svg;
}

async function bootstrap(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('#app 不存在');

  // 启动屏
  const bootMsg = h('div', { class: 'boot-msg', text: '正在初始化极光天穹…' });
  const boot = h('div', { class: 'boot-screen' },
    brandMark(),
    h('div', { class: 'boot-title', text: '极光天穹' }),
    h('div', { class: 'small faint', style: { letterSpacing: '0.3em' }, text: 'AURORA SKY LAB' }),
    h('div', { class: 'spinner', style: { marginTop: '6px' } }),
    bootMsg,
  );
  app.appendChild(boot);

  // 外壳
  const nav = h('nav', { class: 'nav', attrs: { 'aria-label': '主导航' } });
  for (const item of NAV_ITEMS) {
    const btn = h('button', {
      class: 'nav-link',
      dataset: { route: item.path },
      onClick: () => { location.hash = `#${item.path}`; },
    }, h('span', { attrs: { 'aria-hidden': 'true' }, text: item.icon }), item.label);
    if (item.badge) btn.appendChild(h('span', { class: 'nav-badge', text: item.badge }));
    nav.appendChild(btn);
  }

  const gpuDot = h('span', { class: 'status-dot' });
  const gpuPill = h('span', { class: 'status-pill keep', id: 'gpu-status' }, gpuDot, h('span', { text: '检测 WebGPU…' }));
  const workerPill = h('span', { class: 'status-pill', id: 'worker-status' },
    h('span', { class: 'status-dot ok' }), h('span', { text: 'Worker 数据线程' }));
  const topStatus = h('div', { class: 'top-status' }, gpuPill, workerPill);

  const topbar = h('header', { class: 'topbar' },
    h('div', {
      class: 'brand',
      role: 'button',
      tabindex: '0',
      attrs: { 'aria-label': '回到总览' },
      onClick: () => { location.hash = '#/'; },
      onKeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') location.hash = '#/'; },
    }, brandMark(),
      h('div', { class: 'brand-text' },
        h('div', { class: 'brand-title', text: '极光天穹' }),
        h('div', { class: 'brand-sub', text: '漠河极光预报 · 全天空预演' }),
      )),
    nav,
    topStatus,
  );

  const view = h('main', { id: 'view' });
  const footer = h('footer', { class: 'footer-note' },
    '确定性测试冬季 2026-11 ~ 2027-03（固定种子生成）· 同一时刻同一地点帘幕形态可复现 · ' +
    'TypeScript / WebGPU 自研体渲染 / Web Worker / IndexedDB · 磁纬模型为演示标定偶极模型');

  app.replaceChildren(topbar, view, footer);

  // 初始化数据层（Worker 生成 + IDB 种子）
  try {
    await data.init((msg) => { bootMsg.textContent = msg; });
    bootMsg.textContent = '数据就绪，正在加载界面…';
  } catch (err) {
    console.error(err);
    bootMsg.textContent = '数据初始化出现问题，已尝试降级：' + (err instanceof Error ? err.message : String(err));
    toast('数据初始化异常，部分功能可能受限', 'error', 6000);
  }

  // WebGPU 能力检测（不阻塞页面）
  void WebGPURenderer.isSupported().then((ok) => {
    gpuDot.className = `status-dot ${ok ? 'ok' : 'warn'}`;
    gpuPill.querySelector('span:last-child')?.replaceWith(h('span', { text: ok ? 'WebGPU 可用' : 'WebGPU 不可用 · Canvas2D 降级' }));
  });

  // 路由注册（哈希路由；页面模块各自返回清理函数）
  registerRoute('/', mountOverview);
  registerRoute('/points', mountPoints);
  registerRoute('/weather', mountWeather);
  registerRoute('/sky', mountSky);
  registerRoute('/plan', mountPlan);
  registerRoute('/history', mountHistory);
  startRouter(view, nav);

  // 暴露调试/自动化钩子（无头浏览器冒烟与复现验证用）
  (window as unknown as Record<string, unknown>).__auroraLab = {
    data,
    store,
    go: (path: string) => { location.hash = `#${path}`; },
    toast,
  };

  setTimeout(() => {
    boot.classList.add('hide');
    setTimeout(() => boot.remove(), 500);
  }, 350);
}

bootstrap().catch((err) => {
  console.error(err);
  const msg = document.createElement('div');
  msg.className = 'boot-screen';
  msg.innerHTML = `<div class="boot-title">启动失败</div><div class="boot-msg">${err instanceof Error ? err.message : String(err)}</div>`;
  document.getElementById('app')?.appendChild(msg);
});
