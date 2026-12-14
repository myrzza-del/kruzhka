// Краткое сообщение после действия (раздел 4).
// Окна (<dialog> через showModal) лежат в «верхнем слое» браузера — поверх всего
// остального на странице, — поэтому обычное сообщение оказывалось ПОД открытым окном
// и его не было видно («Удалить» у оплаченного платежа казалось неработающим,
// найдено на телефоне). Сообщение тоже выводится в верхний слой (popover) и каждый раз
// поднимается выше окон. Без поддержки popover (старый WebView) — переносится внутрь
// верхнего открытого окна.

import { h } from './dom.js';

let region = null;
let timer = null;
const hasPopover = () => typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

export function mountToast(root) {
  region = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
  if (hasPopover()) region.popover = 'manual';
  root.append(region);
}

function raise() {
  if (hasPopover()) {
    if (region.matches(':popover-open')) region.hidePopover();
    region.showPopover(); // показанный последним — выше всех в верхнем слое
    return;
  }
  const top = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (region.parentElement !== top) top.append(region);
}

function hide() {
  region.hidden = true;
  region.textContent = '';
  if (hasPopover() && region.matches(':popover-open')) region.hidePopover();
}

export function showToast(text, ms = 2500) {
  if (!region) return;
  clearTimeout(timer);
  region.textContent = String(text);
  region.hidden = false;
  raise();
  timer = setTimeout(hide, ms);
}
