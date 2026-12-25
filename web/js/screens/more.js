// Ещё (раздел 9): дети, учреждения, напоминания, резервная копия, данные, «О приложении».

import { formatMoney } from '../core/money.js';
import { CLUB_FORMS, plural, PAYMENT_FORMS, WILL_BE_DELETED, WILL_GO } from '../core/plural.js';
import { archiveChild, previewArchiveChild } from '../domain/actions.js';
import { isActive } from '../domain/clubs.js';
import { CHILD_KIND_LABELS, inMonth, INSTITUTION_TYPE_LABELS } from '../domain/labels.js';
import { lastMonthSpending } from '../domain/payments.js';
import { h } from '../ui/dom.js';
import { radioField } from '../ui/form.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { breaksBlock } from './breaks.js';
import { openChildForm } from './childForm.js';
import { renderDataBlocks } from './dataBlocks.js';
import { openInstitutionForm } from './institutionForm.js';
import { openReminderSettings, remindersSummary } from './reminderSettings.js';
import { widgetBlock } from './widgetBlock.js';
import { openHelp } from './help.js';
import { childDot, childTone } from './childColor.js';

/** Текст подтверждения архивирования ребёнка. */
export function archiveChildText(preview) {
  const parts = [];
  parts.push(preview.clubs ? `${preview.clubs} ${plural(preview.clubs, CLUB_FORMS)} ${plural(preview.clubs, WILL_GO)} в архив.` : 'Кружков нет.');
  parts.push(preview.count
    ? `${plural(preview.count, WILL_BE_DELETED)} ${preview.count} ${plural(preview.count, PAYMENT_FORMS)} на сумму ${formatMoney(preview.sum)}: удаляются все неоплаченные платежи.`
    : 'Неоплаченных платежей нет.');
  parts.push('Оплаченные останутся.');
  return parts.join(' ');
}

async function confirmArchiveChild(ctx, child) {
  const preview = await ctx.store.transact((tx) => previewArchiveChild(tx, child.id));
  const ok = await confirmDialog({ title: `Отправить «${child.name}» в архив?`, text: archiveChildText(preview), okText: 'В архив', danger: true });
  if (!ok) return false;
  return ctx.act((tx) => archiveChild(tx, child.id, ctx.now().toISOString()), 'Ребёнок в архиве');
}

function childMeta(ctx, c) {
  const inst = c.institutionId ? ctx.store.get('institutions', c.institutionId)?.name : null;
  return [CHILD_KIND_LABELS[c.kind], c.group, c.birthYear ? `${c.birthYear} г. р.` : null, inst].filter(Boolean).join(' · ');
}

function openChildDetails(ctx, childId) {
  const child = ctx.store.get('children', childId);
  if (!child) return null;
  return openSheet({
    title: child.name,
    content: (layer) => h('div', { class: 'details' },
      h('p', { class: 'sheet__text', text: childMeta(ctx, child) }),
      breaksBlock(ctx, child, () => layer.close()),
      isActive(child)
        ? h('div', { class: 'sheet__actions' },
          h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => { layer.close(); openChildForm(ctx, child); } } }, 'Редактировать'),
          h('button', { type: 'button', class: 'btn btn--ghost btn--danger-text btn--wide', on: { click: async () => { if (await confirmArchiveChild(ctx, child)) layer.close(); } } }, 'В архив'))
        : h('p', { class: 'sheet__text', text: 'В архиве.' })),
  });
}

function rowButton({ title, meta, key, onClick, data, child = null }) {
  return h('li', {},
    h('button', { type: 'button', class: ['row', 'row--btn', ...childTone(child)], 'data-key': key, ...data, on: { click: onClick } },
      h('span', { class: 'row__main' },
        h('span', { class: 'row__title' }, childDot(child), title),
        meta ? h('span', { class: 'row__meta', text: meta }) : null)));
}

function block(id, title, addLabel, onAdd, ...content) {
  return h('section', { class: 'block', 'aria-labelledby': id },
    h('div', { class: 'block__head' },
      h('h2', { class: 'block__title', id, text: title }),
      addLabel ? h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': `add-${id}`, on: { click: onAdd } }, addLabel) : null),
    ...content);
}

/** «Оплачено в ноябре»: всего и по детям (решение 94). */
function spendingBlock(ctx) {
  const s = lastMonthSpending(ctx.store.all('payments'), ctx.today());
  const title = `Оплачено ${inMonth(s.month)}`;
  return block('sec-spending', title, null, null,
    s.total === 0
      ? h('p', { class: 'card empty__text', 'data-role': 'spending', text: `${title.replace('Оплачено', 'Оплат')} не было.` })
      : h('div', { class: 'card spending', 'data-role': 'spending' },
        h('ul', { class: 'spending__list' }, s.byChild.map(({ childId, sum }) => {
          const child = ctx.store.get('children', childId);
          return h('li', { class: 'spending__row', 'data-child': childId },
            h('span', { class: 'spending__name' }, childDot(child), child?.name ?? 'Без ребёнка'),
            h('span', { class: 'spending__sum', text: formatMoney(sum) }));
        })),
        h('p', { class: 'spending__row spending__total' },
          h('span', { text: 'Всего' }), h('span', { 'data-role': 'spending-total', text: formatMoney(s.total) }))));
}

/** «Оформление» (решение 121): тема меняется сразу, без кнопки «Сохранить». */
function themeBlock(ctx) {
  const field = radioField({
    label: 'Тема', name: 'theme', value: ctx.store.settings().theme,
    options: [{ value: 'system', label: 'Как в системе' }, { value: 'light', label: 'Светлая' }, { value: 'dark', label: 'Тёмная' }],
  });
  field.el.addEventListener('change', async () => {
    await ctx.act((tx) => tx.updateSettings({ theme: field.value() }));
    // Экран перерисован — фокус возвращается на выбранный вариант (работа с клавиатуры).
    document.querySelector('[data-role=theme] input:checked')?.focus();
  });
  return block('sec-theme', 'Оформление', null, null, h('div', { class: 'card', 'data-role': 'theme' }, field.el));
}

export function renderMore(ctx) {
  const children = ctx.store.all('children');
  const active = children.filter(isActive);
  const archived = children.filter((c) => !isActive(c));
  const institutions = ctx.store.all('institutions');
  const settings = ctx.store.settings();

  const childRow = (c) => rowButton({ title: c.name, meta: childMeta(ctx, c), key: `child-${c.id}`, data: { 'data-child': c.id }, child: c, onClick: () => openChildDetails(ctx, c.id) });

  return h('section', { class: 'screen', 'data-screen': 'more' },
    h('h1', { class: 'screen__title', text: 'Ещё' }),
    spendingBlock(ctx),
    block('sec-children', 'Дети', '+ Ребёнок', () => openChildForm(ctx),
      active.length
        ? h('ul', { class: 'list', 'data-role': 'children' }, active.map(childRow))
        : h('p', { class: 'card empty__text', text: 'Детей пока нет.' }),
      archived.length
        ? h('details', { class: 'later' },
          h('summary', { class: 'later__summary' }, `Архив (${archived.length})`),
          h('ul', { class: 'list' }, archived.map(childRow)))
        : null),
    block('sec-institutions', 'Учреждения', '+ Учреждение', () => openInstitutionForm(ctx),
      institutions.length
        ? h('ul', { class: 'list', 'data-role': 'institutions' }, institutions.map((i) => rowButton({
          title: i.name,
          meta: [INSTITUTION_TYPE_LABELS[i.type], i.cabinetUrl ? 'есть ссылка на кабинет' : null].filter(Boolean).join(' · '),
          key: `inst-${i.id}`,
          data: { 'data-institution': i.id },
          onClick: () => openInstitutionForm(ctx, i),
        })))
        : h('p', { class: 'card empty__text', text: 'Школа, сад или кружок — чтобы хранить ссылку на кабинет оплаты в одном месте.' })),
    block('sec-reminders', 'Напоминания', null, null,
      h('ul', { class: 'list' }, rowButton({
        title: 'Напоминания об оплате',
        meta: remindersSummary(settings, ctx.permission()),
        key: 'reminder-settings',
        data: { 'data-role': 'reminder-settings' },
        onClick: () => openReminderSettings(ctx),
      }))),
    widgetBlock(ctx),
    themeBlock(ctx),
    block('sec-help', 'Помощь', null, null,
      h('ul', { class: 'list' }, rowButton({
        title: 'Как пользоваться Кружкой',
        meta: 'Вопросы и ответы по разделам',
        key: 'help',
        data: { 'data-role': 'help-open' },
        onClick: () => openHelp(ctx),
      }))),
    renderDataBlocks(ctx),
  );
}
