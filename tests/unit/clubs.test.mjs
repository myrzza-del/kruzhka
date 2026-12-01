import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../web/js/data/store.js';
import {
  addPackage, archiveChild, archiveClub, cancelPaid, createClub, deletePayment, editPayment, ensureAllClubPayments,
  markPaid, previewArchiveClub, toggleAttendance, updateClub,
} from '../../web/js/domain/actions.js';
import { balanceText, clubBalance, lessonsInMonth, lessonsOn } from '../../web/js/domain/clubs.js';
import { parseMoney } from '../../web/js/core/money.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

const NOW_ISO = '2026-11-29T09:00:00.000Z';

async function setup(clockIso = NOW_ISO) {
  const storage = memoryStorage();
  const clock = fakeClock(clockIso);
  const store = createStore({ storage, clock });
  await store.load();
  const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  return { storage, clock, store, child };
}

const data = (store) => ({ clubs: store.all('clubs'), attendance: store.all('attendance'), payments: store.all('payments') });
const TUE_THU = [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }];

function chess(childId, extra = {}) {
  return { childId, title: 'Шахматы', payType: 'month', price: parseMoney('4 000'), payDay: 5, startDate: '2026-11-03', schedule: TUE_THU, ...extra };
}

test('К2: «Шахматы» — 8 занятий в ноябре, после двух «Был» осталось 6 из 8', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  assert.deepEqual(lessonsInMonth(club, '2026-11'), [
    '2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26',
  ]);
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 8 из 8');
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-03', 'present', '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-05', 'present', '2026-11-29'));
  const b = clubBalance(club, data(store), '2026-11-29');
  assert.deepEqual({ total: b.total, left: b.left }, { total: 8, left: 6 });
  assert.equal(balanceText(b), 'осталось 6 из 8');
});

test('решение 82, абонемент: «Не был» списано — использовано; не списано — переносится на следующий месяц', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const at = (day) => clubBalance(club, data(store), day);
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-03', 'present', '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-05', 'absent', '2026-11-29', { charged: true }));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-10', 'absent', '2026-11-29', { charged: false }));
  assert.equal(balanceText(at('2026-11-29')), 'осталось 5 из 8', 'в ноябре все три прошедших занятия использованы');
  // Декабрь 2026: по графику 10 занятий + 1 перенесённое.
  const dec = at('2026-12-01');
  assert.deepEqual({ total: dec.total, left: dec.left, carried: dec.carried }, { total: 11, left: 11, carried: 1 });
  // В январе перенос из ноября уже не действует.
  assert.equal(at('2027-01-05').carried, 0);
  // По умолчанию «Не был» — списано.
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-12', 'absent', '2026-11-29'));
  assert.equal(store.all('attendance').find((a) => a.date === '2026-11-12').charged, true);
  // «Был» всегда списано, даже если передать charged: false.
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-17', 'present', '2026-11-29', { charged: false }));
  assert.equal(store.all('attendance').find((a) => a.date === '2026-11-17').charged, true);
});

test('решение 82, пакет: «Не был» списано — минус занятие; не списано — остаётся в пакете', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, {
    childId: child.id, title: 'Рисование', payType: 'package', price: 320000, packageSize: 8, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '16:00' }, { weekday: 3, time: '16:00' }],
  }, '2026-11-29'));
  await store.transact((tx) => markPaid(tx, store.all('payments')[0].id, '2026-11-02'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-02', 'present', '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-04', 'absent', '2026-11-29', { charged: true }));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-09', 'absent', '2026-11-29', { charged: false }));
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 6 из 8');
});

test('абонемент: занятия до даты начала не считаются, «Был» прошлого месяца не вычитается', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2026-11-12' }), '2026-11-29'));
  // Старт в четверг 12-го: 12, 17, 19, 24, 26 ноября.
  assert.deepEqual(lessonsInMonth(club, '2026-11'), ['2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26']);
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-12', 'present', '2026-11-29'));
  // Декабрь 2026: вторники 1, 8, 15, 22, 29 и четверги 3, 10, 17, 24, 31 — 10 занятий;
  // «Был» за ноябрь из декабря не вычитается.
  const dec = clubBalance(club, data(store), '2026-12-01');
  assert.deepEqual({ total: dec.total, left: dec.left }, { total: 10, left: 10 });
});

test('К3: пакет 8 занятий за 3 200 ₽ — «пакет не оплачен», после оплаты и 3 посещений осталось 5 из 8', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, {
    childId: child.id, title: 'Рисование', payType: 'package', price: parseMoney('3 200'), packageSize: 8, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '16:00' }, { weekday: 3, time: '16:00' }],
  }, '2026-11-29'));
  const [payment] = store.all('payments');
  assert.equal(payment.amount, 320000);
  assert.equal(payment.packageLessons, 8);
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'пакет не оплачен');

  await store.transact((tx) => markPaid(tx, payment.id, '2026-11-02'));
  for (const d of ['2026-11-02', '2026-11-04', '2026-11-09']) {
    await store.transact((tx) => toggleAttendance(tx, club.id, d, 'present', '2026-11-29'));
  }
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 5 из 8');

  // «+ Пакет» и его оплата добавляют 8 занятий.
  const extra = await store.transact((tx) => addPackage(tx, club.id, '2026-11-29'));
  assert.equal(extra.dueDate, '2026-11-29');
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 5 из 8', 'неоплаченный пакет не считается');
  await store.transact((tx) => markPaid(tx, extra.id, '2026-11-29'));
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 13 из 16');
});

test('К4: автоплатежи без дублей после перезапусков; ручная сумма не откатывается', async () => {
  const { store, storage, clock, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const months = () => store.all('payments').map((p) => p.clubMonth).sort();
  assert.deepEqual(months(), ['2026-11', '2026-12', '2027-01']);

  let current = store;
  for (let i = 0; i < 5; i++) {
    current = createStore({ storage, clock });
    await current.load();
    await current.transact((tx) => ensureAllClubPayments(tx, '2026-11-29'));
  }
  assert.equal(current.all('payments').length, 3, 'после пяти перезапусков по-прежнему три платежа');

  // Ручная правка суммы декабря, затем смена цены кружка.
  const dec = current.all('payments').find((p) => p.clubMonth === '2026-12');
  await current.transact((tx) => editPayment(tx, dec.id, { amount: parseMoney('3 500') }));
  await current.transact((tx) => updateClub(tx, club.id, { price: parseMoney('4 500') }));
  const byMonth = Object.fromEntries(current.all('payments').map((p) => [p.clubMonth, p.amount]));
  assert.deepEqual(byMonth, { '2026-11': 450000, '2026-12': 350000, '2027-01': 450000 });

  // Оплаченный платёж смена цены не трогает.
  const nov = current.all('payments').find((p) => p.clubMonth === '2026-11');
  await current.transact((tx) => markPaid(tx, nov.id, '2026-11-05'));
  await current.transact((tx) => updateClub(tx, club.id, { price: parseMoney('5 000') }));
  assert.equal(current.all('payments').find((p) => p.clubMonth === '2026-11').amount, 450000);
  assert.equal(current.all('payments').find((p) => p.clubMonth === '2026-12').amount, 350000);

  // Наступил новый месяц: добавляется ровно один платёж.
  clock.set('2026-12-02T09:00:00.000Z');
  await current.transact((tx) => ensureAllClubPayments(tx, '2026-12-02'));
  await current.transact((tx) => ensureAllClubPayments(tx, '2026-12-02'));
  assert.deepEqual(current.all('payments').map((p) => p.clubMonth).sort(), ['2026-11', '2026-12', '2027-01', '2027-02']);
});

test('К5: старт 20 ноября, день оплаты 5-е — срок первого платежа 20 ноября', async () => {
  const { store, child } = await setup('2026-11-10T09:00:00.000Z');
  await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2026-11-20', payDay: 5 }), '2026-11-10'));
  const due = Object.fromEntries(store.all('payments').map((p) => [p.clubMonth, p.dueDate]));
  assert.deepEqual(due, { '2026-11': '2026-11-20', '2026-12': '2026-12-05', '2027-01': '2027-01-05' });
});

test('абонемент со стартом в будущем: платежи не раньше месяца начала', async () => {
  const { store, child } = await setup();
  await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2027-01-15', payDay: 10 }), '2026-11-29'));
  const due = Object.fromEntries(store.all('payments').map((p) => [p.clubMonth, p.dueDate]));
  assert.deepEqual(due, { '2027-01': '2027-01-15' });
});

test('тип оплаты после создания не меняется', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  await assert.rejects(store.transact((tx) => updateClub(tx, club.id, { payType: 'package' })), /не меняется/);
});

test('удаление платежей: неоплаченный — да; оплаченный — сначала отменить оплату; автоплатёж — нет', async () => {
  const { store, child } = await setup();
  const manual = await store.transact((tx) => tx.create('payments', { title: 'Взнос', childId: child.id, category: 'school_fee', amount: 50000, dueDate: '2026-12-10' }));
  await store.transact((tx) => markPaid(tx, manual.id, '2026-11-29'));
  await assert.rejects(store.transact((tx) => deletePayment(tx, manual.id)), /Сначала отмените оплату/);
  await store.transact((tx) => cancelPaid(tx, manual.id));
  await store.transact((tx) => deletePayment(tx, manual.id));
  assert.equal(store.all('payments').length, 0);
  assert.equal(store.snapshot().payments.length, 1, 'мягкое удаление');

  await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const auto = store.all('payments')[0];
  await assert.rejects(store.transact((tx) => deletePayment(tx, auto.id)), /создан кружком/);
});

test('архивирование кружка: удаляются неоплаченные будущие, просроченные и оплаченные остаются; подтверждение знает число и сумму', async () => {
  const { store, child } = await setup('2026-12-10T09:00:00.000Z');
  const club = await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2026-11-03' }), '2026-11-10'));
  // ноябрь оплачен, декабрь (срок 5-го) просрочен, январь в будущем
  await store.transact((tx) => ensureAllClubPayments(tx, '2026-12-10'));
  const byMonth = (m) => store.all('payments').find((p) => p.clubMonth === m);
  await store.transact((tx) => markPaid(tx, byMonth('2026-11').id, '2026-11-05'));
  const preview = await store.transact((tx) => previewArchiveClub(tx, club.id, '2026-12-10'));
  assert.equal(preview.count, 2); // январь и февраль
  assert.equal(preview.sum, 800000);
  await store.transact((tx) => archiveClub(tx, club.id, '2026-12-10', '2026-12-10T09:00:00.000Z'));
  assert.deepEqual(store.all('payments').map((p) => p.clubMonth).sort(), ['2026-11', '2026-12']);
  // После архивирования новые платежи не создаются.
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-03-01'));
  assert.equal(store.all('payments').length, 2);
  assert.deepEqual(lessonsOn('2026-12-15', data(store)), [], 'архивный кружок не в расписании');
});

test('архивирование ребёнка: кружки в архив, неоплаченные удаляются (и просроченные), оплаченные остаются', async () => {
  const { store, child } = await setup();
  await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const overdue = await store.transact((tx) => tx.create('payments', { title: 'Взнос', childId: child.id, category: 'school_fee', amount: 100, dueDate: '2026-11-01' }));
  const paid = await store.transact((tx) => tx.create('payments', { title: 'Обед', childId: child.id, category: 'school_meals', amount: 200, dueDate: '2026-11-01', paidDate: '2026-11-01' }));
  const preview = await store.transact((tx) => archiveChild(tx, child.id, NOW_ISO));
  assert.equal(preview.count, 4);
  assert.equal(preview.clubs, 1);
  assert.deepEqual(store.all('payments').map((p) => p.id), [paid.id]);
  assert.ok(store.all('clubs').every((c) => c.archivedAt !== null));
  assert.notEqual(store.get('children', child.id).archivedAt, null);
  assert.ok(!store.all('payments').some((p) => p.id === overdue.id));
});

test('посещения: «Был»/«Не был», повторное нажатие снимает, будущие дни нельзя', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const mark = (date, s) => store.transact((tx) => toggleAttendance(tx, club.id, date, s, '2026-11-26'));
  assert.equal(await mark('2026-11-26', 'present'), 'present');
  assert.equal(await mark('2026-11-26', 'absent'), 'absent');
  assert.equal(store.all('attendance').length, 1);
  assert.equal(await mark('2026-11-26', 'absent'), null);
  assert.equal(store.all('attendance').length, 0);
  await assert.rejects(mark('2026-11-27', 'present'), /Будущие занятия/);
  await assert.rejects(mark('2026-11-01', 'present'), /ещё не начался/);
});

test('расписание дня: по времени, с отметками, только активные кружки и только в дни графика', async () => {
  const { store, child } = await setup();
  const a = await store.transact((tx) => createClub(tx, chess(child.id, { title: 'Шахматы', schedule: [{ weekday: 4, time: '18:00' }] }), '2026-11-29'));
  await store.transact((tx) => createClub(tx, chess(child.id, { title: 'Английский', schedule: [{ weekday: 4, time: '15:30' }] }), '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, a.id, '2026-11-26', 'present', '2026-11-26'));
  const day = lessonsOn('2026-11-26', data(store));
  assert.deepEqual(day.map((x) => [x.time, x.club.title, x.status]), [['15:30', 'Английский', null], ['18:00', 'Шахматы', 'present']]);
  assert.deepEqual(lessonsOn('2026-11-27', data(store)), []);
});

test('Н1: смена даты начала и дня оплаты — нет платежей раньше начала, сроки пересчитаны', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id, { title: 'Танцы', startDate: '2026-11-20', payDay: 5, price: 250000 }), '2026-11-26'));
  const due = () => Object.fromEntries(store.all('payments').filter((p) => p.clubId === club.id).map((p) => [p.clubMonth, p.dueDate]));
  assert.deepEqual(due(), { '2026-11': '2026-11-20', '2026-12': '2026-12-05', '2027-01': '2027-01-05' });

  await store.transact((tx) => {
    updateClub(tx, club.id, { startDate: '2026-12-10', payDay: 15 });
    ensureAllClubPayments(tx, '2026-11-26');
  });
  assert.deepEqual(due(), { '2026-12': '2026-12-15', '2027-01': '2027-01-15' }, 'ноябрь удалён, сроки по новому дню');
  assert.equal(store.snapshot().payments.find((p) => p.clubMonth === '2026-11').deletedAt !== null, true, 'удаление мягкое');

  // Старт сдвинули на 20 декабря при дне оплаты 15-е: декабрьский срок — 20-е.
  await store.transact((tx) => updateClub(tx, club.id, { startDate: '2026-12-20' }));
  assert.deepEqual(due(), { '2026-12': '2026-12-20', '2027-01': '2027-01-15' });

  // Старт снова раньше: недостающий ноябрь досоздаётся, без дублей.
  await store.transact((tx) => {
    updateClub(tx, club.id, { startDate: '2026-11-03' });
    ensureAllClubPayments(tx, '2026-11-26');
  });
  assert.deepEqual(due(), { '2026-11': '2026-11-15', '2026-12': '2026-12-15', '2027-01': '2027-01-15' });
});

test('Н1: оплаченные автоплатежи при смене даты начала не трогаются; пакет переносит срок', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2026-11-03' }), '2026-11-26'));
  const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
  await store.transact((tx) => markPaid(tx, nov.id, '2026-11-05'));
  await store.transact((tx) => updateClub(tx, club.id, { startDate: '2026-12-01' }));
  assert.equal(store.get('payments', nov.id).dueDate, '2026-11-05', 'оплаченный остался как был');

  const pack = await store.transact((tx) => createClub(tx, { childId: child.id, title: 'Лепка', payType: 'package', price: 100000, packageSize: 4, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '10:00' }] }, '2026-11-26'));
  await store.transact((tx) => updateClub(tx, pack.id, { startDate: '2026-12-07' }));
  assert.deepEqual(store.all('payments').filter((p) => p.clubId === pack.id).map((p) => p.dueDate), ['2026-12-07']);
});

test('решение 86: занятие прошло и не отмечено — needsMark', async () => {
  const { needsMark } = await import('../../web/js/domain/clubs.js');
  const l = (time, status = null) => ({ time, status });
  assert.equal(needsMark(l('17:00'), '2026-11-26', '2026-11-26', '16:59'), false, 'ещё не началось');
  assert.equal(needsMark(l('17:00'), '2026-11-26', '2026-11-26', '17:00'), true, 'началось');
  assert.equal(needsMark(l('17:00'), '2026-11-24', '2026-11-26', '08:00'), true, 'прошлый день');
  assert.equal(needsMark(l('17:00', 'absent'), '2026-11-24', '2026-11-26', '08:00'), false, 'отмечено');
  assert.equal(needsMark(l('09:00'), '2026-11-27', '2026-11-26', '23:00'), false, 'будущий день');
});
