// Решение 108: что показывает виджет «Занятия на сегодня». Логика WidgetModel не
// зависит от Android и проверяется обычным javac/java — без эмулятора.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'android/app/src/main/java/ru/kruzhka/app/WidgetModel.java');
const CHECK = join(ROOT, 'tests/android/java/WidgetModelCheck.java');

const dir = await mkdtemp(join(tmpdir(), 'kruzhka-widget-'));
const env = { ...process.env, JAVA_TOOL_OPTIONS: '' };
execFileSync('javac', ['-encoding', 'UTF-8', '-d', dir, SRC, CHECK], { env, stdio: ['ignore', 'ignore', 'inherit'] });
const output = execFileSync('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', dir, 'WidgetModelCheck'], { env, encoding: 'utf8' });
await rm(dir, { recursive: true, force: true });
const r = Object.fromEntries(output.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

test('виджет: заголовок «Сегодня, 9 декабря (ср)»', () => {
  assert.equal(r.title, 'Сегодня, 9 декабря (ср)');
  assert.equal(r.title2, 'Сегодня, 3 января (вс)');
});

test('виджет: выбор ребёнка по кругу — все → Маша → Петя → все; удалённый ребёнок — все; один ребёнок — без выбора', () => {
  assert.equal(r['next-all'], 'm');
  assert.equal(r['next-m'], 'p');
  assert.equal(r['next-p'], '');
  assert.equal(r['next-gone'], 'm', 'выбор удалённого считается «все»');
  assert.equal(r['next-one'], '');
  assert.equal(r['label-all'], 'Все дети');
  assert.equal(r['label-m'], 'Маша');
  assert.equal(r['label-gone'], 'Все дети');
  assert.equal(r['label-one'], 'null', 'кнопки нет');
});

test('виджет: строки занятий — время, название, имя (когда показаны все), кабинет, точка цвета ребёнка', () => {
  assert.equal(r['lines-all'], '#ff2e7d32 15:30  Футбол · Петя | #ff283593 17:00  Шахматы · Маша · каб. 12');
  assert.equal(r['lines-m'], '#ff283593 17:00  Шахматы · каб. 12');
  assert.equal(r['lines-one'], '#ff283593 17:00  Шахматы', 'один ребёнок — без имени');
  assert.equal(r['lines-empty-m'], 'Сегодня занятий нет');
  assert.equal(r['lines-none'], 'Откройте Кружку, чтобы показать занятия');
  assert.equal(r['lines-markup'], '#ff283593 17:00  <b>Шахматы</b>', 'разметка остаётся текстом');
});

test('виджет: больше пяти занятий — четыре строки и «и ещё N»', () => {
  const lines = r['lines-many'].split(' | ');
  assert.equal(lines.length, 5);
  assert.equal(lines.at(-1), 'и ещё 3');
});

test('решение 122: «Ближайшее занятие» 2×1 — следующее не начавшееся, затем завтра и дальше', () => {
  assert.equal(r['next-morning'], 'Сегодня 15:30 / Футбол · Петя / #ff2e7d32');
  assert.equal(r['next-at-start'], 'Сегодня 17:00 / Шахматы · Маша · каб. 12 / #ff283593', 'в 15:30 футбол начался — следующее');
  assert.equal(r['next-evening'], 'Завтра 15:00 / Хор · Маша / #ff283593');
  assert.equal(r['next-p-evening'], 'Пн, 14 декабря 16:00 / Бассейн / #ff2e7d32', 'выбран Петя — без имени');
  assert.equal(r['nextl-one'], 'Сегодня 15:30 / Футбол', 'один ребёнок — без имени и точки чужого');
  assert.equal(r['next-none'], 'Ближайших занятий нет / ');
  assert.equal(r['next-nodata'], 'Откройте Кружку, чтобы показать занятия / ');
  assert.equal(r['next-markup'], 'Сегодня 18:00 / <b>Хор</b> / #ff283593', 'разметка остаётся текстом');
});

test('решение 122: «Ближайшее» перерисовывается к началу следующего сегодняшнего занятия', () => {
  assert.equal(r['change-morning'], '2026-12-09T15:30');
  assert.equal(r['change-1600'], '2026-12-09T17:00');
  assert.equal(r['change-evening'], 'null', 'дальше — после полуночи');
});

test('решение 122: «Неделя» 4×3 — сегодня и 6 дней, только дни с занятиями, лишнее — «и ещё N»', () => {
  assert.equal(r['week-title'], 'Неделя, 9–15 декабря');
  assert.equal(r['week-title2'], 'Неделя, 28 декабря – 3 января');
  assert.equal(r['day-names'], 'Сегодня | Завтра | Пт, 11 декабря');
  assert.equal(r['week-all'], '**Сегодня | #ff2e7d32 15:30  Футбол · Петя | #ff283593 17:00  Шахматы · Маша · каб. 12 | **Завтра | #ff283593 15:00  Хор · Маша | **Пн, 14 декабря | #ff2e7d32 16:00  Бассейн · Петя');
  assert.equal(r['week-m'], '**Сегодня | #ff283593 17:00  Шахматы · каб. 12 | **Завтра | #ff283593 15:00  Хор');
  assert.equal(r['week-empty'], 'На неделе занятий нет');
  assert.equal(r['week-nodata'], 'Откройте Кружку, чтобы показать занятия');
  const many = r['week-many'].split(' | ');
  assert.equal(many.length, 7, 'не больше 7 строк');
  assert.equal(many.at(-1), 'и ещё 10');
  assert.equal(r['week-fit'].split(' | ').length, 7, 'ровно 7 строк — без «и ещё»');
  assert.doesNotMatch(r['week-fit'], /и ещё/);
  assert.equal(r['week-8th'], 'На неделе занятий нет', '8-й день — уже не эта неделя');
});
