// Кружки: занятия по графику, баланс, расписание дня (раздел 8).

import { addDays, addMonths, dateInMonth, daysInMonth, diffDays, monthOf, weekday } from '../core/dates.js';
import { DAY_FORMS, LESSON_FORMS, plural } from '../core/plural.js';
import { formatDay, inMonth, monthName } from './labels.js';

export const isActive = (rec) => rec.archivedAt === null;

/**
 * График, действующий в этот день (решение 105): прежний — до его последнего дня, затем текущий.
 */
export function scheduleOn(club, date) {
  return (club.pastSchedules ?? []).find((p) => date <= p.until)?.schedule ?? club.schedule;
}

/** С какого дня действует текущий график: день после последнего прежнего, иначе дата начала. */
export function scheduleSince(club) {
  const last = (club.pastSchedules ?? []).at(-1);
  return last ? addDays(last.until, 1) : club.startDate;
}

/** Время занятия по графику (без переносов) или null. */
export function scheduledTime(club, date) {
  if (date < club.startDate) return null;
  const day = weekday(date);
  return scheduleOn(club, date).find((s) => s.weekday === day)?.time ?? null;
}

/**
 * Время занятия кружка в этот день с учётом переносов (решение 104) или null, если занятия нет.
 * Перенесённое занятие идёт в новый день и время; в день по графику его нет.
 */
export function lessonTime(club, date) {
  const moves = club.moves ?? [];
  const into = moves.find((m) => m.toDate === date);
  if (into) return into.time;
  if (moves.some((m) => m.date === date)) return null;
  return scheduledTime(club, date);
}

/** Перенос, по которому занятие оказалось в этот день, или null. */
export function moveInto(club, date) {
  return (club.moves ?? []).find((m) => m.toDate === date) ?? null;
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


/** Та же дата через месяц (31 января → 28 февраля). */
function sameDayNextMonth(date) {
  return dateInMonth(addMonths(monthOf(date), 1), Number(date.slice(8)));
}

/**
 * Периоды абонемента (решение владельца 91): каждая оплата — месяц с даты оплаты
 * (оплатили 3 декабря — до 2 января). Оплата раньше конца прошлого периода продолжает его.
 * Дату окончания можно изменить (validUntil у оплаты), но не раньше начала периода.
 * @returns {{ paymentId: string, start: string, end: string, defaultEnd: string }[]}
 */
export function abonementPeriods(club, payments) {
  const paid = payments
    // Только платежи абонемента: после смены типа (решения 97, 99) — за месяцы с месяца смены
    // (платежи «по итогам месяца» — за прошедшие месяцы, они не продлевают абонемент).
    .filter((p) => p.clubId === club.id && p.paidDate !== null && p.clubMonth !== null && p.clubMonth >= monthOf(club.payTypeSince ?? '0000-00'))
    .sort((a, b) => a.paidDate.localeCompare(b.paidDate) || String(a.clubMonth).localeCompare(String(b.clubMonth)));
  const periods = [];
  let prevEnd = null;
  for (const p of paid) {
    const start = prevEnd !== null && prevEnd >= p.paidDate ? addDays(prevEnd, 1) : p.paidDate;
    const defaultEnd = addDays(sameDayNextMonth(start), -1);
    const end = p.validUntil !== null && p.validUntil !== undefined && p.validUntil >= start ? p.validUntil : defaultEnd;
    periods.push({ paymentId: p.id, start, end, defaultEnd });
    prevEnd = end;
  }
  return periods;
}

/**
 * Остаток по кружку.
 * Абонемент (решение 91): до какой даты действует последний оплаченный период и сколько дней осталось.
 * Пакет (раздел 8, решение 82): оплаченные пакеты × размер − «Был» и «Не был · списано»;
 * «Не был · не списано» остаётся в пакете; без оплаты — «пакет не оплачен».
 */
export function clubBalance(club, { attendance, payments }, today) {
  if (club.payType === 'month') {
    const last = abonementPeriods(club, payments).at(-1);
    if (!last) return { type: 'month', paid: false };
    const daysLeft = diffDays(today, last.end);
    return { type: 'month', paid: true, until: last.end, daysLeft, expired: daysLeft < 0, paymentId: last.paymentId, period: last };
  }
  if (club.payType === 'postpay') {
    // По итогам месяца (решение 99): сколько раз был в этом месяце и за какой месяц не оплачено.
    const month = monthOf(today);
    const present = attendance.filter((a) => a.clubId === club.id && a.status === 'present' && monthOf(a.date) === month && a.date >= club.startDate).length;
    const unpaid = payments.filter((p) => p.clubId === club.id && p.clubMonth !== null && p.paidDate === null && p.deletedAt == null)
      .sort((a, b) => a.clubMonth.localeCompare(b.clubMonth));
    return { type: 'postpay', paid: unpaid.length === 0, month, present, unpaidMonth: unpaid[0]?.clubMonth ?? null, unpaidDue: unpaid[0]?.dueDate ?? null };
  }
  // После смены типа (решение 97) считаются только пакеты и отметки с даты смены.
  const since = club.payTypeSince ?? '';
  const marks = attendance.filter((a) => a.clubId === club.id && a.date >= since);
  const paidPackages = payments.filter((p) => p.clubId === club.id && p.paidDate !== null && p.packageLessons !== null);
  const total = paidPackages.reduce((sum, p) => sum + (p.packageLessons ?? club.packageSize), 0);
  const used = marks.filter((a) => a.status === 'present' || a.charged).length;
  return { type: 'package', paid: paidPackages.length > 0, total, used, left: total - used };
}

/**
 * «осталось 6 из 8», «пакет не оплачен», «абонемент до 2 января · осталось 30 дней»,
 * «в декабре: 3 занятия · за ноябрь — до 9 декабря» (посещено «Был»).
 */
export function balanceText(b) {
  if (b.type === 'month') {
    if (!b.paid) return 'абонемент не оплачен';
    if (b.expired) return `абонемент закончился ${formatDay(b.until)}`;
    if (b.daysLeft === 0) return `абонемент до ${formatDay(b.until)} · последний день`;
    return `абонемент до ${formatDay(b.until)} · осталось ${b.daysLeft} ${plural(b.daysLeft, DAY_FORMS)}`;
  }
  if (b.type === 'postpay') {
    const visits = `${inMonth(b.month)}: ${b.present} ${plural(b.present, LESSON_FORMS)}`;
    return b.paid ? visits : `${visits} · за ${monthName(b.unpaidMonth)} — до ${formatDay(b.unpaidDue)}`;
  }
  if (!b.paid) return 'пакет не оплачен';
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
/** Каникулы или болезнь ребёнка, в которые попадает дата (решение 106), или null. */
export function breakOn(child, date) {
  return (child?.breaks ?? []).find((b) => b.from <= date && date <= b.to) ?? null;
}

/** Дети, у которых в этот день каникулы или болезнь: [{ child, brk }]. */
export function breaksOn(date, children) {
  return children.filter(isActive).map((child) => ({ child, brk: breakOn(child, date) })).filter((x) => x.brk);
}

/**
 * Занятия дня. children — для каникул и болезней (решение 106): в такой период занятий
 * ребёнка нет и отмечать их не нужно; уже отмеченное остаётся видно.
 */
export function lessonsOn(date, { clubs, attendance, children = [] }) {
  const out = [];
  const onBreak = new Set(breaksOn(date, children).map((x) => x.child.id));
  for (const club of clubs.filter(isActive)) {
    const time = lessonTime(club, date);
    if (onBreak.has(club.childId) && !attendanceOn(attendance, club.id, date)) continue;
    if (time !== null) {
      const mark = attendanceOn(attendance, club.id, date);
      const move = moveInto(club, date);
      // movedFrom — дата по графику, если занятие перенесли с другого дня или на другое время.
      out.push({ club, time, status: mark?.status ?? null, charged: mark?.charged ?? null, movedFrom: move ? move.date : null });
      continue;
    }
    // Занятие этого дня перенесено: строка-подсказка «перенесено на …» без отметок.
    const away = (club.moves ?? []).find((m) => m.date === date && m.toDate !== date);
    const was = scheduledTime(club, date);
    if (away && was !== null) out.push({ club, time: was, status: null, charged: null, movedTo: { date: away.toDate, time: away.time } });
  }
  return out.sort((a, b) => a.time.localeCompare(b.time) || a.club.title.localeCompare(b.club.title, 'ru'));
}

/**
 * Занятие прошло, а посещение не отмечено (решение 86): день раньше сегодня
 * или сегодня, и время начала уже наступило. nowTime — «ЧЧ:ММ».
 */
export function needsMark({ time, status, movedTo }, date, today, nowTime) {
  if (status !== null || movedTo) return false;
  return date < today || (date === today && time <= nowTime);
}

/** Семь дат недели, начиная с понедельника. */
export function weekDates(monday) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
