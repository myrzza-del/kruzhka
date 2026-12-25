// Подшаг 5б: Оплаты — в настоящем Chromium. Четверг 26 ноября 2026, 10:00 по Москве.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hasHorizontalScroll, launchBrowser, openApp, smallTapTargets, startServer, WIDTHS } from './helpers.mjs';

const THU_10_00 = '2026-11-26T07:00:00Z';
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
  const app = await openApp(browser, server.url, { time: THU_10_00, ...opts });
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

async function assertClean({ page, log, cspViolations }) {
  assert.deepEqual(log.external, [], 'внешние запросы');
  assert.deepEqual(log.consoleErrors, [], 'ошибки в консоли');
  assert.deepEqual(log.pageErrors, [], 'ошибки страницы');
  assert.deepEqual(await cspViolations(), [], 'нарушения CSP');
  assert.equal(await page.evaluate(() => window.__xss ?? 0), 0, 'вредный код не выполнился');
}

const plain = (s) => s.replace(/ /g, ' ').trim();
const text = async (loc) => plain(await loc.textContent());
const titles = async (page, sel = '[data-role=payments-list] .row__title') => (await page.locator(sel).allTextContents()).map(plain);

async function seed(page, { twoChildren = true } = {}) {
  await page.evaluate(async (twoChildren) => {
    const { getStore, getBackground } = await import('./js/data/index.js');
    const { parseMoney } = await import('./js/core/money.js');
    const store = getStore();
    const masha = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
    const petya = twoChildren ? await store.transact((tx) => tx.create('children', { name: 'Петя', kind: 'kindergarten' })) : masha;
    const add = (child, title, amount, dueDate, category, extra = {}) => store.transact((tx) => tx.create('payments', {
      title, childId: child.id, category, amount: parseMoney(amount), dueDate, ...extra,
    }));
    await add(masha, 'Питание', '100,50', '2026-11-20', 'school_meals');
    await add(masha, 'Экскурсия', '1 500', '2026-11-27', 'one_time', { cabinetUrl: 'https://pay.example.ru/kab' });
    await add(petya, 'Взнос', '700', '2026-12-02', 'school_fee');
    await add(petya, 'Летний лагерь', '25 000', '2027-02-01', 'other');
    await add(masha, 'Форма', '999', '2026-11-10', 'other', { paidDate: '2026-11-12' });
    await add(petya, 'Сад', '3 000', '2026-11-01', 'kindergarten', { paidDate: '2026-11-03' });
    await getBackground().idle();
  }, twoChildren);
}

/** Открывает «Оплаты»; группа «Оплачено» свёрнута по умолчанию (решение 95) — тесты списка её раскрывают. */
async function openPayments(page, { expandPaid = true } = {}) {
  await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
  await page.locator('[data-screen=payments]').waitFor();
  const paid = page.locator('details[data-group=paid]');
  if (expandPaid && await paid.count() && !(await paid.evaluate((d) => d.open))) await paid.locator(':scope > summary').click();
}

const chip = (page, name) => page.getByRole('group', { name: 'Статус' }).getByRole('button', { name, exact: true });

describe('список', () => {
  test('порядок: просроченные, к оплате по сроку, оплаченные от новых; «Позже» свёрнута; К6 «100,50 ₽»', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      assert.deepEqual(await titles(page), ['Питание', 'Экскурсия', 'Взнос', 'Форма', 'Сад']);
      const first = page.locator('[data-role=payments-list] .row').first();
      assert.equal(await text(first.locator('.row__amount')), '100,50 ₽');
      assert.equal(await text(first.locator('[data-role=due]')), 'просрочено на 6 дней');
      assert.equal(await text(page.locator('[data-role=payments-list] .row').nth(3).locator('[data-role=due]')), 'оплачено 12 ноября');

      const later = page.locator('details.later');
      assert.equal(await text(later.locator('summary')), 'Позже (1)');
      assert.equal(await later.getAttribute('open'), null, 'свёрнута');
      await later.locator('summary').click();
      assert.deepEqual(await titles(page, 'details.later .row__title'), ['Летний лагерь']);
      // Открытая группа остаётся открытой после перерисовки.
      await chip(page, 'Все').click();
      assert.notEqual(await page.locator('details.later').getAttribute('open'), null);
      await assertClean(app);
    });
  });

  test('фильтры: статус, категория (Школа = питание + взнос), ребёнок', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      await chip(page, 'К оплате').click();
      assert.equal(await chip(page, 'К оплате').getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await titles(page), ['Экскурсия', 'Взнос']);
      assert.equal(await text(page.locator('details.later summary')), 'Позже (1)');
      await chip(page, 'Просрочено').click();
      assert.deepEqual(await titles(page), ['Питание']);
      assert.equal(await page.locator('details.later').count(), 0);
      await chip(page, 'Оплачено').click();
      assert.deepEqual(await titles(page), ['Форма', 'Сад']);

      await chip(page, 'Все').click();
      await page.getByLabel('Категория').selectOption({ label: 'Школа' });
      assert.deepEqual(await titles(page), ['Питание', 'Взнос']);
      await page.getByLabel('Категория').selectOption({ label: 'Сад' });
      assert.deepEqual(await titles(page), ['Сад']);
      await page.getByLabel('Категория').selectOption({ label: 'Кружки' });
      assert.equal(await page.getByText('Ничего не найдено. Измените фильтры.').count(), 1);

      await page.getByLabel('Категория').selectOption({ label: 'Все' });
      await page.getByLabel('Ребёнок').selectOption({ label: 'Петя' });
      assert.deepEqual(await titles(page), ['Взнос', 'Сад']);
      assert.equal(await text(page.locator('details.later summary')), 'Позже (1)');
      await assertClean(app);
    });
  });

  test('фильтра по ребёнку нет, если ребёнок один', async () => {
    await withApp({}, async (app) => {
      await seed(app.page, { twoChildren: false });
      await openPayments(app.page);
      assert.equal(await app.page.getByLabel('Ребёнок').count(), 0);
    });
  });

  test('К7: «К оплате» и «Просрочено» одинаково на Главной и в списке', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      const homeNearest = { title: await text(page.locator('.pay-card__title')), due: await text(page.locator('.pay-card [data-role=countdown]')) };
      const homeSoon = [];
      for (const row of await page.locator('[aria-labelledby="sec-Скоро-и-просрочено"] .row').all()) {
        homeSoon.push({ title: await text(row.locator('.row__title')), due: await text(row.locator('[data-role=due]')) });
      }
      assert.deepEqual(homeNearest, { title: 'Питание', due: 'просрочено на 6 дней' });
      assert.deepEqual(homeSoon, [{ title: 'Экскурсия', due: 'осталось 1 день' }, { title: 'Взнос', due: 'осталось 6 дней' }]);

      await openPayments(page);
      const listed = async () => {
        const out = [];
        for (const row of await page.locator('[data-role=payments-list] .row').all()) {
          out.push({ title: await text(row.locator('.row__title')), due: await text(row.locator('[data-role=due]')) });
        }
        return out;
      };
      await chip(page, 'Просрочено').click();
      assert.deepEqual(await listed(), [homeNearest]);
      await chip(page, 'К оплате').click();
      assert.deepEqual(await listed(), homeSoon);
      await assertClean(app);
    });
  });
});

describe('окно платежа', () => {
  test('«Открыть кабинет» → возврат в приложение → «Вы оплатили?» → да', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await page.evaluate(() => {
        window.__opened = [];
        window.open = (...args) => { window.__opened.push(args); return null; };
      });
      await openPayments(page);
      await page.locator('.row', { hasText: 'Экскурсия' }).click();
      const dialog = page.locator('dialog[open]');
      assert.equal(await text(dialog.locator('h2')), 'Экскурсия');
      assert.equal(await text(dialog.locator('.details__amount')), '1 500 ₽');
      await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
      assert.deepEqual(await page.evaluate(() => window.__opened), [['https://pay.example.ru/kab', '_blank', 'noopener,noreferrer']]);

      // Ушли в браузер и вернулись.
      await page.evaluate(() => {
        const set = (v) => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
        set('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        set('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const ask = page.locator('dialog[open]').last();
      assert.equal(await text(ask.locator('h2')), 'Вы оплатили?');
      await ask.getByRole('button', { name: 'Да, отметить оплаченным' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж отмечен оплаченным');
      const paid = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.title === 'Экскурсия').paidDate);
      assert.equal(paid, '2026-11-26');
      await assertClean(app);
    });
  });

  test('без ссылки кнопки «Открыть кабинет» нет; возврат без открытия кабинета ни о чём не спрашивает', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      await page.locator('.row', { hasText: 'Взнос' }).click();
      assert.equal(await page.locator('dialog[open]').getByRole('button', { name: 'Открыть кабинет' }).count(), 0);
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(await page.locator('dialog[open]').count(), 0);
    });
  });

  test('ссылка кабинета берётся у учреждения, если у платежа своей нет', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const s = getStore();
        const inst = await s.transact((tx) => tx.create('institutions', { name: 'Школа № 5', type: 'school', cabinetUrl: 'https://school5.example.ru/pay' }));
        const p = s.all('payments').find((x) => x.title === 'Взнос');
        await s.transact((tx) => tx.update('payments', p.id, { institutionId: inst.id }));
        window.__opened = [];
        window.open = (...args) => { window.__opened.push(args[0]); return null; };
      });
      await openPayments(page);
      await page.locator('.row', { hasText: 'Взнос' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Открыть кабинет' }).click();
      assert.deepEqual(await page.evaluate(() => window.__opened), ['https://school5.example.ru/pay']);
    });
  });

  test('удаление: оплаченный — «Сначала отмените оплату»; отмена оплаты; неоплаченный — с подтверждением', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      await page.locator('.row', { hasText: 'Форма' }).click();
      let dialog = page.locator('dialog[open]');
      assert.equal(await dialog.getByRole('button', { name: 'Отметить оплаченным' }).count(), 0);
      await dialog.getByRole('button', { name: 'Удалить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Сначала отмените оплату');
      await dialog.getByRole('button', { name: 'Отменить оплату' }).click();
      assert.equal(await text(page.locator('.toast')), 'Оплата отменена');
      assert.equal(await text(page.locator('.row', { hasText: 'Форма' }).locator('[data-role=due]')), 'просрочено на 16 дней');

      await page.locator('.row', { hasText: 'Форма' }).click();
      dialog = page.locator('dialog[open]');
      await dialog.getByRole('button', { name: 'Удалить' }).click();
      const confirm = page.locator('dialog[open]').last();
      assert.equal(await text(confirm.locator('h2')), 'Удалить платёж?');
      await confirm.getByRole('button', { name: 'Отмена' }).click();
      assert.equal(await page.locator('.row', { hasText: 'Форма' }).count(), 1, 'отказ ничего не удалил');
      await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
      await page.locator('dialog[open]').last().getByRole('button', { name: 'Удалить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж удалён');
      assert.equal(await page.locator('.row', { hasText: 'Форма' }).count(), 0);
      await assertClean(app);
    });
  });

  test('платёж кружка: ручная смена суммы запоминается; удаление с подтверждением, заново не создаётся (решение 101)', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const { createClub } = await import('./js/domain/actions.js');
        const s = getStore();
        const masha = s.all('children').find((c) => c.name === 'Маша');
        await s.transact((tx) => createClub(tx, { childId: masha.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-03', schedule: [{ weekday: 2, time: '17:00' }] }, '2026-11-26'));
      });
      await openPayments(page);
      await page.locator('[data-role=payments-list] .row', { hasText: 'Шахматы' }).first().click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      const form = page.locator('dialog[open]');
      assert.equal(await form.getByLabel('Ребёнок').isDisabled(), true);
      assert.equal(await form.getByLabel('Сумма, ₽').inputValue(), '4 000');
      await form.getByLabel('Сумма, ₽').fill('3500');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Сохранено');
      const edited = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').filter((p) => p.auto).map((p) => [p.clubMonth, p.amount, p.amountEdited]));
      assert.deepEqual(edited.find((x) => x[0] === '2026-11'), ['2026-11', 350000, true]);

      // Удаление платежа кружка за декабрь.
      const months = () => page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').filter((p) => p.auto).map((p) => p.clubMonth).sort());
      assert.deepEqual(await months(), ['2026-11', '2026-12', '2027-01']);
      while (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
      const dec = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.clubMonth === '2026-12').id);
      await page.locator(`[data-payment="${dec}"]`).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
      const ask = page.getByRole('dialog', { name: 'Удалить платёж?' });
      assert.equal(await text(ask.locator('.sheet__text')), 'Шахматы · 4 000 ₽. Кружок не создаст платёж за декабрь заново.');
      await ask.getByRole('button', { name: 'Удалить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж удалён');
      assert.deepEqual(await months(), ['2026-11', '2027-01']);
      await page.reload();
      await page.locator('.tabbar').waitFor();
      assert.deepEqual(await months(), ['2026-11', '2027-01'], 'после перезапуска декабрь не вернулся');
      await assertClean(app);
    });
  });
});

describe('форма платежа', () => {
  test('ошибки после попытки сохранить; точка в сумме; ссылка javascript: отклоняется; вредный текст выводится как текст', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      await page.getByRole('button', { name: '+ Платёж' }).click();
      const form = page.locator('dialog[open]');
      assert.equal(await text(form.locator('h2')), 'Новый платёж');
      assert.equal(await form.locator('.field__error:visible').count(), 0);
      assert.equal(await form.getByLabel('Дата оплаты').isVisible(), false, 'дата оплаты скрыта, пока не отмечено «Уже оплачено»');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      const errs = (await form.locator('.field__error:visible').allTextContents()).map(plain);
      assert.deepEqual(errs, ['Введите название', 'Выберите ребёнка', 'Введите сумму, например 1 500 или 100,50', 'Укажите срок']);

      await form.getByLabel('Название').fill(XSS);
      await form.getByLabel('Ребёнок').selectOption({ label: 'Маша' });
      await form.getByLabel('Сумма, ₽').fill('0');
      await form.getByLabel('Срок оплаты').fill('2026-12-15');
      await form.getByLabel('Ссылка на кабинет оплаты').fill('javascript:alert(1)');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain),
        ['Сумма должна быть больше нуля', 'Ссылка должна начинаться с http:// или https://']);

      await form.getByLabel('Сумма, ₽').fill('100.5');
      await form.getByLabel('Ссылка на кабинет оплаты').fill('https://pay.example.ru/x');
      await form.getByLabel('Уже оплачено').check();
      assert.equal(await form.getByLabel('Дата оплаты').inputValue(), '2026-11-26');
      await form.getByLabel('Дата оплаты').fill('2026-12-01');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Дата оплаты не может быть позже сегодня']);
      await form.getByLabel('Уже оплачено').uncheck();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж добавлен');

      const row = page.locator('[data-role=payments-list] .row').filter({ hasText: 'onerror' });
      assert.equal(await text(row.locator('.row__title')), XSS);
      assert.equal(await text(row.locator('.row__amount')), '100,50 ₽');
      assert.equal(await row.locator('img').count(), 0);
      const saved = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.title.includes('onerror')));
      assert.equal(saved.amount, 10050);
      assert.equal(saved.cabinetUrl, 'https://pay.example.ru/x');
      assert.equal(saved.remind, true);
      await assertClean(app);
    });
  });

  test('без детей «+ Платёж» предлагает сначала добавить ребёнка', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openPayments(page);
      assert.equal(await text(page.locator('.empty__title')), 'Платежей пока нет');
      await page.getByRole('button', { name: '+ Платёж' }).click();
      assert.equal(await text(page.locator('.toast')), 'Сначала добавьте ребёнка');
      assert.equal(await text(page.locator('dialog[open] h2')), 'Новый ребёнок');
    });
  });

  test('ряд «Скоро и просрочено» на Главной открывает окно платежа', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await page.locator('[aria-labelledby="sec-Скоро-и-просрочено"] .row', { hasText: 'Взнос' }).click();
      assert.equal(await text(page.locator('dialog[open] h2')), 'Взнос');
    });
  });
});

for (const width of WIDTHS) {
  test(`ширина ${width} px: список, фильтры, окно и форма — элементы ≥ 44 px, без горизонтальной прокрутки`, async () => {
    await withApp({ width, height: 800 }, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page);
      await page.locator('details.later summary').click();
      const check = async (where) => {
        assert.deepEqual(await smallTapTargets(page), [], where);
        assert.equal(await hasHorizontalScroll(page), false, where);
      };
      await check('список');
      await page.locator('.row', { hasText: 'Экскурсия' }).click();
      await check('окно платежа');
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      await check('форма');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '+ Платёж' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();
      await check('форма с ошибками');
      await assertClean(app);
    });
  });
}

test('сообщение видно поверх открытого окна (найдено на телефоне: «Удалить» у оплаченного «не работал»)', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await seed(page);
    await openPayments(page);
    // Проверяем то, что видит человек: цвет точки на снимке экрана в центре сообщения.
    // (elementFromPoint не годится: при открытом модальном окне всё вне него «инертно»
    // и пропускается при поиске, даже если нарисовано сверху.)
    const onTop = async () => {
      const box = await page.locator('.toast').boundingBox();
      if (!box) return 'не показано';
      const png = await page.screenshot({ clip: { x: Math.round(box.x + 8), y: Math.round(box.y + 4), width: 1, height: 1 } });
      // Расшифровка — на отдельной пустой странице: CSP приложения запрещает картинки data:.
      const blank = await app.context.newPage();
      const [r, g, b] = await blank.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 1;
        c.height = 1;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      }, png.toString('base64'));
      await blank.close();
      return r < 40 && g < 40 && b < 45 ? 'видно' : `под окном: цвет ${r},${g},${b}`;
    };
    // Оплаченный платёж → «Удалить» → объяснение поверх окна платежа.
    await page.locator('.row', { hasText: 'Форма' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
    assert.equal(await text(page.locator('.toast')), 'Сначала отмените оплату');
    assert.equal(await onTop(), 'видно');
    // Окно поверх окна (подтверждение) — сообщение после действия тоже сверху.
    await page.keyboard.press('Escape');
    await page.locator('.row', { hasText: 'Взнос' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
    await page.locator('dialog[open]').last().getByRole('button', { name: 'Отмена' }).click();
    await page.evaluate(async () => (await import('./js/ui/toast.js')).showToast('Проверка поверх окна'));
    assert.equal(await onTop(), 'видно');
    await assertClean(app);
  });
});

describe('«Как оплатить» (решение 81)', () => {
  test('комментарий учреждения и свой комментарий платежа: в окне платежа и в «Отметить оплаченным»; до 100 символов; как текст', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const store = getStore();
        const inst = await store.transact((tx) => tx.create('institutions', { name: 'Школа № 5', type: 'school', note: 'По квитанции в родительском чате' }));
        const vznos = store.all('payments').find((p) => p.title === 'Взнос');
        await store.transact((tx) => tx.update('payments', vznos.id, { institutionId: inst.id }));
      });
      await openPayments(page);
      const sheet = page.locator('dialog[open]');
      // Платёж без своего комментария — комментарий учреждения.
      await page.locator('[data-role=payments-list] .row', { hasText: 'Взнос' }).click();
      assert.equal(await text(sheet.locator('[data-role=how-to-pay]')), 'Как оплатитьПо квитанции в родительском чате');
      // Свой комментарий через форму: перевод строки становится пробелом, теги — просто текст.
      await sheet.getByRole('button', { name: 'Редактировать' }).click();
      const note = page.locator('dialog[open]').getByLabel('Как оплатить');
      await note.fill('x'.repeat(101));
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('dialog[open] .field--error .field__error')), 'Не длиннее 100 символов');
      await note.fill(`Перевод по номеру карты\n${XSS}`);
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await page.locator('dialog[open]').count(), 0);
      const saved = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.title === 'Взнос').note);
      assert.equal(saved, 'Перевод по номеру карты <img src=x onerror="window.__xss=1">');
      await page.locator('[data-role=payments-list] .row', { hasText: 'Взнос' }).click();
      assert.equal(await text(sheet.locator('.how-to-pay__text')), saved);
      assert.equal(await sheet.locator('.how-to-pay img').count(), 0);
      await sheet.getByRole('button', { name: 'Отметить оплаченным' }).click();
      assert.equal(await text(page.locator('dialog[open] .how-to-pay__text')), saved);
      await page.keyboard.press('Escape');
      // Платёж без комментария и без учреждения — блока нет.
      await page.locator('[data-role=payments-list] .row', { hasText: 'Питание' }).click();
      assert.equal(await sheet.locator('[data-role=how-to-pay]').count(), 0);
      await page.keyboard.press('Escape');
      await assertClean(app);
    });
  });

  test('данные версии 1 открываются: пустой комментарий, «Был» — списано, «Не был» — нет, цвета детям', async () => {
    // Данные версии 2 делаем приложением, затем убираем новые поля — получаем файл версии 1.
    let v1;
    await withApp({}, async ({ page }) => {
      await seed(page);
      v1 = await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const store = getStore();
        const child = store.all('children')[0];
        await store.transact((tx) => tx.create('institutions', { name: 'Школа № 5', type: 'school' }));
        const club = await store.transact((tx) => tx.create('clubs', {
          childId: child.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-03', schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }],
        }));
        await store.transact((tx) => tx.create('attendance', { clubId: club.id, date: '2026-11-03', status: 'present' }));
        await store.transact((tx) => tx.create('attendance', { clubId: club.id, date: '2026-11-05', status: 'absent', charged: false }));
        return store.snapshot();
      });
    });
    v1.schemaVersion = 1;
    for (const x of [...v1.institutions, ...v1.payments]) delete x.note;
    for (const x of v1.attendance) delete x.charged;
    for (const x of v1.children) { delete x.color; delete x.breaks; }
    for (const x of v1.clubs) for (const f of ['skippedMonths', 'teacher', 'place', 'room', 'moves', 'pastSchedules']) delete x[f];

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
    try {
      await context.addInitScript((json) => { if (localStorage.getItem('kruzhka:data') === null) localStorage.setItem('kruzhka:data', json); }, JSON.stringify(v1));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.clock.setFixedTime(new Date(THU_10_00));
      await page.goto(server.url);
      await page.locator('.tabbar').waitFor();
      const state = await page.evaluate(async () => {
        const store = (await import('./js/data/index.js')).getStore();
        return {
          version: store.snapshot().schemaVersion,
          colors: store.all('children').map((c) => c.color),
          payments: store.all('payments').map((p) => p.id),
          notes: [...store.all('payments'), ...store.all('institutions')].every((x) => x.note === ''),
          attendance: store.all('attendance').map((a) => [a.date, a.status, a.charged]).sort(),
          corrupt: localStorage.getItem('kruzhka:data-corrupt'),
        };
      });
      // Платежи версии 1 на месте (кружок при запуске может досоздать свои платежи).
      assert.ok(v1.payments.every((p) => state.payments.includes(p.id)), 'платежи сохранились');
      delete state.payments;
      assert.deepEqual(state, { version: 10, colors: ['blue', 'green'], notes: true, attendance: [['2026-11-03', 'present', true], ['2026-11-05', 'absent', false]], corrupt: null });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
});

describe('доработки по проверке на телефоне (решения 93 и 95)', () => {
  test('решение 95: группы «Просрочено», «К оплате», «Оплачено» разного цвета; «Оплачено» свёрнуто и раскрывается; фильтр «Оплачено» открывает его', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seed(page);
      await openPayments(page, { expandPaid: false });
      const groups = await page.locator('[data-screen=payments] [data-group]').evaluateAll((els) => els.map((e) => [
        e.dataset.group, e.querySelector('.pay-group__title').textContent, getComputedStyle(e).backgroundColor,
      ]));
      assert.deepEqual(groups, [
        ['overdue', 'Просрочено (1)', 'rgb(251, 230, 228)'],
        ['due', 'К оплате (2)', 'rgb(227, 237, 248)'],
        ['paid', 'Оплачено (2)', 'rgb(226, 242, 231)'],
      ]);
      const paid = page.locator('details[data-group=paid]');
      assert.equal(await paid.evaluate((d) => d.open), false, 'по умолчанию свёрнуто');
      assert.equal(await paid.locator('.row', { hasText: 'Форма' }).isVisible(), false);
      await paid.locator(':scope > summary').click();
      assert.equal(await paid.locator('.row', { hasText: 'Форма' }).isVisible(), true);
      // Раскрытое остаётся раскрытым после перехода по вкладкам.
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      await openPayments(page, { expandPaid: false });
      assert.equal(await page.locator('details[data-group=paid]').evaluate((d) => d.open), true);
      await page.locator('details[data-group=paid] > summary').click();
      // Фильтр «Оплачено» — только эта группа, раскрытая.
      await chip(page, 'Оплачено').click();
      assert.deepEqual(await page.locator('[data-screen=payments] [data-group]').evaluateAll((els) => els.map((e) => e.dataset.group)), ['paid']);
      assert.equal(await page.locator('details[data-group=paid]').evaluate((d) => d.open), true);
      assert.deepEqual(await smallTapTargets(page), []);
      await assertClean(app);
    });
  });

  test('решение 93: просроченный платёж кружка из архива удаляется с подтверждением', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const { archiveClub, createClub } = await import('./js/domain/actions.js');
        const store = getStore();
        const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
        const club = await store.transact((tx) => createClub(tx, {
          childId: child.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-03',
          schedule: [{ weekday: 2, time: '17:00' }],
        }, '2026-11-26'));
        await store.transact((tx) => archiveClub(tx, club.id, '2026-11-26', '2026-11-26T07:00:00.000Z'));
      });
      await openPayments(page);
      assert.deepEqual(await titles(page), ['Шахматы']);
      await page.locator('[data-role=payments-list] .row').click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
      await page.getByRole('dialog', { name: 'Удалить платёж?' }).getByRole('button', { name: 'Удалить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж удалён');
      assert.equal(await page.getByText('Платежей пока нет').count() + await page.getByText('Ничего не найдено. Измените фильтры.').count(), 1);
      await assertClean(app);
    });
  });
});

describe('решение 96: «Оплачено» — текущий календарный месяц, раньше — в «Оплачено ранее»', () => {
  test('оплаты прошлых месяцев — в свёрнутом «Оплачено ранее (N)», раскрываются и сворачиваются; записи не удаляются', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const store = getStore();
        const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
        const pay = (title, paidDate) => store.transact((tx) => tx.create('payments', {
          title, childId: child.id, category: 'other', amount: 10000, dueDate: paidDate, paidDate,
        }));
        await pay('Ноябрь', '2026-11-10');
        await pay('Ноябрь 1-е', '2026-11-01');
        await pay('Октябрь', '2026-10-31');
        await pay('Август', '2026-08-15');
      });
      await openPayments(page);
      const paid = page.locator('details[data-group=paid]');
      assert.equal(await text(paid.locator(':scope > summary')), 'Оплачено (4)');
      const visible = () => paid.locator('.row:visible .row__title').allTextContents();
      assert.deepEqual(await visible(), ['Ноябрь', 'Ноябрь 1-е']);
      const older = paid.locator('[data-role=paid-older]');
      assert.equal(await text(older.locator('summary')), 'Оплачено ранее (2)');
      await older.locator('summary').click();
      assert.deepEqual(await visible(), ['Ноябрь', 'Ноябрь 1-е', 'Октябрь', 'Август']);
      await older.locator('summary').click();
      assert.deepEqual(await visible(), ['Ноябрь', 'Ноябрь 1-е']);
      const count = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').length);
      assert.equal(count, 4);
      assert.deepEqual(await smallTapTargets(page), []);
      await assertClean(app);
    });
  });
});
