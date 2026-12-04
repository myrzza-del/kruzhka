// Форма ребёнка (раздел 9): имя до 40, школа или сад, класс или группа до 20,
// год рождения необязательный, учреждение, цвет (решение 88).

import { nextChildColor } from '../data/schema.js';
import { CHILD_COLOR_LABELS, CHILD_KIND_LABELS } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { makeForm, radioField, selectField, textField } from '../ui/form.js';
import { openSheet } from '../ui/layers.js';

const len = (s) => [...s.trim()].length;

export function validateChild(values, currentYear) {
  const errors = {};
  if (len(values.name) === 0) errors.name = 'Введите имя';
  else if (len(values.name) > 40) errors.name = 'Не длиннее 40 символов';
  if (len(values.group) > 20) errors.group = 'Не длиннее 20 символов';
  const year = values.birthYear.trim();
  if (year !== '') {
    const n = Number(year);
    if (!/^\d{4}$/.test(year) || n < 1990 || n > currentYear) errors.birthYear = `Год от 1990 до ${currentYear}`;
  }
  return errors;
}

/**
 * Открывает форму ребёнка. child — для правки, иначе новый.
 * @param {object} ctx
 * @param {object | null} child
 */
export function openChildForm(ctx, child = null) {
  const institutions = ctx.store.all('institutions');
  const fields = {
    name: textField({ label: 'Имя', name: 'name', value: child?.name ?? '', autocomplete: 'given-name' }),
    kind: radioField({
      label: 'Где учится', name: 'kind', value: child?.kind ?? 'school',
      options: Object.entries(CHILD_KIND_LABELS).map(([value, label]) => ({ value, label })),
    }),
    group: textField({ label: 'Класс или группа', name: 'group', value: child?.group ?? '', hint: 'Необязательно. Например, 3 «Б»' }),
    birthYear: textField({ label: 'Год рождения', name: 'birthYear', value: child?.birthYear ? String(child.birthYear) : '', inputmode: 'numeric', hint: 'Необязательно' }),
    institutionId: selectField({
      label: 'Учреждение', name: 'institutionId', value: child?.institutionId ?? '',
      options: [{ value: '', label: 'Не выбрано' }, ...institutions.map((i) => ({ value: i.id, label: i.name }))],
    }),
    // Решение 92: семь цветов радуги, крупные кружки; название цвета — только для чтения с экрана.
    color: radioField({
      label: 'Цвет', name: 'color', value: child?.color ?? nextChildColor(ctx.store.all('children')),
      variant: 'swatches',
      options: Object.entries(CHILD_COLOR_LABELS).map(([value, label]) => ({
        value, label: [h('span', { class: ['swatch', `child-dot--${value}`], 'aria-hidden': 'true' }), h('span', { class: 'visually-hidden', text: label })],
      })),
    }),
  };
  const currentYear = ctx.now().getFullYear();

  return openSheet({
    title: child ? 'Ребёнок' : 'Новый ребёнок',
    content: (layer) => makeForm({
      fields,
      validate: (v) => validateChild(v, currentYear),
      onSubmit: async (v) => {
        const data = {
          name: v.name.trim(),
          kind: v.kind,
          group: v.group.trim(),
          birthYear: v.birthYear.trim() === '' ? null : Number(v.birthYear.trim()),
          institutionId: v.institutionId || null,
          color: v.color,
        };
        const ok = await ctx.act(
          (tx) => (child ? tx.update('children', child.id, data) : tx.create('children', data)),
          child ? 'Сохранено' : 'Ребёнок добавлен',
        );
        if (ok) layer.close();
      },
      extra: institutions.length === 0
        ? h('p', { class: 'form__note', text: 'Учреждения можно добавить в разделе «Ещё».' })
        : null,
    }),
  });
}
