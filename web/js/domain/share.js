// «Поделиться» картинкой (решение 113): расписание недели для мужа или бабушки и
// карточка оплаты. Здесь — что показать и какой текст отправить вместе с картинкой;
// рисует ui/shareCanvas.js. Пользовательский текст рисуется на холсте как текст.

import { addDays, weekday } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { pluralDays } from '../core/plural.js';
import { lessonsOn } from './clubs.js';
import { eventsOn } from './events.js';
import { formatDay, WEEKDAY_SHORT } from './labels.js';
import { WIDGET_COLORS } from './widget.js';

/** Страница приложения в RuStore (адрес по имени пакета; заработает после публикации). */
export const STORE_URL = 'https://www.rustore.ru/catalog/app/ru.kruzhka.app';
export const FOOTER = 'Собрано в Кружке';

const color = (child) => WIDGET_COLORS[child?.color] ?? '#5f6368';

/** «14–20 декабря», «28 декабря – 3 января». */
export function weekPeriod(monday) {
  const sunday = addDays(monday, 6);
  if (monday.slice(0, 7) === sunday.slice(0, 7)) return `${Number(monday.slice(8))}–${formatDay(sunday)}`;
  return `${formatDay(monday)} – ${formatDay(sunday)}`;
}

/** «Пн, 14 декабря». */
export const dayLabel = (date) => `${WEEKDAY_SHORT[weekday(date) - 1]}, ${formatDay(date)}`;

/**
 * Расписание недели выбранных детей. Отменённые, перенесённые с этого дня занятия
 * и дни каникул и болезни не показываются; перенесённые — в новый день.
 * @returns {{ period: string, days: { date: string, label: string, lessons: object[] }[] }}
 */
export function weekPlan({ children, clubs, attendance, events = [] }, monday, childIds) {
  const chosen = new Set(childIds);
  const byId = new Map(children.map((c) => [c.id, c]));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    const lessons = lessonsOn(date, { clubs, attendance, children })
      .filter((l) => !l.movedTo && l.status !== 'cancelled' && chosen.has(l.club.childId))
      .map((l) => {
        const child = byId.get(l.club.childId);
        return {
          time: l.time,
          title: l.club.title,
          child: child?.name ?? '',
          color: color(child),
          where: l.club.room ? `каб. ${l.club.room}` : (l.club.place ?? ''),
          comment: l.club.comment ?? '', // решение 118
        };
      });
    // Решение 124: разовые события — вместе с занятиями, по времени; отменённые не показываются.
    for (const e of eventsOn(date, events, children)) {
      if (e.cancelled || !chosen.has(e.childId)) continue;
      const child = byId.get(e.childId);
      lessons.push({ time: e.time, title: e.title, child: child?.name ?? '', color: color(child), where: e.place, comment: e.comment });
    }
    lessons.sort((a, b) => a.time.localeCompare(b.time));
    if (lessons.length) days.push({ date, label: dayLabel(date), lessons });
  }
  return { period: weekPeriod(monday), days };
}

export function weekShareText(plan) {
  return `Расписание на неделю, ${plan.period}\n\n${FOOTER}: ${STORE_URL}`;
}

/** «Завтра оплата», «Сегодня срок оплаты», «Через 3 дня оплата», «Оплата просрочена на 2 дня». */
export function paymentWhen(days) {
  if (days < 0) return `Оплата просрочена на ${pluralDays(-days)}`;
  if (days === 0) return 'Сегодня срок оплаты';
  if (days === 1) return 'Завтра оплата';
  return `Через ${pluralDays(days)} оплата`;
}

/** Карточка неоплаченного платежа. */
export function paymentCard(p, child, today, daysLeft) {
  return {
    when: paymentWhen(daysLeft),
    title: p.title,
    amount: formatMoney(p.amount),
    child: child?.name ?? '',
    color: color(child),
    due: `до ${formatDay(p.dueDate)} (${WEEKDAY_SHORT[weekday(p.dueDate) - 1].toLowerCase()})`,
  };
}

/** Текст рядом с карточкой: что, сколько, до какого дня; ссылка на кабинет, если есть. */
export function paymentShareText(card, cabinetUrl = null) {
  const lines = [`${card.when}: ${card.title} — ${card.amount}, ${card.due}`];
  if (cabinetUrl) lines.push(`Кабинет оплаты: ${cabinetUrl}`);
  return `${lines.join('\n')}\n\n${FOOTER}: ${STORE_URL}`;
}

/**
 * Карточка одного занятия (решение 119): когда, что, кто, учреждение, где, преподаватель,
 * комментарий. Пустые поля не показываются.
 */
export function lessonCard(club, child, institution, date, time) {
  const rows = [
    ['Учреждение', institution?.name ?? ''],
    ['Где', [club.place, club.room ? `каб. ${club.room}` : ''].filter(Boolean).join(', ')],
    ['Преподаватель', club.teacher ?? ''],
    ['Комментарий', club.comment ?? ''],
  ].filter(([, value]) => value);
  return { when: `${dayLabel(date)}, ${time}`, title: club.title, child: child?.name ?? '', color: color(child), rows };
}

/** Карточка события (решение 124): как у занятия, поля — место, оплата, комментарий. */
export function eventCard(ev, child, payment) {
  const pay = payment ? (payment.paidDate ? `${formatMoney(payment.amount)}, оплачено` : `${formatMoney(payment.amount)} до ${formatDay(payment.dueDate)}`) : '';
  const rows = [['Где', ev.place], ['Оплата', pay], ['Комментарий', ev.comment]].filter(([, value]) => value);
  return { when: `${dayLabel(ev.date)}, ${ev.time}`, title: ev.title, child: child?.name ?? '', color: color(child), rows, kind: 'Событие' };
}

/** Текст рядом с карточкой занятия. */
export function lessonShareText(card) {
  const lines = [`${card.title} — ${card.when.replace(/^./, (c) => c.toLowerCase())}`];
  if (card.child) lines.push(card.child);
  for (const [label, value] of card.rows) lines.push(`${label}: ${value}`);
  return `${lines.join('\n')}\n\n${FOOTER}: ${STORE_URL}`;
}
