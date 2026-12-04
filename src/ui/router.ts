// 极简哈希路由：#/points?foo=bar，页面渲染到 #view，切换时执行清理函数。

import { clear } from '../ui/dom';

export type PageHandler = (params: URLSearchParams, root: HTMLElement) => (() => void) | void;

interface Route {
  path: string;
  handler: PageHandler;
}

const routes: Route[] = [];
let currentCleanup: (() => void) | null = null;
let viewEl: HTMLElement | null = null;
let navEl: HTMLElement | null = null;

export function registerRoute(path: string, handler: PageHandler): void {
  routes.push({ path, handler });
}

export function navigate(hash: string): void {
  if (location.hash === hash) {
    render();
  } else {
    location.hash = hash;
  }
}

function parseHash(): { path: string; params: URLSearchParams } {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || '/';
  return { path: path.replace(/\/+$/, '') || '/', params: new URLSearchParams(queryPart ?? '') };
}

function render(): void {
  if (!viewEl) return;
  if (currentCleanup) {
    try { currentCleanup(); } catch { /* 清理异常不阻断 */ }
    currentCleanup = null;
  }
  const { path, params } = parseHash();
  const route = routes.find((r) => r.path === path) ?? routes.find((r) => r.path === '/')!;

  // 导航高亮
  if (navEl) {
    for (const a of navEl.querySelectorAll<HTMLElement>('[data-route]')) {
      const target = a.dataset.route ?? '';
      const active = target === path || (target === '/' && path === '/');
      a.classList.toggle('active', active);
    }
  }

  clear(viewEl);
  viewEl.scrollTop = 0;
  window.scrollTo({ top: 0 });
  try {
    const cleanup = route.handler(params, viewEl);
    currentCleanup = cleanup ?? null;
  } catch (err) {
    viewEl.appendChild(
      document.createElement('div')
    );
    const box = document.createElement('div');
    box.className = 'card error-card';
    box.textContent = `页面渲染失败：${err instanceof Error ? err.message : String(err)}`;
    viewEl.appendChild(box);
    console.error('[router] page error', err);
  }
}

export function startRouter(view: HTMLElement, nav: HTMLElement): void {
  viewEl = view;
  navEl = nav;
  window.addEventListener('hashchange', render);
  render();
}

/** 路由内跳转并带上查询参数 */
export function goPage(path: string, query?: Record<string, string>): void {
  const qs = query ? '?' + new URLSearchParams(query).toString() : '';
  navigate(`#${path}${qs}`);
}
