// F2: приложение целиком с Android-адаптером на НАСТОЯЩЕМ мосте Capacitor (real-bridge.mjs):
// native-bridge.js из @capacitor/android и объявления плагинов по их исходникам; вместо
// Android отвечает подставной androidBridge. Preferences хранятся в localStorage под
// ключами «native:…», чтобы пережить перезагрузку.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, startServer } from './helpers.mjs';
import { capacitorInjection, installFakeAndroid } from './real-bridge.mjs';

let server;
let browser;
before(async () => {
  server = await startServer();
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const ANDROID_UA = (v) => `Mozilla/5.0 (Linux; Android ${v}; HONOR) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36`;

async function openNative({ onboarded = true, permission = 'prompt', time = '2026-11-26T07:00:00Z', android = 17, openCompleted = true, shareError = null, widget = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow', userAgent: ANDROID_UA(android) });
  if (onboarded) {
    const { emptyState } = await import('../../web/js/data/schema.js');
    const state = emptyState('2026-01-01T00:00:00.000Z');
    state.settings.onboarded = true;
    await context.addInitScript((json) => {
      if (localStorage.getItem('native:data') === null) localStorage.setItem('native:data', json);
    }, JSON.stringify(state));
  }
  await context.addInitScript(installFakeAndroid, { permission, openCompleted, shareError, widget });
  await context.addInitScript({ content: await capacitorInjection() });
  const page = await context.newPage();
  const log = { errors: [], external: [] };
  page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
  page.on('pageerror', (e) => log.errors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(server.url)) log.external.push(r.url()); });
  await page.clock.setFixedTime(new Date(time));
  await page.goto(server.url);
  await page.locator(onboarded ? '.tabbar' : '.welcome').waitFor();
  return { context, page, log };
}

const calls = (page, method) => page.evaluate((m) => window.__native.calls.filter((c) => !m || c.method === m), method);
const plain = (s) => s.replace(/ /g, ' ').trim();

async function seed(page) {
  await page.evaluate(async () => {
    const { getStore, getBackground } = await import('./js/data/index.js');
    const s = getStore();
    const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
    await s.transact((tx) => tx.create('payments', { title: 'Экскурсия', childId: c.id, category: 'one_time', amount: 150000, dueDate: '2026-12-01', cabinetUrl: 'https://pay.example.ru/kab' }));
    await getBackground().idle();
  });
}

test('выбран Android-адаптер: данные в Preferences, а не в localStorage браузера', async () => {
  const { context, page, log } = await openNative();
  try {
    assert.equal(await page.evaluate(async () => (await import('./js/platform/index.js')).getPlatform().name), 'android');
    await seed(page);
    const keys = await page.evaluate(() => Object.keys(localStorage).sort());
    assert.deepEqual(keys, ['native:data', 'native:reminders'], 'только Preferences, без kruzhka:…');
    await page.reload();
    await page.locator('.tabbar').waitFor();
    assert.equal(plain(await page.locator('.pay-card__title').textContent()), 'Экскурсия', 'данные пережили перезапуск');
    assert.deepEqual(log.errors, []);
    assert.deepEqual(log.external, []);
  } finally {
    await context.close();
  }
});

test('напоминания: разрешение по кнопке; задачи без точных будильников, allowWhileIdle, местное время', async () => {
  const { context, page, log } = await openNative();
  try {
    await seed(page);
    assert.deepEqual(await calls(page, 'requestPermissions'), [], 'при запуске не спрашиваем');
    await page.locator('[data-role=reminder-strip]').getByRole('button', { name: 'Включить' }).click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'schedule'));
    assert.equal((await calls(page, 'requestPermissions')).length, 1);
    const scheduled = (await calls(page, 'schedule')).flatMap((c) => c.arg.notifications);
    assert.ok(scheduled.length > 0);
    for (const n of scheduled) {
      assert.equal(n.isExactNotification, false);
      assert.equal(n.schedule.allowWhileIdle, true);
      assert.equal(n.channelId, 'payments');
      assert.ok(Number.isInteger(n.id) && n.id > 0 && n.id <= 0x7fffffff);
    }
    // Срок 1 декабря, напоминание «завтра» — 30 ноября 19:00 по Москве = 16:00 UTC.
    const tomorrow = scheduled.find((n) => n.extra.at === '2026-11-30T19:00');
    assert.equal(tomorrow.schedule.at, '2026-11-30T16:00:00.000Z');
    assert.equal(plain(tomorrow.body), 'Платёж: Экскурсия · завтра · 1 500 ₽');
    assert.equal((await calls(page, 'createChannel'))[0].arg.name, 'Напоминания об оплате');
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
});

test('нажатие на уведомление открывает окно платежа, даже поверх другого окна', async () => {
  const { context, page } = await openNative();
  try {
    await seed(page);
    const id = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments')[0].id);
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=about]').click();
    await page.evaluate((paymentId) => window.__native.emit('localNotificationActionPerformed', {
      actionId: 'tap', notification: { id: 1, extra: { paymentId, at: '2026-11-30T19:00' } },
    }), id);
    assert.equal(await page.locator('dialog[open]').count(), 1);
    assert.equal(plain(await page.locator('dialog[open] h2').textContent()), 'Экскурсия');
    assert.equal(await page.locator('.tabbar__item[aria-current=page]').textContent(), 'Оплаты');
    // Неизвестный платёж (например, удалён) — ничего не происходит.
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__native.emit('localNotificationActionPerformed', { notification: { extra: { paymentId: 'нет-такого', at: 'x' } } }));
    assert.equal(await page.locator('dialog[open]').count(), 0);
  } finally {
    await context.close();
  }
});

test('системная «Назад»: окно → Главная → App.exitApp', async () => {
  const { context, page } = await openNative();
  try {
    await seed(page);
    const back = () => page.evaluate(() => window.__native.emit('backButton', { canGoBack: false }));
    assert.equal(await page.evaluate(() => window.__native.listenerCount('backButton')), 1);
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.locator('.row', { hasText: 'Экскурсия' }).click();
    await back();
    assert.equal(await page.locator('dialog[open]').count(), 0, 'закрылось окно');
    await back();
    assert.equal(await page.locator('.tabbar__item[aria-current=page]').textContent(), 'Главная');
    assert.deepEqual(await calls(page, 'exitApp'), []);
    await back();
    assert.equal((await calls(page, 'exitApp')).length, 1, 'с Главной — выход из приложения');
  } finally {
    await context.close();
  }
});

test('«Оплатить» → кабинет во внешнем браузере (AppLauncher) → возврат → «Вы оплатили?»', async () => {
  const { context, page, log } = await openNative();
  try {
    await seed(page);
    await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'openUrl'));
    assert.deepEqual((await calls(page, 'openUrl')).map((c) => c.arg), [{ url: 'https://pay.example.ru/kab' }]);
    await page.waitForTimeout(100); // пользователь возвращается позже, чем браузер успевает открыться
    await page.evaluate(() => window.__native.emit('resume'));
    await page.locator('dialog[open]').waitFor();
    assert.equal(plain(await page.locator('dialog[open] h2').textContent()), 'Вы оплатили?');
    assert.deepEqual(log.external, [], 'страница сама никуда не ходит');
  } finally {
    await context.close();
  }
});

test('резервная копия: файл во временной папке и «Поделиться»; содержимое — настоящая копия', async () => {
  const { context, page } = await openNative();
  try {
    await seed(page);
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=backup-save]').click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'share'));
    const [write] = await calls(page, 'writeFile');
    assert.equal(write.arg.path, 'kruzhka-backup-2026-11-26.json');
    assert.equal(write.arg.directory, 'CACHE');
    const parsed = await page.evaluate(async (text) => {
      const { parseBackup } = await import('./js/data/backup.js');
      return parseBackup(text).data.children.map((c) => c.name);
    }, write.arg.data);
    assert.deepEqual(parsed, ['Маша']);
    const [share] = await calls(page, 'share');
    assert.deepEqual(share.arg.files, ['file:///data/user/0/ru.kruzhka.app/cache/kruzhka-backup-2026-11-26.json']);
    assert.equal(plain(await page.locator('[data-role=last-backup]').textContent()), 'Последняя копия: 26 ноября 2026');
  } finally {
    await context.close();
  }
});

test('первый запуск на «телефоне» и «Стереть все данные» — через Preferences', async () => {
  const { context, page } = await openNative({ onboarded: false });
  try {
    await page.getByRole('button', { name: 'Пропустить' }).click();
    assert.ok(await page.evaluate(() => localStorage.getItem('native:data')?.includes('"onboarded":true')));
    await seed(page);
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=wipe]').click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Стереть', exact: true }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Да, стереть всё' }).click();
    await page.locator('.welcome').waitFor();
    assert.ok(await page.evaluate(() => localStorage.getItem('native:data').includes('"onboarded":false')));
    assert.ok((await calls(page, 'remove')).some((c) => c.arg.key === 'data-corrupt'));
  } finally {
    await context.close();
  }
});

test('вопрос 54: включены, но нет разрешения (новый телефон) → «Включить» → задачи; отозвали в настройках → снимаются', async () => {
  const { context, page, log } = await openNative({ permission: 'prompt' });
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { getStore, getBackground } = await import('./js/data/index.js');
      await getStore().transact((tx) => tx.updateSettings({ remindersEnabled: true })); // как после восстановления копии
      await getBackground().idle();
    });
    const strip = page.locator('[data-role=reminder-strip]');
    assert.equal(plain(await strip.locator('.strip__text').textContent()), 'Напоминания не включены', 'Главная ничего не обещает');
    assert.deepEqual(await calls(page, 'schedule'), [], 'без разрешения задачи не ставятся');
    assert.deepEqual(await calls(page, 'requestPermissions'), [], 'и разрешение само не спрашивается');
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    assert.equal(plain(await page.locator('[data-role=reminder-settings] .row__meta').textContent()),
      'Включены, но нет разрешения на уведомления — напоминания не придут');

    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    await strip.getByRole('button', { name: 'Включить' }).click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'schedule'));
    assert.equal((await calls(page, 'requestPermissions')).length, 1);
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent === 'Напоминания включены');
    assert.match(plain(await strip.locator('.strip__text').textContent()), /^Напомним/);

    // Разрешение отозвали в настройках телефона и вернулись в приложение.
    await page.evaluate(() => { window.__native.setPermission('denied'); window.__native.emit('resume'); });
    await page.waitForFunction(() => window.__native.pending.size === 0);
    await page.waitForFunction(() => document.querySelector('[data-role=reminder-strip] .strip__text')?.textContent === 'Напоминания не включены');
    assert.deepEqual(log.errors, [], 'без сообщений об ошибке');
  } finally {
    await context.close();
  }
});

test('К1: на стенде, как на телефоне, registerPlugin нет — приложение всё равно запускается', async () => {
  const { context, page, log } = await openNative({ onboarded: false });
  try {
    assert.equal(await page.evaluate(() => typeof window.Capacitor.registerPlugin), 'undefined');
    assert.equal(await page.evaluate(() => Object.keys(window.Capacitor.Plugins).sort().join(',')), 'App,AppLauncher,CapacitorCookies,CapacitorHttp,Filesystem,KruzhkaWidget,LocalNotifications,Preferences,Share,SystemBars,WebView');
    assert.equal(plain(await page.locator('.welcome__title').textContent()), 'Кружка');
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
});

for (const [android, exact] of [[11, true], [17, false]]) {
  test(`В2: Android ${android} — точные будильники: ${exact ? 'да' : 'нет'}; экран «Будильники» не запрашивается`, async () => {
    const { context, page } = await openNative({ android, permission: 'granted' });
    try {
      await seed(page);
      await page.evaluate(async () => {
        const { getStore, getBackground } = await import('./js/data/index.js');
        await getStore().transact((tx) => tx.updateSettings({ remindersEnabled: true }));
        await getBackground().idle();
      });
      const scheduled = (await calls(page, 'schedule')).flatMap((c) => c.arg.notifications);
      assert.ok(scheduled.length > 0);
      assert.ok(scheduled.every((n) => n.isExactNotification === exact));
      assert.deepEqual((await calls(page)).filter((c) => /ExactNotificationSetting/.test(c.method)), []);
    } finally {
      await context.close();
    }
  });
}

test('В3: напоминание за сегодня, наступившее при закрытом приложении, — блок на Главной', async () => {
  const { context, page } = await openNative({ permission: 'granted', time: '2026-11-30T07:00:00Z' });
  try {
    await seed(page); // срок 1 декабря: «завтра» — 30 ноября 19:00
    await page.evaluate(async () => {
      const { getStore, getBackground } = await import('./js/data/index.js');
      await getStore().transact((tx) => tx.updateSettings({ remindersEnabled: true }));
      await getBackground().idle();
    });
    await page.clock.setFixedTime(new Date('2026-11-30T17:00:00Z')); // 20:00 — открыли после 19:00
    await page.reload();
    await page.locator('[data-role=missed]').waitFor();
    assert.equal(plain(await page.locator('[data-role=missed] .row__title').textContent()), 'Платёж: Экскурсия · завтра · 1 500 ₽');
    await page.locator('[data-role=missed] .row').click();
    assert.equal(plain(await page.locator('dialog[open] h2').textContent()), 'Экскурсия');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Понятно' }).click();
    assert.equal(await page.locator('[data-role=missed]').count(), 0);
  } finally {
    await context.close();
  }
});

test('В4: ссылку нечем открыть — понятное сообщение, «Вы оплатили?» не появляется', async () => {
  const { context, page } = await openNative({ openCompleted: false });
  try {
    await seed(page);
    await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Не удалось открыть ссылку'));
    await page.evaluate(() => window.__native.emit('resume'));
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0);
  } finally {
    await context.close();
  }
});

test('М5: окно «Поделиться» закрыли — не ошибка, дата копии не меняется', async () => {
  const { context, page, log } = await openNative({ shareError: 'Share canceled' });
  try {
    await seed(page);
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=backup-save]').click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'share'));
    await page.waitForTimeout(200);
    assert.equal(plain(await page.locator('[data-role=last-backup]').textContent()), 'Копий ещё не было');
    assert.equal(await page.locator('.toast:visible').count(), 0);
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
});

test('В5: сверху — отступ под строку состояния; В6: в выборе файла копии разрешён любой тип', async () => {
  const { context, page } = await openNative();
  try {
    const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText).join('\n'));
    assert.match(css, /\.app__main \{[^}]*padding-top: calc\(16px \+ env\(safe-area-inset-top\)\)/);
    assert.match(css, /\.welcome \{[^}]*padding-top: calc\(48px \+ env\(safe-area-inset-top\)\)/);
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    assert.equal(await page.locator('[data-role=restore-input]').getAttribute('accept'), null);
  } finally {
    await context.close();
  }
});

test('решение 108: виджет получает занятия через свой плагин KruzhkaWidget — при изменениях, без повторов', async () => {
  const { context, page, log } = await openNative({ time: '2026-12-09T07:00:00Z' });
  try {
    await page.evaluate(async () => {
      const { getStore, getBackground } = await import('./js/data/index.js');
      const { createClub } = await import('./js/domain/actions.js');
      const s = getStore();
      const c = await s.transact((tx) => tx.create('children', { name: '<b>Маша</b>', kind: 'school', color: 'blue' }));
      await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-02', room: '12', schedule: [{ weekday: 3, time: '17:00' }] }, '2026-12-09'));
      await getBackground().idle();
    });
    const sent = await calls(page, 'update');
    assert.ok(sent.length >= 1);
    assert.ok(sent.every((c) => c.plugin === 'KruzhkaWidget'));
    const data = JSON.parse(sent.at(-1).arg.data);
    assert.equal(data.from, '2026-12-09');
    assert.deepEqual(data.children.map((c) => c.name), ['<b>Маша</b>']);
    assert.deepEqual(data.days['2026-12-09'].map((l) => `${l.time} ${l.title} ${l.room}`), ['17:00 Шахматы 12']);
    const before = sent.length;
    await page.evaluate(async () => {
      window.__native.emit('resume');
      const { getBackground } = await import('./js/data/index.js');
      await new Promise((r) => setTimeout(r, 50));
      await getBackground().idle();
    });
    assert.equal((await calls(page, 'update')).length, before, 'те же данные повторно не передаются');
    assert.deepEqual(log.errors, []);
    assert.deepEqual(log.external, []);
  } finally {
    await context.close();
  }
});

test('решение 110: «Ещё» → «Виджет» — состояние и кнопка «Добавить»: запрос системе или подсказка, если оболочка не умеет', async () => {
  for (const [widget, check] of [
    [{}, async (page) => {
      assert.equal(plain(await page.locator('[data-role=widget-status][data-kind=today]').textContent()), 'На экране виджета нет');
      await page.locator('[data-role=widget-add][data-kind=today]').click();
      await page.locator('.toast', { hasText: 'Подтвердите добавление на экране телефона' }).waitFor();
      assert.equal((await calls(page, 'pin')).length, 1);
    }],
    [{ pinSupported: false, registered: false }, async (page) => {
      assert.equal(plain(await page.locator('[data-role=widget-status][data-kind=today]').textContent()), 'Android не видит виджет приложения');
      await page.locator('[data-role=widget-add][data-kind=today]').click();
      const sheet = page.getByRole('dialog', { name: 'Добавить виджет' });
      assert.match(plain(await sheet.locator('[data-role=widget-manual]').textContent()), /«Виджеты» → «Кружка»/);
      assert.equal(plain(await sheet.locator('[data-role=widget-diag]').textContent()), 'Для разработчика. Android не видит виджет приложения. Запрос на добавление не поддерживается.');
    }],
    [{ placed: 2 }, async (page) => {
      assert.equal(plain(await page.locator('[data-role=widget-status][data-kind=today]').textContent()), 'На экране: 2');
    }],
  ]) {
    const { context, page, log } = await openNative({ widget });
    try {
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await page.locator('[data-role=widget-status][data-kind=today]').filter({ hasNotText: 'Проверяю' }).waitFor();
      await check(page);
      assert.deepEqual(log.errors, []);
    } finally {
      await context.close();
    }
  }
});

test('решение 112: нажатие на виджет при свёрнутом приложении — Главная, открытые окна закрываются', async () => {
  const { context, page, log } = await openNative();
  try {
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=help-open]').click();
    await page.getByRole('dialog', { name: 'Помощь' }).waitFor();
    assert.equal(await page.evaluate(() => window.__native.listenerCount('open')), 1, 'приложение подписано на событие виджета');
    await page.evaluate(() => window.__native.emit('open', { tab: 'home' }));
    await page.locator('[data-screen=home]').waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await page.locator('.tabbar [aria-current=page]').textContent(), 'Главная');
    await page.evaluate(() => window.__native.emit('open', { tab: 'payments' }));
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.tabbar [aria-current=page]').textContent(), 'Главная', 'чужие значения не принимаются');
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
});

test('решение 119: «Поделиться» занятием на «телефоне» — PNG во временной папке, текст с полями кружка', async () => {
  const { context, page, log } = await openNative({ time: '2026-12-16T07:00:00Z' });
  try {
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { createClub } = await import('./js/domain/actions.js');
      const s = getStore();
      const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Бассейн', payType: 'month', price: 350000, payDay: 17, startDate: '2026-11-02', place: 'ФОК «Волна»', room: '3', teacher: 'Иванова А. П.', comment: 'Шапочка, очки', schedule: [{ weekday: 3, time: '18:00' }] }, '2026-12-16'));
    });
    await page.reload();
    await page.locator('.tabbar').waitFor();
    await page.getByRole('button', { name: 'Поделиться: Бассейн' }).click();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'share'));
    const write = (await calls(page, 'writeFile')).at(-1).arg;
    assert.equal(write.path, 'kruzhka-share-lesson-2026-12-16.png');
    assert.equal(write.directory, 'CACHE');
    assert.ok(write.data.startsWith('iVBORw0KGgo'), 'PNG');
    const share = (await calls(page, 'share')).at(-1).arg;
    assert.deepEqual(share.files, ['file:///data/user/0/ru.kruzhka.app/cache/kruzhka-share-lesson-2026-12-16.png']);
    assert.equal(share.text, 'Бассейн — ср, 16 декабря, 18:00\nМаша\nГде: ФОК «Волна», каб. 3\nПреподаватель: Иванова А. П.\nКомментарий: Шапочка, очки\n\nСобрано в Кружке: https://www.rustore.ru/catalog/app/ru.kruzhka.app');
    assert.deepEqual(log.errors, []);
    assert.deepEqual(log.external, []);
  } finally {
    await context.close();
  }
});

test('решение 113: картинки «Поделиться» на «телефоне» — PNG во временной папке, текст со ссылкой на RuStore', async () => {
  const { context, page, log } = await openNative({ time: '2026-12-16T07:00:00Z' });
  try {
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { createClub } = await import('./js/domain/actions.js');
      const s = getStore();
      const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Бассейн', payType: 'month', price: 350000, payDay: 17, startDate: '2026-11-02', schedule: [{ weekday: 3, time: '18:00' }] }, '2026-12-16'));
      await s.transact((tx) => tx.create('payments', { title: 'Экскурсия', childId: c.id, category: 'one_time', amount: 80000, dueDate: '2026-12-17', cabinetUrl: 'https://pay.example.ru/kab' }));
    });
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    await page.getByRole('button', { name: 'Отправить расписание недели' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Отправить', exact: true }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    const write = (await calls(page, 'writeFile')).at(-1).arg;
    assert.equal(write.path, 'kruzhka-share-week-2026-12-14.png');
    assert.equal(write.directory, 'CACHE');
    assert.equal(write.encoding, undefined, 'двоичный файл: base64 без кодировки текста');
    assert.ok(write.data.startsWith('iVBORw0KGgo'), 'PNG');
    let share = (await calls(page, 'share')).at(-1).arg;
    assert.deepEqual(share.files, ['file:///data/user/0/ru.kruzhka.app/cache/kruzhka-share-week-2026-12-14.png']);
    assert.equal(share.text, 'Расписание на неделю, 14–20 декабря\n\nСобрано в Кружке: https://www.rustore.ru/catalog/app/ru.kruzhka.app');

    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.locator('.row', { hasText: 'Экскурсия' }).first().click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Переслать' }).click();
    await page.waitForFunction(() => window.__native.calls.filter((c) => c.method === 'share').length === 2);
    share = (await calls(page, 'share')).at(-1).arg;
    assert.equal(plain(share.text).replace(/ /g, ' '), 'Завтра оплата: Экскурсия — 800 ₽, до 17 декабря (чт)\nКабинет оплаты: https://pay.example.ru/kab\n\nСобрано в Кружке: https://www.rustore.ru/catalog/app/ru.kruzhka.app');
    assert.deepEqual(log.errors, []);
    assert.deepEqual(log.external, []);
  } finally {
    await context.close();
  }
});

test('решение 121: значки строки состояния — под тему: «Как в системе», затем «Тёмная» и «Светлая»', async () => {
  const { context, page, log } = await openNative({ time: '2026-12-09T07:00:00Z' });
  try {
    const styles = async () => (await calls(page, 'setStyle')).filter((c) => c.plugin === 'SystemBars').map((c) => c.arg.style);
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'setStyle'));
    assert.deepEqual(await styles(), ['LIGHT'], 'телефон в светлой теме');
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=theme]').getByText('Тёмная', { exact: true }).click();
    await page.waitForFunction(() => window.__native.calls.filter((c) => c.method === 'setStyle').length === 2);
    await page.locator('[data-role=theme]').getByText('Светлая', { exact: true }).click();
    await page.waitForFunction(() => window.__native.calls.filter((c) => c.method === 'setStyle').length === 3);
    await page.locator('[data-role=theme]').getByText('Как в системе', { exact: true }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => window.__native.calls.filter((c) => c.method === 'setStyle').length === 4);
    assert.deepEqual(await styles(), ['LIGHT', 'DARK', 'LIGHT', 'DARK'], 'без лишних вызовов; смена темы телефона — следом');
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
});

test('решение 122: «Ещё» → «Виджеты» — три размера, у каждого своё состояние и свой запрос; старая оболочка — только «Сегодня»', async () => {
  const { context, page, log } = await openNative({ widget: { byKind: { week: 1 } } });
  try {
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    const status = (k) => page.locator(`[data-role=widget-status][data-kind=${k}]`);
    await status('week').filter({ hasNotText: 'Проверяю' }).waitFor();
    assert.deepEqual(await page.locator('[data-role=widget-add] .row__title').allTextContents(),
      ['Добавить «Занятия на сегодня» (3×2)', 'Добавить «Ближайшее занятие» (2×1)', 'Добавить «Занятия на неделю» (4×3)']);
    assert.equal(plain(await status('next').textContent()), 'На экране виджета нет');
    assert.equal(plain(await status('week').textContent()), 'На экране: 1');
    await page.locator('[data-role=widget-add][data-kind=next]').click();
    await page.locator('.toast', { hasText: 'Подтвердите добавление на экране телефона' }).waitFor();
    assert.deepEqual((await calls(page, 'pin')).map((c) => c.arg), [{ kind: 'next' }]);
    assert.deepEqual(log.errors, []);
  } finally {
    await context.close();
  }
  const old = await openNative({ widget: { legacy: true, pinSupported: false } });
  try {
    await old.page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await old.page.locator('[data-role=widget-status][data-kind=today]').filter({ hasNotText: 'Проверяю' }).waitFor();
    assert.equal(await old.page.locator('[data-role=widget-add]:visible').count(), 1, 'оболочка 1.0 знает только «Сегодня»');
    await old.page.locator('[data-role=widget-add][data-kind=today]').click();
    assert.match(plain(await old.page.locator('[data-role=widget-manual]').textContent()), /«Кружка» → «Занятия на сегодня»/);
  } finally {
    await old.context.close();
  }
});

