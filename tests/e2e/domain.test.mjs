// Шаг 4: предметная логика в настоящем браузере с подставленными часами.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, seedOnboarded, startServer } from './helpers.mjs';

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

async function openAt(context, isoUtc) {
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date(isoUtc));
  await page.goto(server.url);
  await page.locator('.tabbar').waitFor();
  await page.evaluate(async () => {
    const { getBackground } = await import('./js/data/index.js');
    await getBackground().idle();
  });
  return { page, errors };
}

const call = (page, fn, arg) => page.evaluate(fn, arg);

test('К2, К4, К5, К8 в браузере: перезапуски, автоплатежи, напоминания перепланируются', async () => {
  const context = await browser.newContext({ timezoneId: 'Europe/Moscow', locale: 'ru-RU' });
  await seedOnboarded(context);
  try {
    // 10 ноября 2026, 10:00 по Москве.
    let { page, errors } = await openAt(context, '2026-11-10T07:00:00Z');
    const ids = await call(page, async () => {
      const { getStore, getBackground } = await import('./js/data/index.js');
      const { createClub, toggleAttendance } = await import('./js/domain/actions.js');
      const { parseMoney } = await import('./js/core/money.js');
      const store = getStore();
      await store.transact((tx) => tx.updateSettings({ remindersEnabled: true }));
      const child = await store.transact((tx) => tx.create('children', { name: 'Маша', kind: 'school' }));
      const chess = await store.transact((tx) => createClub(tx, {
        childId: child.id, title: 'Шахматы', payType: 'month', price: parseMoney('4 000'), payDay: 5, startDate: '2026-11-03',
        schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }],
      }, '2026-11-10'));
      const late = await store.transact((tx) => createClub(tx, {
        childId: child.id, title: 'Плавание', payType: 'month', price: parseMoney('100,50'), payDay: 5, startDate: '2026-11-20',
        schedule: [{ weekday: 5, time: '10:00' }],
      }, '2026-11-10'));
      for (const d of ['2026-11-03', '2026-11-05']) await store.transact((tx) => toggleAttendance(tx, chess.id, d, 'present', '2026-11-10'));
      await getBackground().idle();
      return { chess: chess.id, late: late.id };
    });

    // Три перезагрузки страницы — как три перезапуска приложения.
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await page.locator('.tabbar').waitFor();
    }
    await call(page, async () => (await import('./js/data/index.js')).getBackground().idle());

    const state = await call(page, async ({ chess, late }) => {
      const { getStore } = await import('./js/data/index.js');
      const { getPlatform } = await import('./js/platform/index.js');
      const { clubBalance, balanceText } = await import('./js/domain/clubs.js');
      const { monthSummary } = await import('./js/domain/payments.js');
      const { formatMoney } = await import('./js/core/money.js');
      const store = getStore();
      const payments = store.all('payments');
      const data = { attendance: store.all('attendance'), payments };
      const pending = await getPlatform().notifications.getPending();
      const s = monthSummary(payments, '2026-11-10');
      return {
        chessMonths: payments.filter((p) => p.clubId === chess).map((p) => p.clubMonth).sort(),
        lateDue: payments.filter((p) => p.clubId === late).map((p) => p.dueDate).sort(),
        balance: balanceText(clubBalance(store.get('clubs', chess), data, '2026-11-10')),
        pendingCount: pending.length,
        allFuture: pending.every((t) => t.at > '2026-11-10T10:00'),
        sample: pending.find((t) => t.at === '2026-11-17T19:00')?.text.replace(/ /g, ' '),
        left: formatMoney(s.left).replace(/ /g, ' '),
      };
    }, ids);
    assert.deepEqual(state.chessMonths, ['2026-11', '2026-12', '2027-01'], 'К4: без дублей после перезапусков');
    assert.deepEqual(state.lateDue, ['2026-11-20', '2026-12-05', '2027-01-05'], 'К5');
    assert.equal(state.balance, 'абонемент не оплачен', 'К2 по решению 91: абонемент считается по дням с даты оплаты');
    assert.ok(state.pendingCount > 0, 'напоминания перепланированы после перезапуска');
    assert.ok(state.allFuture, 'К8: только будущие моменты');
    assert.equal(state.sample, 'Платёж: Плавание · через 3 дня · 100,50 ₽');
    assert.equal(state.left, '4 100,50 ₽', 'итог по копейкам: просроченный ноябрь шахмат + ноябрь плавания');
    assert.deepEqual(errors, []);
    await page.close();

    // Прошло три недели: 1 декабря. Новый месяц добавляет ровно один платёж на кружок.
    ({ page, errors } = await openAt(context, '2026-12-01T07:00:00Z'));
    const dec = await call(page, async ({ chess }) => {
      const { getStore } = await import('./js/data/index.js');
      return getStore().all('payments').filter((p) => p.clubId === chess).map((p) => p.clubMonth).sort();
    }, ids);
    assert.deepEqual(dec, ['2026-11', '2026-12', '2027-01', '2027-02']);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
