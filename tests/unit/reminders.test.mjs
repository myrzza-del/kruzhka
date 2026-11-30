import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackground } from '../../web/js/app/background.js';
import { createStore } from '../../web/js/data/store.js';
import { archiveChild, archiveClub, createClub, deletePayment, markPaid } from '../../web/js/domain/actions.js';
import { paymentTasks, planTasks, reminderSummary, reminderText, syncTasks, taskId, whenText } from '../../web/js/domain/reminders.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

process.env.TZ = 'Europe/Moscow'; // время «19:00» — местное время устройства

const ON = { remindersEnabled: true, reminderTime: '19:00', reminderOffsets: [3, 1, 0] };
const P = {
  id: '00000000-0000-4000-8000-000000000001', title: 'Питание', amount: 10050, dueDate: '2026-12-05',
  paidDate: null, remind: true, deletedAt: null,
};
const plain = (s) => s.replace(/ /g, ' ');
const local = (s) => new Date(s); // строка без Z — местное время

/** Уведомления платформы в памяти (как у браузерного адаптера). */
function memNotifications(permission = 'granted') {
  const pending = new Map();
  return {
    pending,
    permission,
    async checkPermission() { return this.permission; },
    async getPending() { return [...pending.values()]; },
    async schedule(tasks) { for (const t of tasks) pending.set(t.id, t); },
    async cancel(ids) { for (const id of ids) pending.delete(id); },
    delivered: new Set(),
    async getDeliveredIds() { return [...this.delivered]; },
    async removeDelivered(keep) { const k = new Set(keep); for (const id of [...this.delivered]) if (!k.has(id)) this.delivered.delete(id); },
  };
}

test('К8: у задач есть at, id 32-бит, тексты разные для «за 3 дня», «завтра», «сегодня»', () => {
  const tasks = paymentTasks(P, ON, local('2026-11-29T10:00'));
  assert.deepEqual(tasks.map((t) => t.at), ['2026-12-02T19:00', '2026-12-04T19:00', '2026-12-05T19:00', '2026-12-06T19:00']);
  assert.deepEqual(tasks.map((t) => plain(t.text)), [
    'Платёж: Питание · через 3 дня · 100,50 ₽',
    'Платёж: Питание · завтра · 100,50 ₽',
    'Платёж: Питание · сегодня · 100,50 ₽',
    'Платёж: Питание · просрочен · 100,50 ₽',
  ]);
  assert.equal(new Set(tasks.map((t) => t.text)).size, 4);
  for (const t of tasks) {
    assert.ok(Number.isInteger(t.id) && t.id > 0 && t.id <= 0x7fffffff, `id ${t.id}`);
    assert.equal(t.paymentId, P.id);
    assert.ok(t.title);
    assert.deepEqual(Object.keys(t).sort(), ['at', 'id', 'paymentId', 'text', 'title']);
  }
});

test('id детерминирован из платежа и даты', () => {
  assert.equal(taskId(P.id, '2026-12-02'), taskId(P.id, '2026-12-02'));
  assert.notEqual(taskId(P.id, '2026-12-02'), taskId(P.id, '2026-12-03'));
  assert.notEqual(taskId(P.id, '2026-12-02'), taskId('00000000-0000-4000-8000-000000000002', '2026-12-02'));
});

test('прошедшие моменты не передаются — с учётом времени суток', () => {
  // 4 декабря в 18:59 — напоминание «завтра» (4-го в 19:00) ещё впереди.
  assert.deepEqual(paymentTasks(P, ON, local('2026-12-04T18:59')).map((t) => t.at), ['2026-12-04T19:00', '2026-12-05T19:00', '2026-12-06T19:00']);
  // В 19:00 ровно — уже не будущее.
  assert.deepEqual(paymentTasks(P, ON, local('2026-12-04T19:00')).map((t) => t.at), ['2026-12-05T19:00', '2026-12-06T19:00']);
  // Просроченный: одно напоминание на следующий день после срока, потом ничего.
  assert.deepEqual(paymentTasks(P, ON, local('2026-12-05T20:00')).map((t) => plain(t.text)), ['Платёж: Питание · просрочен · 100,50 ₽']);
  assert.deepEqual(paymentTasks(P, ON, local('2026-12-06T19:01')), []);
});

test('сроки напоминаний и время из настроек; склонение в тексте', () => {
  const only1 = paymentTasks(P, { ...ON, reminderOffsets: [1], reminderTime: '08:30' }, local('2026-11-29T10:00'));
  assert.deepEqual(only1.map((t) => t.at), ['2026-12-04T08:30', '2026-12-06T08:30']);
  assert.equal(whenText('2026-11-14', '2026-12-05'), 'через 21 день');
  assert.equal(whenText('2026-11-13', '2026-12-05'), 'через 22 дня');
  assert.equal(whenText('2026-11-10', '2026-12-05'), 'через 25 дней');
  assert.ok(!reminderText({ ...P, title: 'Питание' }, '2026-12-04').includes('Маша'), 'имени ребёнка нет');
});

test('нет задач: напоминания выключены, у платежа «Напоминать» снято, оплачен, удалён', () => {
  const now = local('2026-11-29T10:00');
  assert.deepEqual(paymentTasks(P, { ...ON, remindersEnabled: false }, now), []);
  assert.deepEqual(paymentTasks({ ...P, remind: false }, ON, now), []);
  assert.deepEqual(paymentTasks({ ...P, paidDate: '2026-11-29' }, ON, now), []);
  assert.deepEqual(paymentTasks({ ...P, deletedAt: '2026-11-29T07:00:00.000Z' }, ON, now), []);
});

test('полоса на Главной: «Напомним 9 и 10 ноября в 19:00» / не запланировано / не включены', () => {
  const p = { ...P, dueDate: '2026-11-10' };
  const settings = { ...ON, reminderOffsets: [1, 0] };
  assert.equal(reminderSummary(p, settings, local('2026-11-08T10:00')).text, 'Напомним 9, 10 и 11 ноября в 19:00');
  assert.equal(reminderSummary(p, { ...ON, reminderOffsets: [1, 0] }, local('2026-11-10T20:00')).text, 'Напомним 11 ноября в 19:00');
  assert.equal(reminderSummary(p, settings, local('2026-11-12T10:00')).text, 'Напоминание не запланировано');
  assert.equal(reminderSummary(p, { ...ON, remindersEnabled: false }, local('2026-11-08T10:00')).text, 'Напоминания не включены');
});

test('согласование с платформой: лишнее отменяется, новое планируется, повтор ничего не делает', async () => {
  const n = memNotifications();
  const plan = planTasks({ payments: [P], settings: ON }, local('2026-11-29T10:00'));
  assert.equal((await syncTasks(n, plan)).scheduled.length, 4);
  assert.deepEqual(await syncTasks(n, plan), { cancelled: [], scheduled: [] }, 'повтор ничего не меняет');
  // Сменили время — все задачи заменены.
  const plan2 = planTasks({ payments: [P], settings: { ...ON, reminderTime: '09:00' } }, local('2026-11-29T10:00'));
  const r = await syncTasks(n, plan2);
  assert.equal(r.cancelled.length, 4);
  assert.equal(r.scheduled.length, 4);
  assert.ok([...n.pending.values()].every((t) => t.at.endsWith('T09:00')));
});

/** Полная проверка на настоящем хранилище: отмена во всех случаях из раздела 10. */
async function world() {
  const storage = memoryStorage();
  const clock = fakeClock('2026-11-29T07:00:00.000Z'); // 10:00 по Москве
  const store = createStore({ storage, clock });
  await store.load();
  const notifications = memNotifications();
  const platform = { notifications, storage: memoryStorage(), onResume() {} };
  const bg = createBackground({ store, platform, clock });
  await bg.start();
  await store.transact((tx) => tx.updateSettings({ remindersEnabled: true }));
  const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  const pay = await store.transact((tx) => tx.create('payments', { title: 'Питание', childId: child.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05' }));
  await bg.idle();
  const ofPayment = (id) => [...notifications.pending.values()].filter((t) => t.paymentId === id);
  return { store, bg, notifications, child, pay, ofPayment, clock };
}

test('К8: отмена при удалении', async () => {
  const w = await world();
  assert.equal(w.ofPayment(w.pay.id).length, 4);
  await w.store.transact((tx) => deletePayment(tx, w.pay.id));
  await w.bg.idle();
  assert.equal(w.ofPayment(w.pay.id).length, 0);
});

test('К8: отмена при оплате', async () => {
  const w = await world();
  await w.store.transact((tx) => markPaid(tx, w.pay.id, '2026-11-29'));
  await w.bg.idle();
  assert.equal(w.ofPayment(w.pay.id).length, 0);
});

test('К8: отмена при архивировании кружка и ребёнка', async () => {
  const w = await world();
  const club = await w.store.transact((tx) => createClub(tx, { childId: w.child.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-03', schedule: [{ weekday: 2, time: '17:00' }] }, '2026-11-29'));
  await w.bg.idle();
  const clubPayments = w.store.all('payments').filter((p) => p.clubId === club.id);
  assert.ok(clubPayments.some((p) => w.ofPayment(p.id).length > 0), 'у автоплатежей есть задачи');
  await w.store.transact((tx) => archiveClub(tx, club.id, '2026-11-29', '2026-11-29T07:00:00.000Z'));
  await w.bg.idle();
  for (const p of clubPayments) {
    if (p.dueDate >= '2026-11-29') assert.equal(w.ofPayment(p.id).length, 0, p.clubMonth);
  }
  assert.ok(w.ofPayment(w.pay.id).length > 0, 'чужие задачи не тронуты');
  await w.store.transact((tx) => archiveChild(tx, w.child.id, '2026-11-29T07:00:00.000Z'));
  await w.bg.idle();
  assert.equal(w.notifications.pending.size, 0);
});

test('К8: отмена при отключении напоминаний и при смене сроков или времени', async () => {
  const w = await world();
  await w.store.transact((tx) => tx.updateSettings({ reminderOffsets: [0] }));
  await w.bg.idle();
  assert.deepEqual(w.ofPayment(w.pay.id).map((t) => t.at), ['2026-12-05T19:00', '2026-12-06T19:00']);
  await w.store.transact((tx) => tx.updateSettings({ reminderTime: '07:15' }));
  await w.bg.idle();
  assert.deepEqual(w.ofPayment(w.pay.id).map((t) => t.at), ['2026-12-05T07:15', '2026-12-06T07:15']);
  await w.store.transact((tx) => tx.updateSettings({ remindersEnabled: false }));
  await w.bg.idle();
  assert.equal(w.notifications.pending.size, 0);
});

test('К8: смена срока платежа перепланирует; при «Стереть все данные» задач не остаётся', async () => {
  const w = await world();
  await w.store.transact((tx) => tx.update('payments', w.pay.id, { dueDate: '2026-12-20' }));
  await w.bg.idle();
  assert.deepEqual(w.ofPayment(w.pay.id).map((t) => t.at), ['2026-12-17T19:00', '2026-12-19T19:00', '2026-12-20T19:00', '2026-12-21T19:00']);
  // Стирание данных — это пустой план; сама кнопка появится на шаге 6.
  await syncTasks(w.notifications, []);
  assert.equal(w.notifications.pending.size, 0);
});

test('перепланирование при запуске: прошедшие задачи уходят, новые появляются', async () => {
  const w = await world();
  w.clock.set('2026-12-04T17:00:00.000Z'); // 4 декабря, 20:00 по Москве
  await w.bg.refresh();
  assert.deepEqual(w.ofPayment(w.pay.id).map((t) => t.at), ['2026-12-05T19:00', '2026-12-06T19:00']);
});

test('вопрос 54: без разрешения задачи не ставятся и снимаются; после разрешения — планируются', async () => {
  const storage = memoryStorage();
  const clock = fakeClock('2026-11-29T07:00:00.000Z');
  const store = createStore({ storage, clock });
  await store.load();
  const notifications = memNotifications('prompt'); // новый телефон после восстановления копии
  const changes = [];
  const bg = createBackground({ store, platform: { notifications, storage: memoryStorage(), onResume() {} }, clock, onPermissionChange: (p) => changes.push(p) });
  await bg.start();
  await store.transact((tx) => tx.updateSettings({ remindersEnabled: true }));
  const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  const pay = await store.transact((tx) => tx.create('payments', { title: 'Питание', childId: child.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05' }));
  await bg.idle();
  assert.equal(notifications.pending.size, 0, 'без разрешения задач нет');
  assert.equal(bg.permission(), 'prompt');
  assert.equal(reminderSummary(pay, store.settings(), local('2026-11-29T10:00'), bg.permission()).text, 'Напоминания не включены');

  // Разрешение дали (кнопкой «Включить» или в настройках телефона) — при возврате всё планируется.
  notifications.permission = 'granted';
  await bg.refresh();
  assert.equal(notifications.pending.size, 4);
  assert.deepEqual(changes, ['granted'], 'начальное «prompt» изменением не считается');
  assert.match(reminderSummary(pay, store.settings(), local('2026-11-29T10:00'), bg.permission()).text, /^Напомним/);

  // Разрешение отозвали в настройках телефона — задачи снимаются.
  notifications.permission = 'denied';
  await bg.refresh();
  assert.equal(notifications.pending.size, 0);
  assert.deepEqual(changes, ['granted', 'denied']);
});

/** Ошибки фоновой работы уходят в console.error — в этих тестах их быть не должно. */
function watchErrors() {
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.map(String).join(' '));
  return { errors, stop: () => { console.error = orig; } };
}

async function world2({ clockIso = '2026-12-05T07:00:00.000Z' } = {}) {
  const storage = memoryStorage();
  const clock = fakeClock(clockIso); // 10:00 по Москве
  const store = createStore({ storage, clock });
  await store.load();
  const notifications = memNotifications();
  const missed = [];
  const platform = { notifications, storage, onResume() {} };
  const bg = createBackground({ store, platform, clock, onMissed: (l) => missed.push(...l) });
  await bg.start();
  await store.transact((tx) => tx.updateSettings({ remindersEnabled: true, reminderTime: '19:00' }));
  const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  const pay = await store.transact((tx) => tx.create('payments', { title: 'Питание', childId: child.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05' }));
  await bg.idle();
  return { store, bg, notifications, clock, pay, missed, storage, platform };
}

test('В1: при запуске задачи ставятся заново, даже если плагин «помнит» их', async () => {
  const w = watchErrors();
  try {
    const { bg, notifications } = await world2();
    const calls = [];
    const orig = notifications.schedule.bind(notifications);
    notifications.schedule = async (tasks) => { calls.push(tasks.map((t) => t.id)); return orig(tasks); };
    await bg.syncReminders();
    assert.deepEqual(calls, [], 'обычная сверка: всё уже стоит — ничего не ставим');
    await bg.refresh();
    assert.equal(calls.length, 1, 'запуск или возврат: ставим всё заново');
    assert.equal(calls[0].length, notifications.pending.size);
    assert.deepEqual(w.errors, []);
  } finally {
    w.stop();
  }
});

test('М8: наступившее сегодня напоминание после смены времени второй раз не ставится', async () => {
  const w = watchErrors();
  try {
    const { store, bg, notifications, clock } = await world2();
    assert.ok([...notifications.pending.values()].some((t) => t.at === '2026-12-05T19:00'));
    clock.set('2026-12-05T16:30:00.000Z'); // 19:30 — напоминание «сегодня» уже пришло
    await bg.syncReminders();
    await store.transact((tx) => tx.updateSettings({ reminderTime: '21:00' }));
    await bg.idle();
    const today = [...notifications.pending.values()].filter((t) => t.at.startsWith('2026-12-05'));
    assert.deepEqual(today, [], 'второго «сегодня» в 21:00 нет');
    assert.ok([...notifications.pending.values()].some((t) => t.at === '2026-12-06T21:00'), 'просрочка завтра — по новому времени');
    assert.deepEqual(w.errors, []);
  } finally {
    w.stop();
  }
});

test('В3: напоминание за сегодня, наступившее при закрытом приложении, показывается при запуске', async () => {
  const w = watchErrors();
  try {
    const { bg, clock, missed, notifications, pay } = await world2();
    clock.set('2026-12-05T17:00:00.000Z'); // 20:00 — приложение открыли после 19:00
    await bg.refresh();
    assert.equal(missed.length, 1);
    assert.equal(missed[0].paymentId, pay.id);
    assert.equal(missed[0].at, '2026-12-05T19:00');
    assert.match(missed[0].text, /Питание · сегодня/);
    await bg.refresh();
    assert.equal(missed.length, 1, 'повторно не показывается');
    // Если уведомление ещё в шторке — пользователь его видит, на Главной не дублируем.
    const w2 = await world2();
    w2.notifications.delivered.add([...w2.notifications.pending.values()].find((t) => t.at === '2026-12-05T19:00').id);
    w2.clock.set('2026-12-05T17:00:00.000Z');
    await w2.bg.refresh();
    assert.deepEqual(w2.missed, []);
    void notifications;
    assert.deepEqual(w.errors, []);
  } finally {
    w.stop();
  }
});

test('М6: после оплаты уведомление убирается из шторки', async () => {
  const w = watchErrors();
  try {
    const { store, bg, notifications, pay } = await world2();
    const id = [...notifications.pending.values()].find((t) => t.at === '2026-12-05T19:00').id;
    notifications.delivered.add(id);
    await bg.syncReminders();
    assert.ok(notifications.delivered.has(id), 'пока не оплачено — остаётся');
    await store.transact((tx) => markPaid(tx, pay.id, '2026-12-05'));
    await bg.idle();
    assert.equal(notifications.delivered.has(id), false);
    assert.deepEqual(w.errors, []);
  } finally {
    w.stop();
  }
});
