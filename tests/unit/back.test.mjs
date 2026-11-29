import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction } from '../../web/js/core/back.js';

test('сначала закрывается верхний слой (подтверждение, потом окно)', () => {
  assert.equal(backAction({ layers: 2, tab: 'payments' }), 'close-layer');
  assert.equal(backAction({ layers: 1, tab: 'home' }), 'close-layer');
});

test('без слоёв с другой вкладки — на Главную', () => {
  for (const tab of ['payments', 'lessons', 'more']) {
    assert.equal(backAction({ layers: 0, tab }), 'go-home');
  }
});

test('с Главной без слоёв — выход', () => {
  assert.equal(backAction({ layers: 0, tab: 'home' }), 'exit');
});
