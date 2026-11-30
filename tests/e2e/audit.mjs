// Проверки доступности и безопасности одной «остановки» (экран или открытое окно).

import { hasHorizontalScroll, smallTapTargets } from './helpers.mjs';

/**
 * Контраст текста по формуле WCAG 2.x. Проверяется видимый текст в верхнем открытом
 * окне, а без окон — на экране и в нижнем меню. Отключённые элементы не проверяются.
 * @returns {Promise<string[]>} нарушения «текст — цвет/фон — отношение»
 */
export function lowContrast(page, min = 4.5) {
  return page.evaluate((min) => {
    const parse = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const over = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const lum = ({ r, g, b }) => {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    };
    const ratio = (a, b) => {
      const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (l1 + 0.05) / (l2 + 0.05);
    };
    const bgOf = (el) => {
      const layers = [];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) {
          layers.push(c);
          if (c.a >= 1) break;
        }
      }
      let bg = { r: 255, g: 255, b: 255, a: 1 };
      for (const l of layers.reverse()) bg = over(l, bg);
      return bg;
    };
    const dialogs = [...document.querySelectorAll('dialog[open]')];
    const roots = dialogs.length ? [dialogs.at(-1)] : [document.querySelector('#app')];
    const toast = document.querySelector('.toast:not([hidden])');
    if (toast) roots.push(toast);
    const bad = [];
    for (const root of roots) {
      const els = [root, ...root.querySelectorAll('*')];
      for (const el of els) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const isField = el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), select');
        if (!own && !isField) continue;
        if (el.closest('[hidden], [disabled], :disabled')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        if (isField && !el.value) continue;
        const fg = parse(getComputedStyle(el).color);
        const bg = bgOf(el);
        const v = ratio(over(fg, bg), bg);
        if (v < min) bad.push(`«${(el.value || el.textContent).trim().slice(0, 30)}» ${getComputedStyle(el).color} на rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)}) — ${v.toFixed(2)}:1`);
      }
    }
    return bad;
  }, min);
}

/** Элементы управления без доступного имени (подписи, текста или aria-label). */
export function unnamedControls(page) {
  return page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('dialog[open]')];
    const root = dialogs.length ? dialogs.at(-1) : document;
    const name = (el) => {
      if (el.getAttribute('aria-label')?.trim()) return true;
      const by = el.getAttribute('aria-labelledby');
      if (by && by.split(' ').some((id) => document.getElementById(id)?.textContent.trim())) return true;
      if (el.labels && [...el.labels].some((l) => l.textContent.trim())) return true;
      if (el.matches('button, summary, a') && el.textContent.trim()) return true;
      return false;
    };
    return [...root.querySelectorAll('button, a, input, select, textarea, summary, [role=group], [role=radiogroup], dialog')]
      .filter((el) => !el.closest('[hidden]') && !(el.type === 'file'))
      .filter((el) => !name(el))
      .map((el) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''}`);
  });
}

/** Теги, которые не должны появиться из пользовательских данных. */
export function injectedElements(page) {
  return page.evaluate(() => [...document.querySelectorAll('#app img, #app script, #app svg, #app iframe, #app object, #app embed, dialog img, dialog script, dialog svg, dialog iframe')]
    .map((el) => el.outerHTML.slice(0, 60)));
}

/** Полная проверка остановки. */
export async function auditStop(page, where) {
  const problems = [];
  const add = (label, list) => { for (const x of list) problems.push(`${where}: ${label}: ${x}`); };
  add('контраст', await lowContrast(page));
  add('нет подписи', await unnamedControls(page));
  add('меньше 44 px', await smallTapTargets(page));
  add('внедрённый тег', await injectedElements(page));
  if (await hasHorizontalScroll(page)) problems.push(`${where}: горизонтальная прокрутка`);
  if (await page.evaluate(() => window.__xss ?? 0)) problems.push(`${where}: выполнился вредный код`);
  return problems;
}
