// Отметки «Был» / «Не был» — общие для Главной и Занятий.
// «Не был»: у пакета — списать ли занятие (решение 82), у абонемента — продлить ли срок (решение 91),
// «по итогам месяца» — без вопросов (решение 99).

import { toggleAttendance } from '../domain/actions.js';
import { attendanceOn, clubBalance } from '../domain/clubs.js';
import { formatDay } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { confirmDialog } from '../ui/layers.js';
import { openClubForm } from './clubForm.js';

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

/** Кнопки «Был» / «Не был» и подпись о списании. */
export function attendanceControls(ctx, { club, date, status, charged, keyPrefix }) {
  const btn = (s, label) => h('button', {
    type: 'button',
    class: ['btn', 'btn--toggle', status === s ? 'is-on' : null],
    'aria-pressed': status === s ? 'true' : 'false',
    'aria-label': `${label}: ${club.title}`,
    'data-key': `${keyPrefix}-${s}`,
    on: { click: () => mark(ctx, club, date, s) },
  }, label);
  return [
    h('div', { class: 'row__buttons' }, btn('present', 'Был'), btn('absent', 'Не был')),
    status === 'absent' && absenceNote(club, charged) ? h('p', { class: 'row__note', 'data-role': 'absence-note', text: absenceNote(club, charged) }) : null,
  ];
}
