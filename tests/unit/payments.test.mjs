import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plural, pluralDays } from '../../web/js/core/plural.js';
import { greeting } from '../../web/js/domain/greeting.js';
import { formatDay, formatDayList, formatMonth } from '../../web/js/domain/labels.js';
import {
  countdown, filterPayments, isLater, monthSummary, nearestPayment, paymentStatus, paymentsView, soonAndOverdue, sortPayments,
} from '../../web/js/domain/payments.js';

const TODAY = '2026-11-29';
let n = 0;
function pay(dueDate, extra = {}) {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `П${n}`, childId: 'c1', category: 'other',
    amount: 100, dueDate, paidDate: null, ...extra,
  };
}

test('склонение: 1 день, 2 дня, 5 дней, 11–14 дней, 21 день, 22 дня, 25 дней, 111 дней', () => {
  const cases = { 0: 'дней', 1: 'день', 2: 'дня', 4: 'дня', 5: 'дней', 11: 'дней', 12: 'дней', 14: 'дней', 21: 'день', 22: 'дня', 25: 'дней', 101: 'день', 111: 'дней', 112: 'дней', 1001: 'день' };
  for (const [num, word] of Object.entries(cases)) assert.equal(plural(Number(num), ['день', 'дня', 'дней']), word, num);
  assert.equal(pluralDays(21), '21 день');
  assert.equal(pluralDays(22), '22 дня');
  assert.equal(pluralDays(25), '25 дней');
});

test('приветствие по времени суток: границы 5, 12, 18, 23', () => {
  const expect = { 4: 'Доброй ночи', 5: 'Доброе утро', 11: 'Доброе утро', 12: 'Добрый день', 17: 'Добрый день', 18: 'Добрый вечер', 22: 'Добрый вечер', 23: 'Доброй ночи', 0: 'Доброй ночи' };
  for (const [h, text] of Object.entries(expect)) assert.equal(greeting(Number(h)), text, h);
});

test('даты по-русски', () => {
  assert.equal(formatDay('2026-11-09'), '9 ноября');
  assert.equal(formatMonth('2026-11'), 'Ноябрь 2026');
  assert.equal(formatDayList(['2026-11-09', '2026-11-10']), '9 и 10 ноября');
  assert.equal(formatDayList(['2026-11-08', '2026-11-09', '2026-11-10']), '8, 9 и 10 ноября');
  assert.equal(formatDayList(['2026-11-30', '2026-12-01']), '30 ноября и 1 декабря');
  assert.equal(formatDayList(['2026-11-09']), '9 ноября');
});

test('статус: оплачен, просрочен, к оплате (срок сегодня — ещё не просрочен)', () => {
  assert.equal(paymentStatus(pay('2026-11-28'), TODAY), 'overdue');
  assert.equal(paymentStatus(pay('2026-11-29'), TODAY), 'due');
  assert.equal(paymentStatus(pay('2026-11-20', { paidDate: '2026-11-20' }), TODAY), 'paid');
});

test('отсчёт: «осталось 5 дней», «сегодня», «просрочено на 2 дня»; цвет при ≤ 2 днях и просрочке', () => {
  assert.deepEqual(countdown(pay('2026-12-04'), TODAY), { days: 5, text: 'осталось 5 дней', tone: 'normal' });
  assert.deepEqual(countdown(pay('2026-12-02'), TODAY), { days: 3, text: 'осталось 3 дня', tone: 'normal' });
  assert.equal(countdown(pay('2026-12-01'), TODAY).tone, 'warn');
  assert.equal(countdown(pay('2026-11-30'), TODAY).text, 'осталось 1 день');
  assert.deepEqual(countdown(pay('2026-11-29'), TODAY), { days: 0, text: 'сегодня', tone: 'warn' });
  assert.deepEqual(countdown(pay('2026-11-27'), TODAY), { days: -2, text: 'просрочено на 2 дня', tone: 'overdue' });
  assert.equal(countdown(pay('2026-11-08'), TODAY).text, 'просрочено на 21 день');
});

test('ближайший платёж: сначала просроченный с самым старым сроком, иначе ближайший', () => {
  const a = pay('2026-12-10');
  const b = pay('2026-11-20');
  const c = pay('2026-11-25');
  const paid = pay('2026-11-01', { paidDate: '2026-11-01' });
  assert.equal(nearestPayment([a, c, b, paid], TODAY).id, b.id);
  assert.equal(nearestPayment([a, pay('2026-12-01')], TODAY).dueDate, '2026-12-01');
  assert.equal(nearestPayment([paid], TODAY), null);
});

test('«Скоро и просрочено»: до трёх, в течение 7 дней или просроченные, без ближайшего', () => {
  const list = [pay('2026-11-10'), pay('2026-11-20'), pay('2026-12-01'), pay('2026-12-06'), pay('2026-12-07'), pay('2026-12-03')];
  const nearest = nearestPayment(list, TODAY);
  const soon = soonAndOverdue(list, TODAY, nearest.id);
  assert.deepEqual(soon.map((p) => p.dueDate), ['2026-11-20', '2026-12-01', '2026-12-03']);
  const few = [pay('2026-12-06'), pay('2026-12-07')];
  assert.deepEqual(soonAndOverdue(few, TODAY).map((p) => p.dueDate), ['2026-12-06'], 'через 8 дней не попадает');
});

test('сортировка: просроченные (старые первыми), неоплаченные по сроку, оплаченные от новых к старым', () => {
  const list = [
    pay('2026-12-05'), pay('2026-11-02', { paidDate: '2026-11-03' }), pay('2026-11-20'),
    pay('2026-11-10'), pay('2026-12-01'), pay('2026-11-15', { paidDate: '2026-11-16' }),
  ];
  const order = sortPayments(list, TODAY).map((p) => `${paymentStatus(p, TODAY)} ${p.paidDate ?? p.dueDate}`);
  assert.deepEqual(order, [
    'overdue 2026-11-10', 'overdue 2026-11-20', 'due 2026-12-01', 'due 2026-12-05', 'paid 2026-11-16', 'paid 2026-11-03',
  ]);
});

test('«Позже»: неоплаченные после конца следующего месяца', () => {
  assert.equal(isLater(pay('2026-12-31'), TODAY), false);
  assert.equal(isLater(pay('2027-01-01'), TODAY), true);
  assert.equal(isLater(pay('2027-03-01', { paidDate: '2026-11-01' }), TODAY), false);
  const view = paymentsView([pay('2027-02-01'), pay('2026-12-01')], TODAY, {});
  assert.deepEqual(view.main.map((p) => p.dueDate), ['2026-12-01']);
  assert.deepEqual(view.later.map((p) => p.dueDate), ['2027-02-01']);
});

test('фильтры: статус, категория (Школа = питание + взнос), ребёнок', () => {
  const list = [
    pay('2026-12-01', { category: 'school_meals' }), pay('2026-12-01', { category: 'school_fee' }),
    pay('2026-12-01', { category: 'club', childId: 'c2' }), pay('2026-11-01', { category: 'kindergarten' }),
    pay('2026-11-01', { category: 'one_time', paidDate: '2026-11-01' }),
  ];
  assert.equal(filterPayments(list, TODAY, { category: 'school' }).length, 2);
  assert.equal(filterPayments(list, TODAY, { category: 'club' }).length, 1);
  assert.equal(filterPayments(list, TODAY, { status: 'overdue' }).length, 1);
  assert.equal(filterPayments(list, TODAY, { status: 'paid' }).length, 1);
  assert.equal(filterPayments(list, TODAY, { status: 'due' }).length, 3);
  assert.equal(filterPayments(list, TODAY, { childId: 'c2' }).length, 1);
  assert.throws(() => filterPayments(list, TODAY, { category: 'stats' }));
});

test('К7: статус «К оплате» одинаков на Главной и в списке (одна функция)', () => {
  const list = [pay('2026-11-28'), pay('2026-11-29'), pay('2026-12-15'), pay('2027-02-01')];
  const homeIds = [nearestPayment(list, TODAY), ...soonAndOverdue(list, TODAY, nearestPayment(list, TODAY).id)];
  for (const p of homeIds) {
    const inList = filterPayments(list, TODAY, { status: paymentStatus(p, TODAY) });
    assert.ok(inList.some((x) => x.id === p.id), `${p.dueDate} в том же статусе в списке`);
  }
  const dueOnHome = homeIds.filter((p) => paymentStatus(p, TODAY) === 'due').map((p) => p.id);
  const dueInList = filterPayments(list, TODAY, { status: 'due' }).map((p) => p.id);
  for (const id of dueOnHome) assert.ok(dueInList.includes(id));
});

test('Итог месяца: оплачено в этом месяце и осталось до конца месяца, включая просроченные; копейки', () => {
  const list = [
    pay('2026-11-05', { amount: 10050, paidDate: '2026-11-05' }), // оплачено в ноябре
    pay('2026-10-20', { amount: 99999, paidDate: '2026-10-21' }), // оплачено в октябре — не считается
    pay('2026-12-05', { amount: 500, paidDate: '2026-11-28' }), // срок в декабре, оплачен в ноябре — считается
    pay('2026-11-10', { amount: 2001 }), // просрочен — в «осталось»
    pay('2026-11-30', { amount: 3000 }), // конец месяца — в «осталось»
    pay('2026-12-01', { amount: 7000 }), // декабрь — не в этом месяце
  ];
  const s = monthSummary(list, TODAY);
  assert.equal(s.paid, 10550);
  assert.equal(s.left, 5001);
  assert.equal(s.progress, 10550 / 15551);
  assert.deepEqual(monthSummary([], TODAY), { paid: 0, left: 0, progress: 1 });
});

test('подтверждения: «Будет удалён 1 платёж», «1 кружок уйдёт», «21 платёж», «2 кружка уйдут»', async () => {
  const { plural, PAYMENT_FORMS, WILL_BE_DELETED, WILL_GO, CLUB_FORMS } = await import('../../web/js/core/plural.js');
  const del = (n) => `${plural(n, WILL_BE_DELETED)} ${n} ${plural(n, PAYMENT_FORMS)}`;
  const go = (n) => `${n} ${plural(n, CLUB_FORMS)} ${plural(n, WILL_GO)}`;
  assert.equal(del(1), 'Будет удалён 1 платёж');
  assert.equal(del(2), 'Будут удалены 2 платежа');
  assert.equal(del(5), 'Будут удалены 5 платежей');
  assert.equal(del(21), 'Будет удалён 21 платёж');
  assert.equal(go(1), '1 кружок уйдёт');
  assert.equal(go(2), '2 кружка уйдут');
  assert.equal(go(11), '11 кружков уйдут');
});
