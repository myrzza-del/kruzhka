// Разовые события (решение 124): строка в расписании дня, окно события, форма.
// Отметок «Был / Не был» нет: событие можно отменить или удалить. Оплата — платёж в «Оплатах».

import { isTimeString } from '../core/dates.js';
import { formatMoney, parseMoney } from '../core/money.js';
import { createEvent, deleteEvent, eventPayment, previewDeleteEvent, setEventCancelled, updateEvent } from '../domain/events.js';
import { isActive } from '../domain/clubs.js';
import { formatDay, formatDayYear } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { makeForm, radioField, selectField, textAreaField, textField } from '../ui/form.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';
import { amountError, amountInputValue, cleanNote, dateError } from '../ui/validate.js';
import { childDot, childTone } from './childColor.js';
import { openChildForm } from './childForm.js';
import { openPaymentDetails } from './paymentDetails.js';
import { shareEvent } from './shareSheets.js';

const len = (s) => [...cleanNote(s)].length;

/** «1 500 ₽ до 20 декабря» или «1 500 ₽ · оплачено». */
export function eventPayText(p) {
  if (!p) return null;
  return p.paidDate ? `${formatMoney(p.amount)} · оплачено` : `${formatMoney(p.amount)} до ${formatDay(p.dueDate)}`;
}

/** Строка события в списке дня (Главная, «Занятия»). */
export function eventRow(ctx, ev) {
  const child = ctx.store.get('children', ev.childId);
  const pay = eventPayText(eventPayment(ctx.store.all('payments'), ev.id));
  return h('li', { class: ['row', 'row--lesson', 'row--event', ...childTone(child), ev.cancelled ? 'is-off' : null], 'data-event': ev.id },
    h('p', { class: 'row__time', text: ev.time }),
    h('div', { class: 'row__main' },
      h('p', { class: 'row__title' }, ev.title, h('span', { class: 'badge badge--event', text: 'Событие' })),
      h('p', { class: 'row__meta' }, childDot(child), [child?.name, ev.place].filter(Boolean).join(' · ')),
      pay ? h('p', { class: 'row__meta', 'data-role': 'event-pay', text: `Оплата: ${pay}` }) : null,
      ev.comment ? h('p', { class: 'row__comment', 'data-role': 'event-comment', text: ev.comment }) : null),
    ev.cancelled ? h('p', { class: 'row__note', 'data-role': 'event-cancelled', text: 'Событие отменено' }) : null,
    h('div', { class: 'row__buttons' },
      h('button', {
        type: 'button', class: 'btn btn--ghost row__move', 'data-key': `event-${ev.id}-open`, 'aria-label': `Подробнее: ${ev.title}`,
        on: { click: () => openEventDetails(ctx, ev.id) },
      }, 'Подробнее'),
      ev.cancelled ? null : h('button', {
        type: 'button', class: 'btn btn--ghost row__move', 'data-key': `event-${ev.id}-share`, 'aria-label': `Поделиться: ${ev.title}`,
        on: { click: () => shareEvent(ctx, ev.id) },
      }, 'Поделиться')));
}

async function confirmDelete(ctx, ev) {
  const { payment, unpaid } = await ctx.store.transact((tx) => previewDeleteEvent(tx, ev.id));
  const text = !payment ? 'Событие удалится из расписания.'
    : unpaid ? `Неоплаченный платёж ${formatMoney(payment.amount)} тоже удалится.`
      : 'Оплаченный платёж останется в «Оплатах».';
  const ok = await confirmDialog({ title: `Удалить «${ev.title}»?`, text, okText: 'Удалить', danger: true });
  if (!ok) return false;
  return ctx.act((tx) => deleteEvent(tx, ev.id), 'Событие удалено');
}

export function openEventDetails(ctx, eventId) {
  const ev = ctx.store.get('events', eventId);
  if (!ev) return null;
  const child = ctx.store.get('children', ev.childId);
  const payment = eventPayment(ctx.store.all('payments'), ev.id);
  const row = (label, value) => (value ? h('div', { class: 'details__row' }, h('dt', { text: label }), h('dd', { text: value })) : null);
  return openSheet({
    title: ev.title,
    content: (layer) => h('div', { class: 'details' },
      h('p', { class: 'details__amount', 'data-role': 'event-when', text: `${formatDayYear(ev.date)}, ${ev.time}` }),
      ev.cancelled ? h('p', { class: 'sheet__text', 'data-role': 'event-cancelled', text: 'Событие отменено.' }) : null,
      h('dl', { class: 'details__list' },
        row('Ребёнок', child?.name),
        row('Место', ev.place),
        row('Комментарий', ev.comment),
        row('Оплата', eventPayText(payment) ?? 'нет')),
      h('div', { class: 'sheet__actions' },
        payment ? h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'event-payment', on: { click: () => { layer.close(); openPaymentDetails(ctx, payment.id); } } }, 'Открыть платёж') : null,
        ev.cancelled ? null : h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'event-share', on: { click: () => shareEvent(ctx, ev.id) } }, 'Поделиться'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'event-edit', on: { click: () => { layer.close(); openEventForm(ctx, ev); } } }, 'Редактировать'),
        h('button', {
          type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'event-cancel',
          on: {
            click: async () => {
              const text = ev.cancelled ? 'Событие снова в расписании' : (payment && !payment.paidDate ? 'Событие отменено. Платёж остался в «Оплатах»' : 'Событие отменено');
              if (await ctx.act((tx) => setEventCancelled(tx, ev.id, !ev.cancelled), text)) layer.close();
            },
          },
        }, ev.cancelled ? 'Вернуть в расписание' : 'Отменить событие'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--danger-text btn--wide', 'data-key': 'event-delete', on: { click: async () => { if (await confirmDelete(ctx, ev)) layer.close(); } } }, 'Удалить'))),
  });
}

export function validateEvent(v, { withPay }) {
  const errors = {};
  if (!v.childId) errors.childId = 'Выберите ребёнка';
  if (len(v.title) === 0) errors.title = 'Введите название, например «Врач»';
  else if (len(v.title) > 60) errors.title = 'Не длиннее 60 символов';
  const d = dateError(v.date, 'Укажите дату');
  if (d) errors.date = d;
  if (!isTimeString(v.time)) errors.time = 'Укажите время';
  if (len(v.place) > 100) errors.place = 'Не длиннее 100 символов';
  if (len(v.comment) > 200) errors.comment = 'Не длиннее 200 символов';
  if (withPay && v.pay === 'yes') {
    const a = amountError(v.amount);
    if (a) errors.amount = a;
    const due = dateError(v.dueDate, 'Укажите срок оплаты');
    if (due) errors.dueDate = due;
  }
  return errors;
}

/**
 * Форма события. ev — для правки; date — день по умолчанию для нового.
 */
export function openEventForm(ctx, ev = null, { date = null } = {}) {
  const children = ctx.store.all('children').filter((c) => isActive(c) || c.id === ev?.childId);
  if (children.length === 0) {
    showToast('Сначала добавьте ребёнка');
    openChildForm(ctx);
    return null;
  }
  const payment = ev ? eventPayment(ctx.store.all('payments'), ev.id) : null;
  const paid = Boolean(payment?.paidDate);
  const day = ev?.date ?? date ?? ctx.today();
  const fields = {
    childId: selectField({
      label: 'Ребёнок', name: 'childId', value: ev?.childId ?? (children.length === 1 ? children[0].id : ''),
      options: [{ value: '', label: 'Выберите' }, ...children.map((c) => ({ value: c.id, label: c.name }))],
    }),
    title: textField({ label: 'Название', name: 'title', value: ev?.title ?? '', hint: 'Например: врач, мастер-класс, экскурсия' }),
    date: textField({ label: 'Дата', name: 'date', type: 'date', value: day }),
    time: textField({ label: 'Время', name: 'time', type: 'time', value: ev?.time ?? '' }),
    place: textField({ label: 'Место', name: 'place', value: ev?.place ?? '', hint: 'Необязательно, например адрес; до 100 символов' }),
    comment: textAreaField({ label: 'Комментарий', name: 'comment', value: ev?.comment ?? '', rows: 2, hint: 'Необязательно, до 200 символов' }),
  };
  if (!paid) {
    fields.pay = radioField({ label: 'Оплата', name: 'pay', value: payment ? 'yes' : 'no', options: [{ value: 'no', label: 'Нет' }, { value: 'yes', label: 'Есть' }] });
    fields.amount = textField({ label: 'Сумма, ₽', name: 'amount', inputmode: 'decimal', value: payment ? amountInputValue(payment.amount) : '' });
    fields.dueDate = textField({ label: 'Оплатить до', name: 'dueDate', type: 'date', value: payment?.dueDate ?? day, hint: 'Платёж появится в «Оплатах», напоминание — как у других платежей' });
    const sync = () => {
      const on = fields.pay.value() === 'yes';
      fields.amount.el.hidden = !on;
      fields.dueDate.el.hidden = !on;
    };
    fields.pay.el.addEventListener('change', sync);
    sync();
    // Пока срок не трогали — он следует за датой события.
    let dueTouched = Boolean(payment);
    fields.dueDate.input.addEventListener('input', () => { dueTouched = true; });
    fields.date.input.addEventListener('change', () => { if (!dueTouched) fields.dueDate.input.value = fields.date.input.value; });
  }
  if (ev) fields.childId.input.disabled = true;
  return openSheet({
    title: ev ? 'Событие' : 'Новое событие',
    content: (layer) => makeForm({
      fields,
      extra: paid ? h('p', { class: 'form__note', 'data-role': 'event-paid-note', text: `Оплачено ${formatMoney(payment.amount)} — платёж не меняется.` })
        : ev ? h('p', { class: 'form__note', text: 'Ребёнка после создания изменить нельзя.' }) : null,
      validate: (v) => validateEvent(v, { withPay: !paid }),
      onSubmit: async (v) => {
        const data = { title: cleanNote(v.title), date: v.date, time: v.time, place: cleanNote(v.place), comment: cleanNote(v.comment) };
        const pay = !paid && v.pay === 'yes' ? { amount: parseMoney(v.amount), dueDate: v.dueDate } : null;
        const ok = await ctx.act((tx) => (ev ? updateEvent(tx, ev.id, data, pay) : createEvent(tx, { ...data, childId: v.childId }, pay)),
          ev ? 'Сохранено' : (pay ? 'Событие добавлено, платёж — в «Оплатах»' : 'Событие добавлено'));
        if (ok) layer.close();
      },
    }),
  });
}
