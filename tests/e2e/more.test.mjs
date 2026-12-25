// Подшаг 5г: «Ещё» — дети, учреждения, напоминания. Chromium, 26 ноября 2026, 10:00 по Москве.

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
const store = (page, fn, arg) => page.evaluate(fn, arg);

async function openMore(page) {
  await page.getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.locator('[data-screen=more]').waitFor();
}

async function pending(page) {
  return page.evaluate(async () => {
    const { getBackground } = await import('./js/data/index.js');
    const { getPlatform } = await import('./js/platform/index.js');
    await getBackground().idle();
    return (await getPlatform().notifications.getPending()).map((t) => t.at).sort();
  });
}

describe('дети', () => {
  test('добавить, изменить, отправить в архив: кружки в архив, неоплаченные удалены, оплаченные остались', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      assert.equal(await page.getByText('Детей пока нет.').count(), 1);
      await page.getByRole('button', { name: '+ Ребёнок' }).click();
      await page.locator('dialog[open]').getByLabel('Имя').fill('Маша');
      await page.locator('dialog[open]').getByLabel('Класс или группа').fill('3 «Б»');
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('[data-role=children] .row__meta')), 'Школа · 3 «Б»');

      await page.locator('[data-role=children] .row', { hasText: 'Маша' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      const form = page.locator('dialog[open]');
      assert.equal(await form.getByLabel('Имя').inputValue(), 'Маша');
      await form.getByLabel('Имя').fill('Мария');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('[data-role=children] .row__title')), 'Мария');

      await store(page, async () => {
        const { getStore } = await import('./js/data/index.js');
        const { createClub } = await import('./js/domain/actions.js');
        const s = getStore();
        const c = s.all('children')[0];
        await s.transact((tx) => tx.updateSettings({ remindersEnabled: true }));
        await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Шахматы', payType: 'month', price: 400000, payDay: 5, startDate: '2026-11-03', schedule: [{ weekday: 4, time: '17:00' }] }, '2026-11-26'));
        await s.transact((tx) => tx.create('payments', { title: 'Питание', childId: c.id, category: 'school_meals', amount: 10050, dueDate: '2026-11-20' }));
        await s.transact((tx) => tx.create('payments', { title: 'Форма', childId: c.id, category: 'other', amount: 99900, dueDate: '2026-11-10', paidDate: '2026-11-12' }));
      });
      assert.ok((await pending(page)).length > 0);

      await page.locator('[data-role=children] .row', { hasText: 'Мария' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'В архив' }).click();
      const confirm = page.locator('dialog[open]').last();
      assert.equal(await text(confirm.locator('h2')), 'Отправить «Мария» в архив?');
      // 3 автоплатежа шахмат (ноябрь просрочен) + просроченное питание = 4 по 4 000 × 3 + 100,50.
      assert.equal(await text(confirm.locator('.sheet__text')),
        '1 кружок уйдёт в архив. Будут удалены 4 платежа на сумму 12 100,50 ₽: удаляются все неоплаченные платежи. Оплаченные останутся.');
      await confirm.getByRole('button', { name: 'В архив' }).click();
      assert.equal(await text(page.locator('.toast')), 'Ребёнок в архиве');
      assert.equal(await page.getByText('Детей пока нет.').count(), 1);
      assert.equal(await text(page.locator('[aria-labelledby=sec-children] details summary')), 'Архив (1)');
      const left = await store(page, async () => {
        const { getStore } = await import('./js/data/index.js');
        const s = getStore();
        return { payments: s.all('payments').map((p) => p.title), clubsArchived: s.all('clubs').every((c) => c.archivedAt) };
      });
      assert.deepEqual(left, { payments: ['Форма'], clubsArchived: true });
      assert.deepEqual(await pending(page), [], 'напоминания отменены');
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await text(page.locator('.empty__title')), 'Добавьте ребёнка');
      await assertClean(app);
    });
  });
});

describe('учреждения', () => {
  test('добавить со ссылкой (javascript: отклоняется), переименовать; удалить нельзя; видны в формах', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      await page.getByRole('button', { name: '+ Учреждение' }).click();
      let form = page.locator('dialog[open]');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Введите название']);
      await form.getByLabel('Название').fill(XSS);
      await form.getByLabel('Ссылка на кабинет оплаты').fill('javascript:alert(1)');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Ссылка должна начинаться с http:// или https://']);
      await form.getByLabel('Ссылка на кабинет оплаты').fill('https://school5.example.ru/pay');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Учреждение добавлено');
      const row = page.locator('[data-role=institutions] .row').first();
      assert.equal(await text(row.locator('.row__title')), XSS);
      assert.equal(await text(row.locator('.row__meta')), 'Школа · есть ссылка на кабинет');

      await row.click();
      form = page.locator('dialog[open]');
      assert.equal(await form.getByRole('button', { name: 'Удалить' }).count(), 0, 'удалить нельзя');
      await form.getByLabel('Название').fill('Школа № 5');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('[data-role=institutions] .row__title')), 'Школа № 5');

      // Учреждение доступно в форме ребёнка.
      await page.getByRole('button', { name: '+ Ребёнок' }).click();
      form = page.locator('dialog[open]');
      await form.getByLabel('Имя').fill('Маша');
      await form.getByLabel('Учреждение').selectOption({ label: 'Школа № 5' });
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('[data-role=children] .row__meta')), 'Школа · Школа № 5');
      await assertClean(app);
    });
  });
});

describe('напоминания', () => {
  test('по умолчанию 19:00 и все три срока, выключены; включение спрашивает разрешение; время и сроки меняют задачи; выключение отменяет', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await store(page, async () => {
        const { getStore } = await import('./js/data/index.js');
        const s = getStore();
        const c = await s.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
        await s.transact((tx) => tx.create('payments', { title: 'Питание', childId: c.id, category: 'school_meals', amount: 10050, dueDate: '2026-12-05' }));
        window.__asked = 0;
        const { getPlatform } = await import('./js/platform/index.js');
        const n = getPlatform().notifications;
        const orig = n.requestPermission.bind(n);
        n.requestPermission = async () => { window.__asked += 1; return orig(); };
      });
      await openMore(page);
      const row = page.locator('[data-role=reminder-settings]');
      assert.equal(await text(row.locator('.row__meta')), 'Выключены');
      assert.equal(await page.evaluate(() => window.__asked), 0, 'разрешение не спрашивается при запуске');

      await row.click();
      let form = page.locator('dialog[open]');
      assert.equal(await form.getByLabel('Время напоминания').inputValue(), '19:00');
      for (const l of ['За 3 дня', 'За 1 день', 'В день оплаты']) assert.equal(await form.getByLabel(l).isChecked(), true, l);
      assert.equal(await text(form.locator('[data-role=permission]')), 'Разрешение на уведомления: выдано', 'в браузере системного разрешения нет (решение 64)');

      await form.getByLabel('Напоминать об оплатах').check();
      for (const l of ['За 3 дня', 'За 1 день', 'В день оплаты']) await form.getByLabel(l).uncheck();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Выберите хотя бы один срок']);
      await form.getByLabel('За 1 день').check();
      await form.getByLabel('Время напоминания').fill('08:30');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Сохранено');
      assert.equal(await page.evaluate(() => window.__asked), 1, 'разрешение спрошено по кнопке');
      assert.equal(await text(row.locator('.row__meta')), 'Включены · 08:30 · за 1 день');
      assert.deepEqual(await pending(page), ['2026-12-04T08:30', '2026-12-06T08:30']);

      await row.click();
      form = page.locator('dialog[open]');
      assert.equal(await text(form.locator('[data-role=permission]')), 'Разрешение на уведомления: выдано');
      await form.getByLabel('Напоминать об оплатах').uncheck();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(row.locator('.row__meta')), 'Выключены');
      assert.deepEqual(await pending(page), [], 'выключение отменяет все задачи');
      await assertClean(app);
    });
  });

  test('отказ в разрешении: напоминания остаются выключенными, понятное сообщение', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await store(page, async () => {
        const { getPlatform } = await import('./js/platform/index.js');
        getPlatform().notifications.requestPermission = async () => 'denied';
      });
      await openMore(page);
      await page.locator('[data-role=reminder-settings]').click();
      const form = page.locator('dialog[open]');
      await form.getByLabel('Напоминать об оплатах').check();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Без разрешения уведомления не придут. Его можно дать в настройках телефона.');
      assert.equal(await text(page.locator('[data-role=reminder-settings] .row__meta')), 'Выключены');
    });
  });
});

for (const width of WIDTHS) {
  test(`ширина ${width} px: «Ещё», окна и формы — элементы ≥ 44 px, без горизонтальной прокрутки`, async () => {
    await withApp({ width, height: 800 }, async (app) => {
      const { page } = app;
      await store(page, async () => {
        const { getStore } = await import('./js/data/index.js');
        const s = getStore();
        const i = await s.transact((tx) => tx.create('institutions', { name: 'Гимназия имени Длинного Названия № 1543', type: 'school', cabinetUrl: 'https://example.ru/' }));
        await s.transact((tx) => tx.create('children', { name: 'Александра-Виктория', kind: 'school', group: '11 «А»', birthYear: 2009, institutionId: i.id }));
      });
      await openMore(page);
      const check = async (where) => {
        assert.deepEqual(await smallTapTargets(page), [], where);
        assert.equal(await hasHorizontalScroll(page), false, where);
      };
      await check('экран');
      await page.locator('[data-role=children] .row').first().click();
      await check('окно ребёнка');
      await page.locator('dialog[open]').getByRole('button', { name: 'В архив' }).click();
      await check('подтверждение');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.locator('[data-role=institutions] .row').first().click();
      await check('форма учреждения');
      await page.keyboard.press('Escape');
      await page.locator('[data-role=reminder-settings]').click();
      await check('напоминания');
      await assertClean(app);
    });
  });
}

describe('решение 94: «Оплачено в ноябре»', () => {
  test('сумма за прошлый месяц по дате оплаты — всего и по детям, с цветом ребёнка; без оплат — «Оплат в ноябре не было.»', async () => {
    await withApp({ time: '2026-12-04T07:00:00Z' }, async (app) => {
      const { page } = app;
      await openMore(page);
      assert.equal(await text(page.locator('#sec-spending')), 'Оплачено в ноябре');
      assert.equal(await text(page.locator('[data-role=spending]')), 'Оплат в ноябре не было.');
      await page.evaluate(async (xss) => {
        const { getStore } = await import('./js/data/index.js');
        const store = getStore();
        const masha = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
        const petya = await store.transact((tx) => tx.create('children', { name: xss.slice(0, 40), kind: 'kindergarten' }));
        const pay = (child, title, amount, paidDate) => store.transact((tx) => tx.create('payments', {
          title, childId: child.id, category: 'other', amount, dueDate: '2026-11-20', paidDate,
        }));
        await pay(masha, 'Питание', 10050, '2026-11-03');
        await pay(masha, 'Шахматы', 400000, '2026-11-30');
        await pay(petya, 'Сад', 300000, '2026-11-15');
        await pay(petya, 'Декабрь', 99900, '2026-12-01'); // не в ноябре
        await pay(masha, 'Не оплачен', 5000, null);
      }, XSS);
      const rows = await page.locator('[data-role=spending] .spending__list li').evaluateAll((els) => els.map((e) => [e.querySelector('.spending__name').textContent, e.querySelector('.spending__sum').textContent.replace(/\s/g, ' ')]));
      assert.deepEqual(rows, [['Маша', '4 100,50 ₽'], [XSS.slice(0, 40), '3 000 ₽']]);
      assert.equal((await page.locator('[data-role=spending-total]').textContent()).replace(/\s/g, ' '), '7 100,50 ₽');
      assert.equal(await page.locator('[data-role=spending] .child-dot--blue').count(), 1);
      await assertClean(app);
    });
  });
});

describe('решение 92: выбор цвета ребёнка', () => {
  test('семь кружков радуги по 32 px в поле нажатия 48 px, без видимых подписей; выбранный — с кольцом; с клавиатуры стрелками', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      await page.getByRole('button', { name: '+ Ребёнок' }).click();
      const group = page.locator('dialog[open] .choice--swatches');
      const radios = group.getByRole('radio');
      assert.deepEqual(await radios.evaluateAll((els) => els.map((e) => e.labels[0].textContent)),
        ['Красный', 'Оранжевый', 'Жёлтый', 'Зелёный', 'Голубой', 'Синий', 'Фиолетовый']);
      const sizes = await group.locator('.swatch').evaluateAll((els) => els.map((e) => `${e.getBoundingClientRect().width}x${e.getBoundingClientRect().height}`));
      assert.deepEqual([...new Set(sizes)], ['32x32']);
      const items = await group.locator('.choice__item').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      assert.ok(items.every((w) => w >= 44), 'поле нажатия не меньше 44 px');
      assert.deepEqual([...new Set(await group.locator('.visually-hidden').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width <= 1)))], [true], 'подписи не видны (1 px, только для чтения с экрана)');
      assert.equal(await group.getByRole('radio', { name: 'Синий' }).isChecked(), true);
      const ring = () => group.locator('input:checked + span .swatch').evaluate((e) => getComputedStyle(e).boxShadow);
      assert.match(await ring(), /rgb\(27, 29, 33\)/);
      await group.getByRole('radio', { name: 'Синий' }).focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await group.getByRole('radio', { name: 'Фиолетовый' }).isChecked(), true);
      await assertClean(app);
    });
  });
});

describe('решение 111: «Помощь»', () => {
  test('вопросы по разделам, ответ раскрывается, кнопка открывает вкладку; «Назад» закрывает окно', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await openMore(page);
      assert.equal(await page.locator('#sec-widget').count(), 0, 'в браузере блока «Виджет» нет');
      await page.locator('[data-role=help-open]').click();
      const help = page.getByRole('dialog', { name: 'Помощь' });
      assert.deepEqual(await help.locator('.help__title').allTextContents(), ['Начало', 'Оплаты', 'Кружки и занятия', 'Дети', 'Напоминания и виджет', 'Данные']);
      const item = help.locator('details', { hasText: 'Как перенести одно занятие?' });
      assert.equal(await item.locator('.help__a').isVisible(), false, 'ответ свёрнут');
      await item.locator('summary').click();
      assert.match(await text(item.locator('.help__a')), /У занятия нажмите «Перенести»/);
      await help.getByRole('button', { name: 'Закрыть' }).click();
      assert.equal(await help.count(), 0, 'кнопка «Закрыть» внизу (решение 112)');
      await page.locator('[data-role=help-open]').click();
      await page.keyboard.press('Escape');
      assert.equal(await help.count(), 0);
      await page.locator('[data-role=help-open]').click();
      const again = page.getByRole('dialog', { name: 'Помощь' });
      const pay = again.locator('details', { hasText: 'Как добавить платёж?' });
      await pay.locator('summary').click();
      await pay.getByRole('button', { name: 'Открыть «Оплаты»' }).click();
      await page.locator('[data-screen=payments]').waitFor();
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.locator('.tabbar [aria-current=page]').textContent(), 'Оплаты');
      await assertClean(app);
    });
  });

  for (const width of WIDTHS) {
    test(`ширина ${width} px: окно «Помощь» со всеми раскрытыми ответами — элементы ≥ 44 px, без прокрутки вбок`, async () => {
      await withApp({ width, height: 800 }, async (app) => {
        const { page } = app;
        await openMore(page);
        await page.locator('[data-role=help-open]').click();
        await page.locator('dialog[open] details').evaluateAll((els) => els.forEach((d) => { d.open = true; }));
        assert.deepEqual(await smallTapTargets(page), []);
        assert.equal(await hasHorizontalScroll(page), false);
        await assertClean(app);
      });
    });
  }
});

describe('решение 121: «Оформление» — как в системе, светлая, тёмная', () => {
  test('выбор темы меняет цвета сразу и сохраняется после перезапуска; «Как в системе» следует телефону', async () => {
    const app = await openApp(browser, server.url, { colorScheme: 'dark' });
    try {
      const { page } = app;
      const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const DARK = 'rgb(18, 20, 23)';
      const LIGHT = 'rgb(244, 245, 247)';
      assert.equal(await bg(), DARK, 'по умолчанию — как в системе (телефон в тёмной теме)');
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      const block = page.locator('[data-role=theme]');
      assert.equal(await block.getByLabel('Как в системе').isChecked(), true);
      await block.getByText('Светлая', { exact: true }).click();
      assert.equal(await bg(), LIGHT);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      assert.equal(await page.locator('[data-role=theme] input:checked').evaluate((el) => el === document.activeElement), true, 'фокус на выбранном');
      await page.reload();
      await page.locator('.tabbar').waitFor();
      assert.equal(await bg(), LIGHT, 'после перезапуска — светлая, хотя телефон в тёмной');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await page.locator('[data-role=theme]').getByText('Тёмная', { exact: true }).click();
      assert.equal(await bg(), DARK, 'тёмная, хотя телефон в светлой');
      await page.locator('[data-role=theme]').getByText('Как в системе', { exact: true }).click();
      assert.equal(await bg(), LIGHT);
      await page.emulateMedia({ colorScheme: 'dark' });
      assert.equal(await bg(), DARK, 'сменили тему телефона — приложение следом');
      assert.deepEqual(app.log.consoleErrors, []);
      assert.deepEqual(await app.cspViolations(), []);
    } finally {
      await app.context.close();
    }
  });
});
