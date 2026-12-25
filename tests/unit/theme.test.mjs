// Решение 121: тёмная тема. Контраст текста ≥ 4,5:1, цветов детей, границ полей и фокуса ≥ 3:1
// в обеих темах; «как в системе» и «тёмная» задают одинаковые цвета; тема применяется к <html>.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { applyTheme, isDark, watchTheme } from '../../web/js/ui/theme.js';
import { defaultSettings, THEMES, validateSettings } from '../../web/js/data/schema.js';

const CSS = await readFile(fileURLToPath(new URL('../../web/css/app.css', import.meta.url)), 'utf8');

const vars = (body) => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const blockAfter = (head) => {
  const i = CSS.indexOf(head);
  assert.ok(i >= 0, head);
  const start = CSS.indexOf('{', i + head.length - 1);
  let depth = 0;
  for (let j = start; j < CSS.length; j++) {
    if (CSS[j] === '{') depth++;
    else if (CSS[j] === '}' && --depth === 0) return CSS.slice(start + 1, j);
  }
  throw new Error('нет конца блока');
};
const LIGHT = Object.assign({}, ...[...CSS.matchAll(/^:root \{([^}]*)\}/gm)].map((m) => vars(m[1])));
const DARK = vars(blockAfter(':root[data-theme="dark"] {'));
const SYSTEM_DARK = vars(blockAfter(':root:not([data-theme="light"]) {'));

function lum(hex) {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const TEXT = [
  ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'], ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'],
  ['primary', 'surface'], ['primary', 'bg'], ['primary-text', 'primary'], ['primary-text', 'danger'],
  ['danger', 'surface'], ['danger', 'bg'], ['warn', 'surface'], ['ok', 'surface'], ['toast-text', 'toast-bg'],
  ['badge-due-text', 'badge-due-bg'], ['badge-paid-text', 'badge-paid-bg'], ['badge-overdue-text', 'badge-overdue-bg'],
  ['text', 'tint-pay'], ['muted', 'tint-pay'], ['primary', 'tint-pay'], ['text', 'tint-lessons'], ['muted', 'tint-lessons'],
  ['ok', 'tint-lessons'], ['text', 'tint-overdue'], ['danger', 'tint-overdue'], ['text', 'due-bg'], ['muted', 'due-bg'], ['warn', 'due-bg'],
];
const UI = [
  ['field-border', 'surface'], ['focus', 'bg'], ['focus', 'surface'], ['due-dot', 'surface'],
  ...['red', 'orange', 'yellow', 'green', 'lightblue', 'blue', 'violet'].flatMap((c) => [[`c-${c}`, 'surface'], [`c-${c}`, 'bg']]),
];

for (const [name, theme] of [['светлая', LIGHT], ['тёмная', DARK]]) {
  test(`${name} тема: текст ≥ 4,5:1, цвета детей и границы ≥ 3:1`, () => {
    const low = [];
    for (const [fg, bg] of TEXT) if (ratio(theme[fg], theme[bg]) < 4.5) low.push(`${fg}/${bg} ${ratio(theme[fg], theme[bg]).toFixed(2)}`);
    for (const [fg, bg] of UI) if (ratio(theme[fg], theme[bg]) < 3) low.push(`${fg}/${bg} ${ratio(theme[fg], theme[bg]).toFixed(2)}`);
    assert.deepEqual(low, []);
  });
}

test('тёмная тема задаёт все цвета светлой; «как в системе» в тёмном режиме — те же значения', () => {
  const colors = Object.keys(LIGHT).filter((k) => /^#|^rgba/.test(LIGHT[k]));
  assert.deepEqual(colors.filter((k) => !(k in DARK)), []);
  assert.deepEqual(SYSTEM_DARK, DARK);
  assert.match(blockAfter(':root[data-theme="dark"] {'), /color-scheme: dark/);
  // Цвета вне переменных не остались (кроме самих переменных).
  const stray = CSS.split('\n').filter((l) => /#[0-9a-f]{3,6}\b/i.test(l) && !/^\s*--/.test(l.trim().replace(/^[^-]*?(?=--)/, '')));
  assert.deepEqual(stray, []);
});

test('настройка «Оформление»: по умолчанию «как в системе», три значения; применяется к <html>', () => {
  assert.equal(defaultSettings('2026-12-25T00:00:00.000Z').theme, 'system');
  assert.deepEqual(THEMES, ['system', 'light', 'dark']);
  assert.notDeepEqual(validateSettings({ ...defaultSettings('2026-12-25T00:00:00.000Z'), theme: 'pink' }), []);
  const root = { dataset: {} };
  applyTheme('dark', root);
  assert.equal(root.dataset.theme, 'dark');
  applyTheme('light', root);
  assert.equal(root.dataset.theme, 'light');
  applyTheme('system', root);
  assert.equal('theme' in root.dataset, false);
});

test('watchTheme: применяет тему, сообщает оболочке только перемены, следует теме телефона', async () => {
  let theme = 'system';
  const listeners = [];
  const mq = { matches: false, addEventListener: (_e, fn) => listeners.push(fn) };
  const root = { dataset: {} };
  const win = { matchMedia: () => mq, document: { documentElement: root } };
  const bars = [];
  const sync = watchTheme(() => theme, { setSystemBars: async (d) => { bars.push(d); } }, win);
  assert.deepEqual(bars, [false]);
  sync();
  assert.deepEqual(bars, [false], 'без перемен — без вызова');
  theme = 'dark'; sync();
  assert.equal(root.dataset.theme, 'dark');
  mq.matches = true; listeners[0]();
  assert.deepEqual(bars, [false, true], 'выбрана «Тёмная» — тема телефона не важна');
  theme = 'light'; sync();
  theme = 'system'; sync();
  assert.equal('theme' in root.dataset, false);
  assert.deepEqual(bars, [false, true, false, true]);
  assert.equal(isDark('system', true), true);
  assert.equal(isDark('light', true), false);
  // Ошибка оболочки не ломает приложение.
  watchTheme(() => 'dark', { setSystemBars: async () => { throw new Error('нет'); } }, win);
  await new Promise((r) => setTimeout(r, 0));
});
