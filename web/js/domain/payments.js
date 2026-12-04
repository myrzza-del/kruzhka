// Платежи: статус, отсчёт, сортировка, фильтры, итоги месяца (разделы 6 и 7).
// Всё вычисляется из записей и нигде не хранится.

import { addMonths, diffDays, endOfMonth, monthOf } from '../core/dates.js';
import { sumMoney } from '../core/money.js';
import { pluralDays } from '../core/plural.js';
import { CATEGORY_FILTERS } from './labels.js';

/** Один источник статуса для Главной и для списка (критерий К7). */
export function paymentStatus(p, today) {
  if (p.paidDate !== null) return 'paid';
  return p.dueDate < today ? 'overdue' : 'due';
}

export const isUnpaid = (p) => p.paidDate === null;

/**
 * Отсчёт до срока: «осталось 5 дней», «сегодня», «просрочено на 2 дня».
 * tone: overdue — красный, warn — предупреждение при ≤ 2 днях, normal.
 */
export function countdown(p, today) {
  const days = diffDays(today, p.dueDate);
  if (days < 0) return { days, text: `просрочено на ${pluralDays(-days)}`, tone: 'overdue' };
  if (days === 0) return { days, text: 'сегодня', tone: 'warn' };
  return { days, text: `осталось ${pluralDays(days)}`, tone: days <= 2 ? 'warn' : 'normal' };
}

const byDueThenTitle = (a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title, 'ru') || a.id.localeCompare(b.id);

/**
 * Порядок списка: просроченные (старые первыми), неоплаченные по сроку,
 * оплаченные по дате оплаты от новых к старым.
 */
export function sortPayments(list, today) {
  const rank = { overdue: 0, due: 1, paid: 2 };
  return [...list].sort((a, b) => {
    const sa = paymentStatus(a, today);
    const sb = paymentStatus(b, today);
    if (sa !== sb) return rank[sa] - rank[sb];
    if (sa === 'paid') return b.paidDate.localeCompare(a.paidDate) || byDueThenTitle(a, b);
    return byDueThenTitle(a, b);
  });
}

/** Ближайший платёж: сначала просроченные (самый старый срок), иначе ближайший по сроку. */
export function nearestPayment(list, today) {
  return sortPayments(list.filter(isUnpaid), today)[0] ?? null;
}

/** «Скоро и просрочено»: до трёх следующих неоплаченных со сроком в течение 7 дней или просроченных. */
export function soonAndOverdue(list, today, excludeId = null) {
  return sortPayments(list.filter(isUnpaid), today)
    .filter((p) => p.id !== excludeId && diffDays(today, p.dueDate) <= 7)
    .slice(0, 3);
}

/** «Позже»: неоплаченные со сроком после конца следующего месяца (решение 2 в QUESTIONS.md). */
export function isLater(p, today) {
  if (!isUnpaid(p)) return false;
  const limit = endOfMonth(`${addMonths(monthOf(today), 1)}-01`);
  return p.dueDate > limit;
}

/**
 * Фильтры списка Оплат.
 * @param {{ status?: string, category?: string, childId?: string | null }} f
 */
export function filterPayments(list, today, { status = 'all', category = 'all', childId = null } = {}) {
  const cat = CATEGORY_FILTERS.find((c) => c.id === category);
  if (!cat) throw new RangeError(`Неизвестная категория фильтра: ${category}`);
  return list.filter((p) => (status === 'all' || paymentStatus(p, today) === status)
    && (cat.categories === null || cat.categories.includes(p.category))
    && (childId === null || p.childId === childId));
}

/** Список Оплат: отсортированные платежи, разделённые на основные и «Позже». */
export function paymentsView(list, today, filters) {
  const sorted = sortPayments(filterPayments(list, today, filters), today);
  return { main: sorted.filter((p) => !isLater(p, today)), later: sorted.filter((p) => isLater(p, today)) };
}

/**
 * Итог месяца: «Оплачено» — оплаты с датой в текущем месяце; «Осталось оплатить» —
 * неоплаченные со сроком не позже конца месяца, включая просроченные.
 */
export function monthSummary(list, today) {
  const month = monthOf(today);
  const end = endOfMonth(today);
  const paid = sumMoney(list.filter((p) => p.paidDate !== null && monthOf(p.paidDate) === month).map((p) => p.amount));
  const left = sumMoney(list.filter((p) => isUnpaid(p) && p.dueDate <= end).map((p) => p.amount));
  const total = paid + left;
  return { paid, left, progress: total === 0 ? 1 : paid / total };
}

/**
 * Оплачено в прошлом месяце по детям (решение 94): оплаты с датой оплаты в том месяце.
 * Дети без оплат не попадают; порядок — по сумме, от большей.
 * @returns {{ month: string, total: number, byChild: { childId: string, sum: number }[] }}
 */
export function lastMonthSpending(list, today) {
  const month = addMonths(monthOf(today), -1);
  const paid = list.filter((p) => p.paidDate !== null && monthOf(p.paidDate) === month);
  const sums = new Map();
  for (const p of paid) sums.set(p.childId, sumMoney([sums.get(p.childId) ?? 0, p.amount]));
  const byChild = [...sums].map(([childId, sum]) => ({ childId, sum })).sort((a, b) => b.sum - a.sum);
  return { month, total: sumMoney(paid.map((p) => p.amount)), byChild };
}
