// Краткое сообщение после действия (раздел 4).

import { h } from './dom.js';

let region = null;
let timer = null;

export function mountToast(root) {
  region = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
  root.append(region);
}

export function showToast(text, ms = 2500) {
  if (!region) return;
  clearTimeout(timer);
  region.textContent = String(text);
  region.hidden = false;
  timer = setTimeout(() => {
    region.hidden = true;
    region.textContent = '';
  }, ms);
}
