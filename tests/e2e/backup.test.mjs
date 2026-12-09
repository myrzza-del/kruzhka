// Шаг 6: резервная копия, стирание, демо-данные, «О приложении» — в настоящем Chromium.
// Копия сохраняется настоящим скачиванием файла и этим же файлом восстанавливается.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { clearToast, expectToast, hasHorizontalScroll, launchBrowser, openApp, smallTapTargets, startServer, WIDTHS } from './helpers.mjs';

const THU_10_00 = '2026-11-26T07:00:00Z';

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

async function withApp(opts, fn) {
  const app = await openApp(browser, server.url, { time: THU_10_00, ...opts });
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

async function assertClean({ page, log, cspViolations }, { allowConsoleErrors = false } = {}) {
  assert.deepEqual(log.external, [], 'внешние запросы');
  if (!allowConsoleErrors) assert.deepEqual(log.consoleErrors, [], 'ошибки в консоли');
  assert.deepEqual(log.pageErrors, [], 'ошибки страницы');
  assert.deepEqual(await cspViolations(), [], 'нарушения CSP');
  assert.equal(await page.evaluate(() => window.__xss ?? 0), 0, 'вредный код не выполнился');
}

const plain = (s) => s.replace(/ /g, ' ').trim();
const text = async (loc) => plain(await loc.textContent());

async function openMore(page) {
  await page.getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.locator('[data-screen=more]').waitFor();
}

/** Демо-данные + включённые напоминания. */
async function seedDemo(page) {
  await openMore(page);
  await page.locator('[data-role=demo]').click();
  await page.evaluate(async () => {
    const { getStore, getBackground } = await import('./js/data/index.js');
    await getStore().transact((tx) => tx.updateSettings({ remindersEnabled: true }));
    await getBackground().idle();
  });
}

const pending = (page) => page.evaluate(async () => {
  const { getBackground } = await import('./js/data/index.js');
  const { getPlatform } = await import('./js/platform/index.js');
  await getBackground().idle();
  return (await getPlatform().notifications.getPending()).length;
});
const rawData = (page) => page.evaluate(() => localStorage.getItem('kruzhka:data'));
const names = (page) => page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('children').map((c) => c.name));

async function saveBackup(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-role=backup-save]').click()]);
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') };
}

async function restore(page, name, content) {
  await clearToast(page);
  await page.locator('[data-role=restore-input]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
}

describe('резервная копия', () => {
  test('сохранить файлом → стереть всё → восстановить из этого файла; напоминания перепланированы', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedDemo(page);
      assert.equal(await text(page.locator('[data-role=last-backup]')), 'Копий ещё не было');
      const tasksBefore = await pending(page);
      assert.ok(tasksBefore > 0);

      const file = await saveBackup(page);
      assert.equal(file.name, 'kruzhka-backup-2026-11-26.json');
      const parsed = JSON.parse(file.text);
      assert.equal(parsed.app, 'kruzhka');
      assert.equal(parsed.data.children.length, 2);
      assert.equal(await text(page.locator('.toast')), 'Резервная копия сохранена');
      assert.equal(await text(page.locator('[data-role=last-backup]')), 'Последняя копия: 26 ноября 2026');

      // «Стереть все данные»: двойное подтверждение; отказ на любом шаге ничего не стирает.
      await page.locator('[data-role=wipe]').click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Отмена' }).click();
      await page.locator('[data-role=wipe]').click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Стереть', exact: true }).click();
      assert.equal(await text(page.locator('dialog[open] h2')), 'Точно стереть?');
      await page.locator('dialog[open]').getByRole('button', { name: 'Отмена' }).click();
      assert.deepEqual(await names(page), ['Маша', 'Петя']);

      await page.locator('[data-role=wipe]').click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Стереть', exact: true }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Да, стереть всё' }).click();
      await page.locator('.welcome').waitFor();
      assert.equal(await pending(page), 0, 'К8: стирание отменяет все напоминания');
      assert.deepEqual(await names(page), []);
      assert.equal(await page.locator('dialog[open]').count(), 0);

      // Первый запуск заново, затем восстановление.
      await page.getByRole('button', { name: 'Пропустить' }).click();
      await openMore(page);
      await restore(page, file.name, file.text);
      const confirm = page.locator('dialog[open]');
      assert.equal(await text(confirm.locator('h2')), 'Восстановить из копии?');
      assert.equal(await text(confirm.locator('.sheet__text')), 'Копия от 26 ноября 2026. Все текущие данные будут заменены данными из копии.');
      await confirm.getByRole('button', { name: 'Восстановить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Данные восстановлены');
      assert.deepEqual(await names(page), ['Маша', 'Петя']);
      assert.equal(await pending(page), tasksBefore, 'напоминания перепланированы после восстановления');
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await page.locator('.pay-card').count(), 1);
      await assertClean(app);
    });
  });

  test('К10: повреждённый или чужой файл не меняет данные', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedDemo(page);
      const good = (await saveBackup(page)).text;
      const before = await rawData(page);
      const bad = [
        ['обрезан.json', good.slice(0, 200), 'Файл повреждён или это не резервная копия Кружки. Данные не изменены.'],
        ['чужой.json', '{"version":3,"items":[]}', 'Это не резервная копия Кружки. Данные не изменены.'],
        ['новый.json', good.replace(/"schemaVersion": \d+/, '"schemaVersion": 99'), 'Копия создана более новой версией приложения. Обновите приложение. Данные не изменены.'],
        ['поле.json', good.replace('"name": "Маша"', '"name": 42'), 'Файл копии повреждён: данные не прошли проверку. Данные не изменены.'],
        ['картинка.json', '\u0089PNG\r\n\u001a\n', 'Файл повреждён или это не резервная копия Кружки. Данные не изменены.'],
      ];
      for (const [name, content, message] of bad) {
        await restore(page, name, content);
        await expectToast(page, message);
        assert.equal(await page.locator('dialog[open]').count(), 0, `${name}: подтверждение не спрашивается`);
        assert.equal(await rawData(page), before, `${name}: данные не изменились`);
      }
      await assertClean(app, { allowConsoleErrors: true }); // ошибки копии пишутся в журнал
      assert.ok(app.log.consoleErrors.every((t) => t.includes('копия не прошла проверку')));
    });
  });

  test('К9: вредные строки в файле копии не выполняются; ссылка javascript: отклоняется', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedDemo(page);
      const copy = JSON.parse((await saveBackup(page)).text);
      const before = await rawData(page);

      // 1) ссылка javascript: — файл отклонён целиком
      const withJs = structuredClone(copy);
      withJs.data.institutions[0].cabinetUrl = 'javascript:window.__xss=1';
      await restore(page, 'js.json', JSON.stringify(withJs));
      await expectToast(page, 'Файл копии повреждён: данные не прошли проверку. Данные не изменены.');
      assert.equal(await rawData(page), before);

      // 2) вредный текст в названиях — допустимые строки, выводятся как текст
      const XSS = '<img src=x onerror="window.__xss=1">';
      const withHtml = structuredClone(copy);
      withHtml.data.children[0].name = XSS;
      for (const p of withHtml.data.payments) p.title = '<script>window.__xss=1</script>'.slice(0, 60);
      for (const c of withHtml.data.clubs) c.title = '<svg onload="window.__xss=1">';
      withHtml.data.institutions[0].name = '"><iframe src=javascript:window.__xss=1>';
      await restore(page, 'html.json', JSON.stringify(withHtml));
      await page.locator('dialog[open]').getByRole('button', { name: 'Восстановить' }).click(); // click ждёт появления окна
      for (const tab of ['Главная', 'Оплаты', 'Занятия', 'Ещё']) {
        await page.getByRole('button', { name: tab, exact: true }).click();
        assert.equal(await page.locator('#main img, #main script, #main svg, #main iframe').count(), 0, tab);
      }
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      assert.equal(await text(page.locator('[data-role=children] .row__title').first()), XSS);
      await assertClean(app, { allowConsoleErrors: true }); // отклонённая копия пишется в журнал
      assert.ok(app.log.consoleErrors.every((t) => t.includes('копия не прошла проверку')));
    });
  });

  test('подсказка через 30 дней без копии', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedDemo(page);
      assert.equal(await page.locator('[data-role=backup-hint]').count(), 0);
      await page.clock.setFixedTime(new Date('2026-12-27T07:00:00Z'));
      await page.reload();
      await page.locator('.tabbar').waitFor();
      await openMore(page);
      assert.equal(await text(page.locator('[data-role=backup-hint]')), 'Резервной копии не было больше 30 дней. Сохраните копию, чтобы не потерять данные при смене телефона.');
      await saveBackup(page);
      assert.equal(await page.locator('[data-role=backup-hint]').count(), 0, 'после копии подсказка исчезает');
    });
  });
});

describe('данные и «О приложении»', () => {
  test('демо-данные только на пустом приложении', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      await page.locator('[data-role=demo]').click();
      assert.equal(await text(page.locator('.toast')), 'Демо-данные загружены');
      assert.equal(await page.locator('[data-role=demo]').count(), 0, 'кнопка исчезла');
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await text(page.locator('.pay-card__title')), 'Питание');
      assert.equal(await page.locator('.row--lesson').count(), 1, 'в четверг — шахматы');
      await assertClean(app);
    });
  });

  test('«О приложении»: версия, политика с датой и контактом ответственного лица', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      await page.locator('[data-role=about]').click();
      const sheet = page.locator('dialog[open]');
      assert.equal(await text(sheet.locator('[data-role=version]')), 'Кружка Free, версия 1.0.0');
      const policy = await text(sheet);
      assert.match(policy, /Редакция от 29 ноября 2026 г\./);
      assert.match(policy, /хранятся только на этом телефоне/);
      assert.match(policy, /не собирает аналитику, не показывает рекламу/);
      assert.match(policy, /Ответственное лицо: Гудилина Ирина Викторовна, myrzza@gmail\.com/);
      assert.equal(await sheet.locator('a').count(), 0, 'ссылок нет');
      await assertClean(app);
    });
  });
});

for (const width of WIDTHS) {
  test(`ширина ${width} px: «Ещё» целиком, «О приложении», подтверждения — элементы ≥ 44 px, без горизонтальной прокрутки`, async () => {
    await withApp({ width, height: 800 }, async (app) => {
      const { page } = app;
      await seedDemo(page);
      await page.clock.setFixedTime(new Date('2026-12-27T07:00:00Z'));
      await page.reload();
      await page.locator('.tabbar').waitFor();
      await openMore(page);
      const check = async (where) => {
        assert.deepEqual(await smallTapTargets(page), [], where);
        assert.equal(await hasHorizontalScroll(page), false, where);
      };
      await check('экран с подсказкой');
      await page.locator('[data-role=about]').click();
      await check('о приложении');
      await page.keyboard.press('Escape');
      await page.locator('[data-role=wipe]').click();
      await check('подтверждение стирания');
      await assertClean(app);
    });
  });
}
