// Решение 108: данные для виджета «Занятия на сегодня».

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackground } from '../../web/js/app/background.js';
import { createStore } from '../../web/js/data/store.js';
import { createClub, moveLesson, saveChildBreak, toggleAttendance } from '../../web/js/domain/actions.js';
import { WIDGET_DAYS, widgetSnapshot } from '../../web/js/domain/widget.js';
import { createCapacitorPlatform } from '../../web/js/platform/capacitor.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

process.env.TZ = 'Europe/Moscow';

/** Ср 9 декабря 2026, 10:00 по Москве. */
async function world({ widget = true } = {}) {
  const clock = fakeClock('2026-12-09T07:00:00.000Z');
  const store = createStore({ storage: memoryStorage(), clock });
  await store.load();
  const sent = [];
  const platform = {
    storage: memoryStorage(),
    onResume() {},
    notifications: { async checkPermission() { return 'prompt'; }, async getPending() { return []; }, async schedule() {}, async cancel() {}, async getDeliveredIds() { return []; }, async removeDelivered() {} },
    widget: widget ? { async update(json) { sent.push(JSON.parse(json)); } } : null,
  };
  const bg = createBackground({ store, platform, clock });
  await bg.start();
  const masha = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school', color: 'blue' }));
  const petya = await store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'school', color: 'green' }));
  const chess = await store.transact((tx) => createClub(tx, { childId: masha.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-02', room: '12', schedule: [{ weekday: 3, time: '17:00' }] }, '2026-12-09'));
  const ball = await store.transact((tx) => createClub(tx, { childId: petya.id, title: 'Футбол', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-02', schedule: [{ weekday: 3, time: '15:30' }, { weekday: 5, time: '18:00' }] }, '2026-12-09'));
  await bg.idle();
  return { store, bg, sent, masha, petya, chess, ball, clock };
}

const last = (w) => w.sent.at(-1);

test('виджет: дети с цветами, занятия на 14 дней по времени, кабинет', async () => {
  const w = await world();
  const s = last(w);
  assert.equal(s.v, 1);
  assert.equal(s.from, '2026-12-09');
  assert.equal(Object.keys(s.days).length, WIDGET_DAYS);
  assert.equal(Object.keys(s.days).at(-1), '2026-12-22');
  assert.deepEqual(s.children, [
    { id: w.masha.id, name: 'Маша', color: '#283593' },
    { id: w.petya.id, name: 'Петя', color: '#2e7d32' },
  ]);
  assert.deepEqual(s.days['2026-12-09'], [
    { child: w.petya.id, time: '15:30', title: 'Футбол', room: '' },
    { child: w.masha.id, time: '17:00', title: 'Шахматы', room: '12' },
  ]);
  assert.deepEqual(s.days['2026-12-10'], []);
  assert.deepEqual(s.days['2026-12-11'].map((l) => l.title), ['Футбол']);
});

test('виджет: отменённые и перенесённые не показываются, перенесённое — в новый день; каникулы скрывают занятия', async () => {
  const w = await world();
  await w.store.transact((tx) => toggleAttendance(tx, w.ball.id, '2026-12-09', 'cancelled', '2026-12-09'));
  await w.store.transact((tx) => moveLesson(tx, w.chess.id, '2026-12-16', '2026-12-17', '16:00'));
  await w.store.transact((tx) => saveChildBreak(tx, w.petya.id, { from: '2026-12-18', to: '2026-12-20', kind: 'vacation' }));
  await w.bg.idle();
  const s = last(w);
  assert.deepEqual(s.days['2026-12-09'].map((l) => l.title), ['Шахматы'], 'отменённый футбол убран');
  assert.deepEqual(s.days['2026-12-16'].map((l) => l.title), ['Футбол'], 'шахматы ушли с 16-го');
  assert.deepEqual(s.days['2026-12-17'].map((l) => `${l.time} ${l.title}`), ['16:00 Шахматы']);
  assert.deepEqual(s.days['2026-12-18'], [], 'каникулы Пети');
});

test('виджет: передаётся только при изменении данных; без виджета в оболочке — ничего не ломается', async () => {
  const w = await world();
  const n = w.sent.length;
  await w.bg.refresh();
  await w.bg.idle();
  assert.equal(w.sent.length, n, 'те же данные второй раз не передаются');
  w.clock.advanceDays(1);
  await w.bg.refresh();
  await w.bg.idle();
  assert.equal(w.sent.length, n + 1, 'на следующий день — заново');
  assert.equal(last(w).from, '2026-12-10');

  const quiet = await world({ widget: false });
  assert.equal(quiet.sent.length, 0);
});

test('виджет: пользовательский текст передаётся как есть, без разметки — виджет показывает его текстом', () => {
  const evil = '<b>Шахматы</b>';
  const s = widgetSnapshot({
    children: [{ id: 'c', name: '<i>Маша</i>', color: 'red' }],
    clubs: [{ id: 'k', childId: 'c', title: evil, schedule: [{ weekday: 3, time: '17:00' }], startDate: '2026-12-01', archivedAt: null, moves: [], pastSchedules: [], room: '' }],
    attendance: [],
  }, '2026-12-09', 1);
  assert.equal(s.days['2026-12-09'][0].title, evil);
  assert.equal(s.children[0].name, '<i>Маша</i>');
});

test('адаптер Capacitor: виджет через плагин KruzhkaWidget; без плагина — null', async () => {
  const calls = [];
  const plugin = () => ({ addListener() {} });
  const base = { Preferences: plugin(), LocalNotifications: plugin(), App: plugin(), Share: plugin(), Filesystem: plugin(), AppLauncher: plugin() };
  const p = createCapacitorPlatform({ Plugins: { ...base, KruzhkaWidget: { update: async (arg) => { calls.push(arg); } } } });
  await p.widget.update('{"v":1}');
  assert.deepEqual(calls, [{ data: '{"v":1}' }]);
  assert.equal(createCapacitorPlatform({ Plugins: base }).widget, null);
});

test('решение 110: текст состояния виджета в «Ещё»', async () => {
  const { widgetStatusText } = await import('../../web/js/screens/widgetBlock.js');
  assert.equal(widgetStatusText({ registered: false, pinSupported: true, placed: 0 }), 'Android не видит виджет приложения');
  assert.equal(widgetStatusText({ registered: true, pinSupported: true, placed: 0 }), 'На экране виджета нет');
  assert.equal(widgetStatusText({ registered: true, pinSupported: false, placed: 1 }), 'На экране: 1');
  assert.equal(widgetStatusText(null), '');
});

test('решение 110: адаптер — status и pin идут в плагин KruzhkaWidget', async () => {
  const calls = [];
  const plugin = () => ({ addListener() {} });
  const base = { Preferences: plugin(), LocalNotifications: plugin(), App: plugin(), Share: plugin(), Filesystem: plugin(), AppLauncher: plugin() };
  const p = createCapacitorPlatform({ Plugins: { ...base, KruzhkaWidget: {
    update: async () => {}, status: async () => { calls.push('status'); return { registered: true, pinSupported: true, placed: 0 }; }, pin: async (arg) => { calls.push(`pin ${arg.kind}`); return { requested: true }; },
  } } });
  assert.deepEqual(await p.widget.status(), { registered: true, pinSupported: true, placed: 0 });
  assert.deepEqual(await p.widget.pin(), { requested: true });
  assert.deepEqual(await p.widget.pin('week'), { requested: true });
  assert.deepEqual(calls, ['status', 'pin today', 'pin week']);
});

test('решение 122: состояние по размеру — новая оболочка (kinds) и старая (только «Сегодня»)', async () => {
  const { kindStatus, widgetManual } = await import('../../web/js/screens/widgetBlock.js');
  const fresh = { registered: true, pinSupported: false, placed: 1, kinds: { today: { registered: true, placed: 1 }, next: { registered: true, placed: 0 }, week: { registered: false, placed: 0 } } };
  assert.deepEqual(kindStatus(fresh, 'next'), { registered: true, placed: 0, pinSupported: false });
  assert.deepEqual(kindStatus(fresh, 'week'), { registered: false, placed: 0, pinSupported: false });
  const legacy = { registered: true, pinSupported: true, placed: 2 };
  assert.equal(kindStatus(legacy, 'today'), legacy);
  assert.equal(kindStatus(legacy, 'week'), null);
  assert.equal(kindStatus(null, 'today'), null);
  assert.equal(widgetManual('Ближайшее занятие'), 'Долгое нажатие на рабочий стол → «Виджеты» → «Кружка» → «Ближайшее занятие».');
});

test('решение 124: разовые события попадают в виджет вместе с занятиями, по времени; отменённые — нет', async () => {
  const w = await world();
  const { createEvent, setEventCancelled } = await import('../../web/js/domain/events.js');
  await w.store.transact((tx) => createEvent(tx, { childId: w.masha.id, title: 'Врач', date: '2026-12-09', time: '16:00' }));
  const off = await w.store.transact((tx) => createEvent(tx, { childId: w.petya.id, title: 'Цирк', date: '2026-12-09', time: '19:00' }));
  await w.store.transact((tx) => setEventCancelled(tx, off.event.id, true));
  await w.bg.idle();
  const s = last(w);
  assert.deepEqual(s.days['2026-12-09'].map((l) => `${l.time} ${l.title}`), ['15:30 Футбол', '16:00 Врач', '17:00 Шахматы']);
});
