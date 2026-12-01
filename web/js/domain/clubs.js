// Кружки: занятия по графику, баланс, расписание дня (раздел 8).

import { addDays, addMonths, dateInMonth, daysInMonth, monthOf, weekday } from '../core/dates.js';

export const isActive = (rec) => rec.archivedAt === null;

/** Время занятия кружка в этот день или null, если занятия нет. */
export function lessonTime(club, date) {
  if (date < club.startDate) return null;
  const day = weekday(date);
  return club.schedule.find((s) => s.weekday === day)?.time ?? null;
}

/** Даты занятий по графику в месяце, не раньше даты начала. */
export function lessonsInMonth(club, month) {
  const [y, m] = month.split('-').map(Number);
  const out = [];
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    const date = dateInMonth(month, d);
    if (lessonTime(club, date) !== null) out.push(date);
  }
  return out;
}


/**
 * Остаток занятий.
 * Абонемент: занятий по графику в текущем месяце − «Был» за месяц.
 * Пакет: оплаченные пакеты × размер − все «Был»; без оплаты — «пакет не оплачен».
 * @returns {{ type: 'month' | 'package', paid: boolean, total: number, used: number, left: number }}
 */
/**
 * Остаток занятий (раздел 8 с изменением владельца, решение 82).
 * «Был» и «Не был · списано» — занятие использовано.
 * «Не был · не списано»:
 *   абонемент — занятие переносится на следующий месяц: в этом месяце оно уже
 *   прошло (использовано), а к следующему месяцу прибавляется (carried);
 *   пакет — занятие остаётся в пакете.
 */
export function clubBalance(club, { attendance, payments }, today) {
  const marks = attendance.filter((a) => a.clubId === club.id);
  if (club.payType === 'month') {
    const month = monthOf(today);
    const prev = addMonths(month, -1);
    const thisMonth = marks.filter((a) => monthOf(a.date) === month);
    const carried = marks.filter((a) => monthOf(a.date) === prev && a.status === 'absent' && !a.charged).length;
    const total = lessonsInMonth(club, month).length + carried;
    const used = thisMonth.length; // каждая отметка этого месяца — прошедшее занятие
    return { type: 'month', paid: true, total, used, left: total - used, carried };
  }
  const paidPackages = payments.filter((p) => p.clubId === club.id && p.paidDate !== null);
  const total = paidPackages.reduce((sum, p) => sum + (p.packageLessons ?? club.packageSize), 0);
  const used = marks.filter((a) => a.status === 'present' || a.charged).length;
  return { type: 'package', paid: paidPackages.length > 0, total, used, left: total - used, carried: 0 };
}

/** «осталось 6 из 8» или «пакет не оплачен». */
export function balanceText(b) {
  if (b.type === 'package' && !b.paid) return 'пакет не оплачен';
  return `осталось ${b.left} из ${b.total}`;
}

/** Отметка посещения кружка за день или null. */
export function attendanceOn(attendance, clubId, date) {
  return attendance.find((a) => a.clubId === clubId && a.date === date) ?? null;
}

/** Отмечать можно дни не позже сегодня. */
export function canMark(date, today) {
  return date <= today;
}

/** Занятия дня по времени: [{ club, time, status }] для активных кружков. */
export function lessonsOn(date, { clubs, attendance }) {
  return clubs.filter(isActive)
    .map((club) => ({ club, time: lessonTime(club, date) }))
    .filter((x) => x.time !== null)
    .map((x) => {
      const mark = attendanceOn(attendance, x.club.id, date);
      return { ...x, status: mark?.status ?? null, charged: mark?.charged ?? null };
    })
    .sort((a, b) => a.time.localeCompare(b.time) || a.club.title.localeCompare(b.club.title, 'ru'));
}

/**
 * Занятие прошло, а посещение не отмечено (решение 86): день раньше сегодня
 * или сегодня, и время начала уже наступило. nowTime — «ЧЧ:ММ».
 */
export function needsMark({ time, status }, date, today, nowTime) {
  if (status !== null) return false;
  return date < today || (date === today && time <= nowTime);
}

/** Семь дат недели, начиная с понедельника. */
export function weekDates(monday) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
