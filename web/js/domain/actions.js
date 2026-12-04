// Действия над данными. Каждое получает tx из store.transact() и проверяет правила
// разделов 7–9. Ошибка правила — DomainError с понятным текстом для пользователя.

import { addMonths, dateInMonth, monthOf } from '../core/dates.js';
import { sumMoney } from '../core/money.js';
import { isUnpaid } from './payments.js';
import { abonementPeriods, attendanceOn } from './clubs.js';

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
 * Платёж кружка, который удалять нельзя: кружок ещё работает и создаст платёж заново.
 * Платёж кружка из архива удаляется как обычный (решение 93).
 */
export function isLockedClubPayment(p, clubs) {
  if (!p.auto) return false;
  const club = clubs.find((c) => c.id === p.clubId);
  return !!club && club.archivedAt === null;
}

/** Удаление: оплаченный — сначала «Отменить оплату»; созданный работающим кружком не удаляется. */
export function deletePayment(tx, paymentId) {
  const p = findOrFail(tx, 'payments', paymentId);
  if (!isUnpaid(p)) throw new DomainError('Сначала отмените оплату');
  if (isLockedClubPayment(p, tx.all('clubs'))) throw new DomainError('Платёж создан кружком. Чтобы убрать его, отправьте кружок в архив.');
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
 * не раньше месяца перед добавлением кружка или сменой типа — старые квитанции, скорее всего, уже оплачены.
 */
function clubPaymentMonths(club, today) {
  const current = monthOf(today);
  if (club.payType === 'month') return [0, 1, 2].map((i) => addMonths(current, i));
  const since = club.payTypeSince ?? today; // у кружка «по итогам месяца» дата всегда есть: createClub и changeClubPayType её ставят
  const months = [];
  for (let m = addMonths(monthOf(since), -1); m < current; m = addMonths(m, 1)) months.push(m);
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
  else ensureClubPayments(tx, club.id, today);
  return club;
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
    if (scheduleChanged && p.clubMonth !== null) {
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

/** Смена типа оплаты (решение 97): что удалится — все неоплаченные платежи, созданные кружком. */
export function previewChangePayType(tx, clubId) {
  const removed = tx.all('payments').filter((p) => p.clubId === clubId && p.auto && isUnpaid(p));
  return { count: removed.length, sum: sumMoney(removed.map((p) => p.amount)), ids: removed.map((p) => p.id) };
}

/**
 * Смена типа оплаты (решение владельца 97). Неоплаченные платежи старого типа удаляются,
 * оплаченные остаются в истории. Абонемент получает платежи на три месяца, пакет — платёж
 * со сроком сегодня. Дата смены запоминается: остаток пакета считается по отметкам с неё.
 * patch — все поля формы кружка, включая новый payType, payDay и packageSize.
 */
export function changeClubPayType(tx, clubId, patch, today) {
  const club = findOrFail(tx, 'clubs', clubId);
  if (club.archivedAt !== null) throw new DomainError('Кружок в архиве');
  if (patch.payType === club.payType) throw new DomainError('Тип оплаты не изменился');
  if (Object.hasOwn(patch, 'childId') && patch.childId !== club.childId) throw new DomainError('Ребёнка кружка сменить нельзя');
  const preview = previewChangePayType(tx, clubId);
  for (const id of preview.ids) tx.softDelete('payments', id);
  const updated = tx.update('clubs', club.id, { ...patch, payTypeSince: today });
  if (updated.payType === 'package') tx.create('payments', clubPaymentFields(updated, { dueDate: today, packageLessons: updated.packageSize }));
  else ensureClubPayments(tx, club.id, today);
  return preview;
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
  if (date > today) throw new DomainError('Будущие занятия отмечать нельзя');
  if (date < club.startDate) throw new DomainError('Кружок ещё не начался');
  const current = attendanceOn(tx.all('attendance'), clubId, date);
  if (current && current.status === status) {
    tx.remove('attendance', current.id);
    return null;
  }
  // «Был» всегда списывает занятие; у «Не был» — как выбрал родитель (решение 82).
  const fields = { status, charged: status === 'present' ? true : charged };
  if (current) tx.update('attendance', current.id, fields);
  else tx.create('attendance', { clubId, date, ...fields });
  return status;
}
