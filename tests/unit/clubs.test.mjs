import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../web/js/data/store.js';
import {
  addPackage, archiveChild, archiveClub, cancelPaid, createClub, deletePayment, editPayment, ensureAllClubPayments,
  markPaid, previewArchiveClub, setAbonementEnd, toggleAttendance, updateClub, addEarlyReceipt, canAddEarlyReceipt,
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

test('график: «Шахматы» по вторникам и четвергам — 8 занятий в ноябре', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  assert.deepEqual(lessonsInMonth(club, '2026-11'), [
    '2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26',
  ]);
  // Занятия до даты начала не считаются.
  const late = await store.transact((tx) => createClub(tx, chess(child.id, { startDate: '2026-11-12' }), '2026-11-29'));
  assert.deepEqual(lessonsInMonth(late, '2026-11'), ['2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26']);
});

test('решение 91 (вместо К2 для абонемента): месяц с даты оплаты, сколько дней осталось; «Был» срок не меняет', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const text = (day) => balanceText(clubBalance(club, data(store), day));
  assert.equal(text('2026-11-29'), 'абонемент не оплачен');
  const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
  await store.transact((tx) => markPaid(tx, nov.id, '2026-11-03'));
  assert.equal(text('2026-11-29'), 'абонемент до 2 декабря · осталось 3 дня');
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-26', 'present', '2026-11-29'));
  assert.equal(text('2026-11-29'), 'абонемент до 2 декабря · осталось 3 дня', '«Был» срок не меняет');
  assert.equal(text('2026-12-01'), 'абонемент до 2 декабря · осталось 1 день');
  assert.equal(text('2026-12-02'), 'абонемент до 2 декабря · последний день');
  assert.equal(text('2026-12-03'), 'абонемент закончился 2 декабря');
  assert.equal(clubBalance(club, data(store), '2026-12-03').expired, true);

  // Декабрь оплачен заранее, 28 ноября: продолжает ноябрьский период — с 3 декабря по 2 января.
  const dec = store.all('payments').find((p) => p.clubMonth === '2026-12');
  await store.transact((tx) => markPaid(tx, dec.id, '2026-11-28'));
  assert.equal(text('2026-11-29'), 'абонемент до 2 января · осталось 34 дня');

  // Дату окончания можно перенести (например, после пропуска) и вернуть обычную.
  await store.transact((tx) => setAbonementEnd(tx, club.id, '2027-01-09'));
  assert.equal(text('2026-11-29'), 'абонемент до 9 января · осталось 41 день');
  assert.equal(store.get('payments', dec.id).validUntil, '2027-01-09');
  await store.transact((tx) => setAbonementEnd(tx, club.id, '2027-01-02'));
  assert.equal(store.get('payments', dec.id).validUntil, null, 'обычная дата не хранится');
  await assert.rejects(store.transact((tx) => setAbonementEnd(tx, club.id, '2026-12-02')), /раньше начала/);

  // Отмена оплаты сбрасывает перенос.
  await store.transact((tx) => setAbonementEnd(tx, club.id, '2027-01-09'));
  await store.transact((tx) => cancelPaid(tx, dec.id));
  assert.equal(store.get('payments', dec.id).validUntil, null);
  assert.equal(text('2026-11-29'), 'абонемент до 2 декабря · осталось 3 дня');
});

test('решение 91: оплата 31 января — до 27 февраля; оплата после конца прошлого периода начинает новый', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const pays = store.all('payments').filter((p) => p.clubId === club.id);
  await store.transact((tx) => markPaid(tx, pays[0].id, '2026-10-31'));
  assert.equal(clubBalance(club, data(store), '2026-11-01').until, '2026-11-29');
  await store.transact((tx) => markPaid(tx, pays[1].id, '2026-12-10'));
  const b = clubBalance(club, data(store), '2026-12-10');
  assert.deepEqual([b.period.start, b.until], ['2026-12-10', '2027-01-09']);
});

test('«Не был»: по умолчанию списано, «Был» всегда списан', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-12', 'absent', '2026-11-29'));
  assert.equal(store.all('attendance').find((a) => a.date === '2026-11-12').charged, true);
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

test('обычная правка тип оплаты не меняет — только отдельным действием с подтверждением (решение 97)', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  await assert.rejects(store.transact((tx) => updateClub(tx, club.id, { payType: 'package' })), /с подтверждением/);
});

test('удаление платежей: неоплаченный — да; оплаченный — сначала отменить оплату; платёж кружка — да, и не создаётся заново (решение 101)', async () => {
  const { store, child } = await setup();
  const manual = await store.transact((tx) => tx.create('payments', { title: 'Взнос', childId: child.id, category: 'school_fee', amount: 50000, dueDate: '2026-12-10' }));
  await store.transact((tx) => markPaid(tx, manual.id, '2026-11-29'));
  await assert.rejects(store.transact((tx) => deletePayment(tx, manual.id)), /Сначала отмените оплату/);
  await store.transact((tx) => cancelPaid(tx, manual.id));
  await store.transact((tx) => deletePayment(tx, manual.id));
  assert.equal(store.all('payments').length, 0);
  assert.equal(store.snapshot().payments.length, 1, 'мягкое удаление');

  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const dec = store.all('payments').find((p) => p.clubMonth === '2026-12');
  await store.transact((tx) => deletePayment(tx, dec.id));
  assert.deepEqual(store.get('clubs', club.id).skippedMonths, ['2026-12']);
  await store.transact((tx) => ensureAllClubPayments(tx, '2026-12-01'));
  assert.deepEqual(store.all('payments').map((p) => p.clubMonth).sort(), ['2026-11', '2027-01', '2027-02'], 'декабрь не вернулся, февраль появился');
  // Оплаченный абонемент: отменить оплату, удалить — срок абонемента пересчитан.
  const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
  await store.transact((tx) => markPaid(tx, nov.id, '2026-11-03'));
  assert.equal(balanceText(clubBalance(store.get('clubs', club.id), data(store), '2026-11-29')), 'абонемент до 2 декабря · осталось 3 дня');
  await store.transact((tx) => cancelPaid(tx, nov.id));
  await store.transact((tx) => deletePayment(tx, nov.id));
  assert.equal(balanceText(clubBalance(store.get('clubs', club.id), data(store), '2026-11-29')), 'абонемент не оплачен');
  assert.deepEqual(store.get('clubs', club.id).skippedMonths, ['2026-11', '2026-12']);
  // Пакет: удалили платёж за пакет — «пакет не оплачен», заново не создаётся.
  const art = await store.transact((tx) => createClub(tx, { ...chess(child.id), title: 'Рисование', payType: 'package', payDay: null, packageSize: 8 }, '2026-11-29'));
  const pkg = store.all('payments').find((p) => p.clubId === art.id);
  await store.transact((tx) => deletePayment(tx, pkg.id));
  await store.transact((tx) => ensureAllClubPayments(tx, '2026-12-01'));
  assert.equal(store.all('payments').filter((p) => p.clubId === art.id).length, 0);
  assert.equal(balanceText(clubBalance(store.get('clubs', art.id), data(store), '2026-12-01')), 'пакет не оплачен');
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

test('решение 93: просроченный платёж кружка из архива удаляется', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const nov = store.all('payments').find((p) => p.clubMonth === '2026-11'); // срок 5 ноября — просрочен
  await store.transact((tx) => archiveClub(tx, club.id, '2026-11-29', NOW_ISO));
  assert.ok(store.get('payments', nov.id), 'просроченный остался после архива');
  await store.transact((tx) => deletePayment(tx, nov.id));
  assert.equal(store.get('payments', nov.id), null);
});

test('решение 94: оплачено в прошлом месяце — по дате оплаты, по детям, от большей суммы', async () => {
  const { lastMonthSpending } = await import('../../web/js/domain/payments.js');
  const p = (childId, amount, paidDate) => ({ childId, amount, paidDate });
  const list = [
    p('a', 10050, '2026-11-03'), p('b', 400000, '2026-11-30'), p('a', 50000, '2026-11-15'),
    p('a', 99900, '2026-12-01'), p('b', 70000, '2026-10-31'), p('a', 1000, null),
  ];
  assert.deepEqual(lastMonthSpending(list, '2026-12-04'), {
    month: '2026-11', total: 460050, byChild: [{ childId: 'b', sum: 400000 }, { childId: 'a', sum: 60050 }],
  });
  assert.deepEqual(lastMonthSpending(list, '2027-01-10'), { month: '2026-12', total: 99900, byChild: [{ childId: 'a', sum: 99900 }] });
  assert.equal(lastMonthSpending([], '2026-12-04').total, 0);
});

test('решения 97 и 100: абонемент → пакет — ближайший неоплаченный становится платежом за пакет, остальные удаляются, оплаченные остаются', async () => {
  const { store, child } = await setup();
  const { changeClubPayType, previewChangePayType } = await import('../../web/js/domain/actions.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const pays = () => store.all('payments').filter((p) => p.clubId === club.id);
  assert.deepEqual(pays().map((p) => p.clubMonth), ['2026-11', '2026-12', '2027-01']);
  await store.transact((tx) => markPaid(tx, pays()[0].id, '2026-11-03'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-26', 'present', '2026-11-29'));
  const patch = { title: 'Шахматы', institutionId: null, price: 320000, payDay: null, packageSize: 8, startDate: '2026-11-03', schedule: TUE_THU, payType: 'package' };
  const decId = pays()[1].id;
  const preview = await store.transact((tx) => previewChangePayType(tx, club.id, patch, '2026-12-04'));
  assert.equal(preview.keep.id, decId);
  assert.deepEqual([preview.target.amount, preview.target.dueDate], [320000, '2026-12-04']);
  assert.deepEqual({ count: preview.removed.count, sum: preview.removed.sum }, { count: 1, sum: 400000 });

  await store.transact((tx) => changeClubPayType(tx, club.id, patch, '2026-12-04'));
  const after = store.get('clubs', club.id);
  assert.deepEqual([after.payType, after.payDay, after.packageSize, after.payTypeSince], ['package', null, 8, '2026-12-04']);
  assert.deepEqual(pays().map((p) => [p.clubMonth, p.packageLessons, p.dueDate, p.paidDate]), [
    ['2026-11', null, '2026-11-05', '2026-11-03'], // оплаченный абонемент — в истории
    [null, 8, '2026-12-04', null], // декабрьский платёж стал платежом за пакет — та же запись
  ]);
  assert.equal(pays()[1].id, decId, 'платёж обновлён, а не создан новый');
  assert.equal(pays()[1].amount, 320000);
  const text = () => balanceText(clubBalance(store.get('clubs', club.id), data(store), '2026-12-04'));
  assert.equal(text(), 'пакет не оплачен', 'оплата абонемента пакетом не считается');
  await store.transact((tx) => markPaid(tx, pays()[1].id, '2026-12-04'));
  assert.equal(text(), 'осталось 8 из 8', '«Был» до смены типа не вычитается');
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-08', 'present', '2026-12-08'));
  assert.equal(balanceText(clubBalance(store.get('clubs', club.id), data(store), '2026-12-08')), 'осталось 7 из 8');
  // Обычная правка тип не меняет.
  await assert.rejects(store.transact((tx) => updateClub(tx, club.id, { payType: 'month' })), /с подтверждением/);
});

test('решение 97: пакет → абонемент — платежи на три месяца, срок по оплатам абонемента; пакеты не считаются', async () => {
  const { store, child } = await setup();
  const { changeClubPayType } = await import('../../web/js/domain/actions.js');
  const club = await store.transact((tx) => createClub(tx, {
    childId: child.id, title: 'Рисование', payType: 'package', price: 320000, packageSize: 8, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '16:00' }],
  }, '2026-11-29'));
  const [pkg] = store.all('payments');
  await store.transact((tx) => markPaid(tx, pkg.id, '2026-11-02'));
  const patch = { title: 'Рисование', institutionId: null, price: 400000, payDay: 10, packageSize: null, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '16:00' }], payType: 'month' };
  await store.transact((tx) => changeClubPayType(tx, club.id, patch, '2026-12-04'));
  const pays = store.all('payments').filter((p) => p.clubId === club.id);
  assert.deepEqual(pays.map((p) => [p.clubMonth, p.dueDate, p.amount, p.paidDate]), [
    [null, '2026-11-02', 320000, '2026-11-02'],
    ['2026-12', '2026-12-10', 400000, null], ['2027-01', '2027-01-10', 400000, null], ['2027-02', '2027-02-10', 400000, null],
  ]);
  assert.equal(balanceText(clubBalance(store.get('clubs', club.id), data(store), '2026-12-04')), 'абонемент не оплачен');
  await assert.rejects(store.transact((tx) => changeClubPayType(tx, club.id, patch, '2026-12-04')), /не изменился/);
});

// ---------- решение 99: оплата по итогам месяца ----------

const school = (childId, extra = {}) => ({
  childId, title: 'Робототехника', payType: 'postpay', price: parseMoney('3 000'), payDay: 9, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '15:00' }], ...extra,
});
const clubPays = (store, clubId) => store.all('payments').filter((p) => p.clubId === clubId)
  .sort((a, b) => String(a.clubMonth).localeCompare(String(b.clubMonth))).map((p) => [p.clubMonth, p.dueDate, p.amount, p.paidDate]);

test('решение 99: платёж за месяц появляется 1-го числа следующего, срок — день оплаты следующего месяца', async () => {
  const { store, child } = await setup();
  // Кружок с 2 ноября, добавлен 4 декабря: квитанция за ноябрь — до 9 декабря; декабря ещё нет.
  const club = await store.transact((tx) => createClub(tx, school(child.id), '2026-12-04'));
  assert.equal(club.payTypeSince, '2026-12-04');
  assert.deepEqual(clubPays(store, club.id), [['2026-11', '2026-12-09', 300000, null]]);
  await store.transact((tx) => ensureAllClubPayments(tx, '2026-12-31'));
  assert.equal(clubPays(store, club.id).length, 1, 'до конца декабря платежа за декабрь нет');
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-01-01'));
  assert.deepEqual(clubPays(store, club.id).at(-1), ['2026-12', '2027-01-09', 300000, null]);
  // Приложение не открывали два месяца — появляются оба пропущенных месяца, без дублей.
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-03-02'));
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-03-02'));
  assert.deepEqual(clubPays(store, club.id).map((p) => p[0]), ['2026-11', '2026-12', '2027-01', '2027-02']);
  // Смена дня оплаты пересчитывает срок неоплаченных — в следующем месяце.
  await store.transact((tx) => updateClub(tx, club.id, { payDay: 5 }));
  assert.deepEqual(clubPays(store, club.id).map((p) => p[1]), ['2026-12-05', '2027-01-05', '2027-02-05', '2027-03-05']);
});

test('решение 99: кружок начался в этом месяце — платежей пока нет; старые месяцы до добавления не создаются', async () => {
  const { store, child } = await setup();
  const fresh = await store.transact((tx) => createClub(tx, school(child.id, { startDate: '2026-12-01' }), '2026-12-04'));
  assert.deepEqual(clubPays(store, fresh.id), []);
  const old = await store.transact((tx) => createClub(tx, school(child.id, { title: 'Хор', startDate: '2026-09-01' }), '2026-12-04'));
  assert.deepEqual(clubPays(store, old.id).map((p) => p[0]), ['2026-11'], 'сентябрь и октябрь, скорее всего, уже оплачены');
});

test('решение 99: подпись — сколько раз был в этом месяце и за какой месяц оплатить', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, school(child.id), '2026-12-04'));
  const text = (day) => balanceText(clubBalance(store.get('clubs', club.id), data(store), day));
  assert.equal(text('2026-12-04'), 'в декабре: 0 занятий · за ноябрь — до 9 декабря');
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-30', 'present', '2026-12-04'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-07', 'present', '2026-12-07'));
  assert.equal(text('2026-12-07'), 'в декабре: 1 занятие · за ноябрь — до 9 декабря', 'ноябрьская отметка в декабрь не входит');
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-14', 'absent', '2026-12-14'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-21', 'present', '2026-12-21'));
  const [nov] = store.all('payments');
  await store.transact((tx) => editPayment(tx, nov.id, { amount: parseMoney('2 250') }));
  await store.transact((tx) => markPaid(tx, nov.id, '2026-12-08'));
  assert.equal(text('2026-12-21'), 'в декабре: 2 занятия', '«Не был» не считается; оплачено — без второй части');
  assert.equal(clubBalance(store.get('clubs', club.id), data(store), '2026-12-21').paid, true);
  assert.equal(store.get('payments', nov.id).amountEdited, true, 'поправленная сумма не откатится при смене цены');
});

test('решение 99: абонемент → по итогам месяца и обратно — без дублей и без ложного «абонемент до»', async () => {
  const { store, child } = await setup();
  const { changeClubPayType } = await import('../../web/js/domain/actions.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
  await store.transact((tx) => markPaid(tx, nov.id, '2026-11-05'));
  const base = { title: 'Шахматы', institutionId: null, price: 400000, packageSize: null, startDate: '2026-11-03', schedule: TUE_THU };
  await store.transact((tx) => changeClubPayType(tx, club.id, { ...base, payType: 'postpay', payDay: 9 }, '2026-12-04'));
  // Ноябрь оплачен заранее — квитанции за ноябрь нет; неоплаченные декабрь–февраль удалены.
  assert.deepEqual(clubPays(store, club.id), [['2026-11', '2026-11-05', 400000, '2026-11-05']]);
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-01-01'));
  assert.deepEqual(clubPays(store, club.id).at(-1), ['2026-12', '2027-01-09', 400000, null]);
  const dec = store.all('payments').find((p) => p.clubMonth === '2026-12');
  await store.transact((tx) => markPaid(tx, dec.id, '2027-01-08'));
  // Обратно на абонемент: оплата по итогам декабря не продлевает абонемент.
  await store.transact((tx) => changeClubPayType(tx, club.id, { ...base, payType: 'month', payDay: 5 }, '2027-01-10'));
  assert.equal(balanceText(clubBalance(store.get('clubs', club.id), data(store), '2027-01-10')), 'абонемент не оплачен');
  assert.deepEqual(clubPays(store, club.id).map((p) => p[0]), ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
});

test('решение 100: смена типа обновляет привязанный платёж, а не создаёт второй', async () => {
  const { store, child } = await setup();
  const { changeClubPayType } = await import('../../web/js/domain/actions.js');
  const base = { title: 'Хор', institutionId: null, price: 300000, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '15:00' }] };
  const make = async (paid) => {
    const club = await store.transact((tx) => createClub(tx, { ...base, childId: child.id, payType: 'package', payDay: null, packageSize: 8 }, '2026-11-02'));
    const pkg = store.all('payments').find((p) => p.clubId === club.id);
    if (paid) await store.transact((tx) => markPaid(tx, pkg.id, '2026-11-02'));
    await store.transact((tx) => changeClubPayType(tx, club.id, { ...base, payType: 'postpay', payDay: 9, packageSize: null }, '2026-12-05'));
    return { club, pkg, pays: store.all('payments').filter((p) => p.clubId === club.id) };
  };
  // Пакет не оплачен → та же запись становится квитанцией за ноябрь.
  const a = await make(false);
  assert.deepEqual(a.pays.map((p) => [p.id, p.clubMonth, p.packageLessons, p.dueDate, p.amount]), [[a.pkg.id, '2026-11', null, '2026-12-09', 300000]]);
  // Пакет оплачен → второго платежа за ноябрь нет; квитанция за декабрь — 1 января.
  const b = await make(true);
  assert.deepEqual(b.pays.map((p) => [p.id, p.paidDate]), [[b.pkg.id, '2026-11-02']]);
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-01-01'));
  assert.deepEqual(store.all('payments').filter((p) => p.clubId === b.club.id).map((p) => p.clubMonth), [null, '2026-12']);
});

// ---------- решения 103, 104: «Отменено» и перенос занятия ----------

test('решение 103: «Отменено» — и заранее; не списывается с пакета, не пропуск и не посещение, не требует отметки', async () => {
  const { store, child } = await setup();
  const { needsMark } = await import('../../web/js/domain/clubs.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id, { payType: 'package', payDay: null, packageSize: 8 }), '2026-11-29'));
  const [pkg] = store.all('payments');
  await store.transact((tx) => markPaid(tx, pkg.id, '2026-11-03'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-24', 'cancelled', '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-03', 'cancelled', '2026-11-29')); // будущее — можно
  await assert.rejects(store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-03', 'present', '2026-11-29')), /Будущие/);
  await assert.rejects(store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-02', 'cancelled', '2026-11-29')), /занятия нет/);
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-26', 'present', '2026-11-29'));
  assert.equal(balanceText(clubBalance(club, data(store), '2026-11-29')), 'осталось 7 из 8');
  const nov24 = lessonsOn('2026-11-24', data(store))[0];
  assert.deepEqual([nov24.status, nov24.charged], ['cancelled', false]);
  assert.equal(needsMark(nov24, '2026-11-24', '2026-11-29', '10:00'), false);
  // Повторное нажатие снимает.
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-03', 'cancelled', '2026-11-29'));
  assert.equal(lessonsOn('2026-12-03', data(store))[0].status, null);
  // «По итогам месяца»: отменённое не входит в «N занятий».
  const school = await store.transact((tx) => createClub(tx, chess(child.id, { title: 'Хор', payType: 'postpay', payDay: 9 }), '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, school.id, '2026-11-24', 'cancelled', '2026-11-29'));
  assert.match(balanceText(clubBalance(store.get('clubs', school.id), data(store), '2026-11-29')), /^в ноябре: 0 занятий/);
});

test('решение 104: перенос одного занятия на другой день и время; остальной график прежний; вернуть по графику', async () => {
  const { store, child } = await setup();
  const { moveLesson, resetLessonMove } = await import('../../web/js/domain/actions.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const on = (d) => lessonsOn(d, data(store)).map((l) => [l.time, l.status, l.movedFrom ?? null, l.movedTo ?? null]);
  // Вторник 1 декабря → среда 2 декабря 18:30.
  await store.transact((tx) => moveLesson(tx, club.id, '2026-12-01', '2026-12-02', '18:30'));
  assert.deepEqual(on('2026-12-01'), [['17:00', null, null, { date: '2026-12-02', time: '18:30' }]], 'подсказка «перенесено на»');
  assert.deepEqual(on('2026-12-02'), [['18:30', null, '2026-12-01', null]]);
  assert.deepEqual(on('2026-12-08'), [['17:00', null, null, null]], 'следующий вторник по графику');
  assert.deepEqual(lessonsInMonth(store.get('clubs', club.id), '2026-12').slice(0, 3), ['2026-12-02', '2026-12-03', '2026-12-08']);
  // Только время, в тот же день.
  await store.transact((tx) => moveLesson(tx, club.id, '2026-12-03', '2026-12-03', '16:00'));
  assert.deepEqual(on('2026-12-03'), [['16:00', null, '2026-12-03', null]]);
  // Нельзя: на день с другим занятием кружка; с отметкой.
  await assert.rejects(store.transact((tx) => moveLesson(tx, club.id, '2026-12-08', '2026-12-10', '17:00')), /уже есть занятие/);
  await assert.rejects(store.transact((tx) => moveLesson(tx, club.id, '2026-12-08', '2026-12-02', '17:00')), /уже есть занятие/);
  await assert.rejects(store.transact((tx) => moveLesson(tx, club.id, '2026-12-09', '2026-12-11', '17:00')), /по графику нет/);
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-02', 'present', '2026-12-02'));
  await assert.rejects(store.transact((tx) => moveLesson(tx, club.id, '2026-12-01', '2026-12-04', '17:00')), /снимите отметку/);
  await assert.rejects(store.transact((tx) => resetLessonMove(tx, club.id, '2026-12-01')), /снимите отметку/);
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-12-02', 'present', '2026-12-02'));
  // Вернуть по графику; та же дата и время по графику — тоже возврат.
  await store.transact((tx) => resetLessonMove(tx, club.id, '2026-12-01'));
  await store.transact((tx) => moveLesson(tx, club.id, '2026-12-03', '2026-12-03', '17:00'));
  assert.deepEqual(store.get('clubs', club.id).moves, []);
  assert.deepEqual(on('2026-12-01'), [['17:00', null, null, null]]);
});

test('решение 105: новый график с выбранной даты — до неё прежний; повторная смена; с даты начала — просто замена', async () => {
  const { store, child } = await setup();
  const { setClubSchedule, moveLesson } = await import('../../web/js/domain/actions.js');
  const { scheduleSince } = await import('../../web/js/domain/clubs.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29')); // вт, чт 17:00 с 3 ноября
  const c = () => store.get('clubs', club.id);
  await store.transact((tx) => moveLesson(tx, club.id, '2026-12-01', '2026-12-02', '18:00'));
  // С 14 декабря — пн 16:00.
  await store.transact((tx) => setClubSchedule(tx, club.id, [{ weekday: 1, time: '16:00' }], '2026-12-14'));
  assert.deepEqual(c().pastSchedules, [{ until: '2026-12-13', schedule: TUE_THU }]);
  assert.equal(scheduleSince(c()), '2026-12-14');
  assert.deepEqual(lessonsInMonth(c(), '2026-12'), ['2026-12-02', '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-14', '2026-12-21', '2026-12-28'],
    'до 13-го — вт и чт (с переносом), с 14-го — пн');
  // Ещё раз, с 21 декабря — ср 15:00: прежние графики сохраняются по порядку.
  await store.transact((tx) => setClubSchedule(tx, club.id, [{ weekday: 3, time: '15:00' }], '2026-12-21'));
  assert.deepEqual(c().pastSchedules.map((p) => p.until), ['2026-12-13', '2026-12-20']);
  assert.deepEqual(lessonsInMonth(c(), '2026-12').slice(4), ['2026-12-14', '2026-12-23', '2026-12-30']);
  // Задним числом раньше прежней смены: более поздние прежние графики отбрасываются.
  await store.transact((tx) => setClubSchedule(tx, club.id, [{ weekday: 5, time: '17:00' }], '2026-12-07'));
  assert.deepEqual(c().pastSchedules.map((p) => p.until), ['2026-12-06']);
  assert.deepEqual(lessonsInMonth(c(), '2026-12'), ['2026-12-02', '2026-12-03', '2026-12-11', '2026-12-18', '2026-12-25']);
  // С даты начала — замена без истории.
  await store.transact((tx) => setClubSchedule(tx, club.id, TUE_THU, '2026-11-03'));
  assert.deepEqual(c().pastSchedules, []);
  assert.deepEqual(lessonsInMonth(c(), '2026-11').length, 8);
});

test('решение 106: каникулы и болезни — занятия ребёнка не показываются и не требуют отметки; отмеченное остаётся; без пересечений', async () => {
  const { store, child } = await setup();
  const { saveChildBreak, removeChildBreak } = await import('../../web/js/domain/actions.js');
  const { breaksOn } = await import('../../web/js/domain/clubs.js');
  const club = await store.transact((tx) => createClub(tx, chess(child.id), '2026-11-29'));
  const other = await store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'school' }));
  await store.transact((tx) => createClub(tx, chess(other.id, { title: 'Футбол' }), '2026-11-29'));
  await store.transact((tx) => toggleAttendance(tx, club.id, '2026-11-26', 'present', '2026-11-29'));
  await store.transact((tx) => saveChildBreak(tx, child.id, { from: '2026-11-24', to: '2026-12-02', kind: 'sick' }));
  const d = () => ({ ...data(store), children: store.all('children') });
  const titles = (date) => lessonsOn(date, d()).map((l) => l.club.title);
  assert.deepEqual(titles('2026-11-24'), ['Футбол'], 'у Маши болезнь — занятия нет, у Пети есть');
  assert.deepEqual(titles('2026-11-26'), ['Футбол', 'Шахматы'], 'отмеченное «Был» остаётся видно');
  assert.deepEqual(titles('2026-12-03'), ['Футбол', 'Шахматы'], 'после болезни — по графику');
  assert.deepEqual(breaksOn('2026-12-02', store.all('children')).map((x) => [x.child.name, x.brk.kind]), [['Маша', 'sick']]);
  await assert.rejects(store.transact((tx) => saveChildBreak(tx, child.id, { from: '2026-12-01', to: '2026-12-05', kind: 'vacation' })), /Пересекается/);
  await assert.rejects(store.transact((tx) => saveChildBreak(tx, child.id, { from: '2026-12-05', to: '2026-12-01', kind: 'vacation' })), /не раньше начала/);
  // Правка того же периода — не пересечение с собой.
  await store.transact((tx) => saveChildBreak(tx, child.id, { from: '2026-11-24', to: '2026-11-30', kind: 'sick' }, '2026-11-24'));
  await store.transact((tx) => saveChildBreak(tx, child.id, { from: '2026-12-28', to: '2027-01-10', kind: 'vacation' }));
  assert.deepEqual(store.get('children', child.id).breaks.map((b) => [b.from, b.to, b.kind]), [['2026-11-24', '2026-11-30', 'sick'], ['2026-12-28', '2027-01-10', 'vacation']]);
  assert.deepEqual(titles('2026-12-01'), ['Футбол', 'Шахматы']);
  await store.transact((tx) => removeChildBreak(tx, child.id, '2026-11-24'));
  assert.deepEqual(titles('2026-11-24'), ['Футбол', 'Шахматы']);
});

// ---------- решение 120: квитанция «по итогам месяца» пришла раньше ----------

test('решение 120: квитанция за декабрь 27 декабря — платёж сразу, 1 января дубля нет, срок не пересчитывается', async () => {
  const { store, child } = await setup();
  const club = await store.transact((tx) => createClub(tx, school(child.id), '2026-12-04')); // ноябрь — до 9 декабря
  const can = (day) => canAddEarlyReceipt(store.get('clubs', club.id), store.all('payments'), day);
  assert.equal(can('2026-12-27'), true);
  await store.transact((tx) => addEarlyReceipt(tx, club.id, '2026-12-27', { amount: parseMoney('2 400'), dueDate: '2026-12-31' }));
  assert.deepEqual(clubPays(store, club.id), [['2026-11', '2026-12-09', 300000, null], ['2026-12', '2026-12-31', 240000, null]]);
  assert.equal(can('2026-12-28'), false, 'за декабрь уже есть платёж');
  await assert.rejects(store.transact((tx) => addEarlyReceipt(tx, club.id, '2026-12-28', { amount: 1, dueDate: '2026-12-31' })), /нельзя/);
  await store.transact((tx) => ensureAllClubPayments(tx, '2027-01-01'));
  assert.deepEqual(clubPays(store, club.id).map((p) => p[0]), ['2026-11', '2026-12'], '1 января за декабрь второго платежа нет');
  // Сумма и срок из квитанции не откатываются правкой кружка; обычные квитанции пересчитываются.
  await store.transact((tx) => updateClub(tx, club.id, { price: parseMoney('3 500'), payDay: 5 }));
  assert.deepEqual(clubPays(store, club.id), [['2026-11', '2026-12-05', 350000, null], ['2026-12', '2026-12-31', 240000, null]]);
  // В январе можно снова — за январь.
  assert.equal(can('2027-01-26'), true);
});

test('решение 120: кнопки нет у других типов, в архиве и до начала кружка; удалённый платёж за месяц можно вернуть', async () => {
  const { store, child } = await setup();
  const month = await store.transact((tx) => createClub(tx, chess(child.id), '2026-12-04'));
  assert.equal(canAddEarlyReceipt(month, store.all('payments'), '2026-12-27'), false);
  const later = await store.transact((tx) => createClub(tx, school(child.id, { startDate: '2027-01-10' }), '2026-12-04'));
  assert.equal(canAddEarlyReceipt(later, store.all('payments'), '2026-12-27'), false, 'кружок ещё не начался');
  const club = await store.transact((tx) => createClub(tx, school(child.id, { title: 'Хор' }), '2026-12-04'));
  const p = await store.transact((tx) => addEarlyReceipt(tx, club.id, '2026-12-27', { amount: 300000, dueDate: '2026-12-31' }));
  await store.transact((tx) => deletePayment(tx, p.id));
  assert.deepEqual(store.get('clubs', club.id).skippedMonths, ['2026-12']);
  assert.equal(canAddEarlyReceipt(store.get('clubs', club.id), store.all('payments'), '2026-12-28'), true);
  await store.transact((tx) => addEarlyReceipt(tx, club.id, '2026-12-28', { amount: 300000, dueDate: '2026-12-30' }));
  assert.deepEqual(store.get('clubs', club.id).skippedMonths, [], 'месяц снова разрешён');
  await store.transact((tx) => archiveClub(tx, club.id, '2026-12-28', '2026-12-28T10:00:00.000Z'));
  assert.equal(canAddEarlyReceipt(store.get('clubs', club.id), [], '2026-12-29'), false, 'в архиве');
});
