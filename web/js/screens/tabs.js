// Четыре вкладки (разделы 1 и 4). Содержимое экранов появится на шаге 5.

import { h } from '../ui/dom.js';

export const TABS = [
  { id: 'home', label: 'Главная' },
  { id: 'payments', label: 'Оплаты' },
  { id: 'lessons', label: 'Занятия' },
  { id: 'more', label: 'Ещё' },
];

/** Пока экраны пустые: только заголовок. */
export function renderTab(id) {
  const tab = TABS.find((t) => t.id === id);
  return h('section', { class: 'screen', 'data-screen': id },
    h('h1', { class: 'screen__title', text: tab.label }),
  );
}
