// Оплаты (раздел 7): фильтры, сортировка, группа «Позже», окно и форма платежа.

import { monthOf } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { isActive } from '../domain/clubs.js';
import { CATEGORY_FILTERS, STATUS_FILTERS } from '../domain/labels.js';
import { paymentStatus, paymentsView } from '../domain/payments.js';
import { h } from '../ui/dom.js';
import { openPaymentForm } from './paymentForm.js';
import { dueLine, openPaymentDetails } from './paymentDetails.js';
import { childDot, childTone } from './childColor.js';

/** Фильтры живут, пока открыто приложение. */
const filters = { status: 'all', category: 'all', childId: null };
let laterOpen = false;
let paidOpen = false;
let olderOpen = false;

export function resetPaymentFilters() {
  Object.assign(filters, { status: 'all', category: 'all', childId: null });
  laterOpen = false;
  paidOpen = false;
  olderOpen = false;
}

/** Группа списка с цветным фоном (решение 95). */
function group(kind, title, rows, extra = null) {
  return h('section', { class: ['pay-group', `pay-group--${kind}`], 'data-group': kind, 'aria-label': title },
    h('h2', { class: 'pay-group__title', text: `${title} (${rows.length})` }),
    h('ul', { class: 'list', 'data-role': 'payments-list' }, rows),
    extra);
}

/** Строка платежа — кнопка, открывающая окно платежа. */
export function paymentButtonRow(ctx, p, today) {
  const child = ctx.store.get('children', p.childId);
  const due = dueLine(p, today);
  return h('li', {},
    h('button', {
      type: 'button', class: ['row', 'row--btn', ...childTone(child)], 'data-payment': p.id, 'data-key': `pay-row-${p.id}`,
      on: { click: () => openPaymentDetails(ctx, p.id) },
    },
    h('span', { class: 'row__main' },
      h('span', { class: 'row__title', text: p.title }),
      h('span', { class: 'row__meta' },
        childDot(child), child?.name ?? '', child ? ' · ' : '',
        h('span', { class: ['countdown', `tone-${due.tone}`], 'data-role': 'due', text: due.text }))),
    h('span', { class: 'row__amount', text: formatMoney(p.amount) }),
    ));
}

function chips(label, options, current, onPick) {
  return h('div', { class: 'chips', role: 'group', 'aria-label': label },
    options.map((o) => h('button', {
      type: 'button', class: ['chip', o.id === current ? 'is-on' : null], 'aria-pressed': o.id === current ? 'true' : 'false',
      'data-key': `filter-${label}-${o.id}`, on: { click: () => onPick(o.id) },
    }, o.label)));
}

function select(label, name, options, value, onChange) {
  const id = `filter-${name}`;
  const el = h('select', { class: 'field__input', id, name, 'data-key': id, on: { change: (e) => onChange(e.target.value) } },
    options.map((o) => h('option', { value: o.id, selected: o.id === value }, o.label)));
  return h('div', { class: 'field filters__select' }, h('label', { class: 'field__label', for: id, text: label }), el);
}

export function renderPayments(ctx) {
  const today = ctx.today();
  const rerender = () => ctx.rerender();
  const children = ctx.store.all('children');
  const activeChildren = children.filter(isActive);
  if (activeChildren.length <= 1) filters.childId = null;

  const all = ctx.store.all('payments');
  const view = paymentsView(all, today, filters);

  const header = h('div', { class: 'screen__head' },
    h('h1', { class: 'screen__title', text: 'Оплаты' }),
    h('button', { type: 'button', class: 'btn btn--primary', 'data-key': 'add-payment', on: { click: () => openPaymentForm(ctx) } }, '+ Платёж'));

  const filterBar = h('div', { class: 'filters' },
    chips('Статус', STATUS_FILTERS, filters.status, (id) => { filters.status = id; rerender(); }),
    h('div', { class: 'filters__selects' },
      select('Категория', 'category', CATEGORY_FILTERS, filters.category, (v) => { filters.category = v; rerender(); }),
      activeChildren.length > 1
        ? select('Ребёнок', 'child', [{ id: '', label: 'Все' }, ...activeChildren.map((c) => ({ id: c.id, label: c.name }))],
          filters.childId ?? '', (v) => { filters.childId = v || null; rerender(); })
        : null),
  );

  let body;
  if (all.length === 0) {
    body = h('div', { class: 'card empty' },
      h('p', { class: 'empty__title', text: 'Платежей пока нет' }),
      h('p', { class: 'empty__text', text: 'Добавьте платёж кнопкой «+ Платёж» или кружок в разделе «Занятия».' }));
  } else if (view.main.length === 0 && view.later.length === 0) {
    body = h('p', { class: 'card empty__text', text: 'Ничего не найдено. Измените фильтры.' });
  } else {
    const later = view.later.length
      ? h('details', { class: 'later', open: laterOpen, on: { toggle: (e) => { laterOpen = e.target.open; } } },
        h('summary', { class: 'later__summary', 'data-key': 'later' }, `Позже (${view.later.length})`),
        h('ul', { class: 'list' }, view.later.map((p) => paymentButtonRow(ctx, p, today))))
      : null;
    const rows = (status) => view.main.filter((p) => paymentStatus(p, today) === status).map((p) => paymentButtonRow(ctx, p, today));
    const overdue = rows('overdue');
    const due = view.main.filter((p) => { const s = paymentStatus(p, today); return s !== 'overdue' && s !== 'paid'; })
      .map((p) => paymentButtonRow(ctx, p, today));
    // «Оплачено» сворачивается; открыто само, если в фильтре выбрано «Оплачено».
    // Видны оплаты текущего календарного месяца, более ранние — в свёрнутом «Оплачено ранее» (решение 96). Ничего не удаляется.
    const paidList = view.main.filter((p) => paymentStatus(p, today) === 'paid');
    const since = monthOf(today);
    const recent = paidList.filter((p) => monthOf(p.paidDate) >= since).map((p) => paymentButtonRow(ctx, p, today));
    const older = paidList.filter((p) => monthOf(p.paidDate) < since);
    const olderBlock = older.length
      ? h('details', { class: 'later pay-group__older', 'data-role': 'paid-older', open: olderOpen, on: { toggle: (e) => { olderOpen = e.target.open; } } },
        h('summary', { class: 'later__summary', 'data-key': 'paid-older' }, `Оплачено ранее (${older.length})`),
        h('ul', { class: 'list', 'data-role': 'payments-list' }, older.map((p) => paymentButtonRow(ctx, p, today))))
      : null;
    const paidGroup = paidList.length
      ? h('details', {
        class: ['pay-group', 'pay-group--paid'], 'data-group': 'paid', open: paidOpen || filters.status === 'paid',
        on: { toggle: (e) => { if (filters.status !== 'paid') paidOpen = e.target.open; } },
      },
      h('summary', { class: 'pay-group__title pay-group__summary', 'data-key': 'paid-group' }, `Оплачено (${paidList.length})`),
      recent.length ? h('ul', { class: 'list', 'data-role': 'payments-list' }, recent) : null,
      olderBlock)
      : null;
    body = [
      overdue.length ? group('overdue', 'Просрочено', overdue) : null,
      due.length || later ? group('due', 'К оплате', due, later) : null,
      paidGroup,
    ];
  }

  return h('section', { class: 'screen', 'data-screen': 'payments' }, header, filterBar, body);
}
