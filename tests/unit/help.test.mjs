// Решение 111: «Помощь» — ответы ссылаются только на то, что есть в приложении.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELP } from '../../web/js/screens/help.js';
import { TABS } from '../../web/js/screens/tabs.js';

const JS = fileURLToPath(new URL('../../web/js/', import.meta.url));

async function sources(dir) {
  let out = '';
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out += await sources(p);
    else if (e.name.endsWith('.js') && e.name !== 'help.js') out += await readFile(p, 'utf8');
  }
  return out;
}

/** Названия в «ёлочках», с учётом вложенных: «Добавить виджет «Занятия на сегодня»». */
function quoted(text) {
  const out = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '«') stack.push(i);
    else if (text[i] === '»' && stack.length) {
      const start = stack.pop();
      if (stack.length === 0) out.push(text.slice(start + 1, i));
    }
  }
  return out;
}

test('каждое название кнопки или поля в «ёлочках» есть в коде приложения', async () => {
  const code = await sources(JS);
  const missing = [];
  for (const g of HELP) {
    for (const item of g.items) {
      for (const name of item.a.flatMap(quoted).map((x) => x.replace(/\u00a0/g, ' '))) if (!code.includes(name)) missing.push(`${item.q}: «${name}»`);
    }
  }
  assert.deepEqual(missing, []);
});

test('вопросы не повторяются, у каждого есть ответ, переходы — только на существующие вкладки', () => {
  const qs = HELP.flatMap((g) => g.items.map((i) => i.q));
  assert.equal(new Set(qs).size, qs.length);
  assert.ok(qs.length >= 20);
  for (const g of HELP) {
    for (const i of g.items) {
      assert.ok(i.a.length > 0 && i.a.every((p) => p.trim().length > 0), i.q);
      if (i.tab) assert.ok(TABS.some((t) => t.id === i.tab), `${i.q}: ${i.tab}`);
    }
  }
});

test('проверка ловит выдуманное название', () => {
  assert.deepEqual(quoted('Нажмите «Добавить виджет «Занятия на сегодня»» и «Сохранить»'), ['Добавить виджет «Занятия на сегодня»', 'Сохранить']);
});
