// Шаг 7: обход всех экранов и окон с проверками доступности и безопасности.
// Данные — демо-данные, в которых во все текстовые поля подставлены вредные строки.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, openApp, startServer, WIDTHS } from './helpers.mjs';
import { auditStop } from './audit.mjs';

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

/** Вредные строки — во всех текстовых полях всех записей (в пределах длины полей). */
const PAYLOADS = [
  '<img src=x onerror="window.__xss=1">',
  '<script>window.__xss=1</script>',
  '<svg onload="window.__xss=1">',
  '"><iframe src="javascript:window.__xss=1">',
  "';window.__xss=1;//",
  '{{constructor.constructor("window.__xss=1")()}}',
];

async function seedHostile(page) {
  await page.evaluate(async (payloads) => {
    const { getStore, getBackground } = await import('./js/data/index.js');
    const { addDemoData } = await import('./js/data/demo.js');
    const s = getStore();
    await s.transact((tx) => addDemoData(tx, '2026-11-26'));
    let i = 0;
    const next = (max) => payloads[i++ % payloads.length].slice(0, max);
    await s.transact((tx) => {
      for (const c of tx.all('children')) tx.update('children', c.id, { name: next(40), group: next(20) });
      for (const x of tx.all('institutions')) tx.update('institutions', x.id, { name: next(60) });
      for (const p of tx.all('payments')) tx.update('payments', p.id, { title: next(60) });
      for (const c of tx.all('clubs')) tx.update('clubs', c.id, { title: next(60) });
      tx.updateSettings({ userName: next(30), remindersEnabled: true });
    });
    // Решение 124: разовое событие сегодня (с оплатой) и отменённое — тоже с вредными строками.
    const { createEvent, setEventCancelled } = await import('./js/domain/events.js');
    await s.transact((tx) => {
      const [a, b] = tx.all('children');
      createEvent(tx, { childId: a.id, title: next(60), date: '2026-11-26', time: '12:00', place: next(100), comment: next(200) }, { amount: 50000, dueDate: '2026-11-28' });
      const off = createEvent(tx, { childId: b.id, title: next(60), date: '2026-11-26', time: '13:00' });
      setEventCancelled(tx, off.event.id, true);
    });
    await getBackground().idle();
  }, PAYLOADS);
}

const tab = (page, name) => page.getByRole('button', { name, exact: true }).click();
const dlg = (page) => page.locator('dialog[open]').last();
const esc = async (page) => {
  while (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
};

/** Обход: экран → окна на нём. Возвращает список проблем. */
async function tour(page) {
  const problems = [];
  const stop = async (where) => problems.push(...await auditStop(page, where));

  await tab(page, 'Главная');
  await stop('Главная');
  // У ближайшего платежа есть ссылка учреждения: «Оплатить» открывает кабинет (внешнее окно подменено),
  // после возврата — «Вы оплатили?».
  await page.evaluate(() => { window.open = () => null; });
  await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
  await page.evaluate(() => {
    const set = (v) => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    set('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    set('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await stop('Главная → Оплатить → «Вы оплатили?»');
  await dlg(page).getByRole('button', { name: 'Нет' }).click();
  await page.locator('[aria-labelledby="sec-Скоро-и-просрочено"] .row').first().click();
  await dlg(page).getByRole('button', { name: 'Отметить оплаченным' }).click();
  await stop('Главная → Отметить оплаченным');
  await dlg(page).getByLabel('Дата оплаты').fill('2030-01-01');
  await dlg(page).getByRole('button', { name: 'Отметить оплаченным' }).click();
  await stop('Главная → Отметить оплаченным, ошибка');
  await esc(page);
  await page.locator('.pay-card').getByRole('button', { name: 'Напоминание' }).click();
  await stop('Главная → Напоминание');
  await esc(page);

  await tab(page, 'Оплаты');
  await page.locator('details.later summary').click().catch(() => {});
  await stop('Оплаты');
  await page.locator('[data-role=payments-list] .row').first().click();
  await stop('Оплаты → платёж');
  await dlg(page).getByRole('button', { name: 'Редактировать' }).click();
  await stop('Оплаты → форма платежа');
  await dlg(page).getByLabel('Название').fill('');
  await dlg(page).getByRole('button', { name: 'Сохранить' }).click();
  await stop('Оплаты → форма с ошибкой');
  await esc(page);
  await page.getByRole('button', { name: '+ Платёж' }).click();
  await dlg(page).getByRole('button', { name: 'Удалить' }).count();
  await esc(page);

  await tab(page, 'Занятия');
  await stop('Занятия');
  await page.locator('[data-role=clubs] .row').first().click();
  await stop('Занятия → кружок');
  await dlg(page).getByRole('button', { name: 'В архив' }).click();
  await stop('Занятия → подтверждение архива');
  await esc(page);
  await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
  await dlg(page).getByRole('button', { name: 'Сохранить' }).click();
  await stop('Занятия → форма кружка с ошибками');
  await esc(page);
  await page.locator('.row--event').first().getByRole('button', { name: /^Подробнее/ }).click();
  await stop('Занятия → событие');
  await dlg(page).getByRole('button', { name: 'Удалить' }).click();
  await stop('Занятия → подтверждение удаления события');
  await esc(page);
  await page.locator('[data-key=add-event]').click();
  await dlg(page).getByText('Есть', { exact: true }).click();
  await dlg(page).getByRole('button', { name: 'Сохранить' }).click();
  await stop('Занятия → форма события с ошибками');
  await esc(page);

  await tab(page, 'Ещё');
  await stop('Ещё');
  await page.locator('[data-role=children] .row').first().click();
  await stop('Ещё → ребёнок');
  await dlg(page).getByRole('button', { name: 'Редактировать' }).click();
  await stop('Ещё → форма ребёнка');
  await esc(page);
  await page.locator('[data-role=institutions] .row').first().click();
  await stop('Ещё → учреждение');
  await esc(page);
  await page.locator('[data-role=reminder-settings]').click();
  await stop('Ещё → напоминания');
  await esc(page);
  await page.locator('[data-role=about]').click();
  await stop('Ещё → о приложении');
  await esc(page);
  await page.locator('[data-role=wipe]').click();
  await stop('Ещё → стереть');
  await esc(page);
  return problems;
}

async function withApp(opts, fn) {
  const app = await openApp(browser, server.url, { time: THU_10_00, ...opts });
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

describe('обход всех экранов и окон', () => {
  for (const width of WIDTHS) {
    test(`ширина ${width} px: контраст ≥ 4,5:1, подписи, 44 px, без прокрутки, вредные строки только текстом`, async () => {
      await withApp({ width, height: 800 }, async (app) => {
        const { page } = app;
        await seedHostile(page);
        const problems = await tour(page);
        assert.deepEqual(problems, []);
        assert.deepEqual(app.log.external, [], 'К11: внешних запросов нет');
        assert.deepEqual(app.log.consoleErrors, [], 'К11: ошибок в консоли нет');
        assert.deepEqual(app.log.pageErrors, []);
        assert.deepEqual(await app.cspViolations(), [], 'нарушений CSP нет');
      });
    });
  }

  // Решение 121: тот же обход в тёмной теме телефона («Как в системе»).
  test('тёмная тема телефона, 360 px: контраст ≥ 4,5:1 на всех экранах и в окнах', async () => {
    await withApp({ width: 360, height: 800, colorScheme: 'dark' }, async (app) => {
      const { page } = app;
      await seedHostile(page);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(18, 20, 23)', 'тёмный фон');
      assert.deepEqual(await tour(page), []);
      assert.deepEqual(app.log.consoleErrors, []);
      assert.deepEqual(await app.cspViolations(), []);
    });
  });

  test('первый запуск и сообщение: контраст и подписи', async () => {
    await withApp({ onboarded: false }, async ({ page }) => {
      assert.deepEqual(await auditStop(page, 'Приветствие'), []);
      await page.getByRole('button', { name: 'Пропустить' }).click();
      await page.evaluate(async () => (await import('./js/ui/toast.js')).showToast('Сохранено', 5000));
      assert.deepEqual(await auditStop(page, 'Сообщение'), []);
    });
  });
});

describe('клавиатура', () => {
  test('все кнопки экранов достижимы клавишей Tab, у фокуса видимая рамка', async () => {
    await withApp({}, async ({ page }) => {
      await seedHostile(page);
      for (const name of ['Главная', 'Оплаты', 'Занятия', 'Ещё']) {
        await tab(page, name);
        await page.evaluate(() => document.activeElement?.blur());
        const expected = await page.evaluate(() => [...document.querySelectorAll('#app button, #app summary, #app select, #app input')]
          .filter((el) => !el.disabled && el.getClientRects().length && !el.closest('[hidden]') && !el.closest('details:not([open]) > :not(summary)'))
          .map((el) => el.dataset.key || el.dataset.tab || el.textContent.trim().slice(0, 20)));
        const seen = new Set();
        const noOutline = [];
        for (let i = 0; i < expected.length + 5; i++) {
          await page.keyboard.press('Tab');
          const info = await page.evaluate(() => {
            const el = document.activeElement;
            const st = getComputedStyle(el);
            return { key: el.dataset?.key || el.dataset?.tab || el.textContent?.trim().slice(0, 20), outline: st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) >= 2 };
          });
          seen.add(info.key);
          if (!info.outline) noOutline.push(info.key);
        }
        const missing = expected.filter((k) => !seen.has(k));
        assert.deepEqual(missing, [], `${name}: недостижимы с клавиатуры`);
        assert.deepEqual([...new Set(noOutline)].filter((k) => k && expected.includes(k)), [], `${name}: фокус без рамки`);
      }
    });
  });

  test('в открытом окне фокус не уходит на страницу под ним', async () => {
    await withApp({}, async ({ page }) => {
      await seedHostile(page);
      await tab(page, 'Оплаты');
      await page.locator('[data-role=payments-list] .row').first().click();
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => !!document.activeElement.closest('dialog[open]') || document.activeElement === document.body);
        assert.ok(inside, `Tab № ${i + 1} увёл фокус из окна`);
      }
    });
  });
});
