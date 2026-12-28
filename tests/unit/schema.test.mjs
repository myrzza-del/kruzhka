import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Entitlements } from '../../web/js/core/entitlements.js';
import { isId, newId } from '../../web/js/core/ids.js';
import {
  CATEGORIES, CHILD_COLORS, emptyState, FIELDS, migrate, nextChildColor, SCHEMA_VERSION, validateRecord, validateState,
} from '../../web/js/data/schema.js';
import { seqIds } from './fixtures.mjs';

const NOW = '2026-11-29T09:00:00.000Z';
const ids = seqIds();
const stamps = { createdAt: NOW, updatedAt: NOW };

function child(extra = {}) {
  return { id: ids(), name: 'Маша', kind: 'school', group: '3 «Б»', birthYear: null, institutionId: null, color: 'blue', breaks: [], archivedAt: null, ...stamps, ...extra };
}
function payment(childId, extra = {}) {
  return {
    id: ids(), title: 'Питание', childId, category: 'school_meals', amount: 10050, dueDate: '2026-12-05',
    paidDate: null, institutionId: null, cabinetUrl: null, note: '', validUntil: null, remind: true, clubId: null, clubMonth: null, eventId: null,
    packageLessons: null, auto: false, amountEdited: false, deletedAt: null, ...stamps, ...extra,
  };
}
function club(childId, extra = {}) {
  return {
    id: ids(), childId, title: 'Шахматы', institutionId: null, payType: 'month', price: 400000, payDay: 5,
    packageSize: null, startDate: '2026-11-03', schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }],
    payTypeSince: null, skippedMonths: [], teacher: '', place: '', room: '', comment: '', moves: [], pastSchedules: [], archivedAt: null, ...stamps, ...extra,
  };
}

test('UUID v4 случайные и разные', () => {
  const a = newId();
  const b = newId();
  assert.ok(isId(a) && isId(b));
  assert.notEqual(a, b);
  // Запасной путь без randomUUID.
  const fallback = newId({ getRandomValues: (arr) => globalThis.crypto.getRandomValues(arr) });
  assert.ok(isId(fallback), fallback);
  assert.equal(isId('1'), false);
});

test('Entitlements: в 1.0 платных функций нет', () => {
  assert.equal(Entitlements.has('stats'), false);
  assert.equal(Entitlements.has('anything'), false);
  assert.ok(Object.isFrozen(Entitlements));
});

test('пустое состояние проходит проверку и не содержит данных пользователя', () => {
  const s = emptyState(NOW);
  assert.deepEqual(validateState(s), []);
  assert.equal(s.schemaVersion, SCHEMA_VERSION);
  for (const col of ['children', 'institutions', 'payments', 'clubs', 'attendance']) assert.deepEqual(s[col], []);
  assert.equal(s.settings.userName, '');
  assert.equal(s.settings.reminderTime, '19:00');
});

test('у каждой записи есть id, createdAt, updatedAt', () => {
  for (const [col, fields] of Object.entries(FIELDS)) {
    for (const key of ['id', 'createdAt', 'updatedAt']) assert.ok(key in fields, `${col}.${key}`);
  }
  assert.ok('deletedAt' in FIELDS.payments, 'мягкое удаление платежей');
});

test('вычисляемые поля не хранятся: лишнее поле не проходит проверку', () => {
  const c = child();
  for (const computed of [{ status: 'paid' }, { overdue: true }, { remaining: 6 }, { monthTotal: 1 }]) {
    const errors = validateRecord('payments', { ...payment(c.id), ...computed });
    assert.ok(errors.some((e) => e.includes('лишнее поле')), JSON.stringify(computed));
  }
  assert.ok(validateRecord('clubs', { ...club(c.id), remaining: 6 }).some((e) => e.includes('лишнее поле')));
});

test('поля проверяются: длина, сумма, даты, ссылки, категории', () => {
  const c = child();
  assert.deepEqual(validateRecord('children', c), []);
  assert.ok(validateRecord('children', child({ name: 'Я'.repeat(41) })).length);
  assert.deepEqual(validateRecord('children', child({ name: 'Я'.repeat(40) })), []);
  assert.ok(validateRecord('children', child({ name: '' })).length);
  assert.ok(validateRecord('children', child({ name: ' Маша' })).length, 'пробелы по краям');
  assert.ok(validateRecord('children', child({ group: 'x'.repeat(21) })).length);
  assert.ok(validateRecord('payments', payment(c.id, { title: 'x'.repeat(61) })).length);
  assert.ok(validateRecord('payments', payment(c.id, { amount: 0 })).length, 'сумма > 0');
  assert.ok(validateRecord('payments', payment(c.id, { amount: 1.5 })).length, 'целые копейки');
  assert.ok(validateRecord('payments', payment(c.id, { dueDate: '2026-02-30' })).length);
  assert.ok(validateRecord('payments', payment(c.id, { category: 'stats' })).length);
  assert.ok(validateRecord('payments', payment(c.id, { cabinetUrl: 'javascript:alert(1)' })).length);
  assert.ok(validateRecord('payments', payment(c.id, { cabinetUrl: 'https://x.ru/' + 'a'.repeat(2000) })).length);
  assert.deepEqual(validateRecord('payments', payment(c.id, { cabinetUrl: 'https://pay.example.ru/' })), []);
  assert.equal(CATEGORIES.length, 6);
});

test('кружок: абонемент, пакет и по итогам месяца', () => {
  const c = child();
  assert.deepEqual(validateRecord('clubs', club(c.id)), []);
  assert.ok(validateRecord('clubs', club(c.id, { payDay: 29 })).length, 'день оплаты 1–28');
  assert.ok(validateRecord('clubs', club(c.id, { payDay: null })).length, 'абонементу нужен день оплаты');
  assert.deepEqual(validateRecord('clubs', club(c.id, { payType: 'package', payDay: null, packageSize: 8 })), []);
  assert.ok(validateRecord('clubs', club(c.id, { payType: 'package', payDay: null, packageSize: 100 })).length);
  // Решение 99: «по итогам месяца» — как абонемент, с днём оплаты и без пакета.
  assert.deepEqual(validateRecord('clubs', club(c.id, { payType: 'postpay', payDay: 9, payTypeSince: '2026-12-04' })), []);
  assert.ok(validateRecord('clubs', club(c.id, { payType: 'postpay', payDay: null })).length);
  assert.ok(validateRecord('clubs', club(c.id, { payType: 'postpay', packageSize: 8 })).length);
  assert.ok(validateRecord('clubs', club(c.id, { payType: 'yearly' })).length);
  // Решение 101: удалённые вручную месяцы — ГГГГ-ММ без повторов.
  assert.deepEqual(validateRecord('clubs', club(c.id, { skippedMonths: ['2026-11', '2026-12'] })), []);
  assert.ok(validateRecord('clubs', club(c.id, { skippedMonths: ['2026-11', '2026-11'] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { skippedMonths: ['ноябрь'] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { skippedMonths: null })).length);
  // Решения 103, 104: поля и переносы.
  assert.deepEqual(validateRecord('clubs', club(c.id, { teacher: 'Анна Петровна', place: 'ул. Ленина, 5', room: '12' })), []);
  assert.ok(validateRecord('clubs', club(c.id, { room: '1'.repeat(21) })).length);
  assert.ok(validateRecord('clubs', club(c.id, { teacher: ' Анна' })).length, 'пробелы по краям');
  const mv = (date, toDate, time = '18:00') => ({ date, toDate, time });
  assert.deepEqual(validateRecord('clubs', club(c.id, { moves: [mv('2026-12-08', '2026-12-09'), mv('2026-12-10', '2026-12-10', '19:00')] })), []);
  assert.ok(validateRecord('clubs', club(c.id, { moves: [mv('2026-12-08', '2026-12-09'), mv('2026-12-08', '2026-12-11')] })).length, 'день по графику повторяется');
  assert.ok(validateRecord('clubs', club(c.id, { moves: [mv('2026-12-08', '2026-12-09'), mv('2026-12-10', '2026-12-09')] })).length, 'два переноса на один день');
  assert.ok(validateRecord('clubs', club(c.id, { moves: [{ ...mv('2026-12-08', '2026-12-09'), note: 'x' }] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { moves: [mv('2026-12-08', '2026-12-09', '25:00')] })).length);
  // Решение 105: прежние графики — по возрастанию, с правильным графиком.
  const past = (until, schedule = [{ weekday: 2, time: '17:00' }]) => ({ until, schedule });
  assert.deepEqual(validateRecord('clubs', club(c.id, { pastSchedules: [past('2026-12-06'), past('2026-12-13')] })), []);
  assert.ok(validateRecord('clubs', club(c.id, { pastSchedules: [past('2026-12-13'), past('2026-12-06')] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { pastSchedules: [past('2026-12-13', [])] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { schedule: [] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { schedule: [{ weekday: 2, time: '17:00' }, { weekday: 2, time: '18:00' }] })).length);
  assert.ok(validateRecord('clubs', club(c.id, { schedule: [{ weekday: 8, time: '17:00' }] })).length);
});

test('связи и уникальность проверяются на уровне состояния', () => {
  const s = emptyState(NOW);
  const c = child();
  const k = club(c.id);
  s.children.push(c);
  s.clubs.push(k);
  s.payments.push(payment(c.id, { clubId: k.id, clubMonth: '2026-11', auto: true, category: 'club' }));
  assert.deepEqual(validateState(s), []);

  const dup = structuredClone(s);
  dup.payments.push(payment(c.id, { clubId: k.id, clubMonth: '2026-11', auto: true, category: 'club' }));
  assert.ok(validateState(dup).some((e) => e.includes('два платежа кружка')));

  // Удалённый платёж за тот же месяц не мешает.
  const deleted = structuredClone(s);
  deleted.payments[0].deletedAt = NOW;
  deleted.payments.push(payment(c.id, { clubId: k.id, clubMonth: '2026-11', auto: true, category: 'club' }));
  assert.deepEqual(validateState(deleted), []);

  const orphan = structuredClone(s);
  orphan.payments.push(payment(ids()));
  assert.ok(validateState(orphan).some((e) => e.includes('несуществующую')));

  const otherChild = structuredClone(s);
  const c2 = child({ name: 'Петя' });
  otherChild.children.push(c2);
  otherChild.payments[0].childId = c2.id;
  assert.ok(validateState(otherChild).some((e) => e.includes('ребёнок не совпадает')));

  const twoVisits = structuredClone(s);
  for (let i = 0; i < 2; i++) twoVisits.attendance.push({ id: ids(), clubId: k.id, date: '2026-11-03', status: 'present', charged: true, ...stamps });
  assert.ok(validateState(twoVisits).some((e) => e.includes('две отметки')));

  const sameId = structuredClone(s);
  sameId.institutions.push({ id: c.id, name: 'Школа', type: 'school', cabinetUrl: null, note: '', ...stamps });
  assert.ok(validateState(sameId).some((e) => e.includes('повторяется идентификатор')));
});

test('проверка отклоняет мусор', () => {
  for (const bad of [null, [], 'x', 42, { schemaVersion: 1 }, { ...emptyState(NOW), extra: [] }]) {
    assert.ok(validateState(bad).length > 0, JSON.stringify(bad));
  }
  // Прототипное загрязнение через JSON.
  const polluted = JSON.parse('{"__proto__": {"x": 1}, "schemaVersion": 1}');
  assert.ok(validateState(polluted).length > 0);
});

test('миграции: цепочка версий, новая версия отклоняется', () => {
  assert.deepEqual(migrate(emptyState(NOW)), emptyState(NOW));
  assert.throws(() => migrate({ ...emptyState(NOW), schemaVersion: SCHEMA_VERSION + 1 }), /более новой версией/);
  assert.throws(() => migrate({ children: [] }), /Нет номера версии/);
  assert.throws(() => migrate('x'));

  // Проверяем механизм на вымышленных версиях 1 → 2 → 3.
  const migrations = {
    1: (d) => ({ ...d, renamed: d.old, old: undefined }),
    2: (d) => ({ ...d, added: true }),
  };
  const src = { schemaVersion: 1, old: 'значение' };
  const out = migrate(src, { migrations, target: 3 });
  assert.equal(out.schemaVersion, 3);
  assert.equal(out.renamed, 'значение');
  assert.equal(out.added, true);
  assert.equal(src.schemaVersion, 1, 'исходные данные не меняются');
  assert.throws(() => migrate(src, { migrations: { 1: (d) => d }, target: 3 }), /Нет миграции с версии 2/);
});

test('миграция 1 → 9: старые данные открываются без потерь; «Не был» — не списано; цвет ребёнка', () => {
  const v1 = {
    schemaVersion: 1,
    settings: emptyState(NOW).settings,
    children: [child()],
    institutions: [{ id: ids(), name: 'Школа № 5', type: 'school', cabinetUrl: null, ...stamps }],
    payments: [],
    clubs: [],
    attendance: [],
  };
  const c = v1.children[0];
  delete c.color;
  delete c.breaks;
  const k = club(c.id);
  delete k.payTypeSince;
  delete k.skippedMonths;
  for (const f of ['teacher', 'place', 'room', 'moves', 'pastSchedules']) delete k[f];
  v1.clubs.push(k);
  const pay = payment(c.id);
  delete pay.note;
  v1.payments.push(pay);
  v1.attendance.push(
    { id: ids(), clubId: k.id, date: '2026-11-03', status: 'present', ...stamps },
    { id: ids(), clubId: k.id, date: '2026-11-05', status: 'absent', ...stamps },
  );
  const v2 = migrate(v1);
  assert.equal(v2.schemaVersion, 12);
  assert.deepEqual(v2.events, [], 'решение 124');
  assert.equal(v2.settings.theme, 'system', 'решение 121');
  assert.equal(v2.clubs[0].comment, '', 'решение 118');
  assert.deepEqual(v2.children[0].breaks, []);
  assert.deepEqual(v2.clubs[0].pastSchedules, []);
  assert.deepEqual([v2.clubs[0].teacher, v2.clubs[0].place, v2.clubs[0].room, v2.clubs[0].moves], ['', '', '', []]);
  assert.equal(v2.clubs[0].payTypeSince, null);
  assert.deepEqual(v2.clubs[0].skippedMonths, []);
  assert.equal(v2.payments[0].validUntil, null);
  assert.equal(v2.children[0].color, 'blue');
  assert.deepEqual(validateState(v2), []);
  assert.equal(v2.payments[0].note, '');
  assert.equal(v2.institutions[0].note, '');
  assert.deepEqual(v2.attendance.map((a) => [a.status, a.charged]), [['present', true], ['absent', false]]);
  assert.equal(v1.payments[0].note, undefined, 'исходные данные не меняются');
  assert.equal(SCHEMA_VERSION, 12);
});

test('миграция 2 → 4: цвета детям по порядку добавления, порядок записей не меняется', () => {
  const at = (iso) => ({ createdAt: iso, updatedAt: iso });
  const kids = [
    child({ name: 'Петя', ...at('2026-02-01T00:00:00.000Z') }),
    child({ name: 'Маша', ...at('2026-01-01T00:00:00.000Z') }),
    child({ name: 'Оля', ...at('2026-03-01T00:00:00.000Z'), archivedAt: '2026-04-01T00:00:00.000Z' }),
  ];
  for (const k of kids) delete k.color;
  const v2 = { ...emptyState(NOW), schemaVersion: 2, children: kids };
  const v3 = migrate(v2);
  assert.deepEqual(v3.children.map((c) => [c.name, c.color]), [['Петя', 'green'], ['Маша', 'blue'], ['Оля', 'orange']]);
  assert.deepEqual(validateState(v3), []);
});

test('миграция 3 → 4: шесть прежних цветов → цвета радуги; срок абонемента пустой', () => {
  const old = ['blue', 'green', 'orange', 'purple', 'raspberry', 'teal'];
  const kids = old.map((color, i) => child({ name: `Ребёнок ${i}`, color }));
  const pay = payment(kids[0].id);
  delete pay.validUntil;
  const v3 = { ...emptyState(NOW), schemaVersion: 3, children: kids, payments: [pay] };
  const v4 = migrate(v3);
  assert.deepEqual(v4.children.map((c) => c.color), ['blue', 'green', 'orange', 'violet', 'red', 'lightblue']);
  assert.equal(v4.payments[0].validUntil, null);
  assert.deepEqual(validateState(v4), []);
});

test('решение 92: семь цветов радуги; цвет нового ребёнка — первый свободный (красный и жёлтый — последними)', () => {
  assert.deepEqual(CHILD_COLORS, ['red', 'orange', 'yellow', 'green', 'lightblue', 'blue', 'violet']);
  assert.equal(nextChildColor([]), 'blue');
  assert.equal(nextChildColor([{ color: 'blue' }, { color: 'orange' }]), 'green');
  assert.equal(nextChildColor([{ color: 'blue', archivedAt: NOW }]), 'blue', 'цвет архивного свободен');
  assert.equal(nextChildColor(['blue', 'green', 'orange', 'violet', 'lightblue'].map((color) => ({ color }))), 'red');
  const seven = CHILD_COLORS.map((color) => ({ color }));
  assert.equal(nextChildColor(seven), 'blue', 'все заняты — по кругу');
  assert.equal(nextChildColor([...seven, { color: 'blue' }]), 'green');
  assert.ok(validateRecord('children', child({ color: 'pink' })).some((e) => e.includes('color')), 'чужой цвет не принимается');
});

test('комментарий «Как оплатить» до 200 символов; «Был» всегда списан', () => {
  const c = child();
  assert.deepEqual(validateRecord('payments', payment(c.id, { note: 'По квитанции из родительского чата' })), []);
  assert.deepEqual(validateRecord('payments', payment(c.id, { note: 'я'.repeat(200) })), []);
  assert.ok(validateRecord('payments', payment(c.id, { note: 'я'.repeat(201) })).length);
  const k = club(c.id);
  const mark = (status, charged) => validateRecord('attendance', { id: ids(), clubId: k.id, date: '2026-11-03', status, charged, ...stamps });
  assert.deepEqual(mark('absent', false), []);
  assert.deepEqual(mark('absent', true), []);
  assert.ok(mark('present', false).length, '«Был» без списания — ошибка');
  assert.deepEqual(mark('cancelled', false), [], 'решение 103');
  assert.ok(mark('cancelled', true).length, '«Отменено» не списывается');
});

test('решение 106: каникулы и болезни ребёнка — даты, вид, без пересечений', () => {
  const b = (from, to, kind = 'sick') => ({ from, to, kind });
  assert.deepEqual(validateRecord('children', child({ breaks: [b('2026-12-07', '2026-12-12'), b('2026-12-28', '2027-01-10', 'vacation')] })), []);
  assert.deepEqual(validateRecord('children', child({ breaks: [b('2026-12-07', '2026-12-07')] })), [], 'один день');
  assert.ok(validateRecord('children', child({ breaks: [b('2026-12-07', '2026-12-12'), b('2026-12-12', '2026-12-20')] })).length, 'пересечение');
  assert.ok(validateRecord('children', child({ breaks: [b('2026-12-12', '2026-12-07')] })).length, 'конец раньше начала');
  assert.ok(validateRecord('children', child({ breaks: [b('2026-12-07', '2026-12-12', 'trip')] })).length);
  assert.ok(validateRecord('children', child({ breaks: [{ ...b('2026-12-07', '2026-12-12'), note: 'x' }] })).length);
});

test('решение 118: комментарий кружка — до 200 знаков, миграция 9 → 10 добавляет пустой', () => {
  const c = child();
  const k = club(c.id);
  assert.equal(k.comment, '');
  assert.deepEqual(validateRecord('clubs', { ...k, comment: 'сменка, форма, вода' }), []);
  assert.deepEqual(validateRecord('clubs', { ...k, comment: 'я'.repeat(200) }), []);
  assert.notDeepEqual(validateRecord('clubs', { ...k, comment: 'я'.repeat(201) }), []);
  const old = { ...k };
  delete old.comment;
  const v9 = { ...emptyState(NOW), schemaVersion: 9, children: [c], clubs: [old] };
  const v10 = migrate(v9);
  assert.equal(v10.clubs[0].comment, '');
  assert.deepEqual(validateState(v10), []);
});
