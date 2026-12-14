// «Ещё» → «Виджет» (решение 110): кнопка «Добавить виджет на главный экран» и состояние —
// видит ли Android виджет. Только на телефоне (в браузере виджета нет).

import { reportError } from '../core/errors.js';
import { h } from '../ui/dom.js';
import { openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';

export const WIDGET_MANUAL = 'Долгое нажатие на рабочий стол → «Виджеты» → «Кружка» → «Занятия на сегодня».';

/** Текст состояния: { registered, pinSupported, placed } → строка. */
export function widgetStatusText(s) {
  if (!s) return '';
  if (!s.registered) return 'Android не видит виджет приложения';
  if (s.placed > 0) return `На экране: ${s.placed}`;
  return 'На экране виджета нет';
}

function openManual(status) {
  openSheet({
    title: 'Добавить виджет',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text', text: 'Телефон не даёт приложению поставить виджет само. Добавьте его вручную:' }),
      h('p', { class: 'sheet__text', 'data-role': 'widget-manual', text: WIDGET_MANUAL }),
      h('p', { class: 'sheet__text', 'data-role': 'widget-diag', text: `Для разработчика. ${widgetStatusText(status) || 'Состояние неизвестно'}. Запрос на добавление не поддерживается.` }),
      h('div', { class: 'sheet__actions' },
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'widget-ok', on: { click: () => layer.close() } }, 'Понятно'))),
  });
}

export function widgetBlock(ctx) {
  const widget = ctx.platform.widget;
  if (!widget?.status) return null;
  const meta = h('span', { class: 'row__meta', 'data-role': 'widget-status', text: 'Проверяю…' });
  let status = null;
  const load = async () => {
    try {
      status = await widget.status();
      meta.textContent = widgetStatusText(status);
    } catch (e) {
      meta.textContent = '';
      reportError(e, 'Не удалось узнать состояние виджета.');
    }
  };
  load();
  const add = async () => {
    try {
      const { requested } = await widget.pin();
      if (requested) showToast('Подтвердите добавление на экране телефона');
      else openManual(status);
    } catch (e) {
      reportError(e, 'Не удалось добавить виджет.');
    }
  };
  return h('section', { class: 'block', 'aria-labelledby': 'sec-widget' },
    h('div', { class: 'block__head' }, h('h2', { class: 'block__title', id: 'sec-widget', text: 'Виджет' })),
    h('ul', { class: 'list' }, h('li', {},
      h('button', { type: 'button', class: ['row', 'row--btn'], 'data-key': 'widget-add', 'data-role': 'widget-add', on: { click: add } },
        h('span', { class: 'row__main' },
          h('span', { class: 'row__title', text: 'Добавить виджет «Занятия на сегодня»' }),
          meta)))));
}
