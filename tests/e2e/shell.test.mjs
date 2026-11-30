// Шаг 2: каркас в настоящем браузере.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hasHorizontalScroll, launchBrowser, openApp, smallTapTargets, startServer, WIDTHS } from './helpers.mjs';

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
  const app = await openApp(browser, server.url, opts);
  try {
    await fn(app);
  } finally {
    await app.context.close();
  }
}

/** Внешних запросов, ошибок и нарушений CSP нет. */
async function assertClean({ log, cspViolations }) {
  assert.deepEqual(log.external, [], 'внешние запросы');
  assert.deepEqual(log.consoleErrors, [], 'ошибки в консоли');
  assert.deepEqual(log.pageErrors, [], 'ошибки страницы');
  assert.deepEqual(await cspViolations(), [], 'нарушения CSP');
}

describe('каркас', () => {
  test('четыре вкладки в нужном порядке, Главная открыта', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      assert.deepEqual(await page.locator('.tabbar__item').allTextContents(), ['Главная', 'Оплаты', 'Занятия', 'Ещё']);
      assert.equal(await page.locator('.tabbar__item[aria-current="page"]').textContent(), 'Главная');
      assert.equal(await page.locator('h1').textContent(), 'Главная');
      assert.equal(await page.getByText('Статистика').count(), 0, 'вкладки «Статистика» быть не должно');
      await assertClean(app);
    });
  });

  test('вкладки переключаются мышью и с клавиатуры', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      for (const name of ['Оплаты', 'Занятия', 'Ещё', 'Главная']) {
        await page.getByRole('button', { name, exact: true }).click();
        assert.equal(await page.locator('h1').textContent(), name);
      }
      // Клавиатура: Tab до кнопки «Занятия» и Enter.
      let reached = false;
      for (let i = 0; i < 10 && !reached; i++) {
        await page.keyboard.press('Tab');
        reached = await page.evaluate(() => document.activeElement?.textContent === 'Занятия');
      }
      assert.ok(reached, 'кнопка «Занятия» достижима клавишей Tab');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('h1').textContent(), 'Занятия');
      await assertClean(app);
    });
  });

  test('CSP задана и запрещает встроенные и внешние скрипты', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
      assert.match(csp, /default-src 'none'/);
      assert.match(csp, /script-src 'self'(;|$)/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:|\*/);
      await assertClean(app);

      // Пробуем выполнить встроенный и внешний скрипт: оба должны быть заблокированы.
      await page.evaluate(() => {
        window.__ran = false;
        const inline = document.createElement('script');
        inline.textContent = 'window.__ran = true;';
        document.body.append(inline);
        const ext = document.createElement('script');
        ext.src = 'https://example.com/x.js';
        document.body.append(ext);
        const handler = document.createElement('img');
        handler.setAttribute('onerror', 'window.__ran = true');
        handler.src = 'data:,x';
        document.body.append(handler);
      });
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => window.__ran), false, 'встроенный код не выполнился');
      const violations = await app.cspViolations();
      assert.ok(violations.some((v) => v.startsWith('script-src')), `нарушения: ${violations.join('; ')}`);
      assert.deepEqual(app.log.blockedByCsp, ['https://example.com/x.js'], 'внешний скрипт остановлен CSP');
      assert.deepEqual(app.log.externalResponses, [], 'ответа извне не было');
    });
  });

  test('h() выводит текст как текст и не принимает опасное', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      const result = await page.evaluate(async () => {
        const { h } = await import('./js/ui/dom.js');
        const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
        const el = h('p', { class: 'probe' }, payload);
        document.body.append(el);
        const errors = [];
        for (const props of [{ html: 'x' }, { innerHTML: 'x' }, { onclick: 'x' }, { href: 'javascript:alert(1)' }, { style: 'x' }]) {
          try { h('a', props); errors.push('принято: ' + Object.keys(props)[0]); } catch { /* ожидаемо */ }
        }
        await new Promise((r) => setTimeout(r, 200));
        return { text: el.textContent, children: el.children.length, xss: window.__xss ?? 0, errors };
      });
      assert.equal(result.children, 0, 'тегов внутри нет');
      assert.equal(result.text, '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>');
      assert.equal(result.xss, 0);
      assert.deepEqual(result.errors, []);
      await assertClean(app);
    });
  });

  for (const width of WIDTHS) {
    test(`ширина ${width} px: элементы ≥ 44 px, нет горизонтальной прокрутки`, async () => {
      await withApp({ width, height: 800 }, async (app) => {
        const { page } = app;
        for (const name of ['Главная', 'Оплаты', 'Занятия', 'Ещё']) {
          await page.getByRole('button', { name, exact: true }).click();
          assert.deepEqual(await smallTapTargets(page), [], `${name}: мелкие элементы`);
          assert.equal(await hasHorizontalScroll(page), false, `${name}: горизонтальная прокрутка`);
        }
        // Окно и подтверждение тоже проверяем.
        await page.evaluate(async () => {
          const { openSheet, confirmDialog } = await import('./js/ui/layers.js');
          const { h } = await import('./js/ui/dom.js');
          openSheet({ title: 'Окно', content: () => h('button', { type: 'button', class: 'btn btn--primary btn--wide' }, 'Сохранить') });
          confirmDialog({ title: 'Удалить?', text: 'Проверка', okText: 'Удалить', danger: true });
        });
        assert.deepEqual(await smallTapTargets(page), [], 'окна: мелкие элементы');
        assert.equal(await hasHorizontalScroll(page), false, 'окна: горизонтальная прокрутка');
        await assertClean(app);
      });
    });
  }
});

describe('кнопка «Назад» (Escape в браузере)', () => {
  test('подтверждение → окно → Главная → выход', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(() => {
        window.__exit = 0;
        window.addEventListener('kruzhka:exit', () => { window.__exit += 1; });
      });
      await page.getByRole('button', { name: 'Оплаты', exact: true }).click();
      await page.evaluate(async () => {
        const { openSheet, confirmDialog } = await import('./js/ui/layers.js');
        const { h } = await import('./js/ui/dom.js');
        openSheet({ title: 'Платёж', content: () => h('p', {}, 'окно') });
        window.__confirm = confirmDialog({ title: 'Удалить платёж?' });
      });
      const open = () => page.locator('dialog[open]').count();
      assert.equal(await open(), 2);

      await page.keyboard.press('Escape');
      assert.equal(await open(), 1, 'закрылось подтверждение');
      assert.equal(await page.locator('dialog[open] h2').textContent(), 'Платёж');
      assert.equal(await page.evaluate(() => window.__confirm), false, 'подтверждение вернуло «нет»');

      await page.keyboard.press('Escape');
      assert.equal(await open(), 0, 'закрылось окно');
      assert.equal(await page.locator('h1').textContent(), 'Оплаты');

      await page.keyboard.press('Escape');
      assert.equal(await page.locator('h1').textContent(), 'Главная');
      assert.equal(await page.evaluate(() => window.__exit), 0);

      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => window.__exit), 1, 'выход с Главной');
      await assertClean(app);
    });
  });

  test('подтверждение возвращает «да» по кнопке; щелчок по затемнению закрывает окно', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(async () => {
        const { confirmDialog } = await import('./js/ui/layers.js');
        window.__confirm = confirmDialog({ title: 'Стереть?', okText: 'Стереть' });
      });
      await page.getByRole('button', { name: 'Стереть' }).click();
      assert.equal(await page.evaluate(() => window.__confirm), true);

      await page.evaluate(async () => {
        const { openSheet } = await import('./js/ui/layers.js');
        const { h } = await import('./js/ui/dom.js');
        openSheet({ title: 'Окно', content: () => h('p', {}, 'текст') });
      });
      // Щелчок внутри окна (по отступу) не закрывает.
      const box = await page.locator('dialog[open]').boundingBox();
      await page.mouse.click(box.x + 4, box.y + 4);
      assert.equal(await page.locator('dialog[open]').count(), 1, 'щелчок по отступу окна не закрывает');
      // Щелчок по затемнению выше окна закрывает.
      await page.mouse.click(box.x + 10, Math.max(5, box.y - 40));
      assert.equal(await page.locator('dialog[open]').count(), 0, 'щелчок по затемнению закрывает');
      await assertClean(app);
    });
  });
});

describe('сообщение и ошибки', () => {
  test('краткое сообщение показывается и исчезает', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(async () => {
        const { showToast } = await import('./js/ui/toast.js');
        showToast('Сохранено', 300);
      });
      const toast = page.locator('.toast');
      assert.equal(await toast.textContent(), 'Сохранено');
      assert.equal(await toast.getAttribute('role'), 'status');
      await page.waitForTimeout(500);
      assert.equal(await toast.isHidden(), true);
      await assertClean(app);
    });
  });

  test('необработанная ошибка пишется в журнал и показывается понятным сообщением', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(() => { setTimeout(() => { throw new Error('проверка'); }, 0); });
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.toast').textContent(), 'Что-то пошло не так. Попробуйте ещё раз.');
      assert.ok(app.log.consoleErrors.some((t) => t.includes('[Кружка]')), 'ошибка записана в консоль');
    });
  });
});

describe('адаптер платформы', () => {
  test('хранилище: запись переживает перезагрузку страницы', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      await page.evaluate(async () => {
        const { getPlatform } = await import('./js/platform/index.js');
        await getPlatform().storage.set('probe', 'значение');
      });
      await page.reload();
      await page.locator('.tabbar').waitFor();
      const value = await page.evaluate(async () => {
        const { getPlatform } = await import('./js/platform/index.js');
        return getPlatform().storage.get('probe');
      });
      assert.equal(value, 'значение');
      await assertClean(app);
    });
  });

  test('openUrl открывает только http/https', async () => {
    await withApp({}, async (app) => {
      const { page } = app;
      const result = await page.evaluate(async () => {
        const opened = [];
        window.open = (url, target, features) => { opened.push([url, target, features]); return null; };
        const { getPlatform } = await import('./js/platform/index.js');
        const p = getPlatform();
        const rejected = [];
        for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///x']) {
          try { await p.openUrl(bad); } catch { rejected.push(bad); }
        }
        await p.openUrl('https://example.ru/pay');
        return { opened, rejected };
      });
      assert.equal(result.rejected.length, 3);
      assert.deepEqual(result.opened, [['https://example.ru/pay', '_blank', 'noopener,noreferrer']]);
      await assertClean(app);
    });
  });
});
