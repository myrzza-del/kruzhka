// Скриншоты для карточки RuStore (этап F4): настоящие экраны приложения в Chromium на
// примерных данных (только для съёмки, в приложение не попадают) → кадры 1080×1920
// с подписью-преимуществом. Запуск: node store/tools/screens.mjs → store/screenshots/.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startServer } from '../../tests/e2e/helpers.mjs';
import { emptyState } from '../../web/js/data/schema.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = `${ROOT}store/screenshots/`;
const RAW = `${OUT}raw/`;
// Среда 16 декабря 2026, 17:30 по Москве.
const NOW = '2026-12-16T14:30:00Z';
const TODAY = '2026-12-16';

/** Примерные данные: двое детей, четыре кружка с разными типами оплаты, платежи, отметки. */
async function seed(page) {
  await page.evaluate(async (today) => {
    const { getStore } = await import('./js/data/index.js');
    const { createClub, markPaid, toggleAttendance, ensureAllClubPayments } = await import('./js/domain/actions.js');
    const { lessonTime } = await import('./js/domain/clubs.js');
    const { addDays } = await import('./js/core/dates.js');
    const s = getStore();
    await s.transact((tx) => {
      tx.updateSettings({ userName: 'Анна', remindersEnabled: true, reminderTime: '19:00', reminderOffsets: [3, 1, 0] });
      const school = tx.create('institutions', { name: 'Школа № 5', type: 'school' });
      const kg = tx.create('institutions', { name: 'Детский сад «Солнышко»', type: 'kindergarten' });
      const masha = tx.create('children', { name: 'Маша', kind: 'school', group: '3 «Б»', institutionId: school.id, color: 'blue' });
      const petya = tx.create('children', { name: 'Петя', kind: 'kindergarten', group: 'Средняя', institutionId: kg.id, color: 'green' });
      const clubs = [
        createClub(tx, { childId: masha.id, title: 'Шахматы', payType: 'month', price: 4_000_00, payDay: 5, startDate: '2026-11-02', teacher: 'Ольга Петровна', room: '12', schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }] }, today),
        createClub(tx, { childId: masha.id, title: 'Английский', payType: 'package', price: 6_400_00, packageSize: 8, startDate: '2026-11-30', room: '21', schedule: [{ weekday: 1, time: '15:00' }, { weekday: 3, time: '15:00' }] }, today),
        createClub(tx, { childId: petya.id, title: 'Футбол', payType: 'postpay', price: 3_000_00, payDay: 9, startDate: '2026-10-03', place: 'Стадион «Юность»', schedule: [{ weekday: 3, time: '18:00' }, { weekday: 6, time: '11:00' }] }, '2026-10-03'),
        createClub(tx, { childId: petya.id, title: 'Рисование', payType: 'package', price: 3_200_00, packageSize: 8, startDate: '2026-11-23', room: '7', schedule: [{ weekday: 1, time: '16:00' }] }, today),
      ];
      ensureAllClubPayments(tx, today);
      for (const p of tx.all('payments')) if (p.clubId && p.dueDate <= today) markPaid(tx, p.id, p.dueDate);
      // Отметки за прошедшие дни; одно занятие (Рисование, 14 декабря) оставлено неотмеченным.
      for (const club of clubs) {
        for (let d = club.startDate; d <= today; d = addDays(d, 1)) {
          const t = lessonTime(club, d);
          if (!t || (d === today && t > '17:30')) continue;
          if (club.title === 'Рисование' && d === '2026-12-14') continue;
          const status = club.title === 'Шахматы' && d === '2026-12-03' ? 'absent' : 'present';
          toggleAttendance(tx, club.id, d, status, today);
        }
      }
      const pay = (child, title, category, amount, dueDate, extra = {}) => tx.create('payments', { title, childId: child.id, category, amount, dueDate, ...extra });
      pay(masha, 'Питание', 'school_meals', 2_150_50, '2026-12-16', { institutionId: school.id });
      pay(masha, 'Экскурсия в музей', 'one_time', 800_00, '2026-12-19');
      pay(petya, 'Сад', 'kindergarten', 3_200_00, '2026-12-20', { institutionId: kg.id });
      const books = pay(masha, 'Рабочие тетради', 'school_fee', 640_00, '2026-12-04');
      markPaid(tx, books.id, '2026-12-04');
    });
  }, TODAY);
}

async function open(browser, server, { onboarded = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 360, height: 600 }, deviceScaleFactor: 3, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  if (onboarded) {
    const state = emptyState('2026-11-01T00:00:00.000Z');
    state.settings.onboarded = true;
    await context.addInitScript((json) => { if (localStorage.getItem('kruzhka:data') === null) localStorage.setItem('kruzhka:data', json); }, JSON.stringify(state));
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(server.url);
  await page.locator(onboarded ? '.tabbar' : '.welcome').waitFor();
  return { context, page, errors };
}

const tab = (page, name) => page.getByRole('button', { name, exact: true }).click();
const settle = (page) => page.waitForTimeout(400);

const SHOTS = [
  { file: '1-home', title: 'Все платежи и кружки\nдетей в одном месте', sub: 'Что оплатить, что сегодня в расписании и итог месяца',
    take: async (page) => { await tab(page, 'Главная'); } },
  { file: '2-payments', title: 'Все платежи\nпод контролем', sub: 'Сроки, суммы и оплаченное — по каждому ребёнку',
    take: async (page) => { await tab(page, 'Оплаты'); } },
  { file: '3-lessons', title: 'Посещения —\nв одно касание', sub: 'Был, не был или отменено. Перенос занятия на другой день',
    take: async (page) => { await tab(page, 'Занятия'); } },
  { file: '4-month', title: 'Расписание всех детей\nна месяц', sub: 'Цветные точки — кто из детей занят в этот день',
    take: async (page) => { await tab(page, 'Занятия'); await page.getByRole('button', { name: 'Месяц', exact: true }).click(); } },
  { file: '5-club', title: 'Абонемент, пакет\nили оплата по итогам', sub: 'Кружка считает, сколько занятий осталось',
    take: async (page) => { await tab(page, 'Занятия'); await page.locator('[data-role=clubs] .row', { hasText: 'Английский' }).click(); } },
  { file: '6-reminders', title: 'Напомнит\nоб оплате', sub: 'За 3 дня, за день и в день оплаты — в удобное время',
    height: 'sheet', take: async (page) => { await tab(page, 'Ещё'); await page.locator('[data-role=reminder-settings]').click(); } },
  { file: '8-share', title: 'Расписание —\nбабушке в мессенджер', sub: 'Картинка с занятиями недели в одно касание',
    take: async (page) => { await tab(page, 'Занятия'); await page.getByRole('button', { name: 'Отправить расписание недели' }).click(); } },
];

const PRIVACY = { file: '7-privacy', title: 'Без рекламы\nи регистрации', sub: 'Данные хранятся только на вашем телефоне' };

/** Кадр 1080×1920: подпись сверху, экран приложения снизу. */
async function compose(browser, shot) {
  const img = (await readFile(`${RAW}${shot.file}.png`)).toString('base64');
  // Телефон в рамке по высоте помещается в кадр: высокий экран — телефон уже.
  const w = Math.min(276, Math.floor(((640 - 162 - 22) * 360) / (shot.rawHeight ?? 600)));
  const html = `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;width:360px;height:640px;overflow:hidden;background:#1f5fa6;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
    .cap{height:150px;box-sizing:border-box;padding:26px 22px 0;color:#fff;text-align:center}
    h1{margin:0;font-size:25px;line-height:1.18;font-weight:800;white-space:pre-line;letter-spacing:-0.2px}
    p{margin:10px 0 0;font-size:13.5px;line-height:1.35;opacity:.92}
    .phone{position:absolute;left:50%;top:162px;transform:translateX(-50%);width:${w}px;padding:8px;background:#0f1b2d;border-radius:30px;box-shadow:0 14px 40px rgba(0,0,0,.35)}
    .phone img{display:block;width:${w}px;border-radius:22px}
  </style><div class="cap"><h1></h1><p></p></div><div class="phone"><img src="data:image/png;base64,${img}"></div>`;
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3 });
  const page = await context.newPage();
  await page.setContent(html);
  await page.evaluate(({ title, sub }) => { document.querySelector('h1').textContent = title; document.querySelector('p').textContent = sub; }, { title: shot.title, sub: shot.sub });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}${shot.file}.png` });
  await context.close();
}

const server = await startServer();
// Русский язык браузера — чтобы поле времени показывало 19:00, как на телефоне.
const browser = await chromium.launch({ args: ['--lang=ru-RU'], env: { ...process.env, LANG: 'ru_RU.UTF-8', LANGUAGE: 'ru', LC_ALL: 'ru_RU.UTF-8' } });
await mkdir(RAW, { recursive: true });
const report = [];
try {
  const app = await open(browser, server);
  await seed(app.page);
  await app.page.reload();
  await app.page.locator('.tabbar').waitFor();
  for (const shot of SHOTS) {
    await app.page.keyboard.press('Escape');
    await app.page.setViewportSize({ width: 360, height: 600 });
    await shot.take(app.page);
    await settle(app.page);
    if (shot.height === 'sheet') {
      // Шторка целиком (замечание владельца): экран выше на высоту шторки и запас сверху.
      const h = await app.page.locator('dialog[open]').evaluate((d) => d.scrollHeight);
      await app.page.setViewportSize({ width: 360, height: Math.max(600, Math.ceil(h) + 90) });
      await settle(app.page);
    }
    shot.rawHeight = app.page.viewportSize().height;
    await app.page.screenshot({ path: `${RAW}${shot.file}.png` });
  }
  report.push(`ошибки страницы: ${JSON.stringify(app.errors)}`);
  await app.context.close();

  const fresh = await open(browser, server, { onboarded: false });
  await settle(fresh.page);
  await fresh.page.screenshot({ path: `${RAW}${PRIVACY.file}.png` });
  await fresh.context.close();

  for (const shot of [...SHOTS, PRIVACY]) await compose(browser, shot);
  await writeFile(`${OUT}README.txt`, 'Кадры 1080×1920 для RuStore. Пересобрать: node store/tools/screens.mjs\nraw/ — исходные экраны приложения (ширина 360, масштаб 3).\n');
} finally {
  await browser.close();
  await server.close();
}
console.log(report.join('\n'));
