import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, SCHEMA_VERSION } from '../../web/js/data/schema.js';
import { CORRUPT_KEY, createStore, DATA_KEY } from '../../web/js/data/store.js';
import { fakeClock, memoryStorage, seqIds } from './fixtures.mjs';

async function freshStore(initial) {
  const storage = memoryStorage(initial);
  const clock = fakeClock();
  const store = createStore({ storage, clock, idGen: seqIds() });
  const result = await store.load();
  return { storage, clock, store, result };
}

const saved = (storage) => JSON.parse(storage.map.get(DATA_KEY));

async function addChild(store, name = 'Маша') {
  return store.transact((tx) => tx.create('children', { name, kind: 'school' }));
}

test('первый запуск: пусто, ничего не зашито', async () => {
  const { store, result, storage } = await freshStore();
  assert.equal(result.status, 'empty');
  assert.deepEqual(store.all('children'), []);
  assert.deepEqual(store.all('payments'), []);
  assert.equal(store.settings().onboarded, false);
  assert.equal(storage.map.size, 0, 'до первого изменения ничего не записано');
});

test('создание: UUID, createdAt = updatedAt, значения по умолчанию, запись сохраняется', async () => {
  const { store, storage } = await freshStore();
  const c = await addChild(store);
  assert.match(c.id, /^[0-9a-f-]{36}$/);
  // Пустое состояние уже заняло 09:00:00.000, отметки строго растут.
  assert.equal(c.createdAt, '2026-11-29T09:00:00.001Z');
  assert.equal(c.updatedAt, c.createdAt);
  assert.equal(c.group, '');
  assert.equal(c.birthYear, null);
  assert.equal(saved(storage).children.length, 1);
  assert.equal(saved(storage).schemaVersion, SCHEMA_VERSION);
});

test('изменение меняет updatedAt, createdAt остаётся; отметки строго растут', async () => {
  const { store, clock } = await freshStore();
  const c = await addChild(store);
  clock.advanceDays(1);
  const u = await store.transact((tx) => tx.update('children', c.id, { name: 'Мария' }));
  assert.equal(u.createdAt, c.createdAt);
  assert.equal(u.updatedAt, '2026-11-30T09:00:00.000Z');
  // Два изменения в одну миллисекунду всё равно дают разные отметки.
  const [a, b] = await store.transact((tx) => [
    tx.update('children', c.id, { group: '1' }).updatedAt,
    tx.update('children', c.id, { group: '2' }).updatedAt,
  ]);
  assert.ok(b > a, `${a} < ${b}`);
});

test('служебные поля нельзя подменить', async () => {
  const { store } = await freshStore();
  const c = await addChild(store);
  for (const patch of [{ id: 'x' }, { createdAt: 'x' }, { updatedAt: 'x' }, { deletedAt: 'x' }]) {
    await assert.rejects(store.transact((tx) => tx.update('children', c.id, patch)), /меняется только хранилищем/);
  }
});

test('вычисляемое не сохраняется: попытка записать статус отклоняется', async () => {
  const { store } = await freshStore();
  const c = await addChild(store);
  await assert.rejects(
    store.transact((tx) => tx.create('payments', { title: 'Питание', childId: c.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05', status: 'paid' })),
    (e) => e.details.some((d) => d.includes('лишнее поле «status»')),
  );
});

test('ошибка внутри изменения откатывает всё целиком', async () => {
  const { store, storage } = await freshStore();
  await addChild(store, 'Маша');
  const before = storage.map.get(DATA_KEY);
  await assert.rejects(store.transact((tx) => {
    tx.create('children', { name: 'Петя', kind: 'school' });
    tx.create('children', { name: '', kind: 'school' }); // неверное имя
  }));
  assert.deepEqual(store.all('children').map((c) => c.name), ['Маша']);
  assert.equal(storage.map.get(DATA_KEY), before);
});

test('если запись на диск не удалась, данные в памяти не меняются', async () => {
  const { store, storage } = await freshStore();
  await addChild(store, 'Маша');
  storage.failNextSet = true;
  await assert.rejects(addChild(store, 'Петя'), /диск переполнен/);
  assert.deepEqual(store.all('children').map((c) => c.name), ['Маша']);
});

test('нарушение связи между записями не сохраняется', async () => {
  const { store } = await freshStore();
  await assert.rejects(
    store.transact((tx) => tx.create('payments', { title: 'X', childId: '00000000-0000-4000-8000-999999999999', category: 'other', amount: 100, dueDate: '2026-12-01' })),
    (e) => e.details.some((d) => d.includes('несуществующую')),
  );
});

test('мягкое удаление: платёж скрыт, но хранится; через 30 дней удаляется физически', async () => {
  const { store, storage, clock } = await freshStore();
  const c = await addChild(store);
  const p = await store.transact((tx) => tx.create('payments', { title: 'Питание', childId: c.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05' }));
  await store.transact((tx) => tx.softDelete('payments', p.id));
  assert.deepEqual(store.all('payments'), [], 'не показывается');
  const rec = saved(storage).payments[0];
  assert.equal(rec.deletedAt, rec.updatedAt, 'deletedAt и updatedAt выставлены');
  assert.ok(rec.deletedAt);

  // Через 29 дней запись ещё на месте.
  clock.advanceDays(29);
  let reopened = createStore({ storage, clock });
  assert.equal((await reopened.load()).purged, 0);
  assert.equal(reopened.snapshot().payments.length, 1);

  // Через 30 с лишним — удалена и с диска.
  clock.advanceDays(1.01);
  reopened = createStore({ storage, clock });
  assert.equal((await reopened.load()).purged, 1);
  assert.equal(reopened.snapshot().payments.length, 0);
  assert.equal(saved(storage).payments.length, 0);
});

test('мягкое удаление только для платежей, удаление без следа — только для посещений', async () => {
  const { store } = await freshStore();
  const c = await addChild(store);
  await assert.rejects(store.transact((tx) => tx.softDelete('children', c.id)), /только для платежей/);
  await assert.rejects(store.transact((tx) => tx.remove('children', c.id)), /только отметки посещений/);
});

test('данные переживают перезапуск', async () => {
  const { store, storage, clock } = await freshStore();
  await addChild(store, 'Маша');
  await store.transact((tx) => tx.updateSettings({ userName: 'Ирина', onboarded: true }));
  const again = createStore({ storage, clock });
  assert.equal((await again.load()).status, 'loaded');
  assert.deepEqual(again.all('children').map((c) => c.name), ['Маша']);
  assert.equal(again.settings().userName, 'Ирина');
});

test('настройки проверяются', async () => {
  const { store } = await freshStore();
  await assert.rejects(store.transact((tx) => tx.updateSettings({ userName: 'x'.repeat(31) })));
  await assert.rejects(store.transact((tx) => tx.updateSettings({ reminderOffsets: [] })), /не прошли проверку/);
  await assert.rejects(store.transact((tx) => tx.updateSettings({ reminderTime: '25:00' })));
  await store.transact((tx) => tx.updateSettings({ reminderOffsets: [1], reminderTime: '08:30' }));
  assert.deepEqual(store.settings().reminderOffsets, [1]);
});

test('чтение отдаёт копии: изменить данные в обход хранилища нельзя', async () => {
  const { store } = await freshStore();
  await addChild(store, 'Маша');
  store.all('children')[0].name = 'Взлом';
  store.settings().userName = 'Взлом';
  assert.equal(store.all('children')[0].name, 'Маша');
  assert.equal(store.settings().userName, '');
});

for (const [label, raw] of [
  ['не JSON', '{oops'],
  ['чужой JSON', '{"hello":"world"}'],
  ['новая версия', JSON.stringify({ ...emptyState('2026-11-29T09:00:00.000Z'), schemaVersion: 99 })],
  ['неверное поле', JSON.stringify({ ...emptyState('2026-11-29T09:00:00.000Z'), children: [{ id: 'x' }] })],
]) {
  test(`повреждённые данные (${label}): не теряются, приложение стартует пустым`, async () => {
    const { store, storage, result } = await freshStore({ [DATA_KEY]: raw });
    assert.equal(result.status, 'recovered');
    assert.ok(result.errors.length > 0);
    assert.equal(storage.map.get(CORRUPT_KEY), raw, 'исходный текст отложен');
    assert.equal(storage.map.get(DATA_KEY), raw, 'основные данные не перезаписаны до первого изменения');
    assert.deepEqual(store.all('children'), []);
  });
}

test('подписчики узнают об изменениях', async () => {
  const { store } = await freshStore();
  let calls = 0;
  const off = store.subscribe(() => { calls += 1; });
  await addChild(store);
  off();
  await addChild(store, 'Петя');
  assert.equal(calls, 1);
});

test('одновременные изменения не теряются при медленной записи (как на Android через мост)', async () => {
  const storage = memoryStorage();
  const slowSet = storage.set.bind(storage);
  storage.set = async (k, v) => { await new Promise((r) => setTimeout(r, 5)); return slowSet(k, v); };
  const store = createStore({ storage, clock: fakeClock() });
  await store.load();
  await Promise.all([
    store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' })),
    store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'school' })),
    store.transact((tx) => tx.updateSettings({ onboarded: true })),
  ]);
  assert.deepEqual(store.all('children').map((c) => c.name).sort(), ['Маша', 'Петя']);
  assert.equal(store.settings().onboarded, true);
  const saved = JSON.parse(storage.map.get('data'));
  assert.equal(saved.children.length, 2, 'на диске оба ребёнка');
  assert.equal(saved.settings.onboarded, true);
});

test('ошибка одного изменения не останавливает очередь', async () => {
  const { store } = await freshStore();
  const bad = store.transact((tx) => tx.create('children', { name: '', kind: 'school' }));
  const good = store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
  await assert.rejects(bad);
  await good;
  assert.deepEqual(store.all('children').map((c) => c.name), ['Маша']);
});
