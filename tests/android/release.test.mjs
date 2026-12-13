// F2, шаг 7, решение 115: релизная сборка.
// В облаке (без ключа): npm run android:release:check && npm run test:android
// У владельца (с keystore.properties): npm run android:release, затем
// KRUZHKA_RELEASE_APK=путь/к/app-release.apk npm run test:android

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SDK = process.env.ANDROID_HOME || '/root/android-sdk';
const AAPT2 = join(SDK, 'build-tools', '36.0.0', 'aapt2');
const APKSIGNER = join(SDK, 'build-tools', '36.0.0', 'apksigner');
const DEXDUMP = join(SDK, 'build-tools', '36.0.0', 'dexdump');
const OUT = join(ROOT, 'android/app/build/outputs');
const RELEASE_APK = process.env.KRUZHKA_RELEASE_APK
  || [join(OUT, 'apk/release/app-release.apk'), join(OUT, 'apk/release/app-release-unsigned.apk')].find(existsSync);
const AAB = join(OUT, 'bundle/release/app-release.aab');
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

if (!RELEASE_APK || !existsSync(AAB)) throw new Error('Нет релизной сборки. Сначала: npm run android:release');

test('К14: релизный APK не debuggable и не тестовый', () => {
  const badging = run(AAPT2, ['dump', 'badging', RELEASE_APK]);
  assert.doesNotMatch(badging, /^application-debuggable/m, 'debuggable');
  assert.doesNotMatch(badging, /testOnly/i);
  assert.match(badging, /^package: name='ru\.kruzhka\.app' versionCode='1' versionName='1\.0\.0'/m);
  const tree = run(AAPT2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', RELEASE_APK]);
  assert.doesNotMatch(tree, /android:debuggable\([^)]*\)=(true|0xffffffff)/);
  assert.match(badging, /^minSdkVersion:'26'$/m);
});

test('решение 115: в релизе только разрешения напоминаний', () => {
  const perms = run(AAPT2, ['dump', 'permissions', RELEASE_APK])
    .split('\n').filter((l) => /^uses-permission/.test(l)).map((l) => l.match(/name='([^']+)'/)[1]).sort();
  assert.deepEqual(perms, [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.WAKE_LOCK',
  ]);
});

test('решение 115: R8 сохранил плагины и все методы, которые вызывает приложение', () => {
  const dex = execFileSync(DEXDUMP, [RELEASE_APK], { maxBuffer: 512 * 1024 * 1024 }).toString('latin1');
  const classes = dex.split(/\nClass #\d+/);
  const P = 'com/capacitorjs/plugins/';
  const want = {
    'ru/kruzhka/app/WidgetPlugin': ['update', 'status', 'pin'],
    [P + 'localnotifications/LocalNotificationsPlugin']: ['schedule', 'cancel', 'getPending', 'checkPermissions',
      'requestPermissions', 'createChannel', 'getDeliveredNotifications', 'removeDeliveredNotificationsById'],
    [P + 'share/SharePlugin']: ['share'],
    [P + 'filesystem/FilesystemPlugin']: ['writeFile', 'readdir', 'deleteFile'],
    [P + 'preferences/PreferencesPlugin']: ['get', 'set', 'remove'],
    [P + 'app/AppPlugin']: ['exitApp'],
    [P + 'applauncher/AppLauncherPlugin']: ['openUrl'],
  };
  for (const [cls, methods] of Object.entries(want)) {
    const block = classes.find((b) => b.includes(`Class descriptor  : 'L${cls};'`));
    assert.ok(block, `класс ${cls} есть в dex`);
    const names = new Set([...block.matchAll(/name\s+: '([^']+)'/g)].map((m) => m[1]));
    for (const m of methods) assert.ok(names.has(m), `${cls}.${m}`);
  }
  for (const a of ['Lcom/getcapacitor/annotation/CapacitorPlugin;', 'Lcom/getcapacitor/PluginMethod;']) assert.ok(dex.includes(a), a);
  for (const c of ['MainActivity', 'LessonsWidget', 'WidgetActionReceiver', 'WidgetModel']) {
    assert.ok(dex.includes(`Class descriptor  : 'Lru/kruzhka/app/${c};'`), c);
  }
});

test('решение 115: подписанный релиз подписан не debug-ключом', (t) => {
  if (/unsigned/.test(RELEASE_APK)) return t.skip('в этой среде ключа нет: собран неподписанный файл для проверок');
  const out = run(APKSIGNER, ['verify', '--verbose', '--print-certs', RELEASE_APK]);
  assert.match(out, /Verified using v2 scheme \(APK Signature Scheme v2\): true/);
  assert.doesNotMatch(out, /CN=Android Debug/);
});

test('отладочный APK, наоборот, debuggable (проверка различает сборки)', () => {
  const debug = join(OUT, 'apk/debug/app-debug.apk');
  if (!existsSync(debug)) return;
  assert.match(run(AAPT2, ['dump', 'badging', debug]), /^application-debuggable/m);
});

test('AAB: манифест и веб-часть на месте, отладочных файлов нет', async () => {
  const list = run('unzip', ['-Z1', AAB]);
  assert.match(list, /^base\/manifest\/AndroidManifest\.xml$/m);
  assert.match(list, /^base\/assets\/public\/index\.html$/m);
  assert.match(list, /^base\/assets\/public\/js\/main\.js$/m);
  assert.equal(run('unzip', ['-p', AAB, 'base/assets/public/index.html']), await readFile(join(ROOT, 'web/index.html'), 'utf8'));
  assert.doesNotMatch(list, /\.jks$|\.keystore$|keystore\.properties/);
});

test('в репозитории нет ключа и паролей; подпись читается из keystore.properties вне git', async () => {
  const tracked = run('git', ['-C', ROOT, 'ls-files']);
  assert.doesNotMatch(tracked, /\.jks$|\.keystore$|keystore\.properties$/m);
  const gradle = await readFile(join(ROOT, 'android/app/build.gradle'), 'utf8');
  assert.match(gradle, /rootProject\.file\('keystore\.properties'\)/);
  assert.doesNotMatch(gradle, /storePassword\s+['"]/, 'пароль не записан в build.gradle');
  const ignore = await readFile(join(ROOT, '.gitignore'), 'utf8');
  for (const p of ['*.jks', '*.keystore', 'keystore.properties']) assert.ok(ignore.split('\n').includes(p), p);
});

test('решение 115: сборка без keystore.properties останавливается, debug-ключ не используется', async () => {
  const gradle = await readFile(join(ROOT, 'android/app/build.gradle'), 'utf8');
  assert.match(gradle, /Создайте keystore\.properties по образцу keystore\.properties\.example/);
  assert.match(gradle, /minifyEnabled true/);
  assert.match(gradle, /shrinkResources true/);
  assert.match(gradle, /debuggable false/);
  assert.doesNotMatch(gradle, /signingConfigs\.debug/);
  for (const k of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
    assert.match(gradle, new RegExp(`getProperty\\('${k}'`), k);
  }
  const example = await readFile(join(ROOT, 'android/keystore.properties.example'), 'utf8');
  assert.equal(example, 'storeFile=\nstorePassword=\nkeyAlias=kruzhka\nkeyPassword=\n');
  const ignored = run('git', ['-C', ROOT, 'check-ignore', 'android/keystore.properties', 'android/kruzhka-release.jks']);
  assert.deepEqual(ignored.trim().split('\n'), ['android/keystore.properties', 'android/kruzhka-release.jks']);
  assert.throws(() => run('git', ['-C', ROOT, 'check-ignore', '-q', 'android/keystore.properties.example']), 'образец в git');
});
