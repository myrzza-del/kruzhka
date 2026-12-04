// Шаг 8: проверки по находкам независимой проверки (Н1–Н9). Chromium, Москва.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearToast, expectToast, launchBrowser, openApp, seedOnboarded, startServer } from './helpers.mjs';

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

const plain = (s) => s.replace(/ /g, ' ').trim();
const text = async (loc) => plain(await loc.textContent());

async function seed(page, { link = 'https://pay.example.ru/kab' } = {}) {
  await page.evaluate(async (link) => {
    const { getStore } = await import('./js/data/index.js');
    const s = getStore();
    const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
    await s.transact((tx) => tx.create('payments', { title: 'Экскурсия', childId: c.id, category: 'one_time', amount: 150000, dueDate: '2026-12-10', cabinetUrl: link }));
    await s.transact((tx) => tx.create('payments', { title: 'Форма', childId: c.id, category: 'other', amount: 99900, dueDate: '2026-11-10', paidDate: '2026-11-12', cabinetUrl: link }));
    window.__opened = [];
    window.open = (url) => { window.__opened.push(url); return null; };
  }, link);
}

async function returnToApp(page) {
  await page.evaluate(() => {
    const set = (v) => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    set('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    set('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

const paidDate = (page, title) => page.evaluate(async (title) => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.title === title).paidDate, title);

test('Н2: после «Вы оплатили?» → «Да» устаревшее окно платежа закрывается', async () => {
  await withApp({}, async ({ page }) => {
    await seed(page);
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.locator('.row', { hasText: 'Экскурсия' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Открыть кабинет' }).click();
    await returnToApp(page);
    await page.locator('dialog[open]').last().getByRole('button', { name: 'Да, отметить оплаченным' }).click();
    assert.equal(await text(page.locator('.toast')), 'Платёж отмечен оплаченным');
    assert.equal(await page.locator('dialog[open]').count(), 0, 'окон со старым состоянием не осталось');
    assert.equal(await paidDate(page, 'Экскурсия'), '2026-11-26');
  });
});

test('Н8: у оплаченного платежа со ссылкой есть «Открыть кабинет», без вопроса «Вы оплатили?»', async () => {
  await withApp({}, async ({ page }) => {
    await seed(page);
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.locator('details[data-group=paid] > summary').click(); // «Оплачено» свёрнуто (решение 95)
    await page.locator('.row', { hasText: 'Форма' }).click();
    const dialog = page.locator('dialog[open]');
    assert.equal(await dialog.getByRole('button', { name: 'Отменить оплату' }).count(), 1);
    await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
    assert.deepEqual(await page.evaluate(() => window.__opened), ['https://pay.example.ru/kab']);
    await page.keyboard.press('Escape');
    await returnToApp(page);
    assert.equal(await page.locator('dialog[open]').count(), 0, 'вопроса нет: платёж уже оплачен');
  });
});

test('Н9: «Оплатить» на Главной — кабинет, если есть ссылка; без ссылки — отметка оплаты', async () => {
  await withApp({}, async ({ page }) => {
    await seed(page);
    await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
    assert.deepEqual(await page.evaluate(() => window.__opened), ['https://pay.example.ru/kab']);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await returnToApp(page);
    assert.equal(await text(page.locator('dialog[open] h2')), 'Вы оплатили?');
    await page.locator('dialog[open]').getByRole('button', { name: 'Нет' }).click();
    assert.equal(await paidDate(page, 'Экскурсия'), null);
  });
  await withApp({}, async ({ page }) => {
    await seed(page, { link: null });
    await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
    assert.equal(await text(page.locator('dialog[open] h2')), 'Отметить оплаченным');
    assert.deepEqual(await page.evaluate(() => window.__opened), []);
  });
});

test('Н1 через экран: правка даты начала и дня оплаты не оставляет платежей до начала', async () => {
  await withApp({}, async ({ page }) => {
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { createClub } = await import('./js/domain/actions.js');
      const s = getStore();
      const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Танцы', payType: 'month', price: 250000, payDay: 5, startDate: '2026-11-20', schedule: [{ weekday: 5, time: '18:00' }] }, '2026-11-26'));
    });
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    await page.locator('[data-role=clubs] .row', { hasText: 'Танцы' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
    const form = page.locator('dialog[open]');
    await form.getByLabel('День оплаты').fill('15');
    await form.getByLabel('Дата начала').fill('2026-12-10');
    await form.getByRole('button', { name: 'Сохранить' }).click();
    const due = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').map((p) => p.dueDate).sort());
    assert.deepEqual(due, ['2026-12-15', '2027-01-15']);
    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    assert.equal(await text(page.locator('[data-role=month-left]')), '0 ₽', 'ложного долга за ноябрь нет');
  });
});

test('Н4, Н5 через экран: ошибка у поля, а не общее «Не удалось сохранить»', async () => {
  await withApp({}, async ({ page }) => {
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      await getStore().transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
    });
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.getByRole('button', { name: '+ Платёж' }).click();
    const form = page.locator('dialog[open]');
    await form.getByLabel('Название').fill('Взнос');
    await form.getByLabel('Сумма, ₽').fill('100');
    await form.getByLabel('Срок оплаты').fill('2300-01-01');
    await form.getByLabel('Ссылка на кабинет оплаты').fill('https://example.ru/' + 'я'.repeat(400));
    await form.getByRole('button', { name: 'Сохранить' }).click();
    assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Год от 1900 до 2200', 'Ссылка слишком длинная']);
    assert.equal(await page.locator('.toast:visible').count(), 0, 'общего сообщения об ошибке нет');
  });
});

test('Н3 через экран: копия с датой 1000 года — понятный отказ, данные не изменены', async () => {
  await withApp({}, async ({ page, log }) => {
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    const bad = JSON.stringify({ app: 'kruzhka', format: 1, exportedAt: '1000-01-01T00:00:00.000Z', data: {} });
    await clearToast(page);
    await page.locator('[data-role=restore-input]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(bad) });
    await expectToast(page, 'Файл копии повреждён: нет даты создания. Данные не изменены.');
    assert.deepEqual(log.pageErrors, []);
  });
});

test('Н6: после полуночи открытая Главная обновляется сама, автоплатёж нового месяца досоздаётся', async () => {
  const context = await browser.newContext({ timezoneId: 'Europe/Moscow', locale: 'ru-RU', viewport: { width: 390, height: 844 } });
  await seedOnboarded(context);
  try {
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2026-11-30T20:50:00Z') }); // 23:50 по Москве
    await page.goto(server.url);
    await page.locator('.tabbar').waitFor();
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { createClub } = await import('./js/domain/actions.js');
      const s = getStore();
      const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      await s.transact((tx) => tx.create('payments', { title: 'Взнос', childId: c.id, category: 'other', amount: 100, dueDate: '2026-12-05' }));
      await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 25, startDate: '2026-11-01', schedule: [{ weekday: 2, time: '17:00' }] }, '2026-11-30'));
      const nov = s.all('payments').find((p) => p.clubMonth === '2026-11');
      await s.transact((tx) => tx.update('payments', nov.id, { paidDate: '2026-11-25' }));
    });
    const card = () => text(page.locator('.pay-card [data-role=countdown]'));
    assert.equal(await card(), 'осталось 5 дней');
    await page.clock.runFor('00:20:00'); // 00:10, 1 декабря
    assert.equal(await card(), 'осталось 4 дня');
    const months = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').filter((p) => p.clubMonth).map((p) => p.clubMonth).sort());
    assert.deepEqual(months, ['2026-11', '2026-12', '2027-01', '2027-02']);
  } finally {
    await context.close();
  }
});

test('Н7: двойное нажатие «Сохранить» не переключает вкладку под закрывшимся окном', async () => {
  await withApp({}, async ({ page }) => {
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      await getStore().transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
    });
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    await page.getByRole('button', { name: '+ Платёж' }).click();
    const form = page.locator('dialog[open]');
    await form.getByLabel('Название').fill('Взнос');
    await form.getByLabel('Сумма, ₽').fill('100');
    await form.getByLabel('Срок оплаты').fill('2026-12-01');
    await form.getByRole('button', { name: 'Сохранить' }).scrollIntoViewIfNeeded();
    const box = await form.getByRole('button', { name: 'Сохранить' }).boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.tabbar__item[aria-current=page]').textContent(), 'Оплаты');
    const n = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').length);
    assert.equal(n, 1, 'дубля нет');
    // Обычные быстрые нажатия после закрытия окна не блокируются.
    await page.getByRole('button', { name: 'Занятия', exact: true }).click();
    assert.equal(await page.locator('.tabbar__item[aria-current=page]').textContent(), 'Занятия');
  });
});
