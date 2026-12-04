// Подшаг 5а: первый запуск, форма ребёнка, Главная — в настоящем Chromium.
// Часы подставлены: четверг 26 ноября 2026, Москва.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hasHorizontalScroll, launchBrowser, openApp, smallTapTargets, startServer, WIDTHS } from './helpers.mjs';

const THU_10_00 = '2026-11-26T07:00:00Z'; // 10:00 по Москве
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

/** Данные для Главной: ребёнок, кружок «Шахматы» (вт и чт), четыре платежа. */
async function seedHome(page, { childName = 'Маша' } = {}) {
  await page.evaluate(async (childName) => {
    const { getStore, getBackground } = await import('./js/data/index.js');
    const { createClub, markPaid } = await import('./js/domain/actions.js');
    const { parseMoney } = await import('./js/core/money.js');
    const store = getStore();
    const child = await store.transact((tx) => tx.create('children', { name: childName, kind: 'school', group: '3 «Б»' }));
    const add = (title, amount, dueDate, category = 'other') => store.transact((tx) => tx.create('payments', {
      title, childId: child.id, category, amount: parseMoney(amount), dueDate,
    }));
    await add('Питание', '100,50', '2026-11-20', 'school_meals');
    await add('Экскурсия', '1 500', '2026-11-27', 'one_time');
    await add('Взнос в класс', '700', '2026-12-02', 'school_fee');
    await add('Форма', '999', '2026-12-10');
    await store.transact((tx) => createClub(tx, {
      childId: child.id, title: 'Шахматы', payType: 'month', price: parseMoney('4 000'), payDay: 5, startDate: '2026-11-03',
      schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }],
    }, '2026-11-26'));
    const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
    await store.transact((tx) => markPaid(tx, nov.id, '2026-11-05'));
    await getBackground().idle();
  }, childName);
}

describe('первый запуск', () => {
  test('К1: без регистрации; «Пропустить» → Главная «Добавьте ребёнка»', async () => {
    await withApp({ onboarded: false }, async (app) => {
      const { page } = app;
      assert.equal(await text(page.locator('.welcome__hello')), 'Доброе утро');
      assert.equal(await text(page.locator('h1')), 'Кружка');
      assert.equal(await page.getByText('Данные хранятся только на этом телефоне').count(), 1);
      assert.equal(await page.getByLabel('Как к вам обращаться').count(), 1);
      assert.equal(await page.locator('input[type=email], input[type=tel], input[type=password]').count(), 0, 'нет e-mail, телефона, пароля');
      assert.equal(await page.locator('.tabbar').count(), 0);
      await page.getByRole('button', { name: 'Пропустить' }).click();
      assert.equal(await text(page.locator('h1')), 'Главная');
      assert.equal(await text(page.locator('.empty__title')), 'Добавьте ребёнка');
      assert.equal(await text(page.locator('.screen__hello')), 'Доброе утро');
      // После перезапуска приветствие не показывается снова.
      await page.reload();
      await page.locator('.tabbar').waitFor();
      assert.equal(await page.locator('.welcome').count(), 0);
      await assertClean(app);
    });
  });

  for (const [utc, expected] of [['2026-11-26T10:00:00Z', 'Добрый день'], ['2026-11-26T16:00:00Z', 'Добрый вечер'], ['2026-11-26T20:30:00Z', 'Доброй ночи'], ['2026-11-26T01:59:00Z', 'Доброй ночи'], ['2026-11-26T02:00:00Z', 'Доброе утро']]) {
    test(`приветствие: ${utc} UTC → «${expected}»`, async () => {
      await withApp({ onboarded: false, time: utc }, async ({ page }) => {
        assert.equal(await text(page.locator('.welcome__hello')), expected);
      });
    });
  }

  test('«Продолжить» с именем открывает форму ребёнка; ошибки только после попытки сохранить', async () => {
    await withApp({ onboarded: false }, async (app) => {
      const { page } = app;
      await page.getByLabel('Как к вам обращаться').fill('x'.repeat(31));
      await page.getByRole('button', { name: 'Продолжить' }).click();
      assert.equal(await text(page.locator('.field__error')), 'Не длиннее 30 символов');
      await page.getByLabel('Как к вам обращаться').fill('Ирина');
      await page.getByRole('button', { name: 'Продолжить' }).click();

      const dialog = page.locator('dialog[open]');
      assert.equal(await text(dialog.locator('h2')), 'Новый ребёнок');
      assert.equal(await dialog.locator('.field__error:visible').count(), 0, 'до сохранения ошибок нет');
      await dialog.getByLabel('Год рождения').fill('1800');
      assert.equal(await dialog.locator('.field__error:visible').count(), 0, 'ввод сам по себе ошибок не показывает');
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await dialog.locator('.field--error').count(), 2);
      assert.equal(await dialog.getByLabel('Имя').getAttribute('aria-invalid'), 'true');
      assert.equal(await text(dialog.locator('.field--error .field__error').first()), 'Введите имя');
      assert.equal(await page.evaluate(() => document.activeElement.name), 'name', 'фокус на первом ошибочном поле');
      const border = await dialog.getByLabel('Имя').evaluate((el) => getComputedStyle(el).borderColor);
      assert.equal(border, 'rgb(179, 38, 30)', 'красная рамка');

      await dialog.getByLabel('Имя').fill(XSS);
      await dialog.getByLabel('Год рождения').fill('2017');
      await dialog.getByText('Сад', { exact: true }).click();
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await text(page.locator('.toast')), 'Ребёнок добавлен');
      assert.equal(await text(page.locator('.screen__hello')), 'Доброе утро, Ирина');
      assert.equal(await text(page.locator('.empty__title')), 'Все платежи закрыты');

      const saved = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('children'));
      assert.equal(saved.length, 1);
      assert.equal(saved[0].name, XSS, 'имя сохранено как есть');
      assert.equal(saved[0].kind, 'kindergarten');
      assert.equal(saved[0].birthYear, 2017);
      await assertClean(app);
    });
  });

  test('Escape закрывает форму ребёнка, ничего не сохраняя', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.getByRole('button', { name: 'Добавить ребёнка' }).click();
      await page.getByLabel('Имя').fill('Петя');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await text(page.locator('.empty__title')), 'Добавьте ребёнка');
      await assertClean(app);
    });
  });
});

describe('Главная', () => {
  test('ближайший платёж, отсчёт и цвета, «Скоро и просрочено», итог месяца', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page, { childName: XSS });
      const card = page.locator('.pay-card');
      assert.equal(await text(card.locator('.pay-card__title')), 'Питание', 'самый старый просроченный');
      assert.equal(await text(card.locator('.pay-card__amount')), '100,50 ₽');
      assert.equal(await text(card.locator('[data-role=countdown]')), 'просрочено на 6 дней');
      assert.ok((await card.getAttribute('class')).includes('tone-overdue'));
      assert.equal(await card.locator('.countdown').evaluate((el) => getComputedStyle(el).color), 'rgb(179, 38, 30)');
      assert.ok((await text(card.locator('.pay-card__meta'))).startsWith(XSS), 'имя ребёнка выведено текстом');

      const soon = page.locator('[aria-labelledby="sec-Скоро-и-просрочено"] .row');
      assert.deepEqual((await soon.locator('.row__title').allTextContents()), ['Экскурсия', 'Взнос в класс']);
      assert.equal(await text(soon.first().locator('.countdown')), 'осталось 1 день');
      assert.ok((await soon.first().locator('.countdown').getAttribute('class')).includes('tone-warn'));

      assert.equal(await text(page.locator('[data-role=month-paid]')), '4 000 ₽');
      assert.equal(await text(page.locator('[data-role=month-left]')), '1 600,50 ₽');
      assert.equal(await page.locator('.month__bar').getAttribute('value'), '71');
      await assertClean(app);
    });
  });

  test('полоса напоминания: «не включены» → «Включить» → «не запланировано» → после оплаты «Напомним …»', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page);
      const strip = page.locator('[data-role=reminder-strip]');
      assert.equal(await text(strip.locator('.strip__text')), 'Напоминания не включены');
      await strip.getByRole('button', { name: 'Включить' }).click();
      await page.waitForFunction(() => document.querySelector('[data-role=reminder-strip] .strip__text')?.textContent !== 'Напоминания не включены');
      // Просрочен 20-го: единственное напоминание (21-го) уже в прошлом.
      assert.equal(await text(strip.locator('.strip__text')), 'Напоминание не запланировано');
      assert.equal(await text(page.locator('.toast')), 'Напоминания включены');

      // «Оплатить»: дата по умолчанию сегодня.
      await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
      const dialog = page.locator('dialog[open]');
      assert.equal(await dialog.getByLabel('Дата оплаты').inputValue(), '2026-11-26');
      await dialog.getByLabel('Дата оплаты').fill('2026-11-27');
      await dialog.getByRole('button', { name: 'Отметить оплаченным' }).click();
      assert.equal(await text(dialog.locator('.field__error:not([hidden])')), 'Дата оплаты не может быть позже сегодня');
      await dialog.getByLabel('Дата оплаты').fill('2026-11-26');
      await dialog.getByRole('button', { name: 'Отметить оплаченным' }).click();
      assert.equal(await text(page.locator('.toast')), 'Платёж отмечен оплаченным');

      assert.equal(await text(page.locator('.pay-card__title')), 'Экскурсия');
      assert.equal(await text(page.locator('[data-role=countdown]')), 'осталось 1 день');
      assert.equal(await text(strip.locator('.strip__text')), 'Напомним 26, 27 и 28 ноября в 19:00');
      assert.equal(await text(page.locator('[data-role=month-paid]')), '4 100,50 ₽');
      assert.equal(await text(page.locator('[data-role=month-left]')), '1 500 ₽');

      const pending = await page.evaluate(async () => (await import('./js/platform/index.js')).getPlatform().notifications.getPending());
      assert.ok(pending.length > 0 && pending.every((t) => t.at > '2026-11-26T10:00'));
      await assertClean(app);
    });
  });

  test('«Напоминание» у платежа: снять флажок — задачи платежа отменены', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page);
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const store = getStore();
        await store.transact((tx) => tx.updateSettings({ remindersEnabled: true }));
        const p = store.all('payments').find((x) => x.title === 'Питание');
        await store.transact((tx) => tx.update('payments', p.id, { paidDate: '2026-11-25' }));
      });
      const ofExcursion = () => page.evaluate(async () => {
        const { getBackground, getStore } = await import('./js/data/index.js');
        const { getPlatform } = await import('./js/platform/index.js');
        await getBackground().idle();
        const p = getStore().all('payments').find((x) => x.title === 'Экскурсия');
        return (await getPlatform().notifications.getPending()).filter((t) => t.paymentId === p.id).length;
      });
      assert.ok(await ofExcursion() > 0);
      await page.locator('.pay-card').getByRole('button', { name: 'Напоминание' }).click();
      const dialog = page.locator('dialog[open]');
      assert.equal(await text(dialog.locator('[data-role=reminder-summary]')), 'Напомним 26, 27 и 28 ноября в 19:00');
      await dialog.getByLabel('Напоминать об этом платеже').uncheck();
      await dialog.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Сохранено');
      assert.equal(await ofExcursion(), 0);
      assert.equal(await text(page.locator('[data-role=reminder-strip] .strip__text')), 'Напоминание не запланировано');
      await assertClean(app);
    });
  });

  test('«Сегодня в расписании»: «Был», повторное нажатие снимает; фокус остаётся на кнопке', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page);
      const row = page.locator('.row--lesson');
      assert.equal(await text(row.locator('.row__time')), '17:00');
      assert.equal(await text(row.locator('.row__title')), 'Шахматы');
      const was = row.getByRole('button', { name: 'Был: Шахматы', exact: true });
      await was.click();
      assert.equal(await row.getByRole('button', { name: 'Был: Шахматы', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Был: Шахматы');
      // С клавиатуры: Enter по той же кнопке снимает отметку.
      await page.keyboard.press('Enter');
      assert.equal(await row.getByRole('button', { name: 'Был: Шахматы', exact: true }).getAttribute('aria-pressed'), 'false');
      await row.getByRole('button', { name: 'Не был: Шахматы', exact: true }).click();
      // Абонемент оплачен 5 ноября — предлагается продлить (решение 91).
      await page.getByRole('dialog', { name: 'Продлить абонемент?' }).getByRole('button', { name: 'Нет' }).click();
      assert.equal(await row.locator('[data-role=absence-note]').count(), 0);
      const marks = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('attendance').map((a) => [a.date, a.status]));
      assert.deepEqual(marks, [['2026-11-26', 'absent']]);
      await assertClean(app);
    });
  });

  test('в пятницу занятий нет: «Сегодня занятий нет»', async () => {
    await withApp({ time: '2026-11-27T07:00:00Z' }, async ({ page }) => {
      await seedHome(page);
      assert.equal(await page.getByText('Сегодня занятий нет').count(), 1);
    });
  });

  for (const width of WIDTHS) {
    test(`ширина ${width} px: первый запуск, Главная с данными, окна — элементы ≥ 44 px, без горизонтальной прокрутки`, async () => {
      await withApp({ width, height: 800, onboarded: false }, async (app) => {
        const { page } = app;
        assert.deepEqual(await smallTapTargets(page), [], 'приветствие');
        assert.equal(await hasHorizontalScroll(page), false, 'приветствие');
        await page.getByRole('button', { name: 'Пропустить' }).click();
        await seedHome(page, { childName: 'Александра-Виктория Длинноимённая' });
        await page.evaluate(async () => {
          const { getStore } = await import('./js/data/index.js');
          const s = getStore();
          const p = s.all('payments').find((x) => x.title === 'Питание');
          await s.transact((tx) => tx.update('payments', p.id, { title: 'Очень длинное название платежа без пробелов_______________' }));
        });
        assert.deepEqual(await smallTapTargets(page), [], 'Главная');
        assert.equal(await hasHorizontalScroll(page), false, 'Главная');
        for (const name of ['Оплатить', 'Напоминание']) {
          await page.locator('.pay-card').getByRole('button', { name }).click();
          assert.deepEqual(await smallTapTargets(page), [], name);
          assert.equal(await hasHorizontalScroll(page), false, name);
          await page.keyboard.press('Escape');
        }
        await assertClean(app);
      });
    });
  }
});

describe('доработки после проверки на телефоне (решения 86–89)', () => {
  test('решение 86: занятие ещё не началось — без подсветки; прошло и не отмечено — жёлтое «отметьте посещение»; в «Занятиях» — метка на днях недели', async () => {
    await withApp({}, async ({ page }) => {
      await seedHome(page);
      assert.equal(await page.locator('.row--lesson.is-due').count(), 0, '10:00, занятие в 17:00');
    });
    await withApp({ time: '2026-11-26T15:00:00Z' }, async (app) => { // 18:00 по Москве
      const { page } = app;
      await seedHome(page);
      const row = page.locator('.row--lesson');
      assert.equal(await row.evaluate((el) => el.classList.contains('is-due')), true);
      assert.equal(await text(row.locator('[data-role=needs-mark]')), 'Занятие прошло — отметьте посещение');
      const bg = await row.evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.equal(bg, 'rgb(255, 244, 214)');
      await row.getByRole('button', { name: 'Был: Шахматы', exact: true }).click();
      assert.equal(await page.locator('.row--lesson.is-due').count(), 0, 'после отметки подсветки нет');

      // «Занятия»: вторник 24-го не отмечен — метка у дня, сегодня отмечено — метки нет.
      await page.getByRole('button', { name: 'Занятия', exact: true }).click();
      const unmarked = await page.locator('.week__day.has-unmarked').evaluateAll((els) => els.map((e) => e.dataset.date));
      assert.deepEqual(unmarked, ['2026-11-24']);
      assert.match(await page.locator('[data-date="2026-11-24"]').getAttribute('aria-label'), /не отмечено посещение/);
      await page.locator('[data-date="2026-11-24"]').click();
      assert.equal(await page.locator('[data-role=day-lessons] .row--lesson.is-due').count(), 1);
      await page.locator('[data-role=day-lessons]').getByRole('button', { name: 'Был: Шахматы', exact: true }).click();
      assert.equal(await page.locator('.week__day.has-unmarked').count(), 0);
      await assertClean(app);
    });
  });

  test('решение 87: блоки об оплатах и о посещениях на Главной разного цвета', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page);
      const blocks = await page.locator('[data-screen=home] section.block--tinted').evaluateAll((els) => els.map((e) => [
        e.querySelector('.block__title').textContent, e.classList.contains('block--pay') ? 'pay' : 'lessons', getComputedStyle(e).backgroundColor,
      ]));
      assert.deepEqual(blocks, [
        ['Ближайший платёж', 'pay', 'rgb(227, 237, 248)'],
        ['Скоро и просрочено', 'pay', 'rgb(227, 237, 248)'],
        ['Сегодня в расписании', 'lessons', 'rgb(226, 242, 231)'],
        ['Итог месяца', 'pay', 'rgb(227, 237, 248)'],
      ]);
      await assertClean(app);
    });
  });

  test('решение 89: «Напоминание» → «Настроить напоминания» открывает общие настройки', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page);
      await page.locator('.pay-card').getByRole('button', { name: 'Напоминание' }).click();
      await page.getByRole('dialog', { name: 'Напоминание' }).getByRole('button', { name: 'Настроить напоминания' }).click();
      const settings = page.getByRole('dialog', { name: 'Напоминания', exact: true });
      await settings.waitFor();
      assert.equal(await page.locator('dialog[open]').count(), 1, 'окно «Напоминание» закрыто');
      // «Назад» — снова Главная.
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.locator('[data-screen=home]').count(), 1);
      await assertClean(app);
    });
  });

  test('решения 88 и 92: цвет ребёнка (радуга) — выбор в форме, по умолчанию свободный; точка и полоса в Оплатах, Занятиях, на Главной и в «Ещё»', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await seedHome(page); // Маша — первый ребёнок, синий
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await page.getByRole('button', { name: '+ Ребёнок' }).click();
      const form = page.locator('dialog[open]');
      await form.getByLabel('Имя').fill('<b>Петя</b>');
      assert.equal(await form.getByRole('radio', { name: 'Зелёный' }).isChecked(), true, 'свободный цвет по умолчанию');
      await form.getByRole('radio', { name: 'Красный' }).check();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      const colors = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('children').map((c) => [c.name, c.color]));
      assert.deepEqual(colors, [['Маша', 'blue'], ['<b>Петя</b>', 'red']]);
      assert.equal(await page.locator('[data-role=children] b').count(), 0, 'имя — текст');
      assert.equal(await page.locator('[data-role=children] .row.child--red .child-dot--red').count(), 1);

      // Платёж Пети в Оплатах — малиновая полоса и точка; платежи Маши — синие.
      await page.evaluate(async () => {
        const store = (await import('./js/data/index.js')).getStore();
        const petya = store.all('children').find((c) => c.color === 'red');
        await store.transact((tx) => tx.create('payments', { title: 'Бассейн', childId: petya.id, category: 'other', amount: 50000, dueDate: '2026-12-03' }));
      });
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      const rowColor = (title) => page.locator('[data-role=payments-list] .row', { hasText: title }).evaluate((el) => [
        getComputedStyle(el).borderLeftColor, getComputedStyle(el).borderLeftWidth, getComputedStyle(el.querySelector('.child-dot')).backgroundColor,
      ]);
      assert.deepEqual(await rowColor('Бассейн'), ['rgb(211, 47, 47)', '6px', 'rgb(211, 47, 47)']);
      assert.deepEqual(await rowColor('Экскурсия'), ['rgb(40, 53, 147)', '6px', 'rgb(40, 53, 147)']);

      // Занятия и Главная: строки занятий и кружков Маши — синие.
      await page.getByRole('button', { name: 'Занятия', exact: true }).click();
      assert.equal(await page.locator('[data-role=day-lessons] .row.child--blue .child-dot--blue').count(), 1);
      assert.equal(await page.locator('[data-role=clubs] .row.child--blue .child-dot--blue').count(), 1);
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await page.locator('.row--lesson.child--blue').count(), 1);
      assert.equal(await page.locator('.pay-card .child-dot--blue').count(), 1);

      // Смена цвета в форме ребёнка.
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await page.locator('[data-role=children] .row', { hasText: 'Маша' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      await page.locator('dialog[open]').getByRole('radio', { name: 'Голубой' }).check();
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await page.locator('[data-role=children] .row', { hasText: 'Маша' }).evaluate((el) => el.classList.contains('child--lightblue')), true);
      await assertClean(app);
    });
  });
});
