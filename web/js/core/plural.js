// Склонение числительных: 1 день, 2 дня, 5 дней, 21 день, 22 дня, 25 дней, 111 дней.
// Одна функция на всё приложение (решение 3 в QUESTIONS.md).

/**
 * @param {number} n
 * @param {[string, string, string]} forms [один, два, пять]
 */
export function plural(n, [one, few, many]) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

export const DAY_FORMS = ['день', 'дня', 'дней'];
export const LESSON_FORMS = ['занятие', 'занятия', 'занятий'];
export const PAYMENT_FORMS = ['платёж', 'платежа', 'платежей'];
export const CLUB_FORMS = ['кружок', 'кружка', 'кружков'];
/** «Будет удалён 1 платёж», «Будут удалены 2 платежа». */
export const WILL_BE_DELETED = ['Будет удалён', 'Будут удалены', 'Будут удалены'];
/** «1 кружок уйдёт», «2 кружка уйдут». */
export const WILL_GO = ['уйдёт', 'уйдут', 'уйдут'];

/** «21 день», «22 дня», «25 дней». */
export function pluralDays(n) {
  return `${n} ${plural(n, DAY_FORMS)}`;
}
