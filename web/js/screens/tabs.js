// Четыре вкладки (разделы 1 и 4).

import { h } from '../ui/dom.js';
import { renderHome } from './home.js';
import { renderLessons } from './lessons.js';
import { renderPayments } from './payments.js';

export const TABS = [
  { id: 'home', label: 'Главная' },
  { id: 'payments', label: 'Оплаты' },
  { id: 'lessons', label: 'Занятия' },
  { id: 'more', label: 'Ещё' },
];

const RENDERERS = { home: renderHome, payments: renderPayments, lessons: renderLessons };

/** Экраны, которых ещё нет (подшаги 5б–5г), показывают только заголовок. */
export function renderTab(id, ctx) {
  if (RENDERERS[id]) return RENDERERS[id](ctx);
  const tab = TABS.find((t) => t.id === id);
  return h('section', { class: 'screen', 'data-screen': id },
    h('h1', { class: 'screen__title', text: tab.label }),
  );
}
