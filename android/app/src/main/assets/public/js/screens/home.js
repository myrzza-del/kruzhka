// Главная (раздел 6).

import { eventRow } from './events.js';
import { eventsOn } from '../domain/events.js';
import { formatMoney } from '../core/money.js';
import { toLocalDateTime } from '../core/dates.js';
import { isActive, lessonsOn, needsMark } from '../domain/clubs.js';
import { greeting } from '../domain/greeting.js';
import { CATEGORY_LABELS, formatDay } from '../domain/labels.js';
import { countdown, monthSummary, nearestPayment, soonAndOverdue } from '../domain/payments.js';
import { reminderSummary } from '../domain/reminders.js';
import { h } from '../ui/dom.js';
import { attendanceControls } from './attendance.js';
import { breakNotes, byTime, lessonComment, lessonMeta } from './lessons.js';
import { childDot, childTone } from './childColor.js';
import { openChildForm } from './childForm.js';
import { openMarkPaid, openPaymentReminder } from './paymentSheets.js';
import { hasCabinet, openCabinet, openPaymentDetails } from './paymentDetails.js';
import { paymentButtonRow } from './payments.js';

function childName(ctx, id) {
  return ctx.store.get('children', id)?.name ?? '';
}

/** kind: 'pay' — блоки об оплатах, 'lessons' — о посещениях (решение 87: разные цвета). */
function section(title, kind, ...content) {
  const id = `sec-${title.replace(/\s+/g, '-')}`;
  return h('section', { class: ['block', 'block--tinted', `block--${kind}`], 'aria-labelledby': id },
    h('h2', { class: 'block__title', id, text: title }),
    ...content);
}

function nearestCard(ctx, p, today) {
  const c = countdown(p, today);
  return h('article', { class: ['card', 'pay-card', `tone-${c.tone}`], 'data-payment': p.id },
    h('p', { class: 'pay-card__meta' }, childDot(ctx.store.get('children', p.childId)), [childName(ctx, p.childId), CATEGORY_LABELS[p.category]].filter(Boolean).join(' · ')),
    h('h3', { class: 'pay-card__title', text: p.title }),
    h('p', { class: 'pay-card__amount', text: formatMoney(p.amount) }),
    h('p', { class: 'pay-card__due' },
      `до ${formatDay(p.dueDate)} · `,
      h('span', { class: ['countdown', `tone-${c.tone}`], 'data-role': 'countdown', text: c.text })),
    h('div', { class: 'pay-card__actions' },
      h('button', {
        type: 'button', class: 'btn btn--primary', 'data-key': `pay-${p.id}`,
        // Есть ссылка — в кабинет, после возврата «Вы оплатили?»; нет — сразу отметка оплаты.
        on: { click: () => { if (hasCabinet(ctx, p)) openCabinet(ctx, p); else openMarkPaid(ctx, p); } },
      }, 'Оплатить'),
      h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': `remind-${p.id}`, on: { click: () => openPaymentReminder(ctx, p) } }, 'Напоминание'),
    ),
  );
}

function reminderStrip(ctx, p) {
  const s = reminderSummary(p, ctx.store.settings(), ctx.now(), ctx.permission());
  return h('div', { class: ['strip', `strip--${s.state}`], 'data-role': 'reminder-strip' },
    h('p', { class: 'strip__text', text: s.text }),
    s.state === 'disabled'
      ? h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': 'enable-reminders', on: { click: () => ctx.enableReminders() } }, 'Включить')
      : null,
  );
}

function lessonRow(ctx, lesson, today) {
  const { club, time, status, movedTo } = lesson;
  const child = ctx.store.get('children', club.childId);
  const due = needsMark(lesson, today, today, toLocalDateTime(ctx.now()).slice(11));
  return h('li', { class: ['row', 'row--lesson', ...childTone(child), due ? 'is-due' : null, status === 'cancelled' || movedTo ? 'is-off' : null], 'data-club': club.id },
    h('p', { class: 'row__time', text: time }),
    h('div', { class: 'row__main' },
      h('p', { class: 'row__title', text: club.title }),
      h('p', { class: 'row__meta' }, childDot(child), lessonMeta(child, club)),
      lessonComment(club)),
    due ? h('p', { class: 'row__due', 'data-role': 'needs-mark', text: 'Занятие прошло — отметьте посещение' }) : null,
    attendanceControls(ctx, { ...lesson, date: today, today, keyPrefix: `att-${club.id}` }),
  );
}

function monthBlock(payments, today) {
  const s = monthSummary(payments, today);
  const percent = Math.round(s.progress * 100);
  return section('Итог месяца', 'pay',
    h('div', { class: 'card month' },
      h('dl', { class: 'month__grid' },
        h('div', {}, h('dt', { text: 'Оплачено' }), h('dd', { 'data-role': 'month-paid', text: formatMoney(s.paid) })),
        h('div', {}, h('dt', { text: 'Осталось оплатить' }), h('dd', { 'data-role': 'month-left', text: formatMoney(s.left) })),
      ),
      h('progress', { class: 'month__bar', max: '100', value: String(percent), 'aria-label': `Оплачено ${percent}%` }),
    ));
}

/** В3: напоминания за сегодня, наступившие, пока приложение было закрыто. */
function missedBlock(ctx) {
  const list = ctx.missed.filter((t) => ctx.store.get('payments', t.paymentId)?.paidDate === null);
  if (list.length === 0) return null;
  return h('section', { class: 'block', 'aria-labelledby': 'sec-missed', 'data-role': 'missed' },
    h('div', { class: 'card missed' },
      h('h2', { class: 'block__title', id: 'sec-missed', text: 'Напоминания за сегодня' }),
      h('ul', { class: 'list' }, list.map((t) => h('li', {},
        h('button', {
          type: 'button', class: 'row row--btn', 'data-key': `missed-${t.id}`,
          on: { click: () => openPaymentDetails(ctx, t.paymentId) },
        }, h('span', { class: 'row__main' }, h('span', { class: 'row__title', text: t.text })))))),
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'missed-ok',
        on: { click: () => { ctx.missed.length = 0; ctx.rerender(); } },
      }, 'Понятно')));
}

export function renderHome(ctx) {
  const today = ctx.today();
  const settings = ctx.store.settings();
  const hello = settings.userName ? `${greeting(ctx.now().getHours())}, ${settings.userName}` : greeting(ctx.now().getHours());
  const header = [
    h('p', { class: 'screen__hello', text: hello }),
    h('h1', { class: 'screen__title', text: 'Главная' }),
  ];

  const children = ctx.store.all('children').filter(isActive);
  if (children.length === 0) {
    return h('section', { class: 'screen', 'data-screen': 'home' }, header,
      h('div', { class: 'card empty' },
        h('h2', { class: 'empty__title', text: 'Добавьте ребёнка' }),
        h('p', { class: 'empty__text', text: 'Потом можно будет вести платежи, кружки и посещения.' }),
        h('button', { type: 'button', class: 'btn btn--primary btn--wide', 'data-key': 'add-child', on: { click: () => openChildForm(ctx) } }, 'Добавить ребёнка'),
      ));
  }

  const payments = ctx.store.all('payments');
  const nearest = nearestPayment(payments, today);
  const soon = nearest ? soonAndOverdue(payments, today, nearest.id) : [];
  const lessons = lessonsOn(today, { clubs: ctx.store.all('clubs'), attendance: ctx.store.all('attendance'), children });
  const away = breakNotes(today, children);
  const events = eventsOn(today, ctx.store.all('events'), children); // решение 124

  return h('section', { class: 'screen', 'data-screen': 'home' }, header,
    missedBlock(ctx),
    section('Ближайший платёж', 'pay',
      nearest
        ? [nearestCard(ctx, nearest, today), reminderStrip(ctx, nearest)]
        : h('div', { class: 'card empty' }, h('p', { class: 'empty__title', text: 'Все платежи закрыты' }))),
    soon.length ? section('Скоро и просрочено', 'pay', h('ul', { class: 'list' }, soon.map((p) => paymentButtonRow(ctx, p, today)))) : null,
    section('Сегодня в расписании', 'lessons',
      away,
      lessons.length || events.length
        ? h('ul', { class: 'list' }, byTime(lessons.map((l) => ({ time: l.time, el: lessonRow(ctx, l, today) })), events.map((e) => ({ time: e.time, el: eventRow(ctx, e) }))))
        : h('p', { class: 'card empty__text', text: 'Сегодня занятий нет' })),
    monthBlock(payments, today),
  );
}
