// F2, шаг 7: релизная сборка. Запуск: npm run android:release && npm run test:android
// Проверяется неподписанный релиз из этой среды или подписанный — у владельца
// (KRUZHKA_RELEASE_APK=путь/к/app-release.apk).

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
