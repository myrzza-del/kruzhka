// Решение 116: скриншоты для RuStore — только вертикальные PNG 1080×1920 до 3 МБ,
// данные для них без тестовых HTML-строк; подпись картинок «Поделиться» без «· RuStore».

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOOTER } from '../../web/js/domain/share.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIR = join(ROOT, 'store/screenshots');

test('в store/screenshots только PNG 1080×1920 до 3 МБ', async () => {
  const files = (await readdir(DIR)).filter((f) => !f.endsWith('.txt') && f !== 'raw');
  assert.ok(files.length >= 2);
  for (const f of files) {
    assert.match(f, /^\d-[a-z]+\.png$/, f);
    const buf = await readFile(join(DIR, f));
    assert.equal(buf.toString('latin1', 1, 4), 'PNG', f);
    assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [1080, 1920], f);
    assert.ok((await stat(join(DIR, f))).size < 3 * 1024 * 1024, f);
  }
});

test('данные для скриншотов без HTML-строк и подписи — как утвердила владелец', async () => {
  const src = await readFile(join(ROOT, 'store/tools/screens.mjs'), 'utf8');
  assert.doesNotMatch(src, /<\/?(b|i|u|script)\b/i, "тестовые строки экранирования");
  assert.match(src, /Все платежи\\nпод контролем/);
  assert.match(src, /Напомнит\\nоб оплате/);
  assert.doesNotMatch(src, /Ни одного забытого|об оплате вовремя/);
});

test('подпись картинок «Поделиться» — «Собрано в Кружке» без «· RuStore»', async () => {
  assert.equal(FOOTER, 'Собрано в Кружке');
  const canvas = await readFile(join(ROOT, 'web/js/ui/shareCanvas.js'), 'utf8');
  assert.doesNotMatch(canvas, /RuStore/);
  assert.match(canvas, /fillText\(FOOTER,/);
});
