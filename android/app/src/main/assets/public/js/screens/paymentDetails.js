// Окно платежа (раздел 7): «Открыть кабинет», «Отметить оплаченным» / «Отменить оплату»,
// «Напоминание», «Редактировать», «Удалить». После возврата из браузера — «Вы оплатили?».

import { formatMoney } from '../core/money.js';
import { reportError } from '../core/errors.js';
import { cancelPaid, deletePayment, markPaid } from '../domain/actions.js';
import { CATEGORY_LABELS, formatDay, formatDayYear, monthName, STATUS_LABELS } from '../domain/labels.js';
import { countdown, paymentStatus } from '../domain/payments.js';
import { h } from '../ui/dom.js';
import { closeAllLayers, confirmDialog, openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';
import { openPaymentForm } from './paymentForm.js';
import { sharePayment } from './shareSheets.js';
import { howToPayBlock, openMarkPaid, openPaymentReminder } from './paymentSheets.js';

/** Платёж, кабинет которого открыт во внешнем браузере. */
let awaitingReturn = null;

/** Ссылка на кабинет: своя у платежа, иначе у учреждения. */
export function cabinetUrlOf(ctx, p) {
  if (p.cabinetUrl) return p.cabinetUrl;
  return p.institutionId ? ctx.store.get('institutions', p.institutionId)?.cabinetUrl ?? null : null;
}

/** Возврат в приложение: если открывали кабинет неоплаченного платежа — спросить. */
export async function checkPaymentReturn(ctx) {
  const id = awaitingReturn;
  awaitingReturn = null;
  if (!id) return;
  const p = ctx.store.get('payments', id);
  if (!p || p.paidDate !== null) return;
  const yes = await confirmDialog({
    title: 'Вы оплатили?',
    text: `${p.title} · ${formatMoney(p.amount)}`,
    okText: 'Да, отметить оплаченным',
    cancelText: 'Нет',
  });
  if (yes && await ctx.act((tx) => markPaid(tx, id, ctx.today()), 'Платёж отмечен оплаченным')) {
    closeAllLayers(); // открытое под вопросом окно платежа показывает уже устаревшее состояние
  }
}

/**
 * Открыть кабинет оплаты во внешнем браузере. После возврата в приложение для
 * неоплаченного платежа спросить «Вы оплатили?».
 * @returns {boolean} открыт ли кабинет
 */
export function hasCabinet(ctx, p) {
  return cabinetUrlOf(ctx, p) !== null;
}

/**
 * Открывает кабинет оплаты. «Вы оплатили?» спрашивается только если ссылка
 * действительно открылась (находка В4: без браузера — понятное сообщение).
 * @returns {Promise<boolean>}
 */
export async function openCabinet(ctx, p) {
  const url = cabinetUrlOf(ctx, p);
  if (!url) return false;
  try {
    if (await ctx.platform.openUrl(url)) {
      awaitingReturn = p.paidDate === null ? p.id : null;
      return true;
    }
    showToast('Не удалось открыть ссылку. Проверьте, есть ли на телефоне браузер.');
  } catch (e) {
    reportError(e, 'Не удалось открыть ссылку.');
  }
  return false;
}

function detail(label, value) {
  return value ? h('div', { class: 'details__row' }, h('dt', { text: label }), h('dd', { text: value })) : null;
}

export function openPaymentDetails(ctx, paymentId) {
  const p = ctx.store.get('payments', paymentId);
  if (!p) return null;
  const today = ctx.today();
  const status = paymentStatus(p, today);
  const child = ctx.store.get('children', p.childId);
  const institution = p.institutionId ? ctx.store.get('institutions', p.institutionId) : null;
  const url = cabinetUrlOf(ctx, p);

  return openSheet({
    title: p.title,
    content: (layer) => {
      const reopen = () => { layer.close(); };
      const act = (fn, text) => async () => { if (await ctx.act(fn, text)) reopen(); };
      const buttons = [];
      if (url) {
        buttons.push(h('button', {
          type: 'button', class: ['btn', status === 'paid' ? 'btn--ghost' : 'btn--primary', 'btn--wide'],
          on: { click: () => openCabinet(ctx, p) },
        }, 'Открыть кабинет'));
      }
      if (status === 'paid') {
        buttons.push(h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: act((tx) => cancelPaid(tx, p.id), 'Оплата отменена') } }, 'Отменить оплату'));
      } else {
        buttons.push(h('button', { type: 'button', class: ['btn', url ? 'btn--ghost' : 'btn--primary', 'btn--wide'], on: { click: () => { layer.close(); openMarkPaid(ctx, p); } } }, 'Отметить оплаченным'));
      }
      // Решение 113: переслать мужу или бабушке карточку «Завтра оплата: …».
      if (status !== 'paid') {
        buttons.push(h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'share-payment', on: { click: () => sharePayment(ctx, p, url) } }, 'Переслать'));
      }
      buttons.push(
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => { layer.close(); openPaymentReminder(ctx, p); } } }, 'Напоминание'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => { layer.close(); openPaymentForm(ctx, p); } } }, 'Редактировать'),
        h('button', {
          type: 'button', class: 'btn btn--ghost btn--danger-text btn--wide',
          on: {
            click: async () => {
              const current = ctx.store.get('payments', p.id);
              // Правила удаления проверяет deletePayment; подтверждение — только когда удалить можно.
              if (current.paidDate === null) {
                // Решение 101: платёж кружка за месяц после удаления не появится снова.
                const again = current.auto && current.clubMonth !== null ? ` Кружок не создаст платёж за ${monthName(current.clubMonth)} заново.` : '';
                const ok = await confirmDialog({ title: 'Удалить платёж?', text: `${current.title} · ${formatMoney(current.amount)}.${again}`, okText: 'Удалить', danger: true });
                if (!ok) return;
              }
              await act((tx) => deletePayment(tx, p.id), 'Платёж удалён')();
            },
          },
        }, 'Удалить'),
      );

      const c = status === 'paid' ? null : countdown(p, today);
      return h('div', { class: 'details' },
        h('p', { class: 'details__amount', text: formatMoney(p.amount) }),
        h('p', { class: 'details__status' },
          h('span', { class: ['badge', `badge--${status}`], text: STATUS_LABELS[status] }),
          c ? h('span', { class: ['countdown', `tone-${c.tone}`], text: ` ${c.text}` }) : null),
        h('dl', { class: 'details__list' },
          detail('Ребёнок', child?.name),
          detail('Категория', CATEGORY_LABELS[p.category]),
          detail('Срок', formatDayYear(p.dueDate)),
          detail('Оплачено', p.paidDate ? formatDayYear(p.paidDate) : null),
          detail('Учреждение', institution?.name),
          detail('Напоминать', p.remind ? 'да' : 'нет'),
        ),
        howToPayBlock(ctx, p),
        h('div', { class: 'sheet__actions' }, buttons),
      );
    },
  });
}

/** Короткая строка о сроке для списков. */
export function dueLine(p, today) {
  if (p.paidDate !== null) return { text: `оплачено ${formatDay(p.paidDate)}`, tone: 'paid' };
  const c = countdown(p, today);
  return { text: c.text, tone: c.tone };
}
