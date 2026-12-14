// Деньги хранятся целыми числами в копейках; ввод принимает запятую и точку (раздел 2).

/** Наибольшая сумма одной записи: 10 000 000 ₽ (решение в QUESTIONS.md). */
export const MAX_AMOUNT = 10_000_000_00;

const SPACES = /[\s   ]/g;
const NBSP = ' ';

/**
 * «100,50» → 10050; «4 000» → 400000; «100.5» → 10050.
 * Возвращает null, если строка не похожа на сумму. Ноль и знак минус не принимаются
 * здесь только по формату; проверку «> 0» делает схема.
 * @param {unknown} input
 * @returns {number | null}
 */
export function parseMoney(input) {
  if (typeof input !== 'string') return null;
  const text = input.replace(SPACES, '').replace(/₽$/, '');
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const kopecks = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return kopecks <= MAX_AMOUNT ? kopecks : null;
}

/**
 * 10050 → «100,50 ₽», 400000 → «4 000 ₽» (разделители — неразрывные пробелы).
 * @param {number} kopecks
 */
export function formatMoney(kopecks) {
  if (!Number.isSafeInteger(kopecks)) throw new TypeError(`Сумма должна быть целым числом копеек: ${kopecks}`);
  const sign = kopecks < 0 ? '−' : '';
  const abs = Math.abs(kopecks);
  const rub = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const kop = abs % 100;
  return `${sign}${rub}${kop ? ',' + String(kop).padStart(2, '0') : ''}${NBSP}₽`;
}

/** Сумма в копейках без потерь. */
export function sumMoney(values) {
  let total = 0;
  for (const v of values) {
    if (!Number.isSafeInteger(v)) throw new TypeError(`Сумма должна быть целым числом копеек: ${v}`);
    total += v;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError('Слишком большая сумма');
  return total;
}
