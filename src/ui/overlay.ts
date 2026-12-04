// 轻量 Toast 与模态框。

import { h } from './dom';

let toastHost: HTMLDivElement | null = null;

function ensureToastHost(): HTMLDivElement {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host', attrs: { 'aria-live': 'polite' } });
    document.body.appendChild(toastHost);
  }
  return toastHost;
}

export function toast(message: string, type: 'info' | 'success' | 'error' = 'info', durationMs = 3200): void {
  const host = ensureToastHost();
  const node = h('div', { class: `toast toast-${type}` }, message);
  host.appendChild(node);
  requestAnimationFrame(() => node.classList.add('show'));
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 300);
  }, durationMs);
}

export interface ModalHandle {
  close: () => void;
  body: HTMLDivElement;
}

/** 打开模态框；返回句柄，actions 为底部按钮 */
export function openModal(title: string, content: Node | string, actions?: Array<{
  label: string;
  variant?: 'primary' | 'ghost' | 'danger';
  onClick?: (handle: ModalHandle) => void;
}>): ModalHandle {
  const overlay = h('div', { class: 'modal-overlay' });
  const body = h('div', { class: 'modal-body' });
  const close = (): void => {
    overlay.classList.remove('show');
    setTimeout(() => overlay.remove(), 180);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  const header = h('div', { class: 'modal-head' },
    h('h3', { text: title }),
    h('button', {
      class: 'icon-btn',
      attrs: { 'aria-label': '关闭' },
      onClick: close,
    }, '✕'),
  );
  const contentWrap = h('div', { class: 'modal-content' }, typeof content === 'string' ? h('p', { text: content }) : content);
  body.append(header, contentWrap);

  const handle: ModalHandle = { close, body: contentWrap };
  if (actions && actions.length) {
    const foot = h('div', { class: 'modal-foot' });
    for (const a of actions) {
      foot.appendChild(h('button', {
        class: `btn btn-${a.variant ?? 'ghost'}`,
        onClick: () => a.onClick?.(handle),
      }, a.label));
    }
    body.appendChild(foot);
  }
  overlay.appendChild(body);
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  return handle;
}

/** 确认对话框（Promise 化） */
export function confirmDialog(title: string, message: string, confirmLabel = '确认删除'): Promise<boolean> {
  return new Promise((resolve) => {
    const m = openModal(title, message, [
      { label: '取消', variant: 'ghost', onClick: (h2) => { h2.close(); resolve(false); } },
      {
        label: confirmLabel,
        variant: 'danger',
        onClick: (h2) => { h2.close(); resolve(true); },
      },
    ]);
    void m;
  });
}
