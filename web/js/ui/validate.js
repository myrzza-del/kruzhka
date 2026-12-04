// Общие проверки полей форм.

import { isDateString } from '../core/dates.js';
import { formatMoney, MAX_AMOUNT, parseMoney } from '../core/money.js';
import { safeHttpUrl } from '../core/url.js';
import { MAX_URL_LENGTH } from '../data/schema.js';

/**
 * Ссылка на кабинет: пусто — можно; иначе только http/https и не длиннее MAX_URL_LENGTH
 * после кодирования (кириллица в адресе кодируется и становится длиннее).
 * @returns {string | null} текст ошибки
 */
export function urlError(value) {
  const text = value.trim();
  if (text === '') return null;
  const url = safeHttpUrl(text);
  if (!url) return 'Ссылка должна начинаться с http:// или https://';
  if (url.length > MAX_URL_LENGTH) return 'Ссылка слишком длинная';
  return null;
}

/**
 * Дата из поля: пусто — emptyText; год вне 1900–2200 — отдельное сообщение.
 * @returns {string | null} текст ошибки
 */
export function dateError(value, emptyText) {
  if (isDateString(value)) return null;
  if (/^\d{4,}-\d{2}-\d{2}$/.test(value)) return 'Год от 1900 до 2200';
  return emptyText;
}

/** Комментарий «Как оплатить» (решения 81 и 85): любой текст в одну строку, в форме до 100 символов. */
export function cleanNote(value) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

export function noteError(value, max = 100) {
  return [...cleanNote(value)].length > max ? `Не длиннее ${max} символов` : null;
}

/** Сумма платежа: число больше нуля, не больше MAX_AMOUNT. @returns {string | null} текст ошибки */
export function amountError(value) {
  if (value.trim() === '') return 'Введите сумму, например 1 500 или 100,50';
  const kop = parseMoney(value);
  if (kop === null) return `Сумма числом, например 1 500 или 100,50; не больше ${formatMoney(MAX_AMOUNT)}`;
  if (kop <= 0) return 'Сумма должна быть больше нуля';
  return null;
}

/** Сумма для поля ввода: «4 000», «100,50» — без знака рубля, с обычными пробелами. */
export function amountInputValue(kop) {
  return formatMoney(kop).replace(/\s₽$/, '').replace(/\s/g, ' ');
}
