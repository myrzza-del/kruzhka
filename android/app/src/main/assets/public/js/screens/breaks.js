// Каникулы и болезни ребёнка (решение 106): период, когда ребёнок не ходит на кружки.
// В этот период занятия ребёнка не показываются и не требуют отметок. Абонемент сам
// не продлевается: после болезни приложение предлагает перенести дату вручную.

import { removeChildBreak, saveChildBreak } from '../domain/actions.js';
import { abonementPeriods, isActive } from '../domain/clubs.js';
import { BREAK_LABELS, formatDay, formatPeriod } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { makeForm, radioField, textField } from '../ui/form.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { dateError } from '../ui/validate.js';
import { openClubForm } from './clubForm.js';

/** Список периодов в окне ребёнка: текущие и будущие, прошедшие — последние три. */
export function breaksBlock(ctx, child, close) {
  const today = ctx.today();
  const list = [...child.breaks].sort((a, b) => b.from.localeCompare(a.from));
  const shown = [...list.filter((b) => b.to >= today), ...list.filter((b) => b.to < today).slice(0, 3)];
  return h('div', { class: 'breaks', 'data-role': 'child-breaks' },
    h('h3', { class: 'breaks__title', text: 'Каникулы и болезни' }),
    shown.length
      ? h('ul', { class: 'list' }, shown.map((b) => h('li', {},
        h('button', {
          type: 'button', class: 'row row--btn', 'data-key': `break-${b.from}`,
          on: { click: () => { close(); openBreakForm(ctx, child, b); } },
        }, h('span', { class: 'row__main' },
          h('span', { class: 'row__title', text: BREAK_LABELS[b.kind] }),
          h('span', { class: 'row__meta', text: formatPeriod(b.from, b.to) }))))))
      : h('p', { class: 'sheet__text', text: 'Пока нет. В такой период занятия ребёнка не показываются и не требуют отметок.' }),
    isActive(child) ? h('button', {
      type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'break-add',
      on: { click: () => { close(); openBreakForm(ctx, child); } },
    }, '+ Каникулы или болезнь') : null);
}

/** Форма периода: вид, с, по. При правке — «Удалить». */
export function openBreakForm(ctx, child, brk = null) {
  const today = ctx.today();
  const fields = {
    kind: radioField({ label: 'Что', name: 'kind', value: brk?.kind ?? 'sick', options: Object.entries(BREAK_LABELS).map(([value, label]) => ({ value, label })) }),
    from: textField({ label: 'С', name: 'from', type: 'date', value: brk?.from ?? today }),
    to: textField({ label: 'По', name: 'to', type: 'date', value: brk?.to ?? today, hint: 'Включительно' }),
  };
  return openSheet({
    title: brk ? `${child.name}: ${BREAK_LABELS[brk.kind].toLowerCase()}` : `${child.name}: каникулы или болезнь`,
    content: (layer) => h('div', {},
      makeForm({
        fields,
        validate: (v) => {
          const errors = {};
          const a = dateError(v.from, 'Укажите дату');
          const b = dateError(v.to, 'Укажите дату');
          if (a) errors.from = a;
          if (b) errors.to = b;
          if (!a && !b && v.to < v.from) errors.to = 'Не раньше начала';
          return errors;
        },
        onSubmit: async (v) => {
          const ok = await ctx.act((tx) => saveChildBreak(tx, child.id, { from: v.from, to: v.to, kind: v.kind }, brk?.from ?? null), 'Сохранено');
          if (!ok) return;
          layer.close();
          if (v.kind === 'sick') await offerProlongAfterSick(ctx, child, v.from, v.to);
        },
      }),
      brk ? h('button', {
        type: 'button', class: 'btn btn--ghost btn--danger-text btn--wide', 'data-key': 'break-delete',
        on: {
          click: async () => {
            const yes = await confirmDialog({ title: 'Удалить период?', text: `${BREAK_LABELS[brk.kind]}: ${formatPeriod(brk.from, brk.to)}. Занятия снова будут видны.`, okText: 'Удалить', danger: true });
            if (yes && await ctx.act((tx) => removeChildBreak(tx, child.id, brk.from), 'Период удалён')) layer.close();
          },
        },
      }, 'Удалить') : null),
  });
}

/**
 * После болезни (ответ владельца к решению 102): абонемент сам не продлевается — предложить
 * перенести дату окончания у оплаченных абонементов, срок которых задевает болезнь.
 */
async function offerProlongAfterSick(ctx, child, from, to) {
  const payments = ctx.store.all('payments');
  const clubs = ctx.store.all('clubs').filter((c) => isActive(c) && c.childId === child.id && c.payType === 'month')
    .map((club) => ({ club, period: abonementPeriods(club, payments).at(-1) }))
    .filter(({ period }) => period && period.start <= to && from <= period.end);
  if (clubs.length === 0) return;
  openSheet({
    title: 'Продлить абонемент?',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text', 'data-role': 'prolong-text', text: `${child.name}: болезнь ${formatPeriod(from, to)}. Абонемент сам не продлевается — дату окончания можно перенести.` }),
      h('div', { class: 'sheet__actions' },
        clubs.map(({ club, period }) => h('button', {
          type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': `prolong-${club.id}`,
          on: { click: () => { layer.close(); openClubForm(ctx, ctx.store.get('clubs', club.id), { focus: 'abonementUntil' }); } },
        }, `${club.title} — до ${formatDay(period.end)}`)),
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'prolong-no', on: { click: () => layer.close() } }, 'Не сейчас'))),
  });
}
