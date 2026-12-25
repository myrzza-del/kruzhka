// Отметки «Был» / «Не был» — общие для Главной и Занятий.
// «Не был»: у пакета — списать ли занятие (решение 82), у абонемента — продлить ли срок (решение 91),
// «по итогам месяца» — без вопросов (решение 99).

import { isTimeString, weekday } from '../core/dates.js';
import { moveLesson, resetLessonMove, toggleAttendance } from '../domain/actions.js';
import { attendanceOn, clubBalance, scheduledTime } from '../domain/clubs.js';
import { formatDay, WEEKDAY_SHORT } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { makeForm, textField } from '../ui/form.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { dateError } from '../ui/validate.js';
import { openClubForm } from './clubForm.js';
import { shareLesson } from './shareSheets.js';

/** Подпись под «Не был» у пакета: что стало с занятием. У других типов подписи нет. */
export function absenceNote(club, charged) {
  if (club.payType !== 'package') return null;
  return charged ? 'Не был · занятие списано' : 'Не был · занятие осталось в пакете';
}

/**
 * «Не был».
 * Пакет (решение 82): «Списать занятие с пакета?»; закрыли без выбора — списано.
 * Абонемент (решение 91): отметка ставится сразу, затем «Продлить абонемент?» —
 * «Изменить дату» открывает форму кружка на сроке абонемента.
 * По итогам месяца (решение 99): отметка ставится сразу, без вопросов.
 */
async function mark(ctx, club, date, status) {
  const today = ctx.today();
  const current = attendanceOn(ctx.store.all('attendance'), club.id, date);
  const asking = status === 'absent' && current?.status !== 'absent';
  if (!asking || club.payType !== 'package') {
    const ok = await ctx.act((tx) => toggleAttendance(tx, club.id, date, status, today));
    if (ok && asking && club.payType === 'month') await offerProlong(ctx, club, today);
    return ok;
  }
  const charged = await confirmDialog({
    title: 'Списать занятие с пакета?',
    text: '«Не списывать» — занятие останется в пакете.',
    okText: 'Списать',
    cancelText: 'Не списывать',
    dismissResult: true,
  });
  return ctx.act((tx) => toggleAttendance(tx, club.id, date, status, today, { charged }));
}

async function offerProlong(ctx, club, today) {
  const b = clubBalance(club, { attendance: [], payments: ctx.store.all('payments') }, today);
  if (!b.paid) return;
  const yes = await confirmDialog({
    title: 'Продлить абонемент?',
    text: `Занятие пропущено. Сейчас абонемент ${b.expired ? 'закончился' : 'действует до'} ${formatDay(b.until)} — дату окончания можно перенести.`,
    okText: 'Изменить дату',
    cancelText: 'Нет',
  });
  if (yes) openClubForm(ctx, ctx.store.get('clubs', club.id), { focus: 'abonementUntil' });
}

/** «15 декабря (вт)» — без склонения дня недели. */
const dayName = (date) => `${formatDay(date)} (${WEEKDAY_SHORT[weekday(date) - 1].toLowerCase()})`;

/**
 * «Перенести» (решение 104): другой день и/или время только для этого занятия.
 * date — день по графику; у уже перенесённого — можно вернуть по графику.
 */
export function openMoveLesson(ctx, club, date) {
  const move = club.moves.find((m) => m.date === date);
  const fields = {
    toDate: textField({ label: 'Дата', name: 'toDate', type: 'date', value: move?.toDate ?? date }),
    time: textField({ label: 'Время', name: 'time', type: 'time', value: move?.time ?? scheduledTime(club, date) }),
  };
  fields.toDate.input.min = club.startDate;
  return openSheet({
    title: 'Перенести занятие',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text', 'data-role': 'move-from' }, `${club.title} · по графику ${dayName(date)}, ${scheduledTime(club, date)}`),
      makeForm({
        fields,
        submitText: 'Перенести',
        extra: h('p', { class: 'form__note', text: 'Меняется только это занятие, остальной график прежний.' }),
        validate: (v) => {
          const errors = {};
          const d = dateError(v.toDate, 'Укажите дату');
          if (d) errors.toDate = d;
          else if (v.toDate < club.startDate) errors.toDate = `Не раньше ${formatDay(club.startDate)}`;
          if (!isTimeString(v.time)) errors.time = 'Укажите время';
          return errors;
        },
        onSubmit: async (v) => {
          if (await ctx.act((tx) => moveLesson(tx, club.id, date, v.toDate, v.time), 'Занятие перенесено')) layer.close();
        },
      }),
      move ? h('button', {
        type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'move-reset',
        on: { click: async () => { if (await ctx.act((tx) => resetLessonMove(tx, club.id, date), 'Занятие по графику')) layer.close(); } },
      }, 'Вернуть по графику') : null),
  });
}

/**
 * Кнопки отметок и подписи у занятия.
 * Сегодня и раньше: «Был», «Не был», «Отменено»; будущее — только «Отменено» (решение 103).
 * «Перенести» — у неотмеченного занятия (решение 104). Перенесённое в другой день — только подпись.
 */
export function attendanceControls(ctx, { club, date, time, status, charged, keyPrefix, today, movedFrom = null, movedTo = null }) {
  const original = movedFrom ?? date;
  const moveBtn = h('button', {
    type: 'button', class: 'btn btn--ghost row__move', 'data-key': `${keyPrefix}-move`, 'aria-label': `Перенести: ${club.title}`,
    on: { click: () => openMoveLesson(ctx, ctx.store.get('clubs', club.id), original) },
  }, 'Перенести');
  if (movedTo) {
    return [
      h('p', { class: 'row__note', 'data-role': 'moved-to', text: `Перенесено на ${dayName(movedTo.date)}, ${movedTo.time}` }),
      h('div', { class: 'row__buttons' }, moveBtn),
    ];
  }
  const btn = (s, label) => h('button', {
    type: 'button',
    class: ['btn', 'btn--toggle', status === s ? 'is-on' : null],
    'aria-pressed': status === s ? 'true' : 'false',
    'aria-label': `${label}: ${club.title}`,
    'data-key': `${keyPrefix}-${s}`,
    on: { click: () => mark(ctx, club, date, s) },
  }, label);
  const past = date <= today;
  const notes = [
    movedFrom ? h('p', { class: 'row__note', 'data-role': 'moved-from', text: movedFrom === date ? 'Время изменено только на этот день' : `Перенесено с ${formatDay(movedFrom)}` }) : null,
    status === 'absent' && absenceNote(club, charged) ? h('p', { class: 'row__note', 'data-role': 'absence-note', text: absenceNote(club, charged) }) : null,
    status === 'cancelled' ? h('p', { class: 'row__note', 'data-role': 'cancelled-note', text: 'Занятие отменено — не считается ни пропуском, ни посещением' }) : null,
    !past && status !== 'cancelled' ? h('p', { class: 'row__note', text: 'Отметить «Был» или «Не был» можно в день занятия' }) : null,
  ];
  return [
    ...notes,
    h('div', { class: 'row__buttons' },
      past ? btn('present', 'Был') : null,
      past ? btn('absent', 'Не был') : null,
      btn('cancelled', 'Отменено')),
    // Решение 119: «Поделиться» — у неотменённого занятия, рядом с «Перенести».
    status !== 'cancelled' ? h('div', { class: 'row__buttons' },
      status === null ? moveBtn : null,
      h('button', {
        type: 'button', class: 'btn btn--ghost row__move', 'data-key': `${keyPrefix}-share`, 'aria-label': `Поделиться: ${club.title}`,
        on: { click: () => shareLesson(ctx, club.id, date, time) },
      }, 'Поделиться')) : null,
  ];
}
