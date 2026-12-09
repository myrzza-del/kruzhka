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
