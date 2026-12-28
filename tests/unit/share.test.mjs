// Решение 113: «Поделиться» — расписание недели и карточка оплаты.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../web/js/data/store.js';
import { createClub, moveLesson, saveChildBreak, toggleAttendance } from '../../web/js/domain/actions.js';
import {
  FOOTER, paymentCard, paymentShareText, paymentWhen, STORE_URL, weekPeriod, weekPlan, weekShareText,
} from '../../web/js/domain/share.js';
import { createCapacitorPlatform, SHARE_PREFIX } from '../../web/js/platform/capacitor.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

async function world() {
  const store = createStore({ storage: memoryStorage(), clock: fakeClock('2026-12-16T07:00:00.000Z') });
  await store.load();
  const masha = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school', color: 'blue' }));
  const petya = await store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'school', color: 'green' }));
  const chess = await store.transact((tx) => createClub(tx, { childId: masha.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-02', room: '12', schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }] }, '2026-12-16'));
  const pool = await store.transact((tx) => createClub(tx, { childId: petya.id, title: 'Бассейн', payType: 'month', price: 350000, payDay: 17, startDate: '2026-11-02', place: 'ФОК «Волна»', schedule: [{ weekday: 3, time: '18:00' }] }, '2026-12-16'));
  const data = () => ({ children: store.all('children'), clubs: store.all('clubs'), attendance: store.all('attendance') });
  return { store, masha, petya, chess, pool, data };
}

test('период недели: «14–20 декабря», через месяц — «28 декабря – 3 января»', () => {
  assert.equal(weekPeriod('2026-12-14'), '14–20 декабря');
  assert.equal(weekPeriod('2026-12-28'), '28 декабря – 3 января');
});

test('расписание недели: только выбранные дети, по дням, кабинет или место, цвет ребёнка', async () => {
  const w = await world();
  const all = weekPlan(w.data(), '2026-12-14', [w.masha.id, w.petya.id]);
  assert.equal(all.period, '14–20 декабря');
  assert.deepEqual(all.days.map((d) => d.label), ['Вт, 15 декабря', 'Ср, 16 декабря', 'Чт, 17 декабря']);
  assert.deepEqual(all.days[1].lessons, [{ time: '18:00', title: 'Бассейн', child: 'Петя', color: '#2e7d32', where: 'ФОК «Волна»', comment: '' }]);
  assert.equal(all.days[0].lessons[0].where, 'каб. 12');
  const masha = weekPlan(w.data(), '2026-12-14', [w.masha.id]);
  assert.deepEqual(masha.days.map((d) => d.date), ['2026-12-15', '2026-12-17']);
  assert.deepEqual(weekPlan(w.data(), '2026-12-14', []).days, []);
});

test('расписание недели: без отменённых, перенос — в новый день, без дней каникул', async () => {
  const w = await world();
  await w.store.transact((tx) => toggleAttendance(tx, w.chess.id, '2026-12-15', 'cancelled', '2026-12-16'));
  await w.store.transact((tx) => moveLesson(tx, w.chess.id, '2026-12-17', '2026-12-19', '12:00'));
  await w.store.transact((tx) => saveChildBreak(tx, w.petya.id, { from: '2026-12-16', to: '2026-12-16', kind: 'sick' }));
  const plan = weekPlan(w.data(), '2026-12-14', [w.masha.id, w.petya.id]);
  assert.deepEqual(plan.days.map((d) => `${d.date} ${d.lessons.map((l) => `${l.time} ${l.title}`).join(',')}`), ['2026-12-19 12:00 Шахматы']);
});

test('текст недели — период и ссылка на RuStore', () => {
  assert.equal(weekShareText({ period: '14–20 декабря' }), `Расписание на неделю, 14–20 декабря\n\n${FOOTER}: ${STORE_URL}`);
  assert.equal(STORE_URL, 'https://www.rustore.ru/catalog/app/ru.kruzhka.app');
});

test('карточка оплаты: «Завтра оплата», сумма, ребёнок, срок; текст с кабинетом оплаты', async () => {
  assert.equal(paymentWhen(1), 'Завтра оплата');
  assert.equal(paymentWhen(0), 'Сегодня срок оплаты');
  assert.equal(paymentWhen(3), 'Через 3 дня оплата');
  assert.equal(paymentWhen(-2), 'Оплата просрочена на 2 дня');
  const card = paymentCard({ title: 'Бассейн', amount: 350050, dueDate: '2026-12-17' }, { name: 'Петя', color: 'green' }, '2026-12-16', 1);
  assert.deepEqual({ ...card, amount: card.amount.replace(/\s/g, ' ') }, { when: 'Завтра оплата', title: 'Бассейн', amount: '3 500,50 ₽', child: 'Петя', color: '#2e7d32', due: 'до 17 декабря (чт)' });
  const plain = (s) => s.replace(/ /g, ' ');
  assert.equal(plain(paymentShareText(card, 'https://pay.example.ru/')), `Завтра оплата: Бассейн — 3 500,50 ₽, до 17 декабря (чт)\nКабинет оплаты: https://pay.example.ru/\n\n${FOOTER}: ${STORE_URL}`);
  assert.equal(plain(paymentShareText(card)), `Завтра оплата: Бассейн — 3 500,50 ₽, до 17 декабря (чт)\n\n${FOOTER}: ${STORE_URL}`);
});

test('адаптер Capacitor: картинка — файлом во временной папке, текст и файл — в «Поделиться»; отмена — не ошибка', async () => {
  const calls = [];
  const rec = (name, impl = async () => ({})) => async (arg) => { calls.push([name, arg]); return impl(arg); };
  let shareError = null;
  const plugin = () => ({ addListener() {} });
  const p = createCapacitorPlatform({ Plugins: {
    Preferences: plugin(), LocalNotifications: plugin(), App: plugin(), AppLauncher: plugin(),
    Filesystem: {
      readdir: rec('readdir', async () => ({ files: [{ name: `${SHARE_PREFIX}old.png` }, { name: 'kruzhka-backup-1.json' }] })),
      deleteFile: rec('deleteFile'),
      writeFile: rec('writeFile', async ({ path }) => ({ uri: `file:///cache/${path}` })),
    },
    Share: { share: rec('share', async () => { if (shareError) throw new Error(shareError); return {}; }) },
  } });
  assert.deepEqual(await p.shareImage({ name: 'kruzhka-share-week-2026-12-14.png', base64: 'iVBORw0K', text: 'Текст', title: 'Расписание на неделю' }), { shared: true });
  assert.deepEqual(calls.filter(([n]) => n === 'deleteFile').map(([, a]) => a.path), [`${SHARE_PREFIX}old.png`], 'старая картинка удалена, копия — нет');
  assert.deepEqual(calls.find(([n]) => n === 'writeFile')[1], { path: 'kruzhka-share-week-2026-12-14.png', data: 'iVBORw0K', directory: 'CACHE' });
  assert.deepEqual(calls.find(([n]) => n === 'share')[1], { title: 'Расписание на неделю', text: 'Текст', files: ['file:///cache/kruzhka-share-week-2026-12-14.png'], dialogTitle: 'Отправить' });
  shareError = 'Share canceled';
  assert.deepEqual(await p.shareImage({ name: 'kruzhka-share-x.png', base64: 'AA', text: '', title: '' }), { shared: false });
  await assert.rejects(() => p.shareImage({ name: '../x.png', base64: 'AA', text: '', title: '' }), /Недопустимое имя/);
});

test('решение 116: однобуквенное слово не висит в конце строки картинки', async () => {
  const { wrap, glueShort } = await import('../../web/js/ui/shareCanvas.js');
  const ctx = { measureText: (t) => ({ width: t.length * 10 }) };
  // «Бассейн для начинающих и» — 24 знака, влезло бы в 25; «и» уходит на вторую строку
  assert.deepEqual(wrap(ctx, 'Бассейн для начинающих и продолжающих', 250, 2), ['Бассейн для начинающих', 'и продолжающих']);
  assert.deepEqual(glueShort(['Музыка', 'в', 'школе', 'и']), ['Музыка', 'в школе', 'и']);
});

test('решение 118: комментарий кружка — в расписании недели и добавляет строку высоты картинки', async () => {
  const w = await world();
  await w.store.transact((tx) => tx.update('clubs', w.pool.id, { comment: 'Шапочка, очки' }));
  const plan = weekPlan(w.data(), '2026-12-14', [w.masha.id, w.petya.id]);
  assert.equal(plan.days[1].lessons[0].comment, 'Шапочка, очки');
  assert.equal(plan.days[0].lessons[0].comment, '');
  const { weekHeight } = await import('../../web/js/ui/shareCanvas.js');
  const without = { ...plan, days: plan.days.map((d) => ({ ...d, lessons: d.lessons.map((l) => ({ ...l, comment: '' })) })) };
  assert.equal(weekHeight(plan) - weekHeight(without), 44);
});

test('решение 119: карточка занятия — день и время, учреждение, где, преподаватель, комментарий; пустое не показывается', async () => {
  const { lessonCard, lessonShareText } = await import('../../web/js/domain/share.js');
  const full = { title: 'Бассейн', place: 'ФОК «Волна»', room: '3', teacher: 'Иванова А. П.', comment: 'Шапочка, очки' };
  const card = lessonCard(full, { name: 'Петя', color: 'green' }, { name: 'Школа № 5' }, '2026-12-16', '18:00');
  assert.equal(card.when, 'Ср, 16 декабря, 18:00');
  assert.equal(card.color, '#2e7d32');
  assert.deepEqual(card.rows, [['Учреждение', 'Школа № 5'], ['Где', 'ФОК «Волна», каб. 3'], ['Преподаватель', 'Иванова А. П.'], ['Комментарий', 'Шапочка, очки']]);
  assert.equal(lessonShareText(card), `Бассейн — ср, 16 декабря, 18:00\nПетя\nУчреждение: Школа № 5\nГде: ФОК «Волна», каб. 3\nПреподаватель: Иванова А. П.\nКомментарий: Шапочка, очки\n\n${FOOTER}: ${STORE_URL}`);
  const bare = lessonCard({ title: 'Шахматы', place: '', room: '12', teacher: '', comment: '' }, null, null, '2026-12-17', '17:00');
  assert.deepEqual(bare.rows, [['Где', 'каб. 12']]);
  assert.equal(lessonShareText(bare), `Шахматы — чт, 17 декабря, 17:00\nГде: каб. 12\n\n${FOOTER}: ${STORE_URL}`);
});

test('решение 124: разовые события — в расписании недели по времени, отменённые и чужие дети — нет; карточка события', async () => {
  const w = await world();
  const { createEvent, setEventCancelled } = await import('../../web/js/domain/events.js');
  const { eventCard, lessonShareText } = await import('../../web/js/domain/share.js');
  const doctor = await w.store.transact((tx) => createEvent(tx, { childId: w.masha.id, title: 'Врач', date: '2026-12-15', time: '10:30', place: 'Поликлиника № 2', comment: 'Взять полис' }, { amount: 50000, dueDate: '2026-12-15' }));
  await w.store.transact((tx) => createEvent(tx, { childId: w.masha.id, title: 'Ёлка', date: '2026-12-15', time: '19:00' }));
  const off = await w.store.transact((tx) => createEvent(tx, { childId: w.masha.id, title: 'Цирк', date: '2026-12-18', time: '12:00' }));
  await w.store.transact((tx) => setEventCancelled(tx, off.event.id, true));
  await w.store.transact((tx) => createEvent(tx, { childId: w.petya.id, title: 'Стоматолог', date: '2026-12-15', time: '09:00' }));
  const data = { ...w.data(), events: w.store.all('events') };
  const plan = weekPlan(data, '2026-12-14', [w.masha.id]);
  assert.deepEqual(plan.days.map((d) => d.label), ['Вт, 15 декабря', 'Чт, 17 декабря'], 'отменённый цирк — нет');
  assert.deepEqual(plan.days[0].lessons.map((l) => `${l.time} ${l.title} ${l.where}`), ['10:30 Врач Поликлиника № 2', '17:00 Шахматы каб. 12', '19:00 Ёлка ']);
  assert.equal(plan.days[0].lessons[0].comment, 'Взять полис');
  const card = JSON.parse(JSON.stringify(eventCard(doctor.event, w.masha, doctor.payment)).replace(/\u00a0| /g, ' '));
  assert.deepEqual(card, {
    when: 'Вт, 15 декабря, 10:30', title: 'Врач', child: 'Маша', color: '#283593', kind: 'Событие',
    rows: [['Где', 'Поликлиника № 2'], ['Оплата', '500 ₽ до 15 декабря'], ['Комментарий', 'Взять полис']],
  });
  assert.equal(lessonShareText(card).replace(/\u00a0/g, ' '), `Врач — вт, 15 декабря, 10:30\nМаша\nГде: Поликлиника № 2\nОплата: 500 ₽ до 15 декабря\nКомментарий: Взять полис\n\n${FOOTER}: ${STORE_URL}`);
});
