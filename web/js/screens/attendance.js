// Отметки «Был» / «Не был» — общие для Главной и Занятий.
// «Не был» спрашивает, списать ли занятие (решение владельца 82). Если окно закрыли,
// ничего не выбрав, — занятие списано (так же решила владелец).

import { toggleAttendance } from '../domain/actions.js';
import { attendanceOn } from '../domain/clubs.js';
import { h } from '../ui/dom.js';
import { confirmDialog } from '../ui/layers.js';

/** Подпись под «Не был»: что стало с занятием. */
export function absenceNote(club, charged) {
  if (charged) return 'Не был · занятие списано';
  return club.payType === 'month' ? 'Не был · занятие перенесено на следующий месяц' : 'Не был · занятие осталось в пакете';
}

async function mark(ctx, club, date, status) {
  const today = ctx.today();
  const current = attendanceOn(ctx.store.all('attendance'), club.id, date);
  let charged = true;
  if (status === 'absent' && current?.status !== 'absent') {
    charged = await confirmDialog({
      title: club.payType === 'month' ? 'Списать занятие с абонемента?' : 'Списать занятие с пакета?',
      text: club.payType === 'month'
        ? '«Не списывать» — занятие перенесётся на следующий месяц.'
        : '«Не списывать» — занятие останется в пакете.',
      okText: 'Списать',
      cancelText: 'Не списывать',
      dismissResult: true,
    });
  }
  return ctx.act((tx) => toggleAttendance(tx, club.id, date, status, today, { charged }));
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
    status === 'absent' ? h('p', { class: 'row__note', 'data-role': 'absence-note', text: absenceNote(club, charged) }) : null,
  ];
}
