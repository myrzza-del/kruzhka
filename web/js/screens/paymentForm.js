// Форма платежа (раздел 7): название до 60, ребёнок, категория, сумма > 0, срок,
// «Уже оплачено» с датой, учреждение, ссылка на кабинет (только http/https), «Напоминать».

import { parseMoney } from '../core/money.js';
import { safeHttpUrl } from '../core/url.js';
import { editPayment } from '../domain/actions.js';
import { isActive } from '../domain/clubs.js';
import { CATEGORY_LABELS } from '../domain/labels.js';
import { h } from '../ui/dom.js';
import { checkboxField, makeForm, selectField, textAreaField, textField } from '../ui/form.js';
import { openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';
import { amountError, amountInputValue, cleanNote, dateError, noteError, urlError } from '../ui/validate.js';
import { openChildForm } from './childForm.js';

const len = (s) => [...s.trim()].length;

/** Проверка полей формы. Возвращает { поле: текст ошибки }. */
export function validatePayment(v, today) {
  const errors = {};
  if (len(v.title) === 0) errors.title = 'Введите название';
  else if (len(v.title) > 60) errors.title = 'Не длиннее 60 символов';
  if (!v.childId) errors.childId = 'Выберите ребёнка';
  const amount = amountError(v.amount);
  if (amount) errors.amount = amount;
  const due = dateError(v.dueDate, 'Укажите срок');
  if (due) errors.dueDate = due;
  if (v.paid) {
    const paid = dateError(v.paidDate, 'Укажите дату оплаты');
    if (paid) errors.paidDate = paid;
    else if (v.paidDate > today) errors.paidDate = 'Дата оплаты не может быть позже сегодня';
  }
  const url = urlError(v.cabinetUrl);
  if (url) errors.cabinetUrl = url;
  const note = noteError(v.note ?? '');
  if (note) errors.note = note;
  return errors;
}

/**
 * Открывает форму платежа: новый (payment = null) или правка.
 */
export function openPaymentForm(ctx, payment = null, onSaved) {
  const today = ctx.today();
  const children = ctx.store.all('children').filter((c) => isActive(c) || c.id === payment?.childId);
  if (children.length === 0) {
    showToast('Сначала добавьте ребёнка');
    openChildForm(ctx);
    return null;
  }
  const institutions = ctx.store.all('institutions');
  const fromClub = payment?.clubId != null;
  // Решение 124: платёж события — у ребёнка события.
  const fromEvent = payment?.eventId != null;

  const fields = {
    title: textField({ label: 'Название', name: 'title', value: payment?.title ?? '' }),
    childId: selectField({
      label: 'Ребёнок', name: 'childId', value: payment?.childId ?? (children.length === 1 ? children[0].id : ''),
      options: [{ value: '', label: 'Выберите' }, ...children.map((c) => ({ value: c.id, label: c.name }))],
    }),
    category: selectField({
      label: 'Категория', name: 'category', value: payment?.category ?? 'school_meals',
      options: Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label })),
    }),
    amount: textField({
      label: 'Сумма, ₽', name: 'amount', inputmode: 'decimal',
      value: payment ? amountInputValue(payment.amount) : '',
    }),
    dueDate: textField({ label: 'Срок оплаты', name: 'dueDate', type: 'date', value: payment?.dueDate ?? '' }),
    paid: checkboxField({ label: 'Уже оплачено', name: 'paid', checked: payment ? payment.paidDate !== null : false }),
    paidDate: textField({ label: 'Дата оплаты', name: 'paidDate', type: 'date', value: payment?.paidDate ?? today }),
    institutionId: selectField({
      label: 'Учреждение', name: 'institutionId', value: payment?.institutionId ?? '',
      options: [{ value: '', label: 'Не выбрано' }, ...institutions.map((i) => ({ value: i.id, label: i.name }))],
    }),
    cabinetUrl: textField({
      label: 'Ссылка на кабинет оплаты', name: 'cabinetUrl', type: 'url', inputmode: 'url',
      value: payment?.cabinetUrl ?? '', hint: 'Необязательно. Только http:// или https://',
    }),
    note: textAreaField({
      label: 'Как оплатить', name: 'note', value: payment?.note ?? '',
      hint: 'Необязательно, до 100 символов. Например: по квитанции или переводом по реквизитам',
    }),
    remind: checkboxField({ label: 'Напоминать', name: 'remind', checked: payment ? payment.remind : true }),
  };
  fields.paidDate.input.max = today;
  if (fromClub) {
    fields.childId.input.disabled = true;
    fields.category.input.disabled = true;
  }
  if (fromEvent) fields.childId.input.disabled = true;
  const syncPaid = () => { fields.paidDate.el.hidden = !fields.paid.input.checked; };
  fields.paid.input.addEventListener('change', syncPaid);
  syncPaid();

  return openSheet({
    title: payment ? 'Платёж' : 'Новый платёж',
    content: (layer) => makeForm({
      fields,
      extra: fromClub ? h('p', { class: 'form__note', text: 'Платёж создан кружком: ребёнок и категория задаются кружком.' })
        : fromEvent ? h('p', { class: 'form__note', text: 'Платёж события: ребёнок — как у события.' }) : null,
      validate: (v) => validatePayment(v, today),
      onSubmit: async (v) => {
        const data = {
          title: v.title.trim(),
          amount: parseMoney(v.amount),
          dueDate: v.dueDate,
          paidDate: v.paid ? v.paidDate : null,
          institutionId: v.institutionId || null,
          cabinetUrl: v.cabinetUrl.trim() === '' ? null : safeHttpUrl(v.cabinetUrl),
          note: cleanNote(v.note),
          remind: v.remind,
        };
        if (!fromClub && !fromEvent) Object.assign(data, { childId: v.childId, category: v.category });
        else if (fromEvent) data.category = v.category;
        const ok = await ctx.act(
          (tx) => (payment ? editPayment(tx, payment.id, data) : tx.create('payments', data)),
          payment ? 'Сохранено' : 'Платёж добавлен',
        );
        if (ok) {
          layer.close();
          onSaved?.();
        }
      },
    }),
  });
}
