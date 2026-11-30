// Проверяет, что таблица критериев покрывает раздел 12 требований дословно.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const req = readFileSync(new URL('requirements/free_1.0.md', root), 'utf8');
const table = readFileSync(new URL('tests/criteria.md', root), 'utf8');

function section12Items(text) {
  const start = text.indexOf('## 12.');
  const end = text.indexOf('\n## ', start + 1);
  assert.ok(start >= 0, 'в требованиях нет раздела 12');
  return text.slice(start, end).split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());
}

const rows = table.split('\n')
  .filter((l) => /^\| К\d+ \|/.test(l))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

test('в разделе 12 есть критерии', () => {
  assert.ok(section12Items(req).length > 0);
});

test('каждый критерий раздела 12 есть в таблице дословно', () => {
  const texts = rows.map((r) => r[1]);
  for (const item of section12Items(req)) {
    assert.ok(texts.includes(item), `нет в таблице: ${item}`);
  }
});

test('в таблице нет лишних критериев', () => {
  const items = section12Items(req);
  assert.equal(rows.length, items.length);
});

test('у каждого критерия есть шаг, способ проверки и допустимый статус', () => {
  for (const [num, , step, check, status] of rows) {
    assert.ok(step, `${num}: нет шага`);
    assert.ok(check, `${num}: нет проверки`);
    assert.ok(['не проверено', 'проверено', 'F2'].includes(status), `${num}: статус «${status}»`);
  }
});
