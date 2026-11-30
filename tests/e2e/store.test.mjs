// Шаг 3: слой данных в настоящем браузере (localStorage).

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, openApp, seedOnboarded, startServer } from './helpers.mjs';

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

async function withApp(fn) {
  const app = await openApp(browser, server.url);
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

const reload = async (page) => {
  await page.reload();
  await page.locator('.tabbar').waitFor();
};

test('данные сохраняются в localStorage и переживают перезагрузку; 100,50 ₽ без потерь', async () => {
  await withApp(async ({ page, log, cspViolations }) => {
    const created = await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { parseMoney } = await import('./js/core/money.js');
      const store = getStore();
      const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      await store.transact((tx) => tx.create('payments', {
        title: 'Питание', childId: child.id, category: 'school_meals', amount: parseMoney('100,50'), dueDate: '2026-12-05',
      }));
      return { childId: child.id, keys: Object.keys(localStorage) };
    });
    assert.deepEqual(created.keys.sort(), ['kruzhka:data', 'kruzhka:reminders'], 'данные и служебное состояние напоминаний');

    await reload(page);
    const after = await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { formatMoney } = await import('./js/core/money.js');
      const store = getStore();
      const [p] = store.all('payments');
      return { children: store.all('children').map((c) => c.name), amount: p.amount, shown: formatMoney(p.amount).replace(/ /g, ' ') };
    });
    assert.deepEqual(after.children, ['Маша']);
    assert.equal(after.amount, 10050);
    assert.equal(after.shown, '100,50 ₽');
    assert.deepEqual(log.external, []);
    assert.deepEqual(log.consoleErrors, []);
    assert.deepEqual(await cspViolations(), []);
  });
});

test('повреждённые данные: понятное сообщение, копия отложена, приложение работает', async () => {
  await withApp(async ({ page, log }) => {
    await page.evaluate(() => localStorage.setItem('kruzhka:data', '{"schemaVersion":1,"children":"<script>'));
    await page.reload();
    // Данные пустые, значит, первый запуск начинается заново.
    await page.locator('.welcome').waitFor();
    assert.equal(await page.locator('.toast').textContent(),
      'Не удалось прочитать сохранённые данные. Они отложены отдельно, приложение открыто пустым.');
    assert.ok(log.consoleErrors.some((t) => t.includes('Повреждённые данные')), 'ошибка записана в журнал');
    const state = await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      return { corrupt: localStorage.getItem('kruzhka:data-corrupt'), children: getStore().all('children').length };
    });
    assert.equal(state.corrupt, '{"schemaVersion":1,"children":"<script>');
    assert.equal(state.children, 0);
    // Приложение работает: можно пройти первый запуск и попасть в меню.
    await page.getByRole('button', { name: 'Пропустить' }).click();
    await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
    assert.equal(await page.locator('h1').textContent(), 'Оплаты');
  });
});

test('дата «сегодня» берётся по часам устройства (пояс Владивостока)', async () => {
  const context = await browser.newContext({ timezoneId: 'Asia/Vladivostok' });
  await seedOnboarded(context);
  try {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-11-29T15:30:00Z')); // во Владивостоке уже 30-е, 01:30
    await page.goto(server.url);
    await page.locator('.tabbar').waitFor();
    const result = await page.evaluate(async () => {
      const { today, toLocalDateTime } = await import('./js/core/dates.js');
      return { today: today(), at: toLocalDateTime(new Date()) };
    });
    assert.deepEqual(result, { today: '2026-11-30', at: '2026-11-30T01:30' });
  } finally {
    await context.close();
  }
});
