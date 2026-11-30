// Окна снизу с затемнением и подтверждения (раздел 4). Все открытые слои лежат в стеке,
// кнопка «Назад» закрывает верхний.

import { h } from './dom.js';

const stack = [];
let onEscape = () => {};
let lastClosedAt = -Infinity;

// Второе нажатие двойного щелчка (например, по «Сохранить») не должно пройти
// на элемент под только что закрывшимся окном — скажем, на нижнее меню.
const DOUBLE_CLICK_GUARD_MS = 600;
globalThis.document?.addEventListener('click', (event) => {
  if (event.detail > 1 && performance.now() - lastClosedAt < DOUBLE_CLICK_GUARD_MS) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

/** Вызывается при Escape внутри окна: решение принимает общий обработчик «Назад». */
export function setEscapeHandler(fn) {
  onEscape = fn;
}

export function layerCount() {
  return stack.length;
}

/** Закрывает верхний слой. Возвращает false, если слоёв нет. */
export function closeTopLayer() {
  const top = stack.at(-1);
  if (!top) return false;
  top.close();
  return true;
}

export function closeAllLayers() {
  while (closeTopLayer()) { /* закрываем по одному */ }
}

function openLayer({ className, labelText, body, onClose }) {
  const titleId = `layer-title-${stack.length + 1}-${Date.now()}`;
  const dialog = h('dialog', { class: ['sheet', className], 'aria-labelledby': titleId });
  const opener = document.activeElement;
  let closed = false;

  const layer = {
    dialog,
    close(result) {
      if (closed) return;
      closed = true;
      const i = stack.indexOf(layer);
      if (i >= 0) stack.splice(i, 1);
      dialog.close();
      dialog.remove();
      lastClosedAt = performance.now();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      onClose?.(result);
    },
  };

  dialog.append(h('h2', { class: 'sheet__title', id: titleId, text: labelText }), body(layer));
  // Escape по умолчанию закрывает dialog в обход стека; направляем его в общий «Назад».
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    onEscape();
  });
  // Нажатие на затемнение вокруг окна закрывает его.
  // Щелчок по отступам самого окна тоже приходит с target === dialog, поэтому сверяем координаты.
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside = event.clientX >= r.left && event.clientX <= r.right
      && event.clientY >= r.top && event.clientY <= r.bottom;
    if (!inside) layer.close();
  });

  document.body.append(dialog);
  stack.push(layer);
  dialog.showModal();
  return layer;
}

/**
 * Окно снизу. content(layer) возвращает узел содержимого.
 * @returns {{ close: (result?: unknown) => void, dialog: HTMLDialogElement }}
 */
export function openSheet({ title, content, onClose }) {
  return openLayer({ className: 'sheet--bottom', labelText: title, body: content, onClose });
}

/**
 * Подтверждение. Возвращает Promise<boolean>.
 */
export function confirmDialog({ title, text, okText = 'Да', cancelText = 'Отмена', danger = false, dismissResult = false }) {
  return new Promise((resolve) => {
    openLayer({
      className: 'sheet--confirm',
      labelText: title,
      // Закрыли без выбора («Назад», затемнение) — dismissResult; кнопки — true/false.
      onClose: (result) => resolve(result === undefined ? dismissResult : result === true),
      body: (layer) => h('div', { class: 'sheet__body' },
        text ? h('p', { class: 'sheet__text', text }) : null,
        h('div', { class: 'sheet__actions' },
          h('button', { type: 'button', class: ['btn', danger ? 'btn--danger' : 'btn--primary', 'btn--wide'], on: { click: () => layer.close(true) } }, okText),
          h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => layer.close(false) } }, cancelText),
        ),
      ),
    });
  });
}
