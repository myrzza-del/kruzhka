// Действия над данными. Каждое получает tx из store.transact() и проверяет правила
// разделов 7–9. Ошибка правила — DomainError с понятным текстом для пользователя.

import { addDays, addMonths, dateInMonth, monthOf } from '../core/dates.js';
import { sumMoney } from '../core/money.js';
import { isUnpaid } from './payments.js';
import { abonementPeriods, attendanceOn, lessonTime, scheduleOn, scheduledTime } from './clubs.js';

export class DomainError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DomainError';
  }
}

const findOrFail = (tx, col, id) => {
  const rec = tx.all(col).find((r) => r.id === id);
  if (!rec) throw new DomainError('Запись не найдена');
  return rec;
};

// ---------- платежи ----------

export function markPaid(tx, paymentId, date) {
  const p = findOrFail(tx, 'payments', paymentId);
  if (!isUnpaid(p)) throw new DomainError('Платёж уже оплачен');
  return tx.update('payments', p.id, { paidDate: date, validUntil: null });
}

export function cancelPaid(tx, paymentId) {
  const p = findOrFail(tx, 'payments', paymentId);
  if (isUnpaid(p)) throw new DomainError('Платёж не оплачен');
  return tx.update('payments', p.id, { paidDate: null, validUntil: null });
}

/**
 * Удаление: оплаченный — сначала «Отменить оплату». Платёж кружка тоже удаляется (решение 101):
 * месяц запоминается у кружка, и кружок не создаёт платёж за него заново. Остаток и срок
 * абонемента считаются по оставшимся платежам — пересчитываются сами.
 */
export function deletePayment(tx, paymentId) {
  const p = findOrFail(tx, 'payments', paymentId);
  if (!isUnpaid(p)) throw new DomainError('Сначала отмените оплату');
  if (p.auto && p.clubMonth !== null) {
    const club = tx.all('clubs').find((c) => c.id === p.clubId);
    if (club && !club.skippedMonths.includes(p.clubMonth)) {
      tx.update('clubs', club.id, { skippedMonths: [...club.skippedMonths, p.clubMonth].sort() });
    }
  }
  tx.softDelete('payments', p.id);
}

/**
 * Дата окончания абонемента (решение 91): меняется у последнего оплаченного периода.
 * date — новая дата или null (вернуть «месяц с даты оплаты»).
 */
export function setAbonementEnd(tx, clubId, date) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.payType !== 'month') throw new DomainError('Срок есть только у абонемента');
  const last = abonementPeriods(club, tx.all('payments')).at(-1);
  if (!last) throw new DomainError('Абонемент не оплачен');
  if (date !== null && date < last.start) throw new DomainError('Дата окончания раньше начала абонемента');
  return tx.update('payments', last.paymentId, { validUntil: date === last.defaultEnd ? null : date });
}

/** Правка платежа. Ручная смена суммы автоплатежа запоминается, чтобы смена цены кружка её не откатила. */
export function editPayment(tx, paymentId, patch) {
  const p = findOrFail(tx, 'payments', paymentId);
  for (const key of ['clubId', 'clubMonth', 'packageLessons', 'auto', 'amountEdited']) {
    if (Object.hasOwn(patch, key)) throw new DomainError('Это поле меняется только кружком');
  }
  const extra = p.auto && Object.hasOwn(patch, 'amount') && patch.amount !== p.amount ? { amountEdited: true } : {};
  if (p.clubId !== null && Object.hasOwn(patch, 'childId') && patch.childId !== p.childId) {
    throw new DomainError('Ребёнок платежа кружка задаётся кружком');
  }
  return tx.update('payments', p.id, { ...patch, ...extra });
}

// ---------- кружки ----------

function clubPaymentFields(club, extra) {
  return {
    title: club.title,
    childId: club.childId,
    category: 'club',
    amount: club.price,
    institutionId: club.institutionId,
    clubId: club.id,
    auto: true,
    ...extra,
  };
}

/**
 * Абонемент: по платежу на текущий и два следующих месяца, без дублей
 * (пара «кружок, месяц» уникальна); срок первого платежа не раньше даты начала.
 * Безопасно вызывать сколько угодно раз. Возвращает число созданных платежей.
 */
export function ensureClubPayments(tx, clubId, today) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.archivedAt !== null || club.payType === 'package') return 0;
  const existing = new Set(tx.all('payments').filter((p) => p.clubId === club.id && p.clubMonth !== null).map((p) => p.clubMonth));
  for (const m of club.skippedMonths ?? []) existing.add(m); // удалены вручную (решение 101)
  const startMonth = monthOf(club.startDate);
  let created = 0;
  for (const month of clubPaymentMonths(club, today)) {
    if (month < startMonth || existing.has(month)) continue;
    tx.create('payments', clubPaymentFields(club, { clubMonth: month, dueDate: monthDueDate(club, month) }));
    created += 1;
  }
  return created;
}

/**
 * За какие месяцы нужны платежи. Абонемент: этот и два следующих.
 * По итогам месяца (решение 99): прошедшие месяцы, платёж появляется 1-го числа следующего;
 * начиная с месяца добавления кружка или смены типа. Квитанцию за месяц перед этим создают
 * createClub и changeClubPayType — только если её нечем покрыть, без дублей.
 */
function clubPaymentMonths(club, today) {
  const current = monthOf(today);
  if (club.payType === 'month') return [0, 1, 2].map((i) => addMonths(current, i));
  const since = club.payTypeSince ?? today; // у кружка «по итогам месяца» дата всегда есть: createClub и changeClubPayType её ставят
  const months = [];
  for (let m = monthOf(since); m < current; m = addMonths(m, 1)) months.push(m);
  return months;
}

/** Автоплатежи всех активных абонементов (при запуске и смене дня). */
export function ensureAllClubPayments(tx, today) {
  let created = 0;
  for (const club of tx.all('clubs')) created += ensureClubPayments(tx, club.id, today);
  return created;
}

/**
 * Новый кружок. Абонемент сразу получает платежи на три месяца; пакет — один платёж
 * со сроком в дату начала (решение 16 в QUESTIONS.md); «по итогам месяца» — платёж за прошлый
 * месяц, если кружок начался раньше этого месяца (решение 99).
 */
export function createClub(tx, fields, today) {
  const club = tx.create('clubs', fields.payType === 'postpay' ? { ...fields, payTypeSince: today } : fields);
  if (club.payType === 'package') tx.create('payments', clubPaymentFields(club, { dueDate: club.startDate, packageLessons: club.packageSize }));
  else if (club.payType === 'postpay') {
    const prev = addMonths(monthOf(today), -1);
    if (prev >= monthOf(club.startDate) && !club.skippedMonths?.includes(prev)) tx.create('payments', clubPaymentFields(club, { clubMonth: prev, dueDate: monthDueDate(club, prev) }));
  } else ensureClubPayments(tx, club.id, today);
  return club;
}

/**
 * Решение 120: можно ли сейчас добавить квитанцию «по итогам месяца» за текущий месяц —
 * кружок такого типа, не в архиве, уже идёт в этом месяце, платежа за месяц ещё нет.
 */
export function canAddEarlyReceipt(club, payments, today) {
  const month = monthOf(today);
  return club.payType === 'postpay' && club.archivedAt === null && monthOf(club.startDate) <= month
    && !payments.some((p) => p.clubId === club.id && p.clubMonth === month && p.deletedAt == null);
}

/**
 * Решение 120: квитанция за текущий месяц пришла раньше 1-го числа — платёж за этот месяц
 * сразу, с выбранными суммой и сроком. 1-го числа кружок за этот месяц платёж не создаёт:
 * месяц уже занят. Если платёж за месяц раньше удаляли, месяц снова разрешается.
 */
export function addEarlyReceipt(tx, clubId, today, { amount, dueDate }) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (!canAddEarlyReceipt(club, tx.all('payments'), today)) throw new DomainError('Квитанцию за этот месяц добавить нельзя');
  const month = monthOf(today);
  if (club.skippedMonths?.includes(month)) tx.update('clubs', club.id, { skippedMonths: club.skippedMonths.filter((m) => m !== month) });
  return tx.create('payments', clubPaymentFields(club, {
    clubMonth: month, dueDate, amount, ...(amount !== club.price ? { amountEdited: true } : {}),
  }));
}

/** «+ Пакет»: ещё один платёж за пакет со сроком сегодня. */
export function addPackage(tx, clubId, today) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.payType !== 'package') throw new DomainError('Пакет можно добавить только кружку с оплатой пакетами');
  if (club.archivedAt !== null) throw new DomainError('Кружок в архиве');
  return tx.create('payments', clubPaymentFields(club, { dueDate: today, packageLessons: club.packageSize }));
}

/**
 * Срок автоплатежа за месяц. Абонемент: день оплаты этого месяца, но не раньше даты начала.
 * По итогам месяца (решение 99): день оплаты следующего месяца.
 */
export function monthDueDate(club, month) {
  if (club.payType === 'postpay') return dateInMonth(addMonths(month, 1), club.payDay);
  const due = dateInMonth(month, club.payDay);
  return due < club.startDate ? club.startDate : due;
}

/**
 * Правка кружка. Тип оплаты меняется отдельно — changeClubPayType. Смена цены меняет только
 * неоплаченные автоплатежи, которые пользователь не правил вручную.
 * Смена даты начала или дня оплаты (решения 18 и 36, пересмотрены после проверки):
 * неоплаченные автоплатежи абонемента за месяцы до новой даты начала удаляются,
 * у остальных срок пересчитывается; у пакета неоплаченный платёж со сроком в старую
 * дату начала переносится на новую.
 */
export function updateClub(tx, clubId, patch) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (Object.hasOwn(patch, 'payType') && patch.payType !== club.payType) throw new DomainError('Тип оплаты меняется отдельно, с подтверждением');
  if (Object.hasOwn(patch, 'childId') && patch.childId !== club.childId) throw new DomainError('Ребёнка кружка сменить нельзя');
  const updated = tx.update('clubs', club.id, patch);
  const scheduleChanged = updated.startDate !== club.startDate || updated.payDay !== club.payDay;
  const linked = tx.all('payments').filter((p) => p.clubId === club.id && p.auto && isUnpaid(p));
  for (const p of linked) {
    if (scheduleChanged && p.clubMonth !== null && p.clubMonth < monthOf(updated.startDate)) {
      tx.softDelete('payments', p.id); // месяц до начала кружка — платить не за что
      continue;
    }
    const change = {};
    if (updated.price !== club.price && !p.amountEdited) change.amount = updated.price;
    if (updated.title !== club.title) change.title = updated.title;
    if (updated.institutionId !== club.institutionId) change.institutionId = updated.institutionId;
    // Решение 120: срок, выбранный вручную для ранней квитанции, не пересчитывается.
    const manualDue = club.payType === 'postpay' && p.clubMonth !== null && p.dueDate !== monthDueDate(club, p.clubMonth);
    if (scheduleChanged && p.clubMonth !== null && !manualDue) {
      const due = monthDueDate(updated, p.clubMonth);
      if (due !== p.dueDate) change.dueDate = due;
    }
    if (scheduleChanged && updated.payType === 'package' && p.dueDate === club.startDate && updated.startDate !== club.startDate) {
      change.dueDate = updated.startDate;
    }
    if (Object.keys(change).length) tx.update('payments', p.id, change);
  }
  return updated;
}

/**
 * Новый график с выбранной даты (решение 105). До from занятия идут по прежнему графику
 * (он запоминается в pastSchedules), с from — по новому. from не позже даты начала — график
 * просто заменяется. Переносы и отметки не трогаются.
 */
export function setClubSchedule(tx, clubId, schedule, from) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (from <= club.startDate) return tx.update('clubs', club.id, { schedule, pastSchedules: [] });
  const until = addDays(from, -1);
  // Прежние графики, закончившиеся до from, остаются; действовавший накануне from — обрезается.
  const kept = club.pastSchedules.filter((p) => p.until < until);
  const before = scheduleOn(club, until);
  const pastSchedules = [...kept, { until, schedule: before }];
  return tx.update('clubs', club.id, { schedule, pastSchedules });
}

/**
 * План смены типа оплаты (решения 97 и 100). Привязанный платёж не дублируется, а обновляется:
 * ближайший неоплаченный платёж кружка становится платежом нового типа (сумма — новая цена,
 * срок и месяц — по новому типу), остальные неоплаченные удаляются, оплаченные не трогаются.
 * Чем стать: пакет — платёж за пакет со сроком сегодня; абонемент — ближайший месяц, ещё
 * не покрытый платежом кружка; «по итогам месяца» — квитанция за прошлый месяц, если он
 * не покрыт и кружок тогда уже шёл. Нечем стать — неоплаченный платёж удаляется.
 * @returns {{ keep: object | null, target: object | null, removed: { count: number, sum: number, ids: string[] } }}
 */
function planPayTypeChange(tx, club, patch, today) {
  const updated = { ...club, ...patch, payTypeSince: today };
  const mine = tx.all('payments').filter((p) => p.clubId === club.id);
  const unpaid = mine.filter((p) => p.auto && isUnpaid(p)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const covered = new Set(mine.filter((p) => !unpaid.includes(p) && p.clubMonth !== null).map((p) => p.clubMonth));
  for (const m of club.skippedMonths ?? []) covered.add(m);
  const startMonth = monthOf(updated.startDate);
  const free = (m) => m >= startMonth && !covered.has(m);
  let target = null;
  if (updated.payType === 'package') {
    target = { clubMonth: null, packageLessons: updated.packageSize, dueDate: today };
  } else if (updated.payType === 'month') {
    const m = [0, 1, 2].map((i) => addMonths(monthOf(today), i)).find(free);
    if (m) target = { clubMonth: m, packageLessons: null, dueDate: monthDueDate(updated, m) };
  } else {
    const prev = addMonths(monthOf(today), -1);
    if (free(prev)) target = { clubMonth: prev, packageLessons: null, dueDate: monthDueDate(updated, prev) };
  }
  if (target) Object.assign(target, { amount: updated.price, amountEdited: false, title: updated.title, institutionId: updated.institutionId });
  const keep = target ? unpaid[0] ?? null : null;
  const removed = unpaid.filter((p) => p !== keep);
  return {
    keep, target: keep ? target : null,
    removed: { count: removed.length, sum: sumMoney(removed.map((p) => p.amount)), ids: removed.map((p) => p.id) },
  };
}

/** Что произойдёт при смене типа — для окна подтверждения. */
export function previewChangePayType(tx, clubId, patch, today) {
  return planPayTypeChange(tx, findOrFail(tx, 'clubs', clubId), patch, today);
}

/**
 * Смена типа оплаты (решения владельца 97 и 100): см. planPayTypeChange. Затем абонемент
 * досоздаёт платежи на этот и два следующих месяца; у пакета новый пакет — кнопкой «+ Пакет»;
 * «по итогам месяца» — квитанции с 1-го числа следующего месяца. Дата смены запоминается:
 * остаток пакета считается по отметкам с неё.
 * patch — все поля формы кружка, включая новый payType, payDay и packageSize.
 */
export function changeClubPayType(tx, clubId, patch, today) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.archivedAt !== null) throw new DomainError('Кружок в архиве');
  if (patch.payType === club.payType) throw new DomainError('Тип оплаты не изменился');
  if (Object.hasOwn(patch, 'childId') && patch.childId !== club.childId) throw new DomainError('Ребёнка кружка сменить нельзя');
  const plan = planPayTypeChange(tx, club, patch, today);
  for (const id of plan.removed.ids) tx.softDelete('payments', id);
  tx.update('clubs', club.id, { ...patch, payTypeSince: today });
  if (plan.keep) tx.update('payments', plan.keep.id, plan.target);
  ensureClubPayments(tx, club.id, today);
  return plan;
}

/** Что удалит архивирование кружка: неоплаченные будущие платежи (срок сегодня и позже). */
export function previewArchiveClub(tx, clubId, today) {
  const removed = tx.all('payments').filter((p) => p.clubId === clubId && isUnpaid(p) && p.dueDate >= today);
  return { count: removed.length, sum: sumMoney(removed.map((p) => p.amount)), ids: removed.map((p) => p.id) };
}

/** Архивирование кружка: неоплаченные будущие удаляются, просроченные и оплаченные остаются. */
export function archiveClub(tx, clubId, today, nowIso) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.archivedAt !== null) return previewArchiveClub(tx, clubId, today);
  const preview = previewArchiveClub(tx, clubId, today);
  for (const id of preview.ids) tx.softDelete('payments', id);
  tx.update('clubs', club.id, { archivedAt: nowIso });
  return preview;
}

// ---------- дети ----------

/** Что удалит архивирование ребёнка: все его неоплаченные платежи. */
export function previewArchiveChild(tx, childId) {
  const removed = tx.all('payments').filter((p) => p.childId === childId && isUnpaid(p));
  const clubs = tx.all('clubs').filter((c) => c.childId === childId && c.archivedAt === null);
  return { count: removed.length, sum: sumMoney(removed.map((p) => p.amount)), ids: removed.map((p) => p.id), clubs: clubs.length };
}

/** Архивирование ребёнка: кружки архивируются, неоплаченные платежи удаляются, оплаченные остаются. */
export function archiveChild(tx, childId, nowIso) {
  const child = findOrFail(tx, 'children', childId);
  const preview = previewArchiveChild(tx, childId);
  if (child.archivedAt !== null) return preview;
  for (const id of preview.ids) tx.softDelete('payments', id);
  for (const club of tx.all('clubs').filter((c) => c.childId === childId && c.archivedAt === null)) {
    tx.update('clubs', club.id, { archivedAt: nowIso });
  }
  tx.update('children', child.id, { archivedAt: nowIso });
  return preview;
}

// ---------- посещения ----------

/**
 * Кнопки «Был» и «Не был». Повторное нажатие того же снимает отметку.
 * Отмечать можно дни не позже сегодня и только дни занятий по графику.
 * @returns {'present' | 'absent' | null} новое состояние
 */
export function toggleAttendance(tx, clubId, date, status, today, { charged = true } = {}) {
  const club = findOrFail(tx, 'clubs', clubId);
  // «Отменено» можно поставить заранее — это и есть «пропустить занятие» (решение 103).
  if (date > today && status !== 'cancelled') throw new DomainError('Будущие занятия отмечать нельзя');
  if (date < club.startDate) throw new DomainError('Кружок ещё не начался');
  if (status === 'cancelled' && lessonTime(club, date) === null) throw new DomainError('В этот день занятия нет');
  const current = attendanceOn(tx.all('attendance'), clubId, date);
  if (current && current.status === status) {
    tx.remove('attendance', current.id);
    return null;
  }
  // «Был» всегда списывает занятие; у «Не был» — как выбрал родитель (решение 82);
  // «Отменено» не списывается и не считается ни пропуском, ни посещением (решение 103).
  const fields = { status, charged: status === 'present' ? true : status === 'cancelled' ? false : charged };
  if (current) tx.update('attendance', current.id, fields);
  else tx.create('attendance', { clubId, date, ...fields });
  return status;
}

/**
 * Перенос одного занятия (решение 104): date — день по графику, toDate и time — куда.
 * Остальной график не меняется. Перенос на тот же день — смена только времени.
 * Отмеченное занятие сначала нужно снять с отметки.
 */
export function moveLesson(tx, clubId, date, toDate, time) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (scheduledTime(club, date) === null) throw new DomainError('В этот день занятия по графику нет');
  if (toDate < club.startDate) throw new DomainError('Кружок ещё не начался');
  const others = club.moves.filter((m) => m.date !== date);
  const current = club.moves.find((m) => m.date === date);
  const nowOn = current ? current.toDate : date;
  if (attendanceOn(tx.all('attendance'), club.id, nowOn)) throw new DomainError('Сначала снимите отметку с занятия');
  if (toDate === date && time === scheduledTime(club, date)) return resetLessonMove(tx, clubId, date);
  if (toDate !== date) {
    const busy = others.some((m) => m.toDate === toDate) || (scheduledTime(club, toDate) !== null && !others.some((m) => m.date === toDate));
    if (busy) throw new DomainError('В этот день у кружка уже есть занятие');
    if (attendanceOn(tx.all('attendance'), club.id, toDate)) throw new DomainError('В этот день у кружка уже есть отметка');
  }
  const moves = [...others, { date, toDate, time }].sort((a, b) => a.date.localeCompare(b.date));
  return tx.update('clubs', club.id, { moves });
}

/** Вернуть занятие по графику (снять перенос). */
export function resetLessonMove(tx, clubId, date) {
  const club = findOrFail(tx, 'clubs', clubId);
  const current = club.moves.find((m) => m.date === date);
  if (!current) return club;
  if (current.toDate !== date && attendanceOn(tx.all('attendance'), club.id, current.toDate)) throw new DomainError('Сначала снимите отметку с занятия');
  if (club.moves.some((m) => m.date !== date && m.toDate === date)) throw new DomainError('На этот день уже перенесено другое занятие кружка');
  return tx.update('clubs', club.id, { moves: club.moves.filter((m) => m.date !== date) });
}

// ---------- каникулы и болезни (решение 106) ----------

/**
 * Период, когда ребёнок не ходит: kind — 'vacation' или 'sick', from и to включительно.
 * replaceFrom — начало правимого периода (при правке). Периоды одного ребёнка не пересекаются.
 */
export function saveChildBreak(tx, childId, { from, to, kind }, replaceFrom = null) {
  const child = findOrFail(tx, 'children', childId);
  if (to < from) throw new DomainError('Конец не раньше начала');
  const others = child.breaks.filter((b) => b.from !== replaceFrom);
  const clash = others.find((b) => b.from <= to && from <= b.to);
  if (clash) throw new DomainError('Пересекается с другим периодом ребёнка');
  const breaks = [...others, { from, to, kind }].sort((a, b) => a.from.localeCompare(b.from));
  return tx.update('children', child.id, { breaks });
}

export function removeChildBreak(tx, childId, from) {
  const child = findOrFail(tx, 'children', childId);
  return tx.update('children', child.id, { breaks: child.breaks.filter((b) => b.from !== from) });
}
