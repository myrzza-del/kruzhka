// Общие средства для проверок в настоящем браузере (Chromium через Playwright).
// Сервер нужен только тестам: ES-модули не загружаются по file://.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB_ROOT = fileURLToPath(new URL('../../web/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export async function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = normalize(join(WEB_ROOT, path.endsWith('/') ? path + 'index.html' : path));
      if (!file.startsWith(WEB_ROOT.endsWith(sep) ? WEB_ROOT : WEB_ROOT + sep)) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => server.close(r)) };
}

/**
 * Состояние «первый запуск пройден»: пустые данные с onboarded = true. Кладётся в
 * localStorage до загрузки страницы, только если данных ещё нет.
 */
export async function seedOnboarded(context, settings = {}) {
  const { emptyState } = await import('../../web/js/data/schema.js');
  const state = emptyState('2026-01-01T00:00:00.000Z');
  Object.assign(state.settings, { onboarded: true }, settings);
  await context.addInitScript((json) => {
    if (localStorage.getItem('kruzhka:data') === null) localStorage.setItem('kruzhka:data', json);
  }, JSON.stringify(state));
}

export async function launchBrowser() {
  return chromium.launch();
}

/**
 * Новая страница с записью: внешние запросы, ошибки консоли, ошибки страницы, нарушения CSP.
 */
export async function openApp(browser, baseUrl, { width = 390, height = 844, onboarded = true, timezoneId = 'Europe/Moscow', time = null, colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: 'ru-RU', timezoneId, colorScheme });
  if (onboarded) await seedOnboarded(context);
  const page = await context.newPage();
  if (time) await page.clock.setFixedTime(new Date(time));
  // external — любые попытки внешних запросов; externalResponses — внешние запросы, на которые
  // пришёл ответ; blockedByCsp — попытки, которые браузер остановил политикой CSP.
  const log = { external: [], externalResponses: [], blockedByCsp: [], consoleErrors: [], pageErrors: [] };
  const origin = new URL(baseUrl).origin;
  const isExternal = (raw) => {
    const u = new URL(raw);
    return u.protocol !== 'blob:' && u.protocol !== 'data:' && u.origin !== origin;
  };

  page.on('request', (req) => {
    if (isExternal(req.url())) log.external.push(req.url());
  });
  page.on('response', (res) => {
    if (isExternal(res.url())) log.externalResponses.push(res.url());
  });
  page.on('requestfailed', (req) => {
    if (isExternal(req.url()) && req.failure()?.errorText === 'csp') log.blockedByCsp.push(req.url());
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') log.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => log.pageErrors.push(String(err)));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });

  await page.goto(baseUrl);
  await page.locator(onboarded ? '.tabbar' : '.welcome').waitFor();
  const cspViolations = () => page.evaluate(() => window.__csp);
  return { context, page, log, cspViolations };
}

/** Видимые нажимаемые элементы меньше 44×44 px. */
export async function smallTapTargets(page) {
  return page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])';
    // Флажок и переключатель внутри подписи нажимаются вместе с подписью:
    // зона нажатия — вся подпись.
    const target = (el) => (el.matches('input[type=checkbox], input[type=radio]') && el.closest('label')) || el;
    return [...document.querySelectorAll(sel)]
      .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0)
      .map((el) => ({ el, r: target(el).getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44))
      .map(({ el, r }) => `${el.tagName.toLowerCase()} «${el.textContent.trim().slice(0, 30)}» ${Math.round(r.width)}×${Math.round(r.height)}`);
  });
}

export async function hasHorizontalScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

export const WIDTHS = [360, 390, 430];

/** Убирает прежнее сообщение, чтобы следующее ожидание не сработало на старом тексте. */
export async function clearToast(page) {
  await page.evaluate(() => {
    const t = document.querySelector('.toast');
    if (t) { t.textContent = ''; t.hidden = true; }
  });
}

/** Ждёт сообщение с точным текстом (неразрывные пробелы приравнены к обычным). */
export async function expectToast(page, text, timeout = 5000) {
  await page.waitForFunction((want) => {
    const t = document.querySelector('.toast');
    return t && !t.hidden && t.textContent.replace(/ /g, ' ').trim() === want;
  }, text, { timeout });
}
