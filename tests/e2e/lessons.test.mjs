// Подшаг 5в: Занятия — в настоящем Chromium. Четверг 26 ноября 2026, 10:00 по Москве.
// Кружки создаются через форму на экране, отметки — через полосу недели.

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

async function addChild(page, name = 'Маша') {
  await page.evaluate(async (name) => {
    const { getStore } = await import('./js/data/index.js');
    await getStore().transact((tx) => tx.create('children', { name, kind: 'school' }));
  }, name);
}

async function openLessons(page) {
  await page.getByRole('button', { name: 'Занятия', exact: true }).click();
  await page.locator('[data-screen=lessons]').waitFor();
}

const DAY = { 1: 'Понедельник', 2: 'Вторник', 3: 'Среда', 4: 'Четверг', 5: 'Пятница', 6: 'Суббота', 7: 'Воскресенье' };

/** Заполняет и сохраняет форму кружка. */
async function createClubViaForm(page, { title, type = 'month', price, payDay, packageSize, start, days }) {
  await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
  const form = page.locator('dialog[open]');
  await form.getByLabel('Название').fill(title);
  if (type === 'package') await form.getByText('Пакет занятий', { exact: true }).click();
  if (type === 'postpay') await form.getByText('По итогам месяца', { exact: true }).click();
  await form.getByLabel('Цена, ₽').fill(price);
  if (payDay) await form.getByLabel('День оплаты').fill(String(payDay));
  if (packageSize) await form.getByLabel('Занятий в пакете').fill(String(packageSize));
  await form.getByLabel('Дата начала').fill(start);
  for (const [wd, time] of days) {
    await form.getByLabel(DAY[wd], { exact: true }).check();
    await form.getByLabel(`Время, ${DAY[wd].toLowerCase()}`).fill(time);
  }
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
}

const balanceOf = (page, title) => text(page.locator('[data-role=clubs] .row', { hasText: title }).locator('[data-role=balance]'));
const weekTitle = (page) => text(page.locator('[data-role=week-title]'));

async function goToDay(page, date) {
  // Листаем недели, пока нужная дата не появится в полосе.
  for (let i = 0; i < 10 && (await page.locator(`.week__day[data-date="${date}"]`).count()) === 0; i++) {
    const shown = await page.locator('.week__day').first().getAttribute('data-date');
    await page.getByRole('button', { name: date < shown ? 'Предыдущая неделя' : 'Следующая неделя' }).click();
  }
  await page.locator(`.week__day[data-date="${date}"]`).click();
}

const mark = (page, club, label) => page.locator('[data-role=day-lessons]').getByRole('button', { name: `${label}: ${club}`, exact: true });

async function clubPayments(page, title) {
  return page.evaluate(async (title) => {
    const { getStore } = await import('./js/data/index.js');
    const s = getStore();
    const club = s.all('clubs').find((c) => c.title === title);
    return s.all('payments').filter((p) => p.clubId === club.id).map((p) => ({ month: p.clubMonth, due: p.dueDate, amount: p.amount, paid: p.paidDate, edited: p.amountEdited })).sort((a, b) => a.due.localeCompare(b.due));
  }, title);
}

describe('неделя и отметки', () => {
  test('абонемент через экран (решение 91 вместо К2): «не оплачен» → оплата 3 ноября → «до 2 декабря»; «Был» срок не меняет; «Не был» → «Продлить абонемент?» → дата в форме кружка', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      assert.equal(await weekTitle(page), '23–29 ноября');
      assert.equal(await text(page.locator('[data-role=day-title]')), 'Сегодня, 26 ноября');
      await createClubViaForm(page, { title: 'Шахматы', price: '4 000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      assert.equal(await text(page.locator('.toast')), 'Кружок добавлен');
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент не оплачен');
      assert.equal(await text(page.locator('[data-role=clubs] .row__meta')), 'Маша · Вт, Чт · 17:00');

      // Дни с занятиями отмечены в полосе, сегодня выделено.
      const hasLesson = await page.locator('.week__day.has-lesson').evaluateAll((els) => els.map((e) => e.dataset.date));
      assert.deepEqual(hasLesson, ['2026-11-24', '2026-11-26']);
      assert.equal(await page.locator('.week__day.is-today').getAttribute('data-date'), '2026-11-26');

      // Без оплаты «Не был» ни о чём не спрашивает.
      await goToDay(page, '2026-11-03');
      assert.equal(await weekTitle(page), '2–8 ноября');
      await mark(page, 'Шахматы', 'Не был').click();
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await page.locator('[data-role=absence-note]').count(), 0, 'у абонемента подписи о списании нет');
      await mark(page, 'Шахматы', 'Был').click();
      assert.equal(await mark(page, 'Шахматы', 'Был').getAttribute('aria-pressed'), 'true');

      // Оплата ноября 3 ноября: месяц с даты оплаты.
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const { markPaid } = await import('./js/domain/actions.js');
        const store = getStore();
        const nov = store.all('payments').find((p) => p.clubMonth === '2026-11');
        await store.transact((tx) => markPaid(tx, nov.id, '2026-11-03'));
      });
      await goToDay(page, '2026-11-05');
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент до 2 декабря · осталось 6 дней');
      await mark(page, 'Шахматы', 'Был').click();
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент до 2 декабря · осталось 6 дней', '«Был» срок не меняет');

      // «Не был» → «Продлить абонемент?» → «Нет»: отметка стоит, срок прежний.
      await goToDay(page, '2026-11-10');
      await mark(page, 'Шахматы', 'Не был').click();
      const ask = page.getByRole('dialog', { name: 'Продлить абонемент?' });
      assert.equal(await text(ask.locator('.sheet__text')), 'Занятие пропущено. Сейчас абонемент действует до 2 декабря — дату окончания можно перенести.');
      await ask.getByRole('button', { name: 'Нет' }).click();
      assert.equal(await mark(page, 'Шахматы', 'Не был').getAttribute('aria-pressed'), 'true');
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент до 2 декабря · осталось 6 дней');
      // Снять «Не был» — без вопроса.
      await mark(page, 'Шахматы', 'Не был').click();
      assert.equal(await page.getByRole('dialog').count(), 0);

      // Снова «Не был» → «Изменить дату»: форма кружка, поле срока в фокусе.
      await mark(page, 'Шахматы', 'Не был').click();
      await ask.getByRole('button', { name: 'Изменить дату' }).click();
      const form = page.getByRole('dialog', { name: 'Кружок' });
      const until = form.getByLabel('Абонемент действует до');
      assert.equal(await until.inputValue(), '2026-12-02');
      assert.equal(await page.evaluate(() => document.activeElement?.name), 'abonementUntil');
      await until.fill('2026-11-01');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(form.locator('.field--error .field__error')), 'Не раньше 3 ноября');
      await until.fill('2026-12-09');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент до 9 декабря · осталось 13 дней');

      // Неделя до начала кружка — занятий нет.
      await goToDay(page, '2026-10-27');
      assert.equal(await page.getByText('В этот день занятий нет').count(), 1);
      await assertClean(app);
    });
  });

  test('будущие дни: «Был» и «Не был» нельзя, «Отменено» заранее можно (решение 103); перенос одного занятия (решение 104)', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Шахматы', price: '4000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      await goToDay(page, '2026-12-01');
      const day = page.locator('[data-role=day-lessons]');
      assert.equal(await day.locator('.row__title').textContent(), 'Шахматы');
      assert.equal(await mark(page, 'Шахматы', 'Был').count(), 0);
      assert.equal(await mark(page, 'Шахматы', 'Не был').count(), 0);
      assert.equal(await page.getByText('Отметить «Был» или «Не был» можно в день занятия').count(), 1);
      await mark(page, 'Шахматы', 'Отменено').click();
      assert.equal(await mark(page, 'Шахматы', 'Отменено').getAttribute('aria-pressed'), 'true');
      assert.equal(await text(day.locator('[data-role=cancelled-note]')), 'Занятие отменено — не считается ни пропуском, ни посещением');
      assert.equal(await day.getByRole('button', { name: 'Перенести: Шахматы' }).count(), 0, 'отменённое не переносится');
      await mark(page, 'Шахматы', 'Отменено').click();
      assert.equal(await mark(page, 'Шахматы', 'Отменено').getAttribute('aria-pressed'), 'false');

      // Перенос вторника 1 декабря на среду 2 декабря, 19:00.
      await day.getByRole('button', { name: 'Перенести: Шахматы' }).click();
      const sheet = page.getByRole('dialog', { name: 'Перенести занятие' });
      assert.equal(await text(sheet.locator('[data-role=move-from]')), 'Шахматы · по графику 1 декабря (вт), 17:00');
      await sheet.getByLabel('Дата').fill('2026-12-03');
      await sheet.getByRole('button', { name: 'Перенести' }).click();
      assert.equal(await text(page.locator('.toast')), 'В этот день у кружка уже есть занятие');
      await sheet.getByLabel('Дата').fill('2026-12-02');
      await sheet.getByLabel('Время').fill('19:00');
      await sheet.getByRole('button', { name: 'Перенести' }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      assert.equal(await text(day.locator('[data-role=moved-to]')), 'Перенесено на 2 декабря (ср), 19:00');
      assert.equal(await page.locator('.week__day[data-date="2026-12-01"]').evaluate((el) => el.classList.contains('has-lesson')), false);
      assert.equal(await page.locator('.week__day[data-date="2026-12-02"]').evaluate((el) => el.classList.contains('has-lesson')), true);
      await goToDay(page, '2026-12-02');
      assert.equal(await text(day.locator('.row__time')), '19:00');
      assert.equal(await text(day.locator('[data-role=moved-from]')), 'Перенесено с 1 декабря');
      await goToDay(page, '2026-12-08');
      assert.equal(await text(day.locator('.row__time')), '17:00', 'следующий вторник по графику');
      // Вернуть по графику.
      await goToDay(page, '2026-12-02');
      await day.getByRole('button', { name: 'Перенести: Шахматы' }).click();
      await page.getByRole('dialog', { name: 'Перенести занятие' }).getByRole('button', { name: 'Вернуть по графику' }).click();
      assert.equal(await text(page.locator('.toast')), 'Занятие по графику');
      assert.equal(await text(page.locator('[data-role=day-lessons], .card.empty__text').first()), 'В этот день занятий нет');
      await goToDay(page, '2026-11-26');
      assert.equal(await mark(page, 'Шахматы', 'Был').count(), 1, 'сегодня — можно');
      await assertClean(app);
    });
  });

  test('преподаватель, место, кабинет (решение 103): в форме, в окне кружка, кабинет — в строке занятия', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
      const form = page.locator('dialog[open]');
      await form.getByLabel('Название').fill('Шахматы');
      await form.getByLabel('Цена, ₽').fill('4000');
      await form.getByLabel('День оплаты').fill('5');
      await form.getByLabel('Дата начала').fill('2026-11-03');
      await form.getByLabel('Четверг', { exact: true }).check();
      await form.getByLabel('Время, четверг').fill('17:00');
      await form.getByLabel('Кабинет').fill('1'.repeat(21));
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(form.locator('.field__error:not([hidden])')), 'Не длиннее 20 символов');
      await form.getByLabel('Преподаватель').fill(XSS);
      await form.getByLabel('Место').fill('ул. Ленина, 5');
      await form.getByLabel('Кабинет').fill('12');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      assert.equal(await text(page.locator('[data-role=day-lessons] .row__meta')), 'Маша · каб. 12');
      await page.locator('[data-role=clubs] .row').first().click();
      const details = page.locator('dialog[open] .details__list');
      const value = async (label) => text(details.locator('.details__row', { has: page.getByText(label, { exact: true }) }).locator('dd'));
      assert.equal(await value('Преподаватель'), XSS, 'показано как текст');
      assert.equal(await value('Место'), 'ул. Ленина, 5');
      assert.equal(await value('Кабинет'), '12');
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      assert.equal(await page.locator('dialog[open]').getByLabel('Кабинет').inputValue(), '12');
      await assertClean(app);
    });
  });

  test('комментарий кружка (решение 118): до 200 знаков, в окне кружка, под занятием в «Занятиях» и на Главной', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
      const form = page.locator('dialog[open]');
      await form.getByLabel('Название').fill('Бассейн');
      await form.getByLabel('Цена, ₽').fill('4000');
      await form.getByLabel('День оплаты').fill('5');
      await form.getByLabel('Дата начала').fill('2026-11-03');
      await form.getByLabel('Четверг', { exact: true }).check();
      await form.getByLabel('Время, четверг').fill('17:00');
      await form.getByLabel('Кабинет').fill('3');
      await form.getByLabel('Комментарий').fill('я'.repeat(201));
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(form.locator('.field__error:not([hidden])')), 'Не длиннее 200 символов');
      await form.getByLabel('Комментарий').fill(`Шапочка, очки\n${XSS}`);
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      const want = `Шапочка, очки ${XSS}`; // перевод строки — пробел, разметка — текстом
      assert.equal(await text(page.locator('[data-role=day-lessons] .row__meta')), 'Маша · каб. 3', 'кабинет — отдельно');
      assert.equal(await text(page.locator('[data-role=day-lessons] [data-role=lesson-comment]')), want);
      await page.locator('[data-role=clubs] .row').first().click();
      const details = page.locator('dialog[open] .details__list');
      assert.equal(await text(details.locator('.details__row', { has: page.getByText('Комментарий', { exact: true }) }).locator('dd')), want);
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      assert.equal(await page.locator('dialog[open]').getByLabel('Комментарий').inputValue(), want);
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Главная' }).click();
      assert.equal(await text(page.locator('.row--lesson [data-role=lesson-comment]')), want);
      await assertClean(app);
    });
  });
});

describe('кружки', () => {
  test('К3 через экран: пакет 8 за 3 200 ₽ — «пакет не оплачен», оплата, три «Был» → «осталось 5 из 8»; «+ Пакет»', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Рисование', type: 'package', price: '3 200', packageSize: 8, start: '2026-11-02', days: [[1, '16:00'], [3, '16:00']] });
      assert.equal(await balanceOf(page, 'Рисование'), 'пакет не оплачен');
      const pays = await clubPayments(page, 'Рисование');
      assert.deepEqual(pays.map((p) => [p.due, p.amount]), [['2026-11-02', 320000]]);

      // Оплата пакета — через Оплаты.
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      await page.locator('.row', { hasText: 'Рисование' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Отметить оплаченным' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Отметить оплаченным' }).click();
      await openLessons(page);
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 8 из 8');
      for (const d of ['2026-11-02', '2026-11-04', '2026-11-09']) {
        await goToDay(page, d);
        await mark(page, 'Рисование', 'Был').click();
      }
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 5 из 8');
      // Решение 82 для пакета: «Не списывать» — занятие остаётся в пакете, «Списать» — вычитается.
      const ask = page.getByRole('dialog', { name: 'Списать занятие с пакета?' });
      await goToDay(page, '2026-11-11');
      await mark(page, 'Рисование', 'Не был').click();
      await ask.getByRole('button', { name: 'Не списывать' }).click();
      assert.equal(await text(page.locator('[data-role=absence-note]')), 'Не был · занятие осталось в пакете');
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 5 из 8');
      await goToDay(page, '2026-11-16');
      await mark(page, 'Рисование', 'Не был').click();
      await ask.getByRole('button', { name: 'Списать' }).click();
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 4 из 8');
      await mark(page, 'Рисование', 'Не был').click();
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 5 из 8');

      await page.locator('[data-role=clubs] .row', { hasText: 'Рисование' }).click();
      assert.equal(await text(page.locator('dialog[open] [data-role=club-balance]')), 'осталось 5 из 8');
      await page.locator('dialog[open]').getByRole('button', { name: '+ Пакет' }).click();
      assert.equal(await text(page.locator('.toast')), 'Пакет добавлен в оплаты');
      assert.deepEqual((await clubPayments(page, 'Рисование')).map((p) => [p.due, p.paid]), [['2026-11-02', '2026-11-26'], ['2026-11-26', null]]);
      assert.equal(await balanceOf(page, 'Рисование'), 'осталось 5 из 8', 'неоплаченный пакет не добавляет занятий');
      await assertClean(app);
    });
  });

  test('К4 через экран: без дублей после перезапусков; смена цены не трогает ручную сумму', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Шахматы', price: '4 000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      for (let i = 0; i < 3; i++) {
        await page.reload();
        await page.locator('.tabbar').waitFor();
      }
      assert.deepEqual((await clubPayments(page, 'Шахматы')).map((p) => p.month), ['2026-11', '2026-12', '2027-01']);

      // Ручная сумма декабря через форму платежа.
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      await page.locator('details.later summary').click().catch(() => {});
      await page.locator('.row', { hasText: 'Шахматы' }).nth(1).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      await page.locator('dialog[open]').getByLabel('Сумма, ₽').fill('3 500');
      await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить' }).click();

      // Новая цена кружка.
      await openLessons(page);
      await page.locator('[data-role=clubs] .row', { hasText: 'Шахматы' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      const form = page.locator('dialog[open]');
      assert.equal(await form.getByLabel('Абонемент на месяц').isDisabled(), false, 'тип оплаты меняется с подтверждением (решение 97)');
      assert.equal(await form.getByLabel('Ребёнок').isDisabled(), true);
      await form.getByLabel('Цена, ₽').fill('4 500');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await clubPayments(page, 'Шахматы')).map((p) => [p.month, p.amount, p.edited]),
        [['2026-11', 450000, false], ['2026-12', 350000, true], ['2027-01', 450000, false]]);
      await assertClean(app);
    });
  });

  test('К5 через экран: старт 20 ноября, день оплаты 5-е — первый срок 20 ноября', async () => {
    await withApp({ time: '2026-11-10T07:00:00Z' }, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Плавание', price: '2 000', payDay: 5, start: '2026-11-20', days: [[5, '10:00']] });
      assert.deepEqual((await clubPayments(page, 'Плавание')).map((p) => p.due), ['2026-11-20', '2026-12-05', '2027-01-05']);
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      assert.equal(await text(page.locator('.row', { hasText: 'Плавание' }).first().locator('[data-role=due]')), 'осталось 10 дней');
      await assertClean(app);
    });
  });

  test('форма кружка: ошибки после попытки сохранить, переключение типа оплаты, вредное название — текстом', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
      const form = page.locator('dialog[open]');
      assert.equal(await form.locator('.field__error:visible').count(), 0);
      assert.equal(await form.getByLabel('День оплаты').isVisible(), true);
      assert.equal(await form.getByLabel('Занятий в пакете').isVisible(), false);
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain),
        ['Введите название', 'Введите цену, например 4 000', 'День оплаты от 1 до 28', 'Выберите хотя бы один день']);

      await form.getByLabel('Название').fill(XSS);
      await form.getByLabel('Цена, ₽').fill('1500');
      await form.getByLabel('День оплаты').fill('29');
      await form.getByLabel('Среда', { exact: true }).check();
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain),
        ['День оплаты от 1 до 28', 'Укажите время для каждого выбранного дня']);

      await form.getByText('Пакет занятий', { exact: true }).click();
      assert.equal(await form.getByLabel('День оплаты').isVisible(), false);
      assert.equal(await form.getByLabel('Занятий в пакете').isVisible(), true);
      await form.getByLabel('Занятий в пакете').fill('100');
      await form.getByLabel('Время, среда').fill('18:30');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.deepEqual((await form.locator('.field__error:visible').allTextContents()).map(plain), ['Занятий в пакете от 1 до 99']);
      await form.getByLabel('Занятий в пакете').fill('4');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Кружок добавлен');
      const row = page.locator('[data-role=clubs] .row').first();
      assert.equal(await text(row.locator('.row__title')), XSS);
      assert.equal(await row.locator('img').count(), 0);
      assert.equal(await text(row.locator('.row__meta')), 'Маша · Ср · 18:30');
      await assertClean(app);
    });
  });

  test('архивирование: подтверждение с числом и суммой; удаляются будущие неоплаченные; кружок уходит из расписания', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Шахматы', price: '4 000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      await page.locator('[data-role=clubs] .row', { hasText: 'Шахматы' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'В архив' }).click();
      const confirm = page.locator('dialog[open]').last();
      assert.equal(await text(confirm.locator('h2')), 'Отправить «Шахматы» в архив?');
      assert.equal(await text(confirm.locator('.sheet__text')),
        'Будут удалены 2 платежа на сумму 8 000 ₽. Удаляются неоплаченные платежи со сроком сегодня и позже; просроченные и оплаченные останутся.');
      await confirm.getByRole('button', { name: 'В архив' }).click();
      assert.equal(await text(page.locator('.toast')), 'Кружок в архиве');
      assert.equal(await page.getByText('Кружков пока нет. Добавьте кнопкой «+ Добавить» → «Кружок».').count(), 1);
      assert.equal(await text(page.locator('details.later summary')), 'Архив (1)');
      assert.deepEqual((await clubPayments(page, 'Шахматы')).map((p) => p.month), ['2026-11'], 'просроченный ноябрь остался');
      assert.equal(await page.locator('[data-role=day-lessons]').count(), 0, 'в расписании дня его нет');
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await page.getByText('Сегодня занятий нет').count(), 1);
      await assertClean(app);
    });
  });
});

test('решение 99: «По итогам месяца» через экран — платёж за прошлый месяц, «Не был» без вопросов, сумма по квитанции при оплате', async () => {
  await withApp({ time: '2026-12-04T07:00:00Z' }, async (app) => {
    const { page } = app;
    await addChild(page);
    await openLessons(page);
    await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
    const form = page.locator('dialog[open]');
    assert.equal(await text(form.locator('.field', { has: page.getByLabel('День оплаты') }).locator('.field__hint')), 'Число месяца от 1 до 28');
    await form.getByText('По итогам месяца', { exact: true }).click();
    assert.equal(await form.getByLabel('День оплаты').isVisible(), true);
    assert.equal(await form.getByLabel('Занятий в пакете').isVisible(), false);
    assert.equal(await text(form.locator('.field', { has: page.getByLabel('День оплаты') }).locator('.field__hint')),
      'До какого числа следующего месяца платить по квитанции, от 1 до 28');
    await page.keyboard.press('Escape');
    await createClubViaForm(page, { title: 'Робототехника', type: 'postpay', price: '3 000', payDay: 9, start: '2026-11-02', days: [[1, '15:00']] });
    assert.equal(await balanceOf(page, 'Робототехника'), 'в декабре: 0 занятий · за ноябрь — до 9 декабря');
    assert.deepEqual(await clubPayments(page, 'Робототехника'), [{ month: '2026-11', due: '2026-12-09', amount: 300000, paid: null, edited: false }]);
    await page.locator('[data-role=clubs] .row', { hasText: 'Робототехника' }).click();
    assert.equal(await page.locator('dialog[open]').getByText('По итогам месяца', { exact: true }).count(), 1);
    await page.keyboard.press('Escape');

    // «Не был» — без вопросов и без подписи; «Был» в декабре считается.
    await goToDay(page, '2026-11-30');
    await mark(page, 'Робототехника', 'Не был').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await mark(page, 'Робототехника', 'Не был').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-role=absence-note]').count(), 0);
    await mark(page, 'Робототехника', 'Был').click();
    assert.equal(await balanceOf(page, 'Робототехника'), 'в декабре: 0 занятий · за ноябрь — до 9 декабря', 'ноябрь не в счёт декабря');

    // Оплата на Главной: сумму можно поправить по квитанции.
    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    assert.equal(await text(page.locator('.pay-card__title')), 'Робототехника');
    assert.match(plain((await page.locator('.pay-card__due').textContent()).replace(/\s/g, ' ')), /^до 9 декабря/);
    await page.locator('.pay-card').getByRole('button', { name: 'Оплатить' }).click();
    const sheet = page.locator('dialog[open]');
    assert.equal(await sheet.getByLabel('Сумма, ₽').inputValue(), '3 000');
    await sheet.getByLabel('Сумма, ₽').fill('0');
    await sheet.getByRole('button', { name: 'Отметить оплаченным' }).click();
    assert.equal(await text(sheet.locator('.field__error:not([hidden])')), 'Сумма должна быть больше нуля');
    await sheet.getByLabel('Сумма, ₽').fill('2 250');
    await sheet.getByRole('button', { name: 'Отметить оплаченным' }).click();
    assert.equal(await text(page.locator('.toast')), 'Платёж отмечен оплаченным');
    assert.deepEqual(await clubPayments(page, 'Робототехника'), [{ month: '2026-11', due: '2026-12-09', amount: 225000, paid: '2026-12-04', edited: true }]);
    await openLessons(page);
    assert.equal(await balanceOf(page, 'Робототехника'), 'в декабре: 0 занятий');
    await assertClean(app);
  });
});

test('решение 105: новый график с выбранной даты через форму — до неё прежний', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await addChild(page);
    await openLessons(page);
    await createClubViaForm(page, { title: 'Шахматы', price: '4000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
    const edit = async () => {
      await page.locator('[data-role=clubs] .row', { hasText: 'Шахматы' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      return page.getByRole('dialog', { name: 'Кружок' });
    };
    let form = await edit();
    const from = form.getByLabel('Новый график действует с');
    assert.equal(await from.isVisible(), false, 'график не меняли — поля нет');
    await form.getByLabel('Вторник', { exact: true }).uncheck();
    await form.getByLabel('Понедельник', { exact: true }).check();
    await form.getByLabel('Время, понедельник').fill('16:00');
    assert.equal(await from.isVisible(), true);
    assert.equal(await from.inputValue(), '2026-11-26', 'по умолчанию — сегодня');
    await from.fill('2026-12-14');
    await form.getByRole('button', { name: 'Сохранить' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    assert.equal(await text(page.locator('[data-role=clubs] .row__meta')), 'Маша · Вт, Чт · 17:00', 'сегодня ещё прежний');
    await page.locator('[data-role=clubs] .row', { hasText: 'Шахматы' }).click();
    const details = page.locator('dialog[open] .details__list');
    const value = async (label) => text(details.locator('.details__row', { has: page.getByText(label, { exact: true }) }).locator('dd'));
    assert.equal(await value('График'), 'Пн 16:00, Чт 17:00 (с 14 декабря)');
    assert.equal(await value('Прежний график'), 'Вт, Чт · 17:00 (до 13 декабря)');
    await page.keyboard.press('Escape');
    await goToDay(page, '2026-12-08');
    assert.equal(await text(page.locator('[data-role=day-lessons] .row__time')), '17:00', 'вторник до смены — по прежнему');
    await goToDay(page, '2026-12-14');
    assert.equal(await text(page.locator('[data-role=day-lessons] .row__time')), '16:00', 'понедельник после смены');
    await goToDay(page, '2026-12-15');
    assert.equal(await page.locator('[data-role=day-lessons]').count(), 0, 'вторник после смены — нет');
    // Вернули прежний набор дней — поля снова нет.
    form = await edit();
    await form.getByLabel('Понедельник', { exact: true }).uncheck();
    await form.getByLabel('Четверг', { exact: true }).uncheck();
    assert.equal(await form.getByLabel('Новый график действует с').isVisible(), true);
    await form.getByLabel('Понедельник', { exact: true }).check();
    await form.getByLabel('Четверг', { exact: true }).check();
    await form.getByLabel('Время, четверг').fill('17:00');
    assert.equal(await form.getByLabel('Новый график действует с').isVisible(), false);
    await assertClean(app);
  });
});

test('решение 106: болезнь ребёнка через «Ещё» — занятий нет, на Главной и в «Занятиях» подпись; предложение продлить абонемент', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await addChild(page);
    await openLessons(page);
    await createClubViaForm(page, { title: 'Шахматы', price: '4000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
    // Абонемент оплачен 3 ноября — до 2 декабря.
    await page.evaluate(async () => {
      const { getStore } = await import('./js/data/index.js');
      const { markPaid } = await import('./js/domain/actions.js');
      const s = getStore();
      const nov = s.all('payments').find((p) => p.clubMonth === '2026-11');
      await s.transact((tx) => markPaid(tx, nov.id, '2026-11-03'));
    });
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=children] .row', { hasText: 'Маша' }).click();
    const details = page.locator('dialog[open]');
    assert.match(await text(details.locator('[data-role=child-breaks]')), /Пока нет/);
    await details.getByRole('button', { name: '+ Каникулы или болезнь' }).click();
    const form = page.getByRole('dialog', { name: 'Маша: каникулы или болезнь' });
    assert.equal(await form.getByLabel('Болезнь', { exact: true }).isChecked(), true, 'по умолчанию — болезнь');
    await form.getByLabel('С', { exact: true }).fill('2026-11-24');
    await form.getByLabel('По', { exact: true }).fill('2026-11-20');
    await form.getByRole('button', { name: 'Сохранить' }).click();
    assert.equal(await text(form.locator('.field__error:not([hidden])')), 'Не раньше начала');
    await form.getByLabel('По', { exact: true }).fill('2026-11-27');
    await form.getByRole('button', { name: 'Сохранить' }).click();
    const ask = page.getByRole('dialog', { name: 'Продлить абонемент?' });
    assert.equal(await text(ask.locator('[data-role=prolong-text]')), 'Маша: болезнь 24–27 ноября. Абонемент сам не продлевается — дату окончания можно перенести.');
    await ask.getByRole('button', { name: 'Шахматы — до 2 декабря' }).click();
    const clubForm = page.getByRole('dialog', { name: 'Кружок' });
    assert.equal(await page.evaluate(() => document.activeElement?.name), 'abonementUntil', 'курсор на сроке абонемента');
    await clubForm.getByLabel('Абонемент действует до').fill('2026-12-04');
    await clubForm.getByRole('button', { name: 'Сохранить' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });

    // Главная: сегодня 26 ноября (чт) — занятия нет, подпись о болезни.
    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    assert.equal(await text(page.locator('[data-role=breaks]')), 'Маша: болезнь до 27 ноября — занятий нет');
    assert.equal(await page.getByText('Сегодня занятий нет').count(), 1);
    await openLessons(page);
    assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент до 4 декабря · осталось 8 дней');
    assert.equal(await page.locator('.week__day[data-date="2026-11-24"]').evaluate((el) => el.classList.contains('has-lesson')), false);
    assert.equal(await page.locator('.week__day[data-date="2026-11-24"]').evaluate((el) => el.classList.contains('has-unmarked')), false, 'не требует отметки');
    await goToDay(page, '2026-12-01');
    assert.equal(await page.locator('[data-role=day-lessons] .row__title').count(), 1, 'после болезни — по графику');

    // Правка и удаление периода.
    await page.getByRole('button', { name: 'Ещё', exact: true }).click();
    await page.locator('[data-role=children] .row', { hasText: 'Маша' }).click();
    await page.locator('dialog[open] [data-role=child-breaks]').getByRole('button', { name: /Болезнь/ }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
    await page.getByRole('dialog', { name: 'Удалить период?' }).getByRole('button', { name: 'Удалить' }).click();
    assert.equal(await text(page.locator('.toast')), 'Период удалён');
    await openLessons(page);
    await goToDay(page, '2026-11-24');
    assert.equal(await page.locator('.week__day[data-date="2026-11-24"]').evaluate((el) => el.classList.contains('has-lesson')), true);
    await assertClean(app);
  });
});

test('решение 107: вид «Месяц» — точки детей, неотмеченные дни, нажатие открывает день, листание месяцев, возврат к неделе', async () => {
  await withApp({}, async (app) => {
    const { page } = app;
    await addChild(page);
    await openLessons(page);
    await createClubViaForm(page, { title: 'Шахматы', price: '4000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
    await page.getByRole('button', { name: 'Месяц', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Месяц', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await text(page.locator('[data-role=month-title]')), 'Ноябрь 2026');
    assert.equal(await page.locator('.month__blank').count(), 6, '1 ноября 2026 — воскресенье');
    assert.equal(await page.locator('.month__day').count(), 30);
    const day = (d) => page.locator(`.month__day[data-date="${d}"]`);
    assert.equal(await day('2026-11-24').locator('.child-dot').count(), 1, 'вторник — занятие Маши');
    assert.equal(await day('2026-11-25').locator('.child-dot').count(), 0);
    assert.equal(await day('2026-11-02').locator('.child-dot').count(), 0, 'до начала кружка');
    assert.equal(await day('2026-11-24').evaluate((el) => el.classList.contains('has-unmarked')), true);
    assert.equal(await day('2026-11-26').evaluate((el) => el.classList.contains('is-today') && el.classList.contains('is-on')), true);
    assert.match(await day('2026-11-24').getAttribute('aria-label'), /24 ноября.*занятия: Маша.*не отмечено/);

    await day('2026-11-24').click();
    assert.equal(await day('2026-11-24').getAttribute('aria-pressed'), 'true');
    const list = page.locator('[data-role=day-lessons]');
    assert.equal(await text(list.locator('.row__title')), 'Шахматы');
    await mark(page, 'Шахматы', 'Был').click();
    assert.equal(await day('2026-11-24').evaluate((el) => el.classList.contains('has-unmarked')), false, 'после отметки метка пропала');
    assert.equal(await page.getByRole('button', { name: 'Месяц', exact: true }).getAttribute('aria-pressed'), 'true', 'вид сохраняется');

    await page.getByRole('button', { name: 'Следующий месяц' }).click();
    assert.equal(await text(page.locator('[data-role=month-title]')), 'Декабрь 2026');
    assert.equal(await page.locator('.month__day.is-on').getAttribute('data-date'), '2026-12-01');
    assert.equal(await page.locator('.month__blank').count(), 1);
    await page.getByRole('button', { name: 'Предыдущий месяц' }).click();
    await page.getByRole('button', { name: 'Предыдущий месяц' }).click();
    assert.equal(await text(page.locator('[data-role=month-title]')), 'Октябрь 2026');
    assert.equal(await page.locator('.month__day .child-dot').count(), 0, 'в октябре кружок ещё не начался');

    await page.getByRole('button', { name: 'Неделя', exact: true }).click();
    assert.equal(await page.locator('[data-role=month]').count(), 0);
    assert.equal(await page.locator('.week__day.is-on').getAttribute('data-date'), '2026-10-01', 'неделя с выбранным днём');
    await assertClean(app);
  });
});

for (const width of WIDTHS) {
  test(`ширина ${width} px: неделя, кружки, окно, форма, подтверждение — элементы ≥ 44 px, без горизонтальной прокрутки`, async () => {
    await withApp({ width, height: 800 }, async (app) => {
      const { page } = app;
      await addChild(page, 'Александра-Виктория');
      await openLessons(page);
      await createClubViaForm(page, { title: 'Шахматы и шашки для начинающих', price: '4 000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      await createClubViaForm(page, { title: 'Рисование', type: 'package', price: '3 200', packageSize: 8, start: '2026-11-02', days: [[1, '16:00'], [4, '18:30']] });
      await createClubViaForm(page, { title: 'Робототехника в школе', type: 'postpay', price: '3 000', payDay: 9, start: '2026-10-05', days: [[1, '15:00']] });
      const check = async (where) => {
        assert.deepEqual(await smallTapTargets(page), [], where);
        assert.equal(await hasHorizontalScroll(page), false, where);
      };
      await check('экран');
      await page.getByRole('button', { name: 'Месяц', exact: true }).click();
      await check('месяц');
      await page.getByRole('button', { name: 'Неделя', exact: true }).click();
      await page.locator('[data-role=clubs] .row').first().click();
      await check('окно кружка');
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      await check('форма');
      await page.keyboard.press('Escape');
      await page.locator('[data-role=clubs] .row', { hasText: 'Робототехника' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
      await check('форма «по итогам месяца»');
      await page.keyboard.press('Escape');
      await page.locator('[data-role=clubs] .row').first().click();
      await page.locator('dialog[open]').getByRole('button', { name: 'В архив' }).click();
      await check('подтверждение');
      await assertClean(app);
    });
  });
}

test('ошибка графика подсвечивает только дни без времени', async () => {
  await withApp({}, async ({ page }) => {
    await addChild(page);
    await openLessons(page);
    await page.getByRole('button', { name: '+ Добавить' }).click();
  await page.locator('[data-key=add-club]').click();
    const form = page.locator('dialog[open]');
    await form.getByLabel('Вторник', { exact: true }).check();
    await form.getByLabel('Время, вторник').fill('17:00');
    await form.getByLabel('Четверг', { exact: true }).check();
    await form.getByRole('button', { name: 'Сохранить' }).click();
    assert.equal(await form.getByLabel('Время, четверг').getAttribute('aria-invalid'), 'true');
    assert.equal(await form.getByLabel('Время, вторник').getAttribute('aria-invalid'), null);
    const red = 'rgb(179, 38, 30)';
    assert.equal(await form.getByLabel('Время, четверг').evaluate((el) => getComputedStyle(el).borderColor), red);
    assert.notEqual(await form.getByLabel('Время, вторник').evaluate((el) => getComputedStyle(el).borderColor), red);
  });
});

test('точка «есть занятия» не наезжает на число дня', async () => {
  await withApp({}, async ({ page }) => {
    await addChild(page);
    await openLessons(page);
    await createClubViaForm(page, { title: 'Шахматы', price: '4000', payDay: 5, start: '2026-11-03', days: [[2, '17:00']] });
    const gap = await page.locator('.week__day[data-date="2026-11-24"]').evaluate((el) => {
      const num = el.querySelector('.week__num').getBoundingClientRect();
      const dot = getComputedStyle(el, '::after');
      const box = el.getBoundingClientRect();
      const dotTop = box.bottom - parseFloat(dot.bottom) - parseFloat(dot.height);
      return dotTop - num.bottom;
    });
    assert.ok(gap >= 0, `точка ниже числа (зазор ${gap} px)`);
  });
});

test('подтверждение архивирования: «Будет удалён 1 платёж» в единственном числе', async () => {
  await withApp({ time: '2026-12-20T07:00:00Z' }, async ({ page }) => {
    await addChild(page);
    await openLessons(page);
    // Пакет со стартом 25 декабря: один будущий неоплаченный платёж.
    await createClubViaForm(page, { title: 'Пакетный', type: 'package', price: '3 200', packageSize: 8, start: '2026-12-25', days: [[5, '10:00']] });
    await page.locator('[data-role=clubs] .row', { hasText: 'Пакетный' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'В архив' }).click();
    assert.equal(await text(page.locator('dialog[open]').last().locator('.sheet__text')),
      'Будет удалён 1 платёж на сумму 3 200 ₽. Удаляются неоплаченные платежи со сроком сегодня и позже; просроченные и оплаченные останутся.');
  });
});

describe('решение 97: смена типа оплаты в форме кружка', () => {
  test('абонемент → пакет: подтверждение — какой платёж обновится и что удалится (решение 100); «Отмена» ничего не меняет; «Сменить» — тот же платёж за пакет, «пакет не оплачен»', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await addChild(page);
      await openLessons(page);
      await createClubViaForm(page, { title: 'Шахматы', price: '4 000', payDay: 5, start: '2026-11-03', days: [[2, '17:00'], [4, '17:00']] });
      const edit = async () => {
        await page.locator('[data-role=clubs] .row', { hasText: 'Шахматы' }).click();
        await page.locator('dialog[open]').getByRole('button', { name: 'Редактировать' }).click();
        return page.getByRole('dialog', { name: 'Кружок' });
      };
      let form = await edit();
      assert.equal(await form.getByText('Пакет занятий', { exact: true }).isEnabled(), true);
      await form.getByText('Пакет занятий', { exact: true }).click();
      assert.equal(await form.getByLabel('День оплаты').isVisible(), false);
      await form.getByLabel('Занятий в пакете').fill('8');
      await form.getByLabel('Цена, ₽').fill('3 200');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      const ask = page.getByRole('dialog', { name: 'Сменить тип оплаты?' });
      assert.equal(await text(ask.locator('.sheet__text')),
        '«Абонемент на месяц» → «Пакет занятий». Неоплаченный платёж 4 000 ₽ до 5 ноября обновится: 3 200 ₽ до 26 ноября. Другие неоплаченные платежи кружка удалятся: 2 платежа на сумму 8 000 ₽. Следующий пакет — кнопкой «+ Пакет». Оплаченные платежи и отметки посещений сохранятся.');
      const novId = await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').find((p) => p.clubMonth === '2026-11').id);
      await ask.getByRole('button', { name: 'Отмена' }).click();
      assert.equal(await page.getByRole('dialog', { name: 'Кружок' }).count(), 1, 'форма осталась открытой');
      assert.equal(await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('clubs')[0].payType), 'month');

      await page.getByRole('dialog', { name: 'Кружок' }).getByRole('button', { name: 'Сохранить' }).click();
      await ask.getByRole('button', { name: 'Сменить' }).click();
      assert.equal(await text(page.locator('.toast')), 'Тип оплаты изменён');
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await balanceOf(page, 'Шахматы'), 'пакет не оплачен');
      assert.deepEqual((await clubPayments(page, 'Шахматы')).map((p) => [p.due, p.amount]), [['2026-11-26', 320000]]);
      assert.deepEqual(await page.evaluate(async () => (await import('./js/data/index.js')).getStore().all('payments').map((p) => p.id)), [novId], 'тот же платёж, не новый');

      // И обратно: пакет → абонемент.
      form = await edit();
      await form.getByText('Абонемент на месяц', { exact: true }).click();
      await form.getByLabel('День оплаты').fill('5');
      await form.getByLabel('Цена, ₽').fill('4 000');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.match(await text(ask.locator('.sheet__text')), /^«Пакет занятий» → «Абонемент на месяц»\. Неоплаченный платёж 3 200 ₽ до 26 ноября обновится: 4 000 ₽ до 5 ноября\. Платежи абонемента/);
      await ask.getByRole('button', { name: 'Сменить' }).click();
      assert.equal(await balanceOf(page, 'Шахматы'), 'абонемент не оплачен');
      assert.deepEqual((await clubPayments(page, 'Шахматы')).map((p) => p.due), ['2026-11-05', '2026-12-05', '2027-01-05']);
      await assertClean(app);
    });
  });
});

describe('решение 120: квитанция «по итогам месяца» пришла раньше', () => {
  test('27 декабря: «Пришла квитанция за декабрь» — платёж сразу в «Оплатах», кнопка пропадает', async () => {
    await withApp({ time: '2026-12-27T07:00:00Z' }, async (app) => {
      const { page } = app;
      await addChild(page);
      await page.evaluate(async () => {
        const { getStore } = await import('./js/data/index.js');
        const { createClub } = await import('./js/domain/actions.js');
        const s = getStore();
        const c = s.all('children')[0];
        await s.transact((tx) => createClub(tx, { childId: c.id, title: 'Робототехника', payType: 'postpay', price: 300000, payDay: 9, startDate: '2026-11-02', schedule: [{ weekday: 1, time: '15:00' }] }, '2026-12-04'));
      });
      await page.reload();
      await page.locator('.tabbar').waitFor();
      await openLessons(page);
      await page.locator('[data-role=clubs] .row', { hasText: 'Робототехника' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Пришла квитанция за декабрь' }).click();
      const form = page.locator('dialog[open]');
      assert.equal(await text(form.locator('.sheet__title')), 'Квитанция за декабрь');
      assert.equal(plain(await form.getByLabel('Сумма, ₽').inputValue()), '3 000');
      assert.equal(await form.getByLabel('Оплатить до').inputValue(), '2026-12-31');
      await form.getByLabel('Сумма, ₽').fill('0');
      await form.getByRole('button', { name: 'Добавить платёж' }).click();
      assert.ok(await form.locator('.field__error:not([hidden])').count() >= 1, 'сумма ноль — ошибка');
      await form.getByLabel('Сумма, ₽').fill('2 400');
      await form.getByRole('button', { name: 'Добавить платёж' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      assert.equal(await page.locator('.toast').last().textContent(), 'Платёж за декабрь добавлен в оплаты');
      await page.locator('[data-role=clubs] .row', { hasText: 'Робототехника' }).click();
      assert.equal(await page.locator('dialog[open]').getByRole('button', { name: /Пришла квитанция/ }).count(), 0, 'за декабрь уже есть платёж');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      const rows = page.locator('.row', { hasText: 'Робототехника' });
      assert.equal(await rows.count(), 2, 'за ноябрь и за декабрь');
      assert.match(plain(await rows.filter({ hasText: '2 400' }).first().textContent()), /2 400 ₽/);
      await assertClean(app);
    });
  });
});

describe('решение 124: разовые события', () => {
  test('врач без оплаты и мастер-класс с оплатой: в дне, на Главной, в «Оплатах», в месяце; отмена и удаление', async () => {
    await withApp({ time: '2026-12-16T07:00:00Z' }, async (app) => {
      const { page } = app;
      await addChild(page);
      await page.reload();
      await page.locator('.tabbar').waitFor();
      await openLessons(page);
      await page.getByRole('button', { name: '+ Событие на 16 декабря' }).click();
      let form = page.locator('dialog[open]');
      assert.equal(await text(form.locator('.sheet__title')), 'Новое событие');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      assert.ok(await form.locator('.field__error:not([hidden])').count() >= 2, 'название и время обязательны');
      await form.getByLabel('Название').fill(XSS);
      await form.getByLabel('Время').fill('15:30');
      await form.getByLabel('Место').fill('Поликлиника № 2');
      await form.getByLabel('Комментарий').fill('Взять полис');
      assert.equal(await form.getByLabel('Сумма, ₽').isVisible(), false, 'оплата «Нет» по умолчанию');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await form.waitFor({ state: 'detached' });
      const row = page.locator('[data-role=day-lessons] .row--event');
      assert.equal(await row.count(), 1);
      assert.equal(await text(row.locator('.row__title')), `${XSS}Событие`, 'вредная строка — текстом');
      assert.match(await text(row), /Маша · Поликлиника № 2/);
      assert.equal(await text(row.locator('[data-role=event-comment]')), 'Взять полис');

      // С оплатой: срок по умолчанию — день события.
      await goToDay(page, '2026-12-23');
      await page.getByRole('button', { name: '+ Событие на 23 декабря' }).click();
      form = page.locator('dialog[open]');
      await form.getByLabel('Название').fill('Мастер-класс');
      await form.getByLabel('Время').fill('12:00');
      await form.getByText('Есть', { exact: true }).click();
      assert.equal(await form.getByLabel('Оплатить до').inputValue(), '2026-12-23');
      await form.getByLabel('Сумма, ₽').fill('1 500');
      await form.getByRole('button', { name: 'Сохранить' }).click();
      await page.locator('.toast', { hasText: 'Событие добавлено, платёж — в «Оплатах»' }).waitFor();
      assert.equal(await text(page.locator('[data-role=event-pay]')), 'Оплата: 1 500 ₽ до 23 декабря');
      assert.equal(await page.locator('[data-date="2026-12-23"].has-lesson').count(), 1, 'точка дня в неделе');

      // Месяц: точка ребёнка у 16 и 23 декабря.
      await page.getByRole('button', { name: 'Месяц', exact: true }).click();
      assert.equal(await page.locator('.month__day[data-date="2026-12-16"]').getAttribute('data-lessons'), '1');
      assert.equal(await page.locator('.month__day[data-date="2026-12-23"]').getAttribute('data-lessons'), '1');
      await page.getByRole('button', { name: 'Неделя', exact: true }).click();

      // Главная: событие сегодня.
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      assert.equal(await page.locator('[data-screen=home] .row--event').count(), 1);
      // «Оплаты»: платёж мастер-класса.
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      assert.match(plain(await page.locator('.row', { hasText: 'Мастер-класс' }).first().textContent()), /1 500 ₽/);

      // Отмена сегодняшнего события: зачёркнуто, «Поделиться» нет; вернуть.
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      await page.locator('[data-screen=home] .row--event').getByRole('button', { name: /^Подробнее/ }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Отменить событие' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      const off = page.locator('[data-screen=home] .row--event');
      assert.match(await off.getAttribute('class'), /is-off/);
      assert.equal(await off.getByRole('button', { name: /^Поделиться/ }).count(), 0);
      assert.equal(await text(off.locator('[data-role=event-cancelled]')), 'Событие отменено');

      // Удаление мастер-класса с неоплаченным платежом — платёж тоже удаляется.
      await openLessons(page);
      await goToDay(page, '2026-12-23');
      await page.locator('.row--event').getByRole('button', { name: /^Подробнее/ }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click();
      const confirm = page.locator('dialog[open]').last();
      assert.match(await text(confirm), /Неоплаченный платёж 1 500 ₽ тоже удалится/);
      await confirm.getByRole('button', { name: 'Удалить' }).click();
      await page.locator('.toast', { hasText: 'Событие удалено' }).waitFor();
      assert.equal(await page.locator('.row--event').count(), 0);
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      assert.equal(await page.locator('.row', { hasText: 'Мастер-класс' }).count(), 0);
      assert.equal(await page.evaluate(() => window.__xss ?? 0), 0);
      await assertClean(app);
    });
  });
});

describe('решение 125: «+ Добавить» — кружок или разовое событие', () => {
  test('выбор открывает форму кружка или форму события на выбранный день', async () => {
    await withApp({ time: '2026-12-16T07:00:00Z' }, async (app) => {
      const { page } = app;
      await addChild(page);
      await page.reload();
      await page.locator('.tabbar').waitFor();
      await openLessons(page);
      assert.equal(await page.getByRole('button', { name: '+ Кружок' }).count(), 0);
      await goToDay(page, '2026-12-18');
      await page.getByRole('button', { name: '+ Добавить' }).click();
      const chooser = page.locator('dialog[open]');
      assert.equal(await text(chooser.locator('.sheet__title')), 'Что добавить?');
      assert.deepEqual((await chooser.locator('.row__title').allTextContents()).map(plain), ['Кружок', 'Разовое событие']);
      assert.match(plain(await chooser.locator('[data-key=add-event-choice]').textContent()), /18 декабря/);
      await chooser.locator('[data-key=add-event-choice]').click();
      const form = page.locator('dialog[open]');
      assert.equal(await text(form.locator('.sheet__title')), 'Новое событие');
      assert.equal(await form.getByLabel('Дата').inputValue(), '2026-12-18');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '+ Добавить' }).click();
      await page.locator('[data-key=add-club]').click();
      assert.equal(await text(page.locator('dialog[open] .sheet__title')), 'Новый кружок');
      await assertClean(app);
    });
  });
});
