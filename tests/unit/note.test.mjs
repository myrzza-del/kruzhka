// Решение 81: комментарий «Как оплатить».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNote, noteError } from '../../web/js/ui/validate.js';
import { validateInstitution } from '../../web/js/screens/institutionForm.js';
import { validatePayment } from '../../web/js/screens/paymentForm.js';

test('cleanNote: переводы строк и табуляция — пробел, лишние пробелы убираются', () => {
  assert.equal(cleanNote('  По квитанции\r\n\tв чате  '), 'По квитанции в чате');
  assert.equal(cleanNote(''), '');
});

test('noteError: до 200 символов включительно (эмодзи — один символ)', () => {
  assert.equal(noteError('я'.repeat(200)), null);
  assert.equal(noteError('😀'.repeat(200)), null);
  assert.equal(noteError('я'.repeat(201)), 'Не длиннее 200 символов');
  assert.equal(noteError(`${'я'.repeat(199)}\n\n`), null, 'переводы строк по краям не считаются');
});

test('формы платежа и учреждения проверяют «Как оплатить»', () => {
  const pay = { title: 'Взнос', childId: 'c', amount: '700', dueDate: '2026-12-02', paid: false, paidDate: '', cabinetUrl: '', note: 'x'.repeat(201) };
  assert.equal(validatePayment(pay, '2026-11-26').note, 'Не длиннее 200 символов');
  assert.equal(validatePayment({ ...pay, note: 'Перевод' }, '2026-11-26').note, undefined);
  assert.equal(validateInstitution({ name: 'Школа', cabinetUrl: '', note: 'x'.repeat(201) }).note, 'Не длиннее 200 символов');
});
