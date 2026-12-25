// «Ещё» → «Виджет» (решения 110 и 122): по кнопке на каждый размер виджета и состояние —
// видит ли Android виджет. Только на телефоне (в браузере виджета нет).

import { reportError } from '../core/errors.js';
import { h } from '../ui/dom.js';
import { openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';

/** Размеры виджета (решение 122). Старая оболочка знает только «today». */
export const WIDGET_KINDS = [
  { kind: 'today', title: 'Занятия на сегодня', size: '3×2' },
  { kind: 'next', title: 'Ближайшее занятие', size: '2×1' },
  { kind: 'week', title: 'Занятия на неделю', size: '4×3' },
];

export const widgetManual = (title = 'Занятия на сегодня') => `Долгое нажатие на рабочий стол → «Виджеты» → «Кружка» → «${title}».`;
export const WIDGET_MANUAL = widgetManual();

/** Состояние одного размера из ответа оболочки; null — оболочка этот размер не знает. */
export function kindStatus(s, kind) {
  if (!s) return null;
  if (s.kinds) return s.kinds[kind] ? { ...s.kinds[kind], pinSupported: s.pinSupported } : null;
  return kind === 'today' ? s : null;
}

/** Текст состояния: { registered, pinSupported, placed } → строка. */
export function widgetStatusText(s) {
  if (!s) return '';
  if (!s.registered) return 'Android не видит виджет приложения';
  if (s.placed > 0) return `На экране: ${s.placed}`;
  return 'На экране виджета нет';
}

function openManual(status, title) {
  openSheet({
    title: 'Добавить виджет',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text', text: 'Телефон не даёт приложению поставить виджет само. Добавьте его вручную:' }),
      h('p', { class: 'sheet__text', 'data-role': 'widget-manual', text: widgetManual(title) }),
      h('p', { class: 'sheet__text', 'data-role': 'widget-diag', text: `Для разработчика. ${widgetStatusText(status) || 'Состояние неизвестно'}. Запрос на добавление не поддерживается.` }),
      h('div', { class: 'sheet__actions' },
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'widget-ok', on: { click: () => layer.close() } }, 'Понятно'))),
  });
}

export function widgetBlock(ctx) {
  const widget = ctx.platform.widget;
  if (!widget?.status) return null;
  const list = h('ul', { class: 'list' });
  const rows = WIDGET_KINDS.map(({ kind, title, size }) => {
    const meta = h('span', { class: 'row__meta', 'data-role': 'widget-status', 'data-kind': kind, text: 'Проверяю…' });
    const row = { kind, title, meta, status: null };
    const add = async () => {
      try {
        const { requested } = await widget.pin(kind);
        if (requested) showToast('Подтвердите добавление на экране телефона');
        else openManual(row.status, title);
      } catch (e) {
        reportError(e, 'Не удалось добавить виджет.');
      }
    };
    row.li = h('li', { hidden: kind !== 'today' },
      h('button', { type: 'button', class: ['row', 'row--btn'], 'data-key': `widget-add-${kind}`, 'data-role': 'widget-add', 'data-kind': kind, on: { click: add } },
        h('span', { class: 'row__main' },
          h('span', { class: 'row__title', text: `Добавить «${title}» (${size})` }),
          meta)));
    list.append(row.li);
    return row;
  });
  (async () => {
    try {
      const status = await widget.status();
      for (const row of rows) {
        row.status = kindStatus(status, row.kind);
        row.li.hidden = row.status === null;
        row.meta.textContent = widgetStatusText(row.status);
      }
    } catch (e) {
      for (const row of rows) row.meta.textContent = '';
      reportError(e, 'Не удалось узнать состояние виджета.');
    }
  })();
  return h('section', { class: 'block', 'aria-labelledby': 'sec-widget' },
    h('div', { class: 'block__head' }, h('h2', { class: 'block__title', id: 'sec-widget', text: 'Виджеты' })),
    list);
}
