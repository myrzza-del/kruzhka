import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, MAX_AMOUNT, parseMoney, sumMoney } from '../../web/js/core/money.js';

const plain = (s) => s.replace(/ /g, ' ');

test('К6: 100,50 ₽ показывается «100,50 ₽»', () => {
  assert.equal(parseMoney('100,50'), 10050);
  assert.equal(plain(formatMoney(10050)), '100,50 ₽');
});

test('ввод принимает запятую и точку', () => {
  assert.equal(parseMoney('100.50'), 10050);
  assert.equal(parseMoney('100,5'), 10050);
  assert.equal(parseMoney('100.5'), 10050);
  assert.equal(parseMoney('0,07'), 7);
  assert.equal(parseMoney('4000'), 400000);
});

test('пробелы между разрядами и знак ₽ допускаются', () => {
  assert.equal(parseMoney('4 000'), 400000);
  assert.equal(parseMoney('4 000'), 400000);
  assert.equal(parseMoney(' 3 200 ₽ '), 320000);
});

test('неверный ввод отклоняется', () => {
  for (const bad of ['', ' ', 'abc', '-5', '1,234', '1.2.3', '1,', ',5', '1e3', '0x10', '١٢', null, 10, undefined]) {
    assert.equal(parseMoney(bad), null, String(bad));
  }
});

test('наибольшая сумма', () => {
  assert.equal(parseMoney('10000000'), MAX_AMOUNT);
  assert.equal(parseMoney('10000000,01'), null);
});

test('формат: разряды, копейки только если есть', () => {
  assert.equal(plain(formatMoney(400000)), '4 000 ₽');
  assert.equal(plain(formatMoney(320000)), '3 200 ₽');
  assert.equal(plain(formatMoney(100)), '1 ₽');
  assert.equal(plain(formatMoney(5)), '0,05 ₽');
  assert.equal(plain(formatMoney(123456789)), '1 234 567,89 ₽');
  assert.equal(plain(formatMoney(0)), '0 ₽');
  assert.ok(formatMoney(400000).includes(' '), 'неразрывные пробелы');
  assert.throws(() => formatMoney(1.5));
});

test('итоги по копейкам без ошибок округления', () => {
  // 0,1 + 0,2 в рублях с плавающей точкой дало бы 0,30000000000000004.
  assert.equal(sumMoney([10, 20]), 30);
  const many = Array.from({ length: 1000 }, () => 10050);
  assert.equal(sumMoney(many), 10050000);
  assert.equal(plain(formatMoney(sumMoney([10050, 10050, 1]))), '201,01 ₽');
  assert.throws(() => sumMoney([1, 0.5]));
});
