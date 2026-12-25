// Форма кружка (раздел 8): ребёнок, название, учреждение, тип оплаты (меняется при правке
// с подтверждением, решение 97), цена, день оплаты 1–28 (абонемент и «по итогам месяца», решение 99),
// занятий в пакете 1–99 (пакет),
// дата начала, график с временем для каждого выбранного дня.

import { isTimeString } from '../core/dates.js';
import { formatMoney, MAX_AMOUNT, parseMoney } from '../core/money.js';
import { PAYMENT_FORMS, plural } from '../core/plural.js';
import { changeClubPayType, createClub, ensureClubPayments, previewChangePayType, setAbonementEnd, setClubSchedule, updateClub } from '../domain/actions.js';
import { abonementPeriods, isActive } from '../domain/clubs.js';
import { formatDay, PAY_TYPE_LABELS, WEEKDAY_FULL } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { makeForm, radioField, selectField, textAreaField, textField } from '../ui/form.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';
import { cleanNote, dateError } from '../ui/validate.js';
import { openChildForm } from './childForm.js';

const len = (s) => [...s.trim()].length;
const PAY_DAY_HINTS = {
  month: 'Число месяца от 1 до 28',
  postpay: 'До какого числа следующего месяца платить по квитанции, от 1 до 28',
};
const intIn = (s, min, max) => /^\d{1,2}$/.test(s.trim()) && Number(s) >= min && Number(s) <= max;

export function validateClub(v) {
  const errors = {};
  if (!v.childId) errors.childId = 'Выберите ребёнка';
  if (len(v.title) === 0) errors.title = 'Введите название';
  else if (len(v.title) > 60) errors.title = 'Не длиннее 60 символов';
  if (v.price.trim() === '') errors.price = 'Введите цену, например 4 000';
  else {
    const kop = parseMoney(v.price);
    if (kop === null) errors.price = `Цена числом, например 4 000 или 350,50; не больше ${formatMoney(MAX_AMOUNT)}`;
    else if (kop <= 0) errors.price = 'Цена должна быть больше нуля';
  }
  if (v.payType !== 'package' && !intIn(v.payDay, 1, 28)) errors.payDay = 'День оплаты от 1 до 28';
  if (v.payType === 'package' && !intIn(v.packageSize, 1, 99)) errors.packageSize = 'Занятий в пакете от 1 до 99';
  const start = dateError(v.startDate, 'Укажите дату начала');
  if (start) errors.startDate = start;
  for (const [name, max] of [['teacher', 60], ['place', 100], ['room', 20], ['comment', 200]]) {
    if (len(v[name] ?? '') > max) errors[name] = `Не длиннее ${max} символов`;
  }
  if (v.schedule.length === 0) errors.schedule = 'Выберите хотя бы один день';
  else if (v.schedule.some((s) => !isTimeString(s.time))) errors.schedule = 'Укажите время для каждого выбранного дня';
  return errors;
}

/** Поле графика: семь дней, у выбранного — время. */
function scheduleField(initial = []) {
  const byDay = new Map(initial.map((s) => [s.weekday, s.time]));
  const error = h('p', { class: 'field__error', id: 'schedule-error', hidden: true });
  const rows = WEEKDAY_FULL.map((name, i) => {
    const weekday = i + 1;
    const check = h('input', { type: 'checkbox', id: `day-${weekday}`, checked: byDay.has(weekday) });
    const time = h('input', {
      type: 'time', class: 'field__input sched__time', id: `time-${weekday}`, value: byDay.get(weekday) ?? '',
      'aria-label': `Время, ${name.toLowerCase()}`,
    });
    const sync = () => { time.hidden = !check.checked; };
    check.addEventListener('change', () => {
      sync();
      if (check.checked && !time.value) time.focus();
    });
    sync();
    return { weekday, check, time, el: h('div', { class: 'sched__row' }, h('label', { class: 'check sched__day', for: `day-${weekday}` }, check, h('span', {}, name)), time) };
  });
  const group = h('div', { class: 'sched', role: 'group', 'aria-labelledby': 'schedule-label' }, rows.map((r) => r.el));
  const el = h('div', { class: 'field' }, h('p', { class: 'field__label', id: 'schedule-label', text: 'График' }), group, error);
  return {
    el,
    value: () => rows.filter((r) => r.check.checked).map((r) => ({ weekday: r.weekday, time: r.time.value })),
    setError(msg) {
      el.classList.toggle('field--error', !!msg);
      // Красная рамка — только у выбранных дней без времени.
      for (const r of rows) {
        const bad = !!msg && r.check.checked && !isTimeString(r.time.value);
        r.time.classList.toggle('is-invalid', bad);
        if (bad) r.time.setAttribute('aria-invalid', 'true');
        else r.time.removeAttribute('aria-invalid');
      }
      error.hidden = !msg;
      error.textContent = msg ?? '';
      if (msg) group.setAttribute('aria-describedby', 'schedule-error');
      else group.removeAttribute('aria-describedby');
    },
    focus() {
      const missing = rows.find((r) => r.check.checked && !isTimeString(r.time.value));
      (missing ? missing.time : rows[0].check).focus();
    },
  };
}

/** Подтверждение смены типа оплаты (решения 97 и 100): какой платёж обновится, что удалится. */
async function confirmPayTypeChange(ctx, club, patch, today) {
  const plan = await ctx.store.transact((tx) => previewChangePayType(tx, club.id, patch, today));
  const parts = [`«${PAY_TYPE_LABELS[club.payType]}» → «${PAY_TYPE_LABELS[patch.payType]}».`];
  if (plan.keep) {
    parts.push(`Неоплаченный платёж ${formatMoney(plan.keep.amount)} до ${formatDay(plan.keep.dueDate)} обновится: ${formatMoney(plan.target.amount)} до ${formatDay(plan.target.dueDate)}.`);
  }
  if (plan.removed.count) {
    parts.push(`${plan.keep ? 'Другие неоплаченные' : 'Неоплаченные'} платежи кружка удалятся: ${plan.removed.count} ${plural(plan.removed.count, PAYMENT_FORMS)} на сумму ${formatMoney(plan.removed.sum)}.`);
  }
  parts.push({
    package: plan.keep ? 'Следующий пакет — кнопкой «+ Пакет».' : 'Новый пакет добавьте кнопкой «+ Пакет».',
    month: 'Платежи абонемента — на этот и два следующих месяца, срок абонемента считается с даты оплаты.',
    postpay: 'Дальше платёж за месяц будет появляться 1-го числа следующего месяца.',
  }[patch.payType]);
  parts.push('Оплаченные платежи и отметки посещений сохранятся.');
  return confirmDialog({ title: 'Сменить тип оплаты?', text: parts.join(' '), okText: 'Сменить' });
}

/**
 * @param {{ focus?: 'abonementUntil' }} [opts] — после «Не был» форма открывается на сроке абонемента.
 */
export function openClubForm(ctx, club = null, opts = {}) {
  const today = ctx.today();
  const children = ctx.store.all('children').filter((c) => isActive(c) || c.id === club?.childId);
  if (children.length === 0) {
    showToast('Сначала добавьте ребёнка');
    openChildForm(ctx);
    return null;
  }
  const institutions = ctx.store.all('institutions');
  const fields = {
    childId: selectField({
      label: 'Ребёнок', name: 'childId', value: club?.childId ?? (children.length === 1 ? children[0].id : ''),
      options: [{ value: '', label: 'Выберите' }, ...children.map((c) => ({ value: c.id, label: c.name }))],
    }),
    title: textField({ label: 'Название', name: 'title', value: club?.title ?? '' }),
    institutionId: selectField({
      label: 'Учреждение', name: 'institutionId', value: club?.institutionId ?? '',
      options: [{ value: '', label: 'Не выбрано' }, ...institutions.map((i) => ({ value: i.id, label: i.name }))],
    }),
    payType: radioField({
      label: 'Оплата', name: 'payType', value: club?.payType ?? 'month',
      options: Object.entries(PAY_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    }),
    price: textField({
      label: 'Цена, ₽', name: 'price', inputmode: 'decimal',
      value: club ? formatMoney(club.price).replace(/ ₽$/, '').replace(/ /g, ' ') : '',
      hint: 'За месяц или за пакет',
    }),
    payDay: textField({ label: 'День оплаты', name: 'payDay', inputmode: 'numeric', value: club?.payDay ? String(club.payDay) : '', hint: PAY_DAY_HINTS.month }),
    packageSize: textField({ label: 'Занятий в пакете', name: 'packageSize', inputmode: 'numeric', value: club?.packageSize ? String(club.packageSize) : '', hint: 'От 1 до 99' }),
    startDate: textField({ label: 'Дата начала', name: 'startDate', type: 'date', value: club?.startDate ?? today }),
    schedule: scheduleField(club?.schedule),
    // Решение 105: при правке графика — с какой даты действует новый.
    scheduleFrom: textField({
      label: 'Новый график действует с', name: 'scheduleFrom', type: 'date', value: today,
      hint: 'До этой даты занятия — по прежнему графику, отметки сохраняются',
    }),
    // Решение 103: необязательные поля.
    teacher: textField({ label: 'Преподаватель', name: 'teacher', value: club?.teacher ?? '', hint: 'Необязательно, до 60 символов' }),
    place: textField({ label: 'Место', name: 'place', value: club?.place ?? '', hint: 'Необязательно, например адрес; до 100 символов' }),
    room: textField({ label: 'Кабинет', name: 'room', value: club?.room ?? '', hint: 'Необязательно, до 20 символов' }),
    // Решение 118: что взять с собой и т. п.
    comment: textAreaField({ label: 'Комментарий', name: 'comment', value: club?.comment ?? '', rows: 2, hint: 'Необязательно, например: сменка, форма, вода; до 200 символов' }),
  };
  // Срок абонемента (решение 91) — у оплаченного абонемента.
  const period = club?.payType === 'month' ? abonementPeriods(club, ctx.store.all('payments')).at(-1) : null;
  if (period) {
    fields.abonementUntil = textField({
      label: 'Абонемент действует до', name: 'abonementUntil', type: 'date', value: period.end,
      hint: `Оплачен с ${formatDay(period.start)}. Обычно — до ${formatDay(period.defaultEnd)}. Можно продлить, например, после пропуска.`,
    });
    fields.abonementUntil.input.min = period.start;
  }
  if (club) fields.childId.input.disabled = true;
  const syncType = () => {
    const type = fields.payType.value();
    fields.payDay.el.hidden = type === 'package';
    fields.payDay.el.querySelector('.field__hint').textContent = PAY_DAY_HINTS[type] ?? '';
    fields.packageSize.el.hidden = type !== 'package';
    // Срок абонемента — только пока тип не меняется.
    if (fields.abonementUntil) fields.abonementUntil.el.hidden = type !== club.payType;
  };
  fields.payType.el.addEventListener('change', syncType);
  syncType();
  const scheduleKey = (list) => JSON.stringify([...list].sort((a, b) => a.weekday - b.weekday));
  const scheduleChanged = () => !!club && scheduleKey(fields.schedule.value()) !== scheduleKey(club.schedule);
  const syncSchedule = () => { fields.scheduleFrom.el.hidden = !scheduleChanged(); };
  fields.schedule.el.addEventListener('change', syncSchedule);
  fields.schedule.el.addEventListener('input', syncSchedule);
  syncSchedule();

  const sheet = openSheet({
    title: club ? 'Кружок' : 'Новый кружок',
    content: (layer) => makeForm({
      fields,
      extra: club ? h('p', { class: 'form__note', text: 'Ребёнка после создания изменить нельзя. При смене типа оплаты приложение попросит подтверждение.' }) : null,
      validate: (v) => {
        const errors = validateClub(v);
        if (scheduleChanged()) {
          const err = dateError(v.scheduleFrom, 'Укажите дату');
          if (err) errors.scheduleFrom = err;
        }
        if (period && v.payType === club.payType) {
          const err = dateError(v.abonementUntil, 'Укажите дату');
          if (err) errors.abonementUntil = err;
          else if (v.abonementUntil < period.start) errors.abonementUntil = `Не раньше ${formatDay(period.start)}`;
        }
        return errors;
      },
      onSubmit: async (v) => {
        const data = {
          title: v.title.trim(),
          institutionId: v.institutionId || null,
          price: parseMoney(v.price),
          payDay: v.payType !== 'package' ? Number(v.payDay) : null,
          packageSize: v.payType === 'package' ? Number(v.packageSize) : null,
          startDate: v.startDate,
          teacher: cleanNote(v.teacher),
          place: cleanNote(v.place),
          room: cleanNote(v.room),
          comment: cleanNote(v.comment),
        };
        if (club && v.payType !== club.payType) {
          if (!(await confirmPayTypeChange(ctx, club, { ...data, payType: v.payType }, today))) return;
          const ok = await ctx.act((tx) => {
            changeClubPayType(tx, club.id, { ...data, payType: v.payType }, today);
            if (scheduleChanged()) setClubSchedule(tx, club.id, v.schedule, v.scheduleFrom);
          }, 'Тип оплаты изменён');
          if (ok) layer.close();
          return;
        }
        const ok = await ctx.act((tx) => {
          if (!club) return createClub(tx, { ...data, schedule: v.schedule, childId: v.childId, payType: v.payType }, today);
          updateClub(tx, club.id, data);
          if (scheduleChanged()) setClubSchedule(tx, club.id, v.schedule, v.scheduleFrom);
          if (period) setAbonementEnd(tx, club.id, v.abonementUntil);
          return ensureClubPayments(tx, club.id, today);
        }, club ? 'Сохранено' : 'Кружок добавлен');
        if (ok) layer.close();
      },
    }),
  });
  if (opts.focus === 'abonementUntil' && fields.abonementUntil) {
    fields.abonementUntil.input.scrollIntoView({ block: 'center' });
    fields.abonementUntil.focus();
  }
  return sheet;
}
