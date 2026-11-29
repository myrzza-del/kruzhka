import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl } from '../../web/js/core/url.js';

test('http и https принимаются', () => {
  assert.equal(safeHttpUrl('https://example.ru/pay'), 'https://example.ru/pay');
  assert.equal(safeHttpUrl('http://example.ru'), 'http://example.ru/');
  assert.equal(safeHttpUrl('  https://example.ru/a?b=1  '), 'https://example.ru/a?b=1');
});

test('опасные и чужие схемы отклоняются', () => {
  for (const bad of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'ftp://example.ru',
    'intent://x#Intent;end',
  ]) {
    assert.equal(safeHttpUrl(bad), null, bad);
  }
});

test('мусор, пустые строки и не-строки отклоняются', () => {
  for (const bad of ['', '   ', 'example.ru', '//example.ru', 'https://', 'https:// example.ru', null, undefined, 42, {}]) {
    assert.equal(safeHttpUrl(bad), null, String(bad));
  }
});

test('ссылки с логином и паролем отклоняются', () => {
  assert.equal(safeHttpUrl('https://user:pass@example.ru'), null);
});
