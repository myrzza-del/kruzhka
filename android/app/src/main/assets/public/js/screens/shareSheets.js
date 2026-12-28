// «Отправить расписание недели» и «Переслать» платёж (решение 113): картинка PNG
// и текст со ссылкой на RuStore — в системное окно «Поделиться».

import { reportError } from '../core/errors.js';
import { isActive } from '../domain/clubs.js';
import { countdown } from '../domain/payments.js';
import { eventPayment } from '../domain/events.js';
import { eventCard, lessonCard, lessonShareText, paymentCard, paymentShareText, weekPlan, weekShareText } from '../domain/share.js';
import { drawLesson, drawPayment, drawWeek, toBase64Png } from '../ui/shareCanvas.js';
import { checkboxField } from '../ui/form.js';
import { h } from '../ui/dom.js';
import { openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';

async function send(ctx, { canvas, name, text, title }) {
  try {
    const { shared } = await ctx.platform.shareImage({ name, base64: toBase64Png(canvas), text, title });
    return shared;
  } catch (e) {
    reportError(e, 'Не удалось отправить картинку.');
    return false;
  }
}

/** Окно: выбор детей, предпросмотр (сам холст — CSP не пускает картинки data:/blob:), «Отправить». */
export function openShareWeek(ctx, monday) {
  const children = ctx.store.all('children').filter(isActive);
  const data = { children: ctx.store.all('children'), clubs: ctx.store.all('clubs'), attendance: ctx.store.all('attendance'), events: ctx.store.all('events') };
  const boxes = children.length > 1
    ? children.map((c) => ({ id: c.id, f: checkboxField({ label: c.name, name: `share-${c.id}`, checked: true }) }))
    : [];
  const chosen = () => (boxes.length ? boxes.filter((b) => b.f.value()).map((b) => b.id) : children.map((c) => c.id));
  const canvas = h('canvas', { class: 'share-preview', 'data-role': 'share-preview', role: 'img' });
  const error = h('p', { class: 'field__error', 'data-role': 'share-error', hidden: true, text: 'Выберите хотя бы одного ребёнка' });
  let plan = null;
  const redraw = () => {
    plan = weekPlan(data, monday, chosen());
    drawWeek(canvas, plan);
    canvas.setAttribute('aria-label', `Расписание на неделю, ${plan.period}: ${plan.days.length ? plan.days.map((d) => d.label).join(', ') : 'занятий нет'}`);
    error.hidden = chosen().length > 0;
  };
  for (const b of boxes) b.f.input.addEventListener('change', redraw);
  redraw();
  return openSheet({
    title: 'Расписание на неделю',
    content: (layer) => h('div', { class: 'share' },
      boxes.length ? h('div', { class: 'field', role: 'group', 'aria-label': 'Чьё расписание' },
        h('p', { class: 'field__label', text: 'Чьё расписание' }), boxes.map((b) => b.f.el), error) : null,
      canvas,
      h('div', { class: 'sheet__actions' },
        h('button', {
          type: 'button', class: 'btn btn--primary btn--wide', 'data-key': 'share-send',
          on: {
            click: async () => {
              if (!chosen().length) { error.hidden = false; return; }
              if (await send(ctx, { canvas, name: `kruzhka-share-week-${monday}.png`, text: weekShareText(plan), title: 'Расписание на неделю' })) layer.close();
            },
          },
        }, 'Отправить'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => layer.close() } }, 'Отмена'))),
  });
}

/** «Переслать» неоплаченный платёж: карточка и текст (с кабинетом оплаты, если есть). */
export async function sharePayment(ctx, p, cabinetUrl) {
  const today = ctx.today();
  const card = paymentCard(p, ctx.store.get('children', p.childId), today, countdown(p, today).days);
  const canvas = drawPayment(document.createElement('canvas'), card);
  const shared = await send(ctx, { canvas, name: `kruzhka-share-payment-${p.dueDate}.png`, text: paymentShareText(card, cabinetUrl), title: card.when });
  if (shared && ctx.platform.name === 'web') showToast('Картинка сохранена');
}

/** «Поделиться» занятием (решение 119): карточка и текст сразу в системное окно. */
export async function shareLesson(ctx, clubId, date, time) {
  const club = ctx.store.get('clubs', clubId);
  if (!club) return;
  const institution = club.institutionId ? ctx.store.get('institutions', club.institutionId) : null;
  const card = lessonCard(club, ctx.store.get('children', club.childId), institution, date, time);
  const canvas = drawLesson(document.createElement('canvas'), card);
  const shared = await send(ctx, { canvas, name: `kruzhka-share-lesson-${date}.png`, text: lessonShareText(card), title: club.title });
  if (shared && ctx.platform.name === 'web') showToast('Картинка сохранена');
}

/** «Поделиться» событием (решение 124): карточка как у занятия. */
export async function shareEvent(ctx, eventId) {
  const ev = ctx.store.get('events', eventId);
  if (!ev) return;
  const card = eventCard(ev, ctx.store.get('children', ev.childId), eventPayment(ctx.store.all('payments'), ev.id));
  const canvas = drawLesson(document.createElement('canvas'), card);
  const shared = await send(ctx, { canvas, name: `kruzhka-share-event-${ev.date}.png`, text: lessonShareText(card), title: ev.title });
  if (shared && ctx.platform.name === 'web') showToast('Картинка сохранена');
}
