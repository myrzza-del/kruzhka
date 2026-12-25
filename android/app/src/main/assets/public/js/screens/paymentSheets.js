// Окна действий с платежом, общие для Главной и Оплат.

import { formatMoney } from '../core/money.js';
import { parseMoney } from '../core/money.js';
import { endOfMonth, monthOf } from '../core/dates.js';
import { addEarlyReceipt, editPayment, markPaid } from '../domain/actions.js';
import { formatDay, monthName } from '../domain/labels.js';
import { reminderSummary } from '../domain/reminders.js';
import { h } from '../ui/dom.js';
import { checkboxField, makeForm, textField } from '../ui/form.js';
import { openSheet } from '../ui/layers.js';
import { openReminderSettings } from './reminderSettings.js';
import { amountError, amountInputValue, dateError } from '../ui/validate.js';

export function validatePaidDate(value, today) {
  const err = dateError(value, 'Укажите дату');
  if (err) return { paidDate: err };
  if (value > today) return { paidDate: 'Дата оплаты не может быть позже сегодня' };
  return {};
}

/** «Как оплатить»: свой комментарий платежа, иначе комментарий учреждения (решение 81). */
export function howToPay(ctx, p) {
  if (p.note) return p.note;
  return (p.institutionId ? ctx.store.get('institutions', p.institutionId)?.note : '') || '';
}

/** Блок «Как оплатить» — обычный текст, ссылки в нём не открываются. */
export function howToPayBlock(ctx, p) {
  const note = howToPay(ctx, p);
  if (!note) return null;
  return h('div', { class: 'how-to-pay', 'data-role': 'how-to-pay' },
    h('p', { class: 'how-to-pay__label', text: 'Как оплатить' }),
    h('p', { class: 'how-to-pay__text', text: note }));
}

/**
 * «Отметить оплаченным» с датой (по умолчанию сегодня) и суммой: сумму можно поправить
 * по квитанции, например у кружка «по итогам месяца» (решение 99).
 */
export function openMarkPaid(ctx, payment, onDone) {
  const today = ctx.today();
  const fields = {
    paidDate: textField({ label: 'Дата оплаты', name: 'paidDate', type: 'date', value: today }),
    amount: textField({ label: 'Сумма, ₽', name: 'amount', inputmode: 'decimal', value: amountInputValue(payment.amount), hint: 'Можно поправить по квитанции' }),
  };
  fields.paidDate.input.max = today;
  return openSheet({
    title: 'Отметить оплаченным',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text' }, `${payment.title} · ${formatMoney(payment.amount)}`),
      howToPayBlock(ctx, payment),
      makeForm({
        fields,
        submitText: 'Отметить оплаченным',
        validate: (v) => {
          const errors = validatePaidDate(v.paidDate, today);
          const amount = amountError(v.amount);
          return amount ? { amount, ...errors } : errors;
        },
        onSubmit: async (v) => {
          const amount = parseMoney(v.amount);
          if (await ctx.act((tx) => {
            if (amount !== payment.amount) editPayment(tx, payment.id, { amount });
            return markPaid(tx, payment.id, v.paidDate);
          }, 'Платёж отмечен оплаченным')) {
            layer.close();
            onDone?.();
          }
        },
      })),
  });
}

/** «Напоминание» по платежу: включить или выключить напоминания об этом платеже. */
export function openPaymentReminder(ctx, payment) {
  const settings = ctx.store.settings();
  const summary = reminderSummary(payment, settings, ctx.now(), ctx.permission());
  const fields = { remind: checkboxField({ label: 'Напоминать об этом платеже', name: 'remind', checked: payment.remind }) };
  return openSheet({
    title: 'Напоминание',
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text' }, `${payment.title} · до ${formatDay(payment.dueDate)}`),
      h('p', { class: 'sheet__text', 'data-role': 'reminder-summary' }, summary.text),
      summary.state !== 'disabled' ? null : h('button', {
        type: 'button', class: 'btn btn--ghost btn--wide',
        on: { click: async () => { if (await ctx.enableReminders()) layer.close(); } },
      }, 'Включить напоминания'),
      makeForm({
        fields,
        validate: () => ({}),
        onSubmit: async (v) => {
          if (await ctx.act((tx) => tx.update('payments', payment.id, { remind: v.remind }), 'Сохранено')) layer.close();
        },
      }),
      // Решение 89: переход к общим настройкам напоминаний (время, за сколько дней).
      h('button', {
        type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'reminder-settings-open',
        on: { click: () => { layer.close(); openReminderSettings(ctx); } },
      }, 'Настроить напоминания'),
    ),
  });
}

/**
 * Решение 120: квитанция кружка «по итогам месяца» пришла раньше 1-го числа — платёж
 * за текущий месяц сразу. Сумма — цена кружка, срок — последний день месяца; оба можно поправить.
 */
export function openEarlyReceipt(ctx, club, onDone) {
  const today = ctx.today();
  const month = monthName(monthOf(today));
  const fields = {
    amount: textField({ label: 'Сумма, ₽', name: 'amount', inputmode: 'decimal', value: amountInputValue(club.price), hint: 'Как в квитанции' }),
    dueDate: textField({ label: 'Оплатить до', name: 'dueDate', type: 'date', value: endOfMonth(today), hint: 'Срок из квитанции' }),
  };
  return openSheet({
    title: `Квитанция за ${month}`,
    content: (layer) => h('div', {},
      h('p', { class: 'sheet__text', text: `${club.title}: платёж за ${month} появится в «Оплатах» сейчас. 1-го числа за ${month} второй платёж не появится.` }),
      makeForm({
        fields,
        submitText: 'Добавить платёж',
        validate: (v) => {
          const errors = {};
          const amount = amountError(v.amount);
          if (amount) errors.amount = amount;
          const due = dateError(v.dueDate, 'Укажите дату');
          if (due) errors.dueDate = due;
          return errors;
        },
        onSubmit: async (v) => {
          const ok = await ctx.act((tx) => addEarlyReceipt(tx, club.id, today, { amount: parseMoney(v.amount), dueDate: v.dueDate }), `Платёж за ${month} добавлен в оплаты`);
          if (ok) { layer.close(); onDone?.(); }
        },
      })),
  });
}
