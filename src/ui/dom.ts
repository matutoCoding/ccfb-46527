// 极简 hyperscript DOM 辅助（无框架）。

export type Child = Node | string | number | null | undefined | false;

export interface HProps {
  class?: string;
  className?: string;
  /** 样式：字符串或键值对象；数字值对长度属性自动补 px，无单位属性（zIndex/opacity/lineHeight…）保持无单位 */
  style?: string | Record<string, string | number>;
  dataset?: Record<string, string | number | boolean>;
  html?: string;
  text?: string;
  attrs?: Record<string, string | number | boolean>;
  on?: Record<string, EventListenerOrEventListenerObject>;
  [key: string]: unknown;
}

/** 数字样式值不需要 px 的属性 */
const UNITLESS_STYLE = new Set([
  'zIndex', 'opacity', 'flexGrow', 'flexShrink', 'fontWeight', 'lineHeight', 'zoom',
  'order', 'gridColumn', 'gridRow', 'scale', 'aspectRatio', 'columnCount', 'tabSize',
]);

const PROP_KEYS = new Set([
  'value', 'checked', 'disabled', 'href', 'src', 'type', 'min', 'max', 'step',
  'placeholder', 'title', 'id', 'name', 'rows', 'cols', 'open', 'required',
  'multiple', 'accept', 'for', 'role', 'ariaLabel', 'aria-label', 'spellcheck',
  'autocomplete', 'cols', 'maxlength', 'minlength', 'pattern', 'readonly', 'selected',
]);

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: HProps | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  applyProps(el, props);
  appendChildren(el, children);
  return el;
}

/** SVG 元素 */
export function hs<K extends keyof SVGElementTagNameMap>(
  tag: K,
  props?: HProps | null,
  ...children: Child[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag) as SVGElementTagNameMap[K];
  applyProps(el as unknown as HTMLElement, props);
  appendChildren(el as unknown as HTMLElement, children);
  return el;
}

function applyProps(el: HTMLElement | SVGElement, props?: HProps | null): void {
  if (!props) return;
  for (const [key, raw] of Object.entries(props)) {
    if (raw === null || raw === undefined || raw === false) continue;
    if (key === 'class' || key === 'className') {
      el.setAttribute('class', String(raw));
    } else if (key === 'style') {
      if (typeof raw === 'string') el.setAttribute('style', raw);
      else {
        const style = (el as HTMLElement).style as unknown as Record<string, string>;
        for (const [sk, sv] of Object.entries(raw as Record<string, string | number>)) {
          if (typeof sv === 'number' && !UNITLESS_STYLE.has(sk)) style[sk] = `${sv}px`;
          else style[sk] = String(sv);
        }
      }
    } else if (key === 'dataset') {
      Object.assign(el.dataset, raw);
    } else if (key === 'html') {
      el.innerHTML = String(raw);
    } else if (key === 'text') {
      el.textContent = String(raw);
    } else if (key === 'on' && typeof raw === 'object') {
      for (const [evt, handler] of Object.entries(raw as Record<string, EventListener>)) {
        el.addEventListener(evt, handler);
      }
    } else if (key.startsWith('on') && typeof raw === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), raw as EventListener);
    } else if (key === 'attrs' && typeof raw === 'object') {
      for (const [ak, av] of Object.entries(raw as Record<string, string | number | boolean>)) {
        el.setAttribute(ak, String(av));
      }
    } else if (key === 'ariaLabel' || key === 'aria-label') {
      el.setAttribute('aria-label', String(raw));
    } else if (PROP_KEYS.has(key) && key in el) {
      try {
        (el as unknown as Record<string, unknown>)[key] = raw;
      } catch {
        el.setAttribute(key, String(raw));
      }
    } else if (key.startsWith('data-') || key.startsWith('aria-')) {
      el.setAttribute(key, String(raw));
    } else {
      // 未知属性：能赋值就赋值，否则 setAttribute
      if (key in el && typeof raw !== 'object') {
        try {
          (el as unknown as Record<string, unknown>)[key] = raw;
          continue;
        } catch {
          /* fallthrough */
        }
      }
      el.setAttribute(key, String(raw));
    }
  }
}

export function appendChildren(el: Element, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el: Element): void {
  el.replaceChildren();
}

/** 显示一个元素并返回移除函数 */
export function mount(parent: Element, node: Element): () => void {
  parent.appendChild(node);
  return () => node.remove();
}

/** 下载文本文件 */
export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 下载 dataURL 图片 */
export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
