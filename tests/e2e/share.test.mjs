// Решение 113: «Отправить расписание недели» и «Переслать» платёж — в настоящем Chromium.
// В браузере картинка скачивается файлом; на телефоне — «Поделиться» (native.test.mjs).

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hasHorizontalScroll, launchBrowser, openApp, smallTapTargets, startServer, WIDTHS } from './helpers.mjs';

// Среда 16 декабря 2026, 10:00 по Москве.
const WED = '2026-12-16T07:00:00Z';
const XSS = '<img src=x onerror="window.__xss=1">';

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
  const app = await openApp(browser, server.url, { time: WED, ...opts });
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

async function seed(page, { kids = 2 } = {}) {
  await page.evaluate(async ({ kids, xss }) => {
    const { getStore } = await import('./js/data/index.js');
    const { createClub } = await import('./js/domain/actions.js');
    const s = getStore();
    const m = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school', color: 'blue' }));
    await s.transact((tx) => createClub(tx, { childId: m.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-02', room: '12', schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }] }, '2026-12-16'));
    if (kids > 1) {
      const p = await s.transact((tx) => tx.create('children', { name: xss, kind: 'school', color: 'green' }));
      await s.transact((tx) => createClub(tx, { childId: p.id, title: 'Бассейн', payType: 'month', price: 350000, payDay: 17, startDate: '2026-11-02', schedule: [{ weekday: 3, time: '18:00' }, { weekday: 6, time: '10:30' }] }, '2026-12-16'));
      await s.transact((tx) => tx.create('payments', { title: 'Экскурсия', childId: p.id, category: 'one_time', amount: 80000, dueDate: '2026-12-17', paidDate: '2026-12-10' }));
    }
  }, { kids, xss: XSS });
  await page.reload();
  await page.locator('.tabbar').waitFor();
}

/** Ширина и высота PNG из заголовка файла. */
async function pngSize(download) {
  const buf = await readFile(await download.path());
  assert.equal(buf.subarray(1, 4).toString(), 'PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function assertClean(app) {
  assert.equal(await app.page.evaluate(() => window.__xss), undefined);
  assert.deepEqual(app.log.pageErrors, []);
  assert.deepEqual(app.log.consoleErrors, []);
  assert.deepEqual(app.log.external, []);
}

test('«Отправить расписание недели»: выбор детей меняет картинку, без детей — подсказка, «Отправить» — PNG 1080 px', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    assert.equal(await page.locator('[data-key=share-week]').count(), 0, 'без кружков кнопки нет');
    await seed(page);
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    await page.getByRole('button', { name: 'Отправить расписание недели' }).click();
    const sheet = page.getByRole('dialog', { name: 'Расписание на неделю' });
    const preview = sheet.locator('[data-role=share-preview]');
    assert.match(await preview.getAttribute('aria-label'), /14–20 декабря: Вт, 15 декабря, Ср, 16 декабря, Чт, 17 декабря, Сб, 19 декабря/);
    const h = () => preview.evaluate((c) => c.height);
    const both = await h();
    await sheet.getByLabel(XSS).uncheck();
    assert.match(await preview.getAttribute('aria-label'), /: Вт, 15 декабря, Чт, 17 декабря$/);
    assert.ok(await h() < both, 'без второго ребёнка картинка короче');
    await sheet.getByLabel('Маша').uncheck();
    assert.equal(await sheet.locator('[data-role=share-error]').isVisible(), true);
    let downloaded = false;
    page.once('download', () => { downloaded = true; });
    await sheet.getByRole('button', { name: 'Отправить', exact: true }).click();
    await page.waitForTimeout(200);
    assert.equal(downloaded, false, 'без детей ничего не отправляется');
    await sheet.getByLabel('Маша').check();
    const [dl] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Отправить', exact: true }).click()]);
    assert.equal(dl.suggestedFilename(), 'kruzhka-share-week-2026-12-14.png');
    assert.equal((await pngSize(dl)).width, 1080);
    await sheet.waitFor({ state: 'detached' });
    // В «Месяце» — неделя выбранного дня.
    await page.getByRole('button', { name: 'Месяц', exact: true }).click();
    await page.locator('.month__day[data-date="2026-12-23"]').click();
    await page.getByRole('button', { name: 'Отправить расписание недели' }).click();
    assert.match(await page.locator('dialog[open] [data-role=share-preview]').getAttribute('aria-label'), /21–27 декабря/);
    await assertClean(app);
  });
});

test('один ребёнок — без выбора детей', async () => {
  await withApp({}, async (app) => {
    await seed(app.page, { kids: 1 });
    await app.page.getByRole('button', { name: 'Занятия', exact: true }).click();
    await app.page.getByRole('button', { name: 'Отправить расписание недели' }).click();
    assert.equal(await app.page.locator('dialog[open] input[type=checkbox]').count(), 0);
    assert.match(await app.page.locator('dialog[open] [data-role=share-preview]').getAttribute('aria-label'), /Вт, 15 декабря, Чт, 17 декабря/);
    await assertClean(app);
  });
});

test('решение 119: «Поделиться» занятием — PNG 1080 px шириной на Главной и в «Занятиях»; у отменённого кнопки нет', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await seed(page);
    // Главная: сегодня (среда) — Бассейн 18:00
    const share = page.getByRole('button', { name: 'Поделиться: Бассейн' });
    const [dl] = await Promise.all([page.waitForEvent('download'), share.click()]);
    assert.equal(dl.suggestedFilename(), 'kruzhka-share-lesson-2026-12-16.png');
    const size = await pngSize(dl);
    assert.equal(size.width, 1080);
    assert.ok(size.height >= 1080);
    assert.equal(await page.locator('.toast').last().textContent(), 'Картинка сохранена');
    // «Отменено» — кнопки нет
    await page.getByRole('button', { name: 'Отменено: Бассейн' }).click();
    await page.getByRole('button', { name: 'Поделиться: Бассейн' }).waitFor({ state: 'detached' });
    // «Занятия», будущий день: Шахматы в четверг
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    await page.locator('[data-date="2026-12-17"]').first().click();
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Поделиться: Шахматы' }).click()]);
    assert.equal(dl2.suggestedFilename(), 'kruzhka-share-lesson-2026-12-17.png');
    await assertClean(app);
  });
});

test('«Переслать» неоплаченный платёж — карточка PNG 1080×1080; у оплаченного кнопки нет', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await seed(page);
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.locator('.row', { hasText: 'Бассейн' }).first().click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('dialog[open]').getByRole('button', { name: 'Переслать' }).click()]);
    assert.equal(dl.suggestedFilename(), 'kruzhka-share-payment-2026-12-17.png');
    assert.deepEqual(await pngSize(dl), { width: 1080, height: 1080 });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Оплачено', exact: true }).click();
    await page.locator('.row', { hasText: 'Экскурсия' }).first().click();
    assert.equal(await page.locator('dialog[open]').getByRole('button', { name: 'Переслать' }).count(), 0);
    await assertClean(app);
  });
});

for (const width of WIDTHS) {
  test(`ширина ${width} px: окно «Расписание на неделю» — элементы ≥ 44 px, без прокрутки вбок`, async () => {
    await withApp({ width, height: 800 }, async (app) => {
      await seed(app.page);
      await app.page.getByRole('button', { name: 'Занятия', exact: true }).click();
      assert.deepEqual(await smallTapTargets(app.page), []);
      await app.page.getByRole('button', { name: 'Отправить расписание недели' }).click();
      assert.deepEqual(await smallTapTargets(app.page), []);
      assert.equal(await hasHorizontalScroll(app.page), false);
      await assertClean(app);
    });
  });
}

test('решение 124: «Поделиться» событием — PNG 1080 px; событие есть на картинке недели (высота растёт)', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await seed(page);
    const weekHeight = async () => {
      await page.getByRole('button', { name: 'Занятия', exact: true }).click();
      await page.getByRole('button', { name: 'Отправить расписание недели' }).click();
      const hgt = await page.locator('[data-role=share-preview]').evaluate((c) => c.height);
      await page.keyboard.press('Escape');
      return hgt;
    };
    const before = await weekHeight();
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { createEvent } = await import('./js/domain/events.js');
      const s = getStore();
      const child = s.all('children')[0];
      await s.transact((tx) => createEvent(tx, { childId: child.id, title: 'Врач', date: '2026-12-16', time: '10:30', place: 'Поликлиника' }));
    });
    assert.ok(await weekHeight() > before, 'строка события на картинке недели');
    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Поделиться: Врач' }).click()]);
    assert.equal(dl.suggestedFilename(), 'kruzhka-share-event-2026-12-16.png');
    assert.equal((await pngSize(dl)).width, 1080);
    await assertClean(app);
  });
});
