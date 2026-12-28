// Разовые события (решение 124): врач, мастер-класс, экскурсия. Видны вместе с занятиями;
// отметок «Был / Не был» нет — событие можно отменить или удалить. Оплата, если есть, —
// обычный платёж категории «Разовый сбор» со ссылкой eventId.

import { isActive } from './clubs.js';
import { isUnpaid } from './payments.js';
import { DomainError } from './actions.js';

export const EVENT_CATEGORY = 'one_time';

/** События дня у детей не в архиве, по времени. Отменённые тоже (зачёркнуты). */
export function eventsOn(date, events = [], children = []) {
  const active = new Set(children.filter(isActive).map((c) => c.id));
  return events.filter((e) => e.date === date && active.has(e.childId))
    .sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title, 'ru'));
}

/** Неудалённый платёж события или null. */
export function eventPayment(payments, eventId) {
  return payments.find((p) => p.eventId === eventId && p.deletedAt == null) ?? null;
}

const eventFields = (f) => ({ title: f.title, date: f.date, time: f.time, place: f.place ?? '', comment: f.comment ?? '' });

function findEvent(tx, id) {
  const ev = tx.all('events').find((e) => e.id === id);
  if (!ev) throw new DomainError('Событие не найдено');
  return ev;
}

/**
 * Новое событие; pay — { amount, dueDate } или null (без оплаты).
 * @returns {{ event: object, payment: object | null }}
 */
export function createEvent(tx, fields, pay = null) {
  const child = tx.all('children').find((c) => c.id === fields.childId);
  if (!child || !isActive(child)) throw new DomainError('Ребёнок не найден');
  const event = tx.create('events', { childId: child.id, ...eventFields(fields) });
  const payment = pay
    ? tx.create('payments', { title: event.title, childId: child.id, category: EVENT_CATEGORY, amount: pay.amount, dueDate: pay.dueDate, eventId: event.id })
    : null;
  return { event, payment };
}

/**
 * Правка события. pay: { amount, dueDate } — оплата есть, null — оплаты нет.
 * Оплаченный платёж не меняется (кроме названия) и не удаляется.
 */
export function updateEvent(tx, id, fields, pay) {
  const ev = findEvent(tx, id);
  const updated = tx.update('events', ev.id, eventFields(fields));
  const p = eventPayment(tx.all('payments'), ev.id);
  if (p && !isUnpaid(p)) {
    if (p.title !== updated.title) tx.update('payments', p.id, { title: updated.title });
    return updated;
  }
  if (pay && p) tx.update('payments', p.id, { title: updated.title, amount: pay.amount, dueDate: pay.dueDate });
  else if (pay) tx.create('payments', { title: updated.title, childId: ev.childId, category: EVENT_CATEGORY, amount: pay.amount, dueDate: pay.dueDate, eventId: ev.id });
  else if (p) tx.softDelete('payments', p.id);
  return updated;
}

/** «Отменено» и обратно. Платёж не трогается: его удаляют в «Оплатах», если не нужен. */
export function setEventCancelled(tx, id, cancelled) {
  const ev = findEvent(tx, id);
  return tx.update('events', ev.id, { cancelled: Boolean(cancelled) });
}

/** Что будет при удалении: неоплаченный платёж удалится, оплаченный останется. */
export function previewDeleteEvent(tx, id) {
  const ev = findEvent(tx, id);
  const p = eventPayment(tx.all('payments'), ev.id);
  return { payment: p, unpaid: Boolean(p && isUnpaid(p)) };
}

/** Удаление события: неоплаченный платёж удаляется, у оплаченного пропадает ссылка. */
export function deleteEvent(tx, id) {
  const ev = findEvent(tx, id);
  for (const p of tx.all('payments').filter((x) => x.eventId === ev.id)) {
    if (isUnpaid(p)) tx.softDelete('payments', p.id);
    else tx.update('payments', p.id, { eventId: null });
  }
  tx.remove('events', ev.id);
}
