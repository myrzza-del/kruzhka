// Решение 117: Android-проект собирается в Android Studio без Node — модули Capacitor
// лежат копиями в android/vendor, готовые веб-файлы — в assets/public, всё в git.
// Тесты следят, чтобы копии не отстали от node_modules и от web/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULES, skip } from '../../android/tools/vendor.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' });

async function files(dir, filter = () => true) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const p = join(e.parentPath ?? e.path, e.name);
    if (e.isFile() && filter(p)) out.push(relative(dir, p));
  }
  return out.sort();
}

async function sameTree(a, b, filter, label) {
  const fa = await files(a, filter);
  const fb = await files(b, skip);
  assert.deepEqual(fb, fa, `${label}: состав файлов`);
  for (const f of fa) assert.ok((await readFile(join(a, f))).equals(await readFile(join(b, f))), `${label}: ${f}`);
}

test('android/vendor побайтно совпадает с node_modules (обновить: node android/tools/vendor.mjs)', async () => {
  for (const [name, from] of Object.entries(MODULES)) {
    await sameTree(join(ROOT, 'node_modules', from), join(ROOT, 'android/vendor', name), skip, name);
  }
});

test('settings.gradle берёт модули Capacitor из android/vendor', async () => {
  const s = await readFile(join(ROOT, 'android/settings.gradle'), 'utf8');
  assert.match(s, /new File\(settingsDir, "vendor\/\$\{name\}"\)/);
  for (const name of Object.keys(MODULES)) assert.ok(s.includes(`'${name}'`), name);
});

test('готовые веб-файлы в assets/public совпадают с web/ (обновить: npm run android:sync)', async () => {
  const pub = join(ROOT, 'android/app/src/main/assets/public');
  const fromCapacitor = ['cordova.js', 'cordova_plugins.js']; // добавляет сам Capacitor
  const fp = (await files(pub)).filter((f) => !fromCapacitor.includes(f));
  assert.deepEqual(fp, await files(join(ROOT, 'web')), 'состав файлов');
  for (const f of fp) assert.ok((await readFile(join(pub, f))).equals(await readFile(join(ROOT, 'web', f))), f);
  for (const f of fromCapacitor) assert.ok((await files(pub)).includes(f), f);
});

test('всё нужное для сборки без Node — в git, ключей и паролей нет', () => {
  const tracked = git('ls-files', 'android');
  for (const f of [
    'android/app/src/main/assets/public/index.html',
    'android/app/src/main/assets/public/cordova.js',
    'android/app/src/main/assets/capacitor.config.json',
    'android/app/src/main/assets/capacitor.plugins.json',
    'android/app/src/main/res/xml/config.xml',
    'android/capacitor-cordova-android-plugins/build.gradle',
    'android/capacitor-cordova-android-plugins/cordova.variables.gradle',
    'android/vendor/capacitor-android/build.gradle',
    'android/vendor/capacitor-android/proguard-rules.pro',
    'android/vendor/capacitor-share/build.gradle',
    'android/gradlew.bat',
    'android/gradle/wrapper/gradle-wrapper.jar',
  ]) assert.match(tracked, new RegExp(`^${f.replace(/\./g, '\\.')}$`, 'm'), f);
  assert.doesNotMatch(git('ls-files'), /\.jks$|\.keystore$|(^|\/)keystore\.properties$|local\.properties$/m);
  const hidden = git('ls-files', '--others', '--ignored', '--exclude-standard', '--directory', 'android/vendor', 'android/app/src/main/assets')
    .split('\n').filter((l) => l && skip(l));
  assert.deepEqual(hidden, [], 'внутри копий ничего не скрыто .gitignore (кроме build/)');
});
