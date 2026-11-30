// Напоминания (раздел 10). Приложение передаёт платформе задачи
// { id, at, title, text, paymentId }; платформа только показывает уведомления.
// Набор задач всегда выводится из данных, поэтому отмена при удалении, оплате,
// архивировании, отключении, смене сроков или времени и стирании получается сама:
// sync() отменяет всё, чего больше нет в плане.

import { addDays, diffDays, toLocalDateTime } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { pluralDays } from '../core/plural.js';
import { formatDayList } from './labels.js';

export const NOTIFICATION_TITLE = 'Напоминание об оплате';

/** 32-битный id задачи: детерминированно из платежа и даты (FNV-1a), положительный и не ноль. */
export function taskId(paymentId, date) {
  let h = 0x811c9dc5;
  const s = `${paymentId}|${date}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h & 0x7fffffff) || 1;
}

/** «через 3 дня» / «завтра» / «сегодня» / «просрочен». */
export function whenText(date, dueDate) {
  const days = diffDays(date, dueDate);
  if (days < 0) return 'просрочен';
  if (days === 0) return 'сегодня';
  if (days === 1) return 'завтра';
  return `через ${pluralDays(days)}`;
}

/** Текст задачи без имени ребёнка: «Платёж: Питание · завтра · 100,50 ₽». */
export function reminderText(p, date) {
  return `Платёж: ${p.title} · ${whenText(date, p.dueDate)} · ${formatMoney(p.amount)}`;
}

/** Даты напоминаний платежа без учёта текущего времени. */
export function reminderDates(p, settings) {
  if (!settings.remindersEnabled || !p.remind || p.paidDate !== null || p.deletedAt != null) return [];
  const dates = new Set(settings.reminderOffsets.map((o) => addDays(p.dueDate, -o)));
  dates.add(addDays(p.dueDate, 1)); // просроченному — одно напоминание на следующий день после срока
  return [...dates].sort();
}

/**
 * Задачи платежа: только будущие моменты (с учётом времени суток).
 * @param {Date} now
 */
export function paymentTasks(p, settings, now) {
  const nowLocal = toLocalDateTime(now);
  return reminderDates(p, settings)
    .map((date) => ({ date, at: `${date}T${settings.reminderTime}` }))
    .filter((x) => x.at > nowLocal)
    .map(({ date, at }) => ({ id: taskId(p.id, date), at, title: NOTIFICATION_TITLE, text: reminderText(p, date), paymentId: p.id }));
}

/** Полный план задач по данным. payments — активные (неудалённые) платежи. */
export function planTasks({ payments, settings }, now) {
  return payments.flatMap((p) => paymentTasks(p, settings, now)).sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
}

const sameTask = (a, b) => a.at === b.at && a.title === b.title && a.text === b.text && a.paymentId === b.paymentId;

/**
 * Приводит запланированные задачи платформы к плану: лишние и изменившиеся отменяет,
 * недостающие планирует.
 * @param {{ getPending(): Promise<object[]>, cancel(ids: number[]): Promise<void>, schedule(tasks: object[]): Promise<void> }} notifications
 */
export async function syncTasks(notifications, plan, { force = false } = {}) {
  const pending = await notifications.getPending();
  const wanted = new Map(plan.map((t) => [t.id, t]));
  const pendingById = new Map(pending.map((t) => [t.id, t]));
  const cancel = pending.filter((t) => !wanted.has(t.id) || !sameTask(t, wanted.get(t.id))).map((t) => t.id);
  // force: список плагина может обманывать — после перезагрузки телефона без
  // автозапуска или после «Остановить» будильники Android стёрты, а записи плагина
  // остались (находка В1). Поэтому при запуске всё ставится заново.
  const schedule = force ? plan : plan.filter((t) => !pendingById.has(t.id) || !sameTask(t, pendingById.get(t.id)));
  if (cancel.length) await notifications.cancel(cancel);
  if (schedule.length) await notifications.schedule(schedule);
  return { cancelled: cancel, scheduled: schedule.map((t) => t.id) };
}

/** Номера всех возможных задач по неоплаченным платежам — для уборки шторки. */
export function liveTaskIds({ payments, settings }) {
  return payments.flatMap((p) => reminderDates(p, settings).map((d) => taskId(p.id, d)));
}

/**
 * Полоса напоминания на Главной: «Напомним 9 и 10 ноября в 19:00»,
 * «Напоминание не запланировано» или «Напоминания не включены».
 */
export function reminderSummary(p, settings, now, permission = 'granted') {
  // Без разрешения на уведомления напоминания не придут — для пользователя это то же,
  // что «не включены», и кнопка «Включить» запросит разрешение (вопрос 54).
  if (!settings.remindersEnabled || permission !== 'granted') return { state: 'disabled', text: 'Напоминания не включены' };
  const tasks = p ? paymentTasks(p, settings, now) : [];
  if (tasks.length === 0) return { state: 'none', text: 'Напоминание не запланировано' };
  const dates = tasks.map((t) => t.at.slice(0, 10));
  const times = new Set(tasks.map((t) => t.at.slice(11)));
  return { state: 'planned', text: `Напомним ${formatDayList(dates)} в ${[...times][0]}` };
}
