import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupError, makeBackup, MAX_BACKUP_BYTES, needsBackupHint, parseBackup } from '../../web/js/data/backup.js';
import { addDemoData, isEmpty } from '../../web/js/data/demo.js';
import { emptyState, SCHEMA_VERSION } from '../../web/js/data/schema.js';
import { createStore } from '../../web/js/data/store.js';
import { fakeClock, memoryStorage } from './fixtures.mjs';

async function filled() {
  const storage = memoryStorage();
  const clock = fakeClock('2026-11-26T07:00:00.000Z');
  const store = createStore({ storage, clock });
  await store.load();
  await store.transact((tx) => addDemoData(tx, '2026-11-26'));
  return { store, storage, clock };
}
const file = (state, extra = {}) => makeBackup(state, { exportedAt: '2026-11-26T07:00:00.000Z', appVersion: '1.0.0', ...extra });
const rejects = (text, re) => assert.throws(() => parseBackup(text), (e) => e instanceof BackupError && re.test(e.message));

test('копия туда и обратно: всё на месте, включая удалённые платежи', async () => {
  const { store } = await filled();
  const p = store.all('payments').find((x) => !x.auto && x.paidDate === null);
  await store.transact((tx) => tx.softDelete('payments', p.id));
  const snap = store.snapshot();
  const parsed = parseBackup(file(snap));
  assert.deepEqual(parsed.data, snap);
  assert.equal(parsed.exportedAt, '2026-11-26T07:00:00.000Z');
  assert.ok(parsed.data.payments.some((x) => x.deletedAt !== null));
});

test('восстановление на другом «телефоне»: данные совпадают', async () => {
  const { store } = await filled();
  const text = file(store.snapshot());
  const other = createStore({ storage: memoryStorage(), clock: fakeClock() });
  await other.load();
  await other.replaceAll(parseBackup(text).data);
  assert.deepEqual(other.snapshot(), store.snapshot());
});

test('К10: повреждённый или чужой файл отклоняется понятным сообщением', async () => {
  const { store } = await filled();
  const good = file(store.snapshot());
  rejects('', /пустой/);
  rejects(good.slice(0, good.length / 2), /повреждён/);
  rejects('{"hello":"world"}', /не резервная копия/);
  rejects('[1,2,3]', /не резервная копия/);
  rejects('null', /не резервная копия/);
  rejects(JSON.stringify({ app: 'kruzhka', format: 2, exportedAt: '2026-11-26T07:00:00.000Z', data: store.snapshot() }), /Неизвестный формат/);
  rejects(JSON.stringify({ app: 'kruzhka', format: 1, exportedAt: 'вчера', data: store.snapshot() }), /нет даты/);
  rejects(JSON.stringify({ app: 'kruzhka', format: 1, exportedAt: '2026-11-26T07:00:00.000Z', data: store.snapshot(), extra: 1 }), /лишние данные/);
  rejects(file({ ...store.snapshot(), schemaVersion: SCHEMA_VERSION + 1 }), /более новой версией/);
  rejects(file({ ...store.snapshot(), schemaVersion: undefined }), /повреждён/);
  rejects('x'.repeat(MAX_BACKUP_BYTES + 1), /слишком большой/);
});

test('К9 и раздел 11: типы, длина строк, ссылки, связи проверяются', async () => {
  const { store } = await filled();
  const mutate = (fn) => {
    const s = store.snapshot();
    fn(s);
    return file(s);
  };
  rejects(mutate((s) => { s.payments[0].cabinetUrl = 'javascript:alert(1)'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.institutions[0].cabinetUrl = 'data:text/html,<script>alert(1)</script>'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.children[0].name = 'x'.repeat(41); }), /не прошли проверку/);
  rejects(mutate((s) => { s.payments[0].amount = '100'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.payments[0].amount = 1.5; }), /не прошли проверку/);
  rejects(mutate((s) => { s.payments[0].childId = '00000000-0000-4000-8000-000000000999'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.payments[0].status = 'paid'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.settings.reminderTime = '25:00'; }), /не прошли проверку/);
  rejects(mutate((s) => { s.children = {}; }), /не прошли проверку/);
  // __proto__ из JSON — собственное поле, оно отклоняется как лишнее, а прототип не меняется.
  const polluted = file(store.snapshot()).replace('"settings": {', '"settings": {\n  "__proto__": {"polluted": true},');
  rejects(polluted, /не прошли проверку/);
  assert.equal({}.polluted, undefined);
});

test('вредные строки — это просто текст: в пределах длины проходят проверку', async () => {
  const { store } = await filled();
  const s = store.snapshot();
  s.children[0].name = '<img src=x onerror=alert(1)>'.slice(0, 40);
  assert.deepEqual(parseBackup(file(s)).data.children[0].name, '<img src=x onerror=alert(1)>');
});

test('replaceAll с неверными данными ничего не меняет', async () => {
  const { store, storage } = await filled();
  const before = storage.map.get('data');
  await assert.rejects(store.replaceAll({ ...store.snapshot(), children: [{ id: 'x' }] }));
  assert.equal(storage.map.get('data'), before);
  assert.equal(store.all('children').length, 2);
});

test('стирание: пустое состояние, первый запуск заново; отложенная копия повреждённых данных удалена', async () => {
  const { store, storage } = await filled();
  storage.map.set('data-corrupt', '{"old":"секрет"}');
  await store.reset();
  assert.equal(storage.map.has('data-corrupt'), false);
  assert.ok(isEmpty(store));
  assert.equal(store.settings().onboarded, false);
  assert.deepEqual(store.snapshot().payments, []);
});

test('демо-данные: только связные и проверенные данные, пустое приложение перестаёт быть пустым', async () => {
  const { store } = await filled();
  assert.equal(isEmpty(store), false);
  assert.equal(store.all('children').length, 2);
  assert.equal(store.all('clubs').length, 2);
  assert.ok(store.all('payments').length >= 6);
  assert.ok(store.all('attendance').length >= 1);
});

test('подсказка о копии: через 30 дней от последней копии или от первой записи', async () => {
  const { store } = await filled();
  const snap = store.snapshot();
  const at = (iso) => new Date(iso);
  assert.equal(needsBackupHint(emptyState('2026-01-01T00:00:00.000Z'), at('2027-01-01T00:00:00Z')), false, 'пусто — без подсказки');
  assert.equal(needsBackupHint(snap, at('2026-12-25T07:00:00Z')), false, '29 дней');
  assert.equal(needsBackupHint(snap, at('2026-12-26T07:00:01Z')), true, '30 дней (первая запись создана в 07:00:00.001)');
  snap.settings.lastBackupAt = '2026-12-20T07:00:00.000Z';
  assert.equal(needsBackupHint(snap, at('2026-12-26T07:00:00Z')), false, 'копия была недавно');
  assert.equal(needsBackupHint(snap, at('2027-01-19T07:00:00Z')), true);
});

test('Н3: дата создания копии вне 1900–2200 или не ISO — понятный отказ, а не сбой', async () => {
  const { store } = await filled();
  for (const exportedAt of ['1000-01-01T00:00:00.000Z', '2300-01-01T00:00:00.000Z', '2026-11-26', 'Thu Nov 26 2026']) {
    rejects(file(store.snapshot(), { exportedAt }), /нет даты создания/);
  }
});

test('Н4, Н5: проверки полей — длинная кириллическая ссылка и год вне диапазона', async () => {
  const { urlError, dateError } = await import('../../web/js/ui/validate.js');
  assert.equal(urlError(''), null);
  assert.equal(urlError('https://example.ru/' + 'я'.repeat(400)), 'Ссылка слишком длинная', '418 символов, после кодирования > 2000');
  assert.equal(urlError('https://example.ru/' + 'я'.repeat(100)), null);
  assert.equal(urlError('javascript:alert(1)'), 'Ссылка должна начинаться с http:// или https://');
  assert.equal(dateError('2300-01-01', 'Укажите срок'), 'Год от 1900 до 2200');
  assert.equal(dateError('1899-12-31', 'Укажите срок'), 'Год от 1900 до 2200');
  assert.equal(dateError('', 'Укажите срок'), 'Укажите срок');
  assert.equal(dateError('2026-12-05', 'Укажите срок'), null);
});
