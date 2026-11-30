// F2, шаг 6: иконки и значок уведомлений — файлы в репозитории.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidFiles, STORE_SVG } from '../../android/icon-src/generate.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RES = join(ROOT, 'android/app/src/main/res');
const read = (p) => readFile(join(ROOT, p), 'utf8');

test('ресурсы Android совпадают с исходником иконок (npm run icons)', async () => {
  for (const [rel, text] of Object.entries(androidFiles())) {
    assert.equal(await readFile(join(RES, rel), 'utf8'), text, `${rel}: перегенерируйте — npm run icons`);
  }
  assert.equal((await read('store/icon-512.svg')).trim(), STORE_SVG);
});

test('значок уведомлений: только белое на прозрачном, 24dp', async () => {
  const x = await readFile(join(RES, 'drawable/ic_stat_kruzhka.xml'), 'utf8');
  assert.match(x, /android:width="24dp" android:height="24dp"/);
  const colors = [...x.matchAll(/android:(fillColor|strokeColor)="([^"]+)"/g)].map((m) => m[2].toUpperCase());
  assert.ok(colors.length > 0);
  for (const c of colors) assert.ok(['#FFFFFFFF', '#FFFFFF', '#00000000'].includes(c), `цвет ${c}`);
  assert.doesNotMatch(x, /<gradient|@color|@drawable/, 'без градиентов и ссылок на цветные ресурсы');
});

test('адаптивная иконка: фон, рисунок и монохромный слой для Android 13+', async () => {
  for (const f of ['ic_launcher', 'ic_launcher_round']) {
    const x = await readFile(join(RES, `mipmap-anydpi-v26/${f}.xml`), 'utf8');
    assert.match(x, /<background android:drawable="@color\/ic_launcher_background" \/>/);
    assert.match(x, /<foreground android:drawable="@drawable\/ic_launcher_foreground" \/>/);
    assert.match(x, /<monochrome android:drawable="@drawable\/ic_launcher_monochrome" \/>/);
  }
});

test('стандартных картинок Capacitor не осталось: ни PNG-иконок, ни заставки с его логотипом', async () => {
  const all = [];
  for (const dir of await readdir(RES)) {
    for (const f of await readdir(join(RES, dir))) all.push(`${dir}/${f}`);
  }
  assert.deepEqual(all.filter((f) => f.endsWith('.png')), [], 'PNG в ресурсах не нужны: minSdk 26 понимает векторные адаптивные иконки');
  const styles = await read('android/app/src/main/res/values/styles.xml');
  assert.match(styles, /windowSplashScreenBackground">@color\/ic_launcher_background/);
  assert.match(styles, /windowSplashScreenAnimatedIcon">@drawable\/ic_launcher_foreground/);
  assert.match(styles, /postSplashScreenTheme">@style\/AppTheme\.NoActionBar/);
});

test('иконка для RuStore: PNG 512×512', async () => {
  const png = await readFile(join(ROOT, 'store/icon-512.png'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 512, 'ширина');
  assert.equal(png.readUInt32BE(20), 512, 'высота');
});

test('название одно и то же: приложение, экран запуска, настройки Capacitor (основа для К14)', async () => {
  const strings = await read('android/app/src/main/res/values/strings.xml');
  const cfg = JSON.parse(await read('capacitor.config.json'));
  assert.match(strings, /<string name="app_name">Кружка<\/string>/);
  assert.match(strings, /<string name="title_activity_main">Кружка<\/string>/);
  assert.equal(cfg.appName, 'Кружка');
  assert.match(await read('web/index.html'), /<title>Кружка<\/title>/);
});
