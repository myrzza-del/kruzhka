// Подписи для экранов. Тексты построены так, чтобы имена стояли в именительном падеже.

import { isDateString } from '../core/dates.js';

export const CATEGORY_LABELS = {
  school_meals: 'Питание в школе',
  school_fee: 'Взнос в школе',
  one_time: 'Разовый сбор',
  club: 'Кружок',
  kindergarten: 'Сад',
  other: 'Другое',
};

/** Фильтр категорий в Оплатах (решение 1 в QUESTIONS.md). */
export const CATEGORY_FILTERS = [
  { id: 'all', label: 'Все', categories: null },
  { id: 'school', label: 'Школа', categories: ['school_meals', 'school_fee'] },
  { id: 'kindergarten', label: 'Сад', categories: ['kindergarten'] },
  { id: 'club', label: 'Кружки', categories: ['club'] },
  { id: 'one_time', label: 'Разовые сборы', categories: ['one_time'] },
  { id: 'other', label: 'Другое', categories: ['other'] },
];

export const STATUS_FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'due', label: 'К оплате' },
  { id: 'paid', label: 'Оплачено' },
  { id: 'overdue', label: 'Просрочено' },
];

export const STATUS_LABELS = { due: 'К оплате', paid: 'Оплачено', overdue: 'Просрочено' };

export const CHILD_KIND_LABELS = { school: 'Школа', kindergarten: 'Сад' };
export const CHILD_COLOR_LABELS = {
  red: 'Красный', orange: 'Оранжевый', yellow: 'Жёлтый', green: 'Зелёный', lightblue: 'Голубой', blue: 'Синий', violet: 'Фиолетовый',
};
export const INSTITUTION_TYPE_LABELS = { school: 'Школа', kindergarten: 'Сад', club: 'Кружок', other: 'Другое' };
export const BREAK_LABELS = { vacation: 'Каникулы', sick: 'Болезнь' };
export const PAY_TYPE_LABELS = { month: 'Абонемент на месяц', package: 'Пакет занятий', postpay: 'По итогам месяца' };

export const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const WEEKDAY_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

const MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_PREPOSITIONAL = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

/** «в ноябре» — для «Оплачено в ноябре». */
export function inMonth(month) {
  return `в ${MONTHS_PREPOSITIONAL[Number(month.slice(5)) - 1]}`;
}

const MONTHS_NOMINATIVE = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** «2026-11-09» → «9 ноября». */
export function formatDay(date) {
  if (!isDateString(date)) throw new RangeError(`Неверная дата: ${date}`);
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS_GENITIVE[m - 1]}`;
}

/** «2026-11-09» → «9 ноября 2026». */
export function formatDayYear(date) {
  return `${formatDay(date)} ${date.slice(0, 4)}`;
}

/** «2026-11» → «ноябрь» — для «за ноябрь». */
export function monthName(month) {
  return MONTHS_NOMINATIVE[Number(month.slice(5)) - 1].toLowerCase();
}

/** «2026-11» → «Ноябрь 2026». */
export function formatMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS_NOMINATIVE[m - 1]} ${y}`;
}

/**
 * Список дат по возрастанию: «9 и 10 ноября», «8, 9 и 10 ноября», «30 ноября и 1 декабря».
 * @param {string[]} dates
 */
/** «12 декабря», «7–12 декабря», «28 декабря – 10 января». */
export function formatPeriod(from, to) {
  if (from === to) return formatDay(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${formatDay(to)}`;
  return `${formatDay(from)} – ${formatDay(to)}`;
}

export function formatDayList(dates) {
  if (dates.length === 0) return '';
  const parts = dates.map((date, i) => {
    const next = dates[i + 1];
    const sameMonthAsNext = next && next.slice(0, 7) === date.slice(0, 7);
    return sameMonthAsNext ? String(Number(date.slice(8))) : formatDay(date);
  });
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} и ${parts.at(-1)}`;
}
