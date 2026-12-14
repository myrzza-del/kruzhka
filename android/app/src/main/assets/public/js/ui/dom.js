// Построение DOM без innerHTML: весь текст попадает в страницу только как текст (раздел 11).

import { safeHttpUrl } from '../core/url.js';

const FORBIDDEN_PROPS = new Set(['html', 'innerHTML', 'outerHTML', 'style', 'srcdoc']);

/**
 * h('button', { class: 'btn', type: 'button', on: { click } }, 'Текст', childNode)
 * Строки среди детей становятся текстовыми узлами. Атрибуты on* запрещены,
 * обработчики передаются только через `on`. href проходит проверку http/https.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (FORBIDDEN_PROPS.has(key) || /^on./i.test(key)) {
      throw new Error(`Недопустимое свойство элемента: ${key}`);
    }
    if (key === 'on') {
      for (const [type, handler] of Object.entries(value)) el.addEventListener(type, handler);
    } else if (key === 'class') {
      el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
    } else if (key === 'text') {
      el.textContent = String(value);
    } else if (key === 'href') {
      const url = safeHttpUrl(value);
      if (!url) throw new Error('Ссылка разрешена только http или https');
      el.setAttribute('href', url);
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else if (child instanceof Node) el.append(child);
    else el.append(document.createTextNode(String(child)));
  }
}

/** Заменяет содержимое элемента. */
export function replaceChildren(el, ...children) {
  el.replaceChildren();
  append(el, children);
}
