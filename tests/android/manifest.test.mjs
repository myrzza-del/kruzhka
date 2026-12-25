// F2, шаг 5: итоговый манифест собранного APK (требования, раздел 11).
// Запуск: npm run android:debug && npm run test:android
// Для релизной сборки: KRUZHKA_APK=путь/к/app-release.apk npm run test:android

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SDK = process.env.ANDROID_HOME || '/root/android-sdk';
const BT = join(SDK, 'build-tools', '36.0.0');
const APK = process.env.KRUZHKA_APK || join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });

if (!existsSync(APK)) throw new Error(`Нет APK: ${APK}. Сначала соберите: npm run android:debug`);

const permissions = run(join(BT, 'aapt2'), ['dump', 'permissions', APK]);
const tree = run(join(BT, 'aapt2'), ['dump', 'xmltree', '--file', 'AndroidManifest.xml', APK]);

/** Атрибут элемента application в скомпилированном манифесте. */
function appAttr(name) {
  const app = tree.slice(tree.indexOf('E: application'));
  const block = app.slice(0, app.search(/\n\s+E: (activity|receiver|provider|service|meta-data|uses-library)/));
  const m = new RegExp(`A: http://schemas.android.com/apk/res/android:${name}\\([^)]*\\)=([^\\s]+)`).exec(block);
  return m ? m[1] : null;
}

/** Компоненты манифеста: тип, имя, exported, есть ли intent-filter. */
function components() {
  const out = [];
  const re = /\n(\s+)E: (activity|receiver|provider|service|activity-alias) \(line=\d+\)/g;
  let m;
  const marks = [];
  while ((m = re.exec(tree))) marks.push({ kind: m[2], indent: m[1].length, at: m.index });
  for (let i = 0; i < marks.length; i++) {
    const rest = tree.slice(marks[i].at + 1);
    const lines = rest.split('\n');
    const own = [lines[0]];
    for (const l of lines.slice(1)) {
      const ind = l.match(/^\s*/)[0].length;
      if (ind <= marks[i].indent) break;
      own.push(l);
    }
    const body = own.join('\n');
    const name = /android:name\([^)]*\)="([^"]+)"/.exec(body)?.[1];
    const exported = /android:exported\([^)]*\)=(0x[0-9a-f]+|true|false)/.exec(body)?.[1] ?? null;
    out.push({ kind: marks[i].kind, name, exported, intentFilter: /E: intent-filter/.test(body) });
  }
  return out;
}
const isTrue = (v) => v === 'true' || v === '0xffffffff';

test('разрешения: ровно POST_NOTIFICATIONS, RECEIVE_BOOT_COMPLETED, WAKE_LOCK', () => {
  const used = [...permissions.matchAll(/^uses-permission: name='([^']+)'/gm)].map((m) => m[1]).sort();
  assert.deepEqual(used, [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.WAKE_LOCK',
  ]);
  assert.doesNotMatch(permissions, /^permission: /m, 'приложение не объявляет своих разрешений');
  assert.doesNotMatch(permissions, /INTERNET|SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/);
});

test('резервное копирование Android выключено, правила исключения есть', () => {
  assert.equal(isTrue(appAttr('allowBackup')), false, 'allowBackup=false');
  assert.ok(appAttr('dataExtractionRules'), 'dataExtractionRules (Android 12+)');
  assert.ok(appAttr('fullBackupContent'), 'fullBackupContent (Android 8–11)');
});

test('без usesCleartextTraffic и без своей сетевой политики', () => {
  const v = appAttr('usesCleartextTraffic');
  assert.ok(v === null || !isTrue(v), `usesCleartextTraffic=${v}`);
  assert.equal(appAttr('networkSecurityConfig'), null);
});

test('наружу открыты только экран запуска и три виджета (решения 109, 122); остальные компоненты закрыты', () => {
  const list = components();
  assert.ok(list.length > 0, 'компоненты найдены');
  const open = list.filter((c) => isTrue(c.exported));
  assert.deepEqual(open.map((c) => c.name).sort(), ['ru.kruzhka.app.LessonsWidget', 'ru.kruzhka.app.MainActivity', 'ru.kruzhka.app.NextLessonWidget', 'ru.kruzhka.app.WeekWidget']);
  // Компонент без exported и с intent-filter на targetSdk 31+ собрать нельзя; без
  // intent-filter он закрыт по умолчанию. Проверяем, что таких «неявных» нет с фильтрами.
  for (const c of list) {
    if (c.exported === null) assert.equal(c.intentFilter, false, `${c.name}: intent-filter без exported`);
  }
});

test('ContextCompat.registerReceiver вызывает только плагин «Поделиться» (основание убрать разрешение AndroidX)', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'kruzhka-dex-'));
  try {
    run('unzip', ['-q', '-o', APK, 'classes*.dex', '-d', tmp]);
    const callers = new Set();
    for (const f of (await readdir(tmp)).filter((x) => x.endsWith('.dex'))) {
      let cls = '';
      let method = '';
      for (const line of run(join(BT, 'dexdump'), ['-d', join(tmp, f)]).split('\n')) {
        const c = /^ {2}Class descriptor\s+:\s+'([^']+)'/.exec(line);
        if (c) cls = c[1];
        const mm = /^\s+name\s+:\s+'([^']+)'/.exec(line);
        if (mm) method = mm[1];
        if (/invoke-static.*Landroidx\/core\/content\/ContextCompat;\.registerReceiver/.test(line) && cls !== 'Landroidx/core/content/ContextCompat;') {
          callers.add(`${cls}.${method}`);
        }
      }
    }
    assert.deepEqual([...callers], ['Lcom/capacitorjs/plugins/share/SharePlugin;.load'],
      'появился новый вызов registerReceiver — проверьте, не нужен ли ему DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('решения 108–109: виджет открыт для оболочки, но принимает только APPWIDGET_UPDATE; нажатия — в закрытый приёмник', () => {
  const list = components();
  for (const name of ['LessonsWidget', 'NextLessonWidget', 'WeekWidget']) {
    const w = list.find((c) => c.name === `ru.kruzhka.app.${name}`);
    assert.ok(w, `приёмник виджета ${name} есть`);
    assert.equal(w.kind, 'receiver');
    assert.equal(isTrue(w.exported), true, 'иначе MagicOS не показывает виджет в списке');
    assert.equal(w.intentFilter, true);
    const start = tree.indexOf(`ru.kruzhka.app.${name}"`);
    const block = tree.slice(start, tree.indexOf('E: receiver', start));
    assert.deepEqual([...block.matchAll(/E: action[\s\S]*?android:name\([^)]*\)="([^"]+)"/g)].map((m) => m[1]), ['android.appwidget.action.APPWIDGET_UPDATE'], name);
    assert.match(block, /android\.appwidget\.provider/);
  }
  const a = list.find((c) => c.name === 'ru.kruzhka.app.WidgetActionReceiver');
  assert.ok(a, 'приёмник нажатий есть');
  assert.equal(isTrue(a.exported), false);
  assert.equal(a.intentFilter, false);
});
