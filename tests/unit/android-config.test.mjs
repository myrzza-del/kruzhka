// Этап F2, шаг 2: настройки Android-обёртки в репозитории (без сборки и SDK).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const read = (p) => readFile(new URL(p, root), 'utf8');

test('capacitor.config.json: идентификатор, название, веб-часть, сеть Capacitor выключена', async () => {
  const cfg = JSON.parse(await read('capacitor.config.json'));
  assert.equal(cfg.appId, 'ru.kruzhka.app');
  assert.equal(cfg.appName, 'Кружка');
  assert.equal(cfg.webDir, 'web');
  assert.equal(cfg.android.allowMixedContent, false);
  // Не задано: Capacitor включает отладку WebView только в отладочной сборке (М11).
  assert.equal(cfg.android.webContentsDebuggingEnabled, undefined);
  assert.equal(cfg.android.minWebViewVersion, 98, 'structuredClone и др. — Chromium 98+ (М9)');
  assert.equal(cfg.plugins.CapacitorHttp.enabled, false, 'перехват fetch/XHR Capacitor выключен');
  assert.equal(cfg.plugins.CapacitorCookies.enabled, false);
  assert.deepEqual(cfg.server, { errorPath: 'webview-old.html' }, 'никакого внешнего адреса (server.url) — только страница ошибки из web/');
});

test('minSdk 26 (Android 8.0), compile и target SDK 36', async () => {
  const v = await read('android/variables.gradle');
  assert.match(v, /minSdkVersion = 26\b/);
  assert.match(v, /compileSdkVersion = 36\b/);
  assert.match(v, /targetSdkVersion = 36\b/);
});

test('идентификатор и версия приложения в сборке', async () => {
  const g = await read('android/app/build.gradle');
  assert.match(g, /applicationId "ru\.kruzhka\.app"/);
  assert.match(g, /versionName "1\.0\.0"/);
  assert.match(g, /versionCode 1\b/);
  assert.doesNotMatch(g, /com\.google\.gms|google-services\.json/, 'Google Services не подключаются');
});

test('название «Кружка» и портретная ориентация', async () => {
  const strings = await read('android/app/src/main/res/values/strings.xml');
  assert.match(strings, /<string name="app_name">Кружка<\/string>/);
  assert.match(strings, /<string name="title_activity_main">Кружка<\/string>/);
  const manifest = await read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:screenOrientation="portrait"/);
});

test('мост Capacitor на старых WebView вставляется после <head> — до CSP страницы', async () => {
  // На старых WebView Capacitor вставляет свой скрипт сразу после «<head>» (JSInjector).
  // Политика CSP из <meta> действует только на то, что идёт после неё, поэтому
  // тег должен быть ровно «<head>» без атрибутов, а CSP — внутри head.
  const html = await read('web/index.html');
  assert.ok(html.includes('<head>'), 'в index.html есть «<head>» без атрибутов');
  assert.ok(html.indexOf('<head>') < html.indexOf('Content-Security-Policy'));
});

test('зависимости: только утверждённые пакеты Capacitor с точными версиями', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const allowed = new Set([
    '@capacitor/core', '@capacitor/cli', '@capacitor/android', '@capacitor/preferences',
    '@capacitor/local-notifications', '@capacitor/app', '@capacitor/share', '@capacitor/filesystem',
    '@capacitor/app-launcher',
  ]);
  for (const [name, version] of Object.entries(all)) {
    assert.ok(allowed.has(name), `неутверждённая зависимость ${name}`);
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name}: версия должна быть точной, а не диапазоном`);
  }
});

test('манифест: копирование выключено, лишние разрешения и приёмник Play вычищаются', async () => {
  const m = await read('android/app/src/main/AndroidManifest.xml');
  assert.match(m, /android:allowBackup="false"/);
  assert.match(m, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(m, /android:fullBackupContent="@xml\/backup_rules"/);
  assert.doesNotMatch(m, /usesCleartextTraffic="true"/);
  for (const name of ['android.permission.INTERNET', 'android.permission.SCHEDULE_EXACT_ALARM', 'android.permission.USE_EXACT_ALARM', '${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION']) {
    const re = new RegExp(`<uses-permission android:name="${name.replace(/[.${}]/g, '\\$&')}" tools:node="remove" />`);
    assert.match(m, re, `${name} вычищается`);
  }
  assert.match(m, /ProfileInstallReceiver" tools:node="remove"/);
  for (const f of ['data_extraction_rules', 'backup_rules']) {
    const x = await read(`android/app/src/main/res/xml/${f}.xml`);
    assert.match(x, /<exclude domain="root" path="\." \/>/, f);
    assert.match(x, /<exclude domain="sharedpref" path="\." \/>/, `${f}: Preferences тоже исключены`);
  }
});
