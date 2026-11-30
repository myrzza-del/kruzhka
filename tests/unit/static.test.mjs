// Шаг 7: статическая проверка исходников приложения (web/).
// Запрещено: вывод HTML строкой, выполнение строк как кода, сетевые вызовы,
// встроенные скрипты и стили, внешние ресурсы, аналитика и реклама.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));

async function files(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await files(p));
    else out.push(p);
  }
  return out;
}

const all = await files(WEB);
const js = await Promise.all(all.filter((f) => f.endsWith('.js')).map(async (f) => ({ f, src: await readFile(f, 'utf8') })));
const html = await Promise.all(all.filter((f) => f.endsWith('.html')).map(async (f) => ({ f, src: await readFile(f, 'utf8') })));
const css = await Promise.all(all.filter((f) => f.endsWith('.css')).map(async (f) => ({ f, src: await readFile(f, 'utf8') })));

// Комментарии не считаются: в них можно упоминать запрещённое.
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

function hits(list, patterns) {
  const found = [];
  for (const { f, src } of list) {
    const c = code(src);
    for (const [name, re] of patterns) if (re.test(c)) found.push(`${f.replace(WEB, 'web/')}: ${name}`);
  }
  return found;
}

test('в приложении только ожидаемые типы файлов', () => {
  const unexpected = all.filter((f) => !/\.(js|html|css)$/.test(f));
  assert.deepEqual(unexpected, []);
});

test('нет вывода HTML строкой и выполнения строк как кода', () => {
  assert.deepEqual(hits(js, [
    ['innerHTML', /\.innerHTML\s*=|\binnerHTML\s*:/],
    ['outerHTML', /\.outerHTML\s*=/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['document.write', /document\.write/],
    ['DOMParser', /DOMParser/],
    ['createContextualFragment', /createContextualFragment/],
    ['eval', /\beval\s*\(/],
    ['new Function', /new\s+Function\s*\(/],
    ['setTimeout со строкой', /setTimeout\s*\(\s*['"`]/],
    ['атрибут on* через setAttribute', /setAttribute\(\s*['"]on/i],
    ['атрибут style через setAttribute', /setAttribute\(\s*['"]style/i],
  ]), []);
});

test('нет сетевых вызовов: только открытие ссылки кабинета через адаптер', () => {
  assert.deepEqual(hits(js, [
    ['fetch', /\bfetch\s*\(/],
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['WebSocket', /WebSocket/],
    ['EventSource', /EventSource/],
    ['sendBeacon', /sendBeacon/],
    ['importScripts', /importScripts/],
    ['динамический import извне', /import\s*\(\s*['"`]https?:/],
  ]), []);
  // window.open — единственное место, и только в адаптере платформы.
  const opens = js.filter(({ src }) => /\.open\(\s*safe/.test(code(src))).map(({ f }) => f.replace(WEB, 'web/'));
  assert.deepEqual(opens, ['web/js/platform/web.js']);
});

test('нет аналитики, рекламы и сторонних SDK', () => {
  const words = /analytics|gtag|metrika|yandex|firebase|sentry|amplitude|mixpanel|appmetrica|admob|adsbygoogle|facebook|tracker/i;
  assert.deepEqual(hits([...js, ...html], [['аналитика или реклама', words]]), []);
});

test('index.html: нет встроенных скриптов, стилей и обработчиков; ресурсы только свои', () => {
  for (const { f, src } of html) {
    assert.doesNotMatch(src, /<script(?![^>]*\bsrc=)[^>]*>/i, `${f}: встроенный скрипт`);
    assert.doesNotMatch(src, /<style/i, `${f}: встроенный стиль`);
    assert.doesNotMatch(src, /\son[a-z]+\s*=/i, `${f}: обработчик в разметке`);
    assert.doesNotMatch(src, /\sstyle\s*=/i, `${f}: атрибут style`);
    for (const m of src.matchAll(/\s(?:src|href)\s*=\s*"([^"]+)"/g)) {
      assert.doesNotMatch(m[1], /^(https?:)?\/\//, `${f}: внешний ресурс ${m[1]}`);
    }
    assert.match(src, /<html lang="ru">/, `${f}: язык страницы`);
  }
});

test('CSS: нет внешних ресурсов и импорта', () => {
  assert.deepEqual(hits(css, [['url(http)', /url\(\s*['"]?(https?:)?\/\//], ['@import', /@import/]]), []);
});
