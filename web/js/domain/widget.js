// Виджет «Занятия на сегодня» (решение 108). Приложение заранее считает занятия на
// WIDGET_DAYS дней вперёд и передаёт их виджету одной строкой JSON; виджет сам
// выбирает сегодняшний день, так что после полуночи он верен и без запуска приложения.
// Отметок «Был / Не был» в виджете нет (решение владельца).

import { addDays } from '../core/dates.js';
import { lessonsOn } from './clubs.js';
import { eventsOn } from './events.js';

export const WIDGET_DAYS = 14;

/** Цвета детей — те же, что у точек в приложении (app.css, .child-dot--*). */
export const WIDGET_COLORS = {
  red: '#d32f2f', orange: '#e65100', yellow: '#a67c00', green: '#2e7d32',
  lightblue: '#0288d1', blue: '#283593', violet: '#7b1fa2',
};

/**
 * @param {{ children: object[], clubs: object[], attendance: object[] }} data — без удалённых
 * @param {string} today — «ГГГГ-ММ-ДД»
 * @returns {{ v: 1, from: string, children: object[], days: Record<string, object[]> }}
 */
export function widgetSnapshot({ children, clubs, attendance, events = [] }, today, days = WIDGET_DAYS) {
  const out = {};
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    // Отменённые и перенесённые с этого дня занятия, а также дни каникул и болезни не показываются.
    out[date] = lessonsOn(date, { clubs, attendance, children })
      .filter((l) => !l.movedTo && l.status !== 'cancelled')
      .map((l) => ({ child: l.club.childId, time: l.time, title: l.club.title, room: l.club.room ?? '' }))
      // Решение 124: разовые события — тем же видом строки; отменённые не показываются.
      .concat(eventsOn(date, events, children).filter((e) => !e.cancelled).map((e) => ({ child: e.childId, time: e.time, title: e.title, room: '' })))
      .sort((a, b) => a.time.localeCompare(b.time));
  }
  return {
    v: 1,
    from: today,
    children: children.map((c) => ({ id: c.id, name: c.name, color: WIDGET_COLORS[c.color] ?? '#5f6368' })),
    days: out,
  };
}
