// Решение 124: разовые события — создание, оплата, правка, отмена, удаление, видимость.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../web/js/data/store.js';
import { validateState } from '../../web/js/data/schema.js';
import { archiveChild, markPaid, deletePayment } from '../../web/js/domain/actions.js';
import { createEvent, deleteEvent, eventPayment, eventsOn, previewDeleteEvent, setEventCancelled, updateEvent } from '../../web/js/domain/events.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

async function setup() {
  const store = createStore({ storage: memoryStorage(), clock: fakeClock('2026-12-09T07:00:00.000Z') });
  await store.load();
  const masha = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  const petya = await store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'school' }));
  return { store, masha, petya };
}
const DOCTOR = { title: 'Врач', date: '2026-12-16', time: '10:30', place: 'Поликлиника № 2', comment: 'Взять полис' };
const valid = (store) => validateState(store.snapshot());

test('событие без оплаты: видно в свой день по времени, у ребёнка в архиве — не видно', async () => {
  const { store, masha, petya } = await setup();
  await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }));
  await store.transact((tx) => createEvent(tx, { childId: petya.id, title: 'Мастер-класс', date: '2026-12-16', time: '09:00' }));
  const on = (d) => eventsOn(d, store.all('events'), store.all('children')).map((e) => `${e.time} ${e.title}`);
  assert.deepEqual(on('2026-12-16'), ['09:00 Мастер-класс', '10:30 Врач']);
  assert.deepEqual(on('2026-12-17'), []);
  assert.equal(store.all('payments').length, 0, 'без оплаты платежа нет');
  await store.transact((tx) => archiveChild(tx, petya.id, '2026-12-10T00:00:00.000Z'));
  assert.deepEqual(on('2026-12-16'), ['10:30 Врач']);
  assert.deepEqual(valid(store), []);
});

test('событие с оплатой: обычный платёж «Разовый сбор» с напоминанием; правка меняет неоплаченный', async () => {
  const { store, masha } = await setup();
  const { event, payment } = await store.transact((tx) => createEvent(tx, { childId: masha.id, title: 'Мастер-класс', date: '2026-12-20', time: '12:00' }, { amount: 150000, dueDate: '2026-12-20' }));
  assert.deepEqual([payment.title, payment.category, payment.amount, payment.dueDate, payment.remind, payment.eventId, payment.childId],
    ['Мастер-класс', 'one_time', 150000, '2026-12-20', true, event.id, masha.id]);
  await store.transact((tx) => updateEvent(tx, event.id, { title: 'Мастер-класс по лепке', date: '2026-12-21', time: '12:00' }, { amount: 180000, dueDate: '2026-12-19' }));
  const p = eventPayment(store.all('payments'), event.id);
  assert.deepEqual([p.title, p.amount, p.dueDate], ['Мастер-класс по лепке', 180000, '2026-12-19']);
  // «Оплата: нет» — неоплаченный платёж удаляется; снова «есть» — новый.
  await store.transact((tx) => updateEvent(tx, event.id, { title: 'Мастер-класс по лепке', date: '2026-12-21', time: '12:00' }, null));
  assert.equal(eventPayment(store.all('payments'), event.id), null);
  await store.transact((tx) => updateEvent(tx, event.id, { title: 'Мастер-класс по лепке', date: '2026-12-21', time: '12:00' }, { amount: 100000, dueDate: '2026-12-21' }));
  assert.equal(eventPayment(store.all('payments'), event.id).amount, 100000);
  assert.deepEqual(valid(store), []);
});

test('оплаченный платёж события правкой не меняется и не удаляется (только название)', async () => {
  const { store, masha } = await setup();
  const { event, payment } = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  await store.transact((tx) => markPaid(tx, payment.id, '2026-12-10'));
  await store.transact((tx) => updateEvent(tx, event.id, { ...DOCTOR, title: 'Лор' }, null));
  const p = store.get('payments', payment.id);
  assert.deepEqual([p.title, p.amount, p.paidDate, p.deletedAt], ['Лор', 50000, '2026-12-10', null]);
});

test('«Отменено» и обратно; платёж при отмене остаётся', async () => {
  const { store, masha } = await setup();
  const { event, payment } = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  await store.transact((tx) => setEventCancelled(tx, event.id, true));
  assert.equal(store.get('events', event.id).cancelled, true);
  assert.equal(eventsOn('2026-12-16', store.all('events'), store.all('children')).length, 1, 'отменённое видно (зачёркнутым)');
  assert.ok(store.get('payments', payment.id).deletedAt === null);
  await store.transact((tx) => setEventCancelled(tx, event.id, false));
  assert.equal(store.get('events', event.id).cancelled, false);
});

test('удаление: неоплаченный платёж удаляется; оплаченный остаётся без ссылки; данные целы', async () => {
  const { store, masha } = await setup();
  const a = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  assert.equal((await store.transact((tx) => previewDeleteEvent(tx, a.event.id))).unpaid, true);
  await store.transact((tx) => deleteEvent(tx, a.event.id));
  assert.equal(store.all('events').length, 0);
  assert.equal(store.all('payments').length, 0, 'неоплаченный удалён');
  const b = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  await store.transact((tx) => markPaid(tx, b.payment.id, '2026-12-10'));
  await store.transact((tx) => deleteEvent(tx, b.event.id));
  assert.deepEqual([store.get('payments', b.payment.id).eventId, store.get('payments', b.payment.id).paidDate], [null, '2026-12-10']);
  assert.deepEqual(valid(store), [], 'удалённый платёж со ссылкой на удалённое событие — не ошибка');
  // Платёж удалили в «Оплатах» — событие осталось, без оплаты.
  const c = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  await store.transact((tx) => deletePayment(tx, c.payment.id));
  assert.equal(eventPayment(store.all('payments'), c.event.id), null);
  assert.ok(store.get('events', c.event.id));
});

test('проверка: поля события, ребёнок события и платежа совпадает, платёж не кружка и события сразу', async () => {
  const { store, masha, petya } = await setup();
  await assert.rejects(store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR, title: '' })), /проверку/);
  await assert.rejects(store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR, time: '25:00' })), /проверку/);
  await assert.rejects(store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR, comment: 'я'.repeat(201) })), /проверку/);
  const { event, payment } = await store.transact((tx) => createEvent(tx, { childId: masha.id, ...DOCTOR }, { amount: 50000, dueDate: '2026-12-16' }));
  const snap = store.snapshot();
  snap.payments.find((p) => p.id === payment.id).childId = petya.id;
  assert.ok(validateState(snap).some((e) => /ребёнок не совпадает с ребёнком события/.test(e)));
  const snap2 = store.snapshot();
  snap2.events = snap2.events.filter((e) => e.id !== event.id);
  assert.ok(validateState(snap2).some((e) => /несуществующую запись events/.test(e)));
  const snap3 = store.snapshot();
  snap3.payments.push({ ...snap3.payments[0], id: '11111111-1111-4111-8111-111111111111' });
  assert.ok(validateState(snap3).includes('два платежа одного события'));
  await assert.rejects(store.transact((tx) => createEvent(tx, { childId: 'нет', ...DOCTOR })), /Ребёнок не найден/);
});
