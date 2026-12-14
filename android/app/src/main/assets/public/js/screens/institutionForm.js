// Учреждения (раздел 9): название, тип, ссылка на кабинет, «Как оплатить» (решение 81). Удалить нельзя, только переименовать.

import { safeHttpUrl } from '../core/url.js';
import { INSTITUTION_TYPE_LABELS } from '../domain/labels.js';
import { makeForm, radioField, textAreaField, textField } from '../ui/form.js';
import { openSheet } from '../ui/layers.js';
import { cleanNote, noteError, urlError } from '../ui/validate.js';

const len = (s) => [...s.trim()].length;

export function validateInstitution(v) {
  const errors = {};
  if (len(v.name) === 0) errors.name = 'Введите название';
  else if (len(v.name) > 60) errors.name = 'Не длиннее 60 символов';
  const url = urlError(v.cabinetUrl);
  if (url) errors.cabinetUrl = url;
  const note = noteError(v.note ?? '');
  if (note) errors.note = note;
  return errors;
}

export function openInstitutionForm(ctx, inst = null) {
  const fields = {
    name: textField({ label: 'Название', name: 'name', value: inst?.name ?? '', hint: 'Например, Школа № 5' }),
    type: radioField({
      label: 'Тип', name: 'type', value: inst?.type ?? 'school',
      options: Object.entries(INSTITUTION_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    }),
    cabinetUrl: textField({
      label: 'Ссылка на кабинет оплаты', name: 'cabinetUrl', type: 'url', inputmode: 'url',
      value: inst?.cabinetUrl ?? '', hint: 'Необязательно. Только http:// или https://',
    }),
    note: textAreaField({
      label: 'Как оплатить', name: 'note', value: inst?.note ?? '',
      hint: 'Необязательно, до 100 символов. Например: по квитанции или переводом по реквизитам',
    }),
  };
  return openSheet({
    title: inst ? 'Учреждение' : 'Новое учреждение',
    content: (layer) => makeForm({
      fields,
      validate: validateInstitution,
      onSubmit: async (v) => {
        const data = {
          name: v.name.trim(),
          type: v.type,
          cabinetUrl: v.cabinetUrl.trim() === '' ? null : safeHttpUrl(v.cabinetUrl),
          note: cleanNote(v.note),
        };
        const ok = await ctx.act(
          (tx) => (inst ? tx.update('institutions', inst.id, data) : tx.create('institutions', data)),
          inst ? 'Сохранено' : 'Учреждение добавлено',
        );
        if (ok) layer.close();
      },
    }),
  });
}
