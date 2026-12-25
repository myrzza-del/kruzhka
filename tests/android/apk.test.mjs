// Этап F2: проверки собранного APK инструментами Android SDK.
// Запуск: npm run android:debug && npm run test:android
// Нужен Android SDK (ANDROID_HOME, по умолчанию /root/android-sdk).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SDK = process.env.ANDROID_HOME || '/root/android-sdk';
const AAPT2 = join(SDK, 'build-tools', '36.0.0', 'aapt2');
export const DEBUG_APK = join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
const APK = process.env.KRUZHKA_APK || DEBUG_APK;

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

if (!existsSync(APK)) {
  throw new Error(`Нет APK: ${APK}. Сначала соберите: npm run android:debug`);
}

const badging = run(AAPT2, ['dump', 'badging', APK]);
const manifestTree = run(AAPT2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', APK]);

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p));
    else out.push(p);
  }
  return out;
}
const sha = async (p) => createHash('sha256').update(await readFile(p)).digest('hex');

test('пакет ru.kruzhka.app, версия 1.1.0 (2), minSdk 26, targetSdk 36', () => {
  assert.match(badging, /^package: name='ru\.kruzhka\.app' versionCode='2' versionName='1\.1\.0'/m);
  assert.match(badging, /^minSdkVersion:'26'$/m);
  assert.match(badging, /^targetSdkVersion:'36'$/m);
});

test('название «Кружка» у приложения и у экрана запуска', () => {
  assert.match(badging, /^application-label:'Кружка'$/m);
  assert.match(badging, /^launchable-activity: name='ru\.kruzhka\.app\.MainActivity'\s+label='Кружка'/m);
});

test('только портретная ориентация', () => {
  // В скомпилированном манифесте portrait = 1.
  const activity = manifestTree.slice(manifestTree.indexOf('E: activity'));
  assert.match(activity.slice(0, activity.indexOf('E: intent-filter')), /screenOrientation\([^)]*\)=1\b/);
});

test('веб-часть внутри APK побайтно совпадает с web/', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'kruzhka-apk-'));
  try {
    run('unzip', ['-q', APK, 'assets/public/*', '-d', tmp]);
    const inApk = join(tmp, 'assets/public');
    const web = join(ROOT, 'web');
    const list = async (dir) => (await files(dir)).map((f) => relative(dir, f)).sort();
    const apkFiles = await list(inApk);
    const webFiles = await list(web);
    // Capacitor добавляет свой cordova.js и cordova_plugins.js — это его служебные файлы.
    const extra = apkFiles.filter((f) => !webFiles.includes(f));
    assert.deepEqual(extra.sort(), ['cordova.js', 'cordova_plugins.js'], 'лишние файлы в APK');
    assert.deepEqual(webFiles.filter((f) => !apkFiles.includes(f)), [], 'файлы web/, которых нет в APK');
    for (const f of webFiles) {
      assert.equal(await sha(join(inApk, f)), await sha(join(web, f)), f);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('в APK нет Google Services и Firebase', () => {
  const list = run('unzip', ['-l', APK]);
  assert.doesNotMatch(list, /google-services|firebase|gms\/measurement/i);
});

test('в APK ровно шесть утверждённых плагинов', () => {
  const list = JSON.parse(run('unzip', ['-p', APK, 'assets/capacitor.plugins.json']));
  assert.deepEqual(list.map((p) => p.pkg).sort(), [
    '@capacitor/app', '@capacitor/app-launcher', '@capacitor/filesystem',
    '@capacitor/local-notifications', '@capacitor/preferences', '@capacitor/share',
  ]);
});

test('настройки Capacitor внутри APK: отладка WebView и сетевые функции выключены', () => {
  const cfg = JSON.parse(run('unzip', ['-p', APK, 'assets/capacitor.config.json']));
  assert.equal(cfg.appId, 'ru.kruzhka.app');
  // Не задано: Capacitor включает отладку WebView только в отладочной сборке (М11).
  assert.equal(cfg.android.webContentsDebuggingEnabled, undefined);
  assert.equal(cfg.android.minWebViewVersion, 98, 'structuredClone и др. — Chromium 98+ (М9)');
  assert.equal(cfg.android.allowMixedContent, false);
  assert.equal(cfg.plugins.CapacitorHttp.enabled, false);
  assert.deepEqual(cfg.server, { errorPath: 'webview-old.html' }, 'внешнего адреса для загрузки страниц нет');
});

/** Таблица ресурсов: имя → файлы. В релизе пути сокращаются (res/BW.xml), имена — нет. */
function resourceFiles() {
  const map = {};
  let current = null;
  for (const line of run(AAPT2, ['dump', 'resources', APK]).split('\n')) {
    const r = /^\s+resource 0x[0-9a-f]+ (\S+)$/.exec(line);
    if (r) { current = r[1]; map[current] = []; continue; }
    const f = /\(file\) (\S+) type=/.exec(line);
    if (f && current) map[current].push(f[1]);
  }
  return map;
}

test('иконки в APK: адаптивная с монохромным слоем, значок уведомлений, без PNG-иконок', () => {
  const res = resourceFiles();
  for (const name of ['mipmap/ic_launcher', 'mipmap/ic_launcher_round', 'drawable/ic_stat_kruzhka', 'drawable/ic_launcher_monochrome', 'drawable/ic_launcher_foreground', 'drawable/splash']) {
    assert.ok(res[name]?.length, `ресурс ${name}`);
    assert.ok(res[name].every((f) => f.endsWith('.xml')), `${name}: только вектор/XML, без PNG (${res[name]})`);
  }
  const adaptive = run(AAPT2, ['dump', 'xmltree', '--file', res['mipmap/ic_launcher'][0], APK]);
  assert.match(adaptive, /E: monochrome/);
  assert.match(badging, new RegExp(`^application: label='Кружка' icon='${res['mipmap/ic_launcher'][0].replace('.', '\\.')}'`, 'm'));
  assert.equal(res['drawable/splash'].length, 1, 'заставка — одна векторная, без PNG Capacitor');
});

test('решение 108: виджет в APK — разметка, описание, свой плагин KruzhkaWidget в коде оболочки', async () => {
  const res = resourceFiles();
  for (const name of ['layout/widget_lessons', 'xml/widget_lessons_info', 'layout/widget_next', 'xml/widget_next_info', 'layout/widget_week', 'xml/widget_week_info', 'drawable/widget_bg', 'drawable/widget_preview']) assert.ok(res[name]?.length, `ресурс ${name}`);
  // Решение 122: 3×2, 2×1 и 4×3.
  for (const [file, w, hgt] of [['widget_lessons_info', 3, 2], ['widget_next_info', 2, 1], ['widget_week_info', 4, 3]]) {
    const info = run(AAPT2, ['dump', 'xmltree', '--file', res[`xml/${file}`][0], APK]);
    assert.match(info, /updatePeriodMillis\([^)]*\)=1800000/, file);
    assert.match(info, /previewImage/, 'картинка для списка виджетов (решение 110)');
    assert.match(info, /previewLayout/);
    assert.match(info, new RegExp(`targetCellWidth\\([^)]*\\)=${w}\\b`), file);
    assert.match(info, new RegExp(`targetCellHeight\\([^)]*\\)=${hgt}\\b`), file);
  }
  const strings = run(AAPT2, ['dump', 'strings', APK]);
  for (const t of ['Занятия на сегодня', 'Ближайшее занятие', 'Занятия на неделю']) assert.match(strings, new RegExp(t));
  const dir = await mkdtemp(join(tmpdir(), 'kruzhka-dex-'));
  try {
    run('unzip', ['-q', '-o', APK, 'classes*.dex', '-d', dir]);
    const dex = (await Promise.all((await readdir(dir)).map((f) => readFile(join(dir, f), 'latin1')))).join('');
    for (const cls of ['Lru/kruzhka/app/WidgetPlugin;', 'Lru/kruzhka/app/LessonsWidget;', 'Lru/kruzhka/app/WidgetModel;', 'Lru/kruzhka/app/WidgetActionReceiver;', 'Lru/kruzhka/app/NextLessonWidget;', 'Lru/kruzhka/app/WeekWidget;']) assert.ok(dex.includes(cls), cls);
    assert.ok(dex.includes('KruzhkaWidget'), 'имя плагина');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
