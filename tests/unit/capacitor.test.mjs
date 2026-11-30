// F2, шаг 3: адаптер Capacitor на подменённых плагинах.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  androidMajor, CHANNEL_ID, createCapacitorPlatform, exactAllowed, fromNativeNotification, localDateTimeToDate, mapPermission, toNativeNotification,
} from '../../web/js/platform/capacitor.js';
import { isNative } from '../../web/js/platform/index.js';
import { syncTasks } from '../../web/js/domain/reminders.js';

process.env.TZ = 'Europe/Moscow';

/** Поддельный мост устроен как настоящий: плагины — в Capacitor.Plugins (registerPlugin нет). */
function fakeCapacitor({ permission = 'prompt', openCompleted = true, shareError = null, cacheFiles = [], delivered = [] } = {}) {
  const calls = [];
  const listeners = {};
  const prefs = new Map();
  const pending = new Map();
  const rec = (plugin, method, impl = async () => ({})) => async (arg) => {
    calls.push([plugin, method, structuredClone(arg)]);
    return impl(arg);
  };
  const plugins = {
    Preferences: {
      get: rec('Preferences', 'get', async ({ key }) => ({ value: prefs.has(key) ? prefs.get(key) : null })),
      set: rec('Preferences', 'set', async ({ key, value }) => { prefs.set(key, value); }),
      remove: rec('Preferences', 'remove', async ({ key }) => { prefs.delete(key); }),
    },
    LocalNotifications: {
      checkPermissions: rec('LocalNotifications', 'checkPermissions', async () => ({ display: permission })),
      requestPermissions: rec('LocalNotifications', 'requestPermissions', async () => ({ display: 'granted' })),
      createChannel: rec('LocalNotifications', 'createChannel'),
      schedule: rec('LocalNotifications', 'schedule', async ({ notifications }) => {
        for (const n of notifications) pending.set(n.id, structuredClone(n));
        return { notifications: notifications.map((n) => ({ id: n.id })) };
      }),
      cancel: rec('LocalNotifications', 'cancel', async ({ notifications }) => { for (const n of notifications) pending.delete(n.id); }),
      // Плагин возвращает время в своём виде — адаптер на него не опирается.
      getDeliveredNotifications: rec('LocalNotifications', 'getDeliveredNotifications', async () => ({ notifications: delivered.map((id) => ({ id })) })),
      removeDeliveredNotificationsById: rec('LocalNotifications', 'removeDeliveredNotificationsById'),
      getPending: rec('LocalNotifications', 'getPending', async () => ({
        notifications: [...pending.values()].map((n) => ({ ...n, schedule: { at: 'Fri Dec 04 19:00:00 GMT+03:00 2026' } })),
      })),
      addListener: (event, fn) => { (listeners[event] ??= []).push(fn); },
    },
    App: {
      exitApp: rec('App', 'exitApp'),
      addListener: (event, fn) => { (listeners[event] ??= []).push(fn); },
    },
    Share: { share: rec('Share', 'share', async () => { if (shareError) throw new Error(shareError); return {}; }) },
    Filesystem: {
      writeFile: rec('Filesystem', 'writeFile', async ({ path }) => ({ uri: `file:///cache/${path}` })),
      readdir: rec('Filesystem', 'readdir', async () => ({ files: cacheFiles.map((name) => ({ name, type: 'file' })) })),
      deleteFile: rec('Filesystem', 'deleteFile'),
    },
    AppLauncher: { openUrl: rec('AppLauncher', 'openUrl', async () => ({ completed: openCompleted })) },
  };
  return {
    calls, listeners, prefs, pending,
    emit: (event, data) => (listeners[event] ?? []).forEach((fn) => fn(data)),
    cap: { isNativePlatform: () => true, Plugins: plugins },
  };
}

const TASK = { id: 123456, at: '2026-12-04T19:00', title: 'Напоминание об оплате', text: 'Платёж: Питание · завтра · 100,50 ₽', paymentId: '00000000-0000-4000-8000-000000000001' };

test('выбор адаптера: Android только при isNativePlatform() === true', () => {
  assert.equal(isNative({ Capacitor: { isNativePlatform: () => true } }), true);
  assert.equal(isNative({ Capacitor: { isNativePlatform: () => false } }), false);
  assert.equal(isNative({}), false);
});

test('время напоминания — местное: 19:00 по Москве = 16:00 UTC', () => {
  assert.equal(localDateTimeToDate('2026-12-04T19:00').toISOString(), '2026-12-04T16:00:00.000Z');
  assert.throws(() => localDateTimeToDate('2026-12-04 19:00'));
});

test('раздел 10: без точных будильников (по умолчанию), allowWhileIdle, канал, значок, платёж в extra', () => {
  const n = toNativeNotification(TASK);
  assert.equal(n.isExactNotification, false, 'иначе плагин на Android 12+ просит разрешение на точные будильники');
  assert.deepEqual(n.schedule, { at: '2026-12-04T16:00:00.000Z', allowWhileIdle: true });
  assert.equal(n.channelId, CHANNEL_ID);
  assert.equal(n.smallIcon, 'ic_stat_kruzhka');
  assert.equal(n.id, TASK.id);
  assert.equal(n.body, TASK.text);
  assert.deepEqual(n.extra, { paymentId: TASK.paymentId, at: TASK.at });
  assert.deepEqual(fromNativeNotification(n), TASK, 'обратное преобразование без потерь');
  assert.equal(fromNativeNotification({ id: 1, title: 'чужое' }), null);
});

test('разрешение: prompt-with-rationale считается «ещё не спрашивали»', () => {
  assert.equal(mapPermission('granted'), 'granted');
  assert.equal(mapPermission('denied'), 'denied');
  assert.equal(mapPermission('prompt'), 'prompt');
  assert.equal(mapPermission('prompt-with-rationale'), 'prompt');
});

test('хранилище — Preferences', async () => {
  const f = fakeCapacitor();
  const p = createCapacitorPlatform(f.cap);
  assert.equal(await p.storage.get('data'), null);
  await p.storage.set('data', '{"x":1}');
  assert.equal(await p.storage.get('data'), '{"x":1}');
  await p.storage.remove('data');
  assert.equal(await p.storage.get('data'), null);
  assert.deepEqual(f.calls.map((c) => c.slice(0, 2).join('.')), ['Preferences.get', 'Preferences.set', 'Preferences.get', 'Preferences.remove', 'Preferences.get']);
});

test('уведомления: канал создаётся один раз; планирование, отмена, список; повторное согласование ничего не меняет', async () => {
  const f = fakeCapacitor();
  const p = createCapacitorPlatform(f.cap);
  const plan = [TASK, { ...TASK, id: 7, at: '2026-12-05T19:00', text: 'Платёж: Питание · сегодня · 100,50 ₽' }];
  await syncTasks(p.notifications, plan);
  assert.equal(f.calls.filter((c) => c[1] === 'createChannel').length, 1);
  assert.deepEqual(f.calls.find((c) => c[1] === 'createChannel')[2].id, 'payments');
  assert.deepEqual((await p.notifications.getPending()).map((t) => t.id).sort((a, b) => a - b), [7, 123456]);
  const before = f.calls.length;
  assert.deepEqual(await syncTasks(p.notifications, plan), { cancelled: [], scheduled: [] }, 'без лишних отмен и перепланирования');
  assert.equal(f.calls.filter((c, i) => i >= before && (c[1] === 'schedule' || c[1] === 'cancel')).length, 0);
  await syncTasks(p.notifications, []);
  assert.equal(f.pending.size, 0);
  assert.deepEqual(f.calls.filter((c) => c[1] === 'cancel').at(-1)[2], { notifications: [{ id: 123456 }, { id: 7 }] });
  await p.notifications.schedule([]);
  await p.notifications.cancel([]);
  assert.equal(f.calls.filter((c) => c[1] === 'createChannel').length, 1, 'пустые вызовы до плагина не доходят');
});

test('разрешение спрашивается только по вызову requestPermission', async () => {
  const f = fakeCapacitor({ permission: 'prompt-with-rationale' });
  const p = createCapacitorPlatform(f.cap);
  assert.equal(await p.notifications.checkPermission(), 'prompt');
  assert.equal(f.calls.some((c) => c[1] === 'requestPermissions'), false);
  assert.equal(await p.notifications.requestPermission(), 'granted');
});

test('кабинет — во внешнем браузере через AppLauncher; только http/https', async () => {
  const f = fakeCapacitor();
  const p = createCapacitorPlatform(f.cap);
  assert.equal(await p.openUrl(' https://pay.example.ru/kab '), true);
  assert.deepEqual(f.calls.at(-1), ['AppLauncher', 'openUrl', { url: 'https://pay.example.ru/kab' }]);
  for (const bad of ['javascript:alert(1)', 'intent://x#Intent;end', 'file:///sdcard/x', 'content://x']) {
    await assert.rejects(p.openUrl(bad), /только http или https/, bad);
  }
  assert.equal(f.calls.filter((c) => c[0] === 'AppLauncher').length, 1);
});

test('резервная копия: файл во временной папке → «Поделиться»', async () => {
  const f = fakeCapacitor();
  const p = createCapacitorPlatform(f.cap);
  assert.deepEqual(await p.shareFile({ name: 'kruzhka-backup-2026-11-26.json', text: '{"app":"kruzhka"}' }), { shared: true });
  assert.deepEqual(f.calls.slice(-2), [
    ['Filesystem', 'writeFile', { path: 'kruzhka-backup-2026-11-26.json', data: '{"app":"kruzhka"}', directory: 'CACHE', encoding: 'utf8' }],
    ['Share', 'share', { title: 'kruzhka-backup-2026-11-26.json', files: ['file:///cache/kruzhka-backup-2026-11-26.json'], dialogTitle: 'Сохранить резервную копию' }],
  ]);
  await assert.rejects(p.shareFile({ name: '../../data.json', text: 'x' }), /имя файла/);
});

test('«Назад», возврат в приложение, нажатие на уведомление, выход', async () => {
  const f = fakeCapacitor();
  const p = createCapacitorPlatform(f.cap);
  const seen = [];
  p.onBack(() => seen.push('back'));
  p.onResume(() => seen.push('resume'));
  p.notifications.onTap((id) => seen.push(`tap ${id}`));
  f.emit('backButton', { canGoBack: false });
  f.emit('resume');
  f.emit('localNotificationActionPerformed', { actionId: 'tap', notification: { id: 1, extra: { paymentId: 'p1', at: '2026-12-04T19:00' } } });
  f.emit('localNotificationActionPerformed', { actionId: 'tap', notification: { id: 2, extra: null } });
  await p.exitApp();
  assert.deepEqual(seen, ['back', 'resume', 'tap p1']);
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ['App', 'exitApp']);
});

test('К1: адаптер берёт плагины из Capacitor.Plugins; без плагина — понятная ошибка', () => {
  assert.throws(() => createCapacitorPlatform({ isNativePlatform: () => true, Plugins: {} }), /Плагин Preferences недоступен/);
  assert.throws(() => createCapacitorPlatform({ isNativePlatform: () => true, registerPlugin: () => ({}) }), /недоступен/,
    'registerPlugin в приложении нет — опираться на него нельзя');
});

test('В2: точные будильники только на Android 8–11', () => {
  const ua = (v) => `Mozilla/5.0 (Linux; Android ${v}; HONOR) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36`;
  assert.equal(androidMajor(ua(17)), 17);
  for (const v of [8, 9, 10, 11]) assert.equal(exactAllowed(ua(v)), true, `Android ${v}`);
  for (const v of [12, 13, 16, 17]) assert.equal(exactAllowed(ua(v)), false, `Android ${v}`);
  assert.equal(exactAllowed('Mozilla/5.0 (X11; Linux x86_64)'), false, 'не Android — неточные');
  const f = fakeCapacitor();
  const old = createCapacitorPlatform(f.cap, { userAgent: ua(11) });
  const fresh = createCapacitorPlatform(f.cap, { userAgent: ua(17) });
  assert.equal(old.notifications.exact, true);
  assert.equal(fresh.notifications.exact, false);
  assert.equal(toNativeNotification(TASK, { exact: true }).isExactNotification, true);
});

test('В4: ссылку нечем открыть — openUrl возвращает false', async () => {
  const p = createCapacitorPlatform(fakeCapacitor({ openCompleted: false }).cap);
  assert.equal(await p.openUrl('https://pay.example.ru/'), false);
});

test('М5: отмена «Поделиться» — не ошибка; другая ошибка — ошибка', async () => {
  const cancel = createCapacitorPlatform(fakeCapacitor({ shareError: 'Share canceled' }).cap);
  assert.deepEqual(await cancel.shareFile({ name: 'kruzhka-backup-2026-11-26.json', text: '{}' }), { shared: false });
  const broken = createCapacitorPlatform(fakeCapacitor({ shareError: 'No activity found' }).cap);
  await assert.rejects(broken.shareFile({ name: 'kruzhka-backup-2026-11-26.json', text: '{}' }), /No activity/);
});

test('М4: старые файлы копии удаляются из временной папки; чужие файлы не трогаются', async () => {
  const f = fakeCapacitor({ cacheFiles: ['kruzhka-backup-2026-10-01.json', 'kruzhka-backup-2026-11-01.json', 'other.tmp'] });
  const p = createCapacitorPlatform(f.cap);
  await p.clearSharedFiles();
  assert.deepEqual(f.calls.filter((c) => c[1] === 'deleteFile').map((c) => c[2].path), ['kruzhka-backup-2026-10-01.json', 'kruzhka-backup-2026-11-01.json']);
});

test('М6: из шторки убираются уведомления, которых нет в списке нужных', async () => {
  const f = fakeCapacitor({ delivered: [1, 2, 3] });
  const p = createCapacitorPlatform(f.cap);
  await p.notifications.removeDelivered([2]);
  assert.deepEqual(f.calls.at(-1), ['LocalNotifications', 'removeDeliveredNotificationsById', { ids: [1, 3] }]);
});
