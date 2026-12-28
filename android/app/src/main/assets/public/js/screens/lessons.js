// Занятия (раздел 8): неделя Пн–Вс с переключением, отметки «Был»/«Не был»
// (не позже сегодня), кружки с остатком, «+ Пакет», архивирование.

import { addDays, addMonths, daysInMonth, dateInMonth, monthOf, startOfWeek, toLocalDateTime, weekday } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { addPackage, archiveClub, canAddEarlyReceipt, previewArchiveClub } from '../domain/actions.js';
import { openEarlyReceipt } from './paymentSheets.js';
import { attendanceControls } from './attendance.js';
import { openShareWeek } from './shareSheets.js';
import { childDot, childTone } from './childColor.js';
import { balanceText, breaksOn, clubBalance, isActive, lessonsOn, needsMark, scheduleOn, scheduleSince, weekDates } from '../domain/clubs.js';
import { BREAK_LABELS, formatDay, formatDayYear, formatMonth, monthName, PAY_TYPE_LABELS, WEEKDAY_FULL, WEEKDAY_SHORT } from '../domain/labels.js';
import { plural, PAYMENT_FORMS, WILL_BE_DELETED } from '../core/plural.js';
import { h } from '../ui/dom.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { openClubForm } from './clubForm.js';
import { eventRow, openEventForm } from './events.js';
import { eventsOn } from '../domain/events.js';

/** Выбранная неделя или месяц и день живут, пока открыто приложение. Решение 107: вид «Месяц». */
const view = { mode: 'week', monday: null, selected: null, month: null };

export function resetLessonsView() {
  view.mode = 'week';
  view.monday = null;
  view.selected = null;
  view.month = null;
}

/** «23–29 ноября», «30 ноября – 6 декабря». */
export function formatWeek(monday) {
  const sunday = addDays(monday, 6);
  if (monday.slice(0, 7) === sunday.slice(0, 7)) return `${Number(monday.slice(8))}–${formatDay(sunday)}`;
  return `${formatDay(monday)} – ${formatDay(sunday)}`;
}

/** «Вт, Чт · 17:00» или «Пн 16:00, Ср 18:30». */
export function scheduleText(schedule) {
  const sorted = [...schedule].sort((a, b) => a.weekday - b.weekday);
  const times = new Set(sorted.map((s) => s.time));
  if (times.size === 1) return `${sorted.map((s) => WEEKDAY_SHORT[s.weekday - 1]).join(', ')} · ${sorted[0].time}`;
  return sorted.map((s) => `${WEEKDAY_SHORT[s.weekday - 1]} ${s.time}`).join(', ');
}

/** «Маша: болезнь до 12 декабря — занятий нет» (решение 106). */
export function breakNotes(date, children) {
  const list = breaksOn(date, children);
  if (list.length === 0) return null;
  return h('ul', { class: 'list', 'data-role': 'breaks' }, list.map(({ child, brk }) => h('li', { class: ['row', 'row--break', ...childTone(child)] },
    h('p', { class: 'row__main' }, childDot(child), `${child.name}: ${BREAK_LABELS[brk.kind].toLowerCase()} до ${formatDay(brk.to)} — занятий нет`))));
}

/** Комментарий кружка под занятием (решение 118): «сменка, форма». */
export function lessonComment(club) {
  return club.comment ? h('p', { class: 'row__comment', 'data-role': 'lesson-comment', text: club.comment }) : null;
}

/** «Маша · каб. 12» — кабинет в строке занятия (решение 103). */
export function lessonMeta(child, club) {
  return [child?.name, club.room ? `каб. ${club.room}` : null].filter(Boolean).join(' · ');
}

function data(ctx) {
  return { clubs: ctx.store.all('clubs'), attendance: ctx.store.all('attendance'), payments: ctx.store.all('payments') };
}

async function confirmArchive(ctx, club) {
  const today = ctx.today();
  const preview = await ctx.store.transact((tx) => previewArchiveClub(tx, club.id, today));
  const text = preview.count
    ? `${plural(preview.count, WILL_BE_DELETED)} ${preview.count} ${plural(preview.count, PAYMENT_FORMS)} на сумму ${formatMoney(preview.sum)}. Удаляются неоплаченные платежи со сроком сегодня и позже; просроченные и оплаченные останутся.`
    : 'Неоплаченных будущих платежей нет. Просроченные и оплаченные останутся.';
  const ok = await confirmDialog({ title: `Отправить «${club.title}» в архив?`, text, okText: 'В архив', danger: true });
  if (!ok) return false;
  return ctx.act((tx) => archiveClub(tx, club.id, today, ctx.now().toISOString()), 'Кружок в архиве');
}

export function openClubDetails(ctx, clubId) {
  const club = ctx.store.get('clubs', clubId);
  if (!club) return null;
  const today = ctx.today();
  const child = ctx.store.get('children', club.childId);
  const institution = club.institutionId ? ctx.store.get('institutions', club.institutionId) : null;
  const balance = balanceText(clubBalance(club, data(ctx), today));
  const row = (label, value) => (value ? h('div', { class: 'details__row' }, h('dt', { text: label }), h('dd', { text: value })) : null);
  return openSheet({
    title: club.title,
    content: (layer) => h('div', { class: 'details' },
      h('p', { class: 'details__amount', 'data-role': 'club-balance', text: balance }),
      h('dl', { class: 'details__list' },
        row('Ребёнок', child?.name),
        // Решение 105: текущий график — с какой даты, и прежний (последний).
        row('График', scheduleSince(club) > club.startDate ? `${scheduleText(club.schedule)} (с ${formatDay(scheduleSince(club))})` : scheduleText(club.schedule)),
        club.pastSchedules.length ? row('Прежний график', `${scheduleText(club.pastSchedules.at(-1).schedule)} (до ${formatDay(club.pastSchedules.at(-1).until)})`) : null,
        row('Оплата', PAY_TYPE_LABELS[club.payType]),
        row('Цена', formatMoney(club.price)),
        row('День оплаты', club.payDay ? `${club.payDay}-е число` : null),
        row('В пакете', club.packageSize ? `${club.packageSize} ${plural(club.packageSize, ['занятие', 'занятия', 'занятий'])}` : null),
        row('Начало', formatDayYear(club.startDate)),
        row('Учреждение', institution?.name),
        row('Преподаватель', club.teacher),
        row('Место', club.place),
        row('Кабинет', club.room),
        row('Комментарий', club.comment),
      ),
      h('div', { class: 'sheet__actions' },
        // Решение 120: квитанция «по итогам месяца» пришла раньше 1-го числа.
        canAddEarlyReceipt(club, ctx.store.all('payments'), today)
          ? h('button', { type: 'button', class: 'btn btn--primary btn--wide', 'data-key': 'early-receipt', on: { click: () => { layer.close(); openEarlyReceipt(ctx, club); } } }, `Пришла квитанция за ${monthName(monthOf(today))}`)
          : null,
        club.payType === 'package' && isActive(club)
          ? h('button', { type: 'button', class: 'btn btn--primary btn--wide', on: { click: async () => { if (await ctx.act((tx) => addPackage(tx, club.id, today), 'Пакет добавлен в оплаты')) layer.close(); } } }, '+ Пакет')
          : null,
        isActive(club) ? h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => { layer.close(); openClubForm(ctx, club); } } }, 'Редактировать') : null,
        isActive(club) ? h('button', { type: 'button', class: 'btn btn--ghost btn--danger-text btn--wide', on: { click: async () => { if (await confirmArchive(ctx, club)) layer.close(); } } }, 'В архив') : null,
      )),
  });
}

function weekStrip(ctx, today, rerender) {
  const days = weekDates(view.monday);
  const clubs = ctx.store.all('clubs');
  const attendance = ctx.store.all('attendance');
  const nowTime = toLocalDateTime(ctx.now()).slice(11);
  const children = ctx.store.all('children');
  const events = ctx.store.all('events');
  const hasLesson = (date) => lessonsOn(date, { clubs, attendance: [], children }).some((l) => !l.movedTo)
    || eventsOn(date, events, children).some((e) => !e.cancelled); // решение 124
  const unmarked = (date) => lessonsOn(date, { clubs, attendance, children }).some((l) => needsMark(l, date, today, nowTime));
  const shift = (n) => {
    view.monday = addDays(view.monday, n * 7);
    view.selected = view.monday <= today && today <= addDays(view.monday, 6) ? today : view.monday;
    rerender();
  };
  return h('div', { class: 'week' },
    h('div', { class: 'week__head' },
      h('button', { type: 'button', class: 'btn btn--ghost week__nav', 'aria-label': 'Предыдущая неделя', 'data-key': 'week-prev', on: { click: () => shift(-1) } }, '‹'),
      h('p', { class: 'week__title', 'data-role': 'week-title', 'aria-live': 'polite', text: formatWeek(view.monday) }),
      h('button', { type: 'button', class: 'btn btn--ghost week__nav', 'aria-label': 'Следующая неделя', 'data-key': 'week-next', on: { click: () => shift(1) } }, '›'),
    ),
    h('div', { class: 'week__days', role: 'group', 'aria-label': 'Дни недели' },
      days.map((date, i) => h('button', {
        type: 'button',
        class: ['week__day', date === view.selected ? 'is-on' : null, date === today ? 'is-today' : null, hasLesson(date) ? 'has-lesson' : null, unmarked(date) ? 'has-unmarked' : null],
        'aria-pressed': date === view.selected ? 'true' : 'false',
        'aria-label': `${WEEKDAY_FULL[i]}, ${formatDay(date)}${date === today ? ', сегодня' : ''}${hasLesson(date) ? ', есть занятия' : ''}${unmarked(date) ? ', не отмечено посещение' : ''}`,
        'data-date': date,
        'data-key': `day-${date}`,
        on: { click: () => { view.selected = date; rerender(); } },
      }, h('span', { class: 'week__wd', text: WEEKDAY_SHORT[i] }), h('span', { class: 'week__num', text: String(Number(date.slice(8))) }))),
    ),
  );
}

/** Переключатель «Неделя / Месяц» (решение 107). */
function modeSwitch(rerender) {
  const btn = (mode, label) => h('button', {
    type: 'button', class: ['btn', 'btn--toggle', view.mode === mode ? 'is-on' : null], 'aria-pressed': view.mode === mode ? 'true' : 'false',
    'data-key': `mode-${mode}`,
    on: { click: () => { view.mode = mode; if (mode === 'month') view.month = monthOf(view.selected); rerender(); } },
  }, label);
  return h('div', { class: 'row__buttons mode-switch', role: 'group', 'aria-label': 'Вид' }, btn('week', 'Неделя'), btn('month', 'Месяц'));
}

/**
 * Месяц (решение 107): дни с занятиями — цветные точки детей, неотмеченные — оранжевая метка,
 * нажатие на день показывает его занятия ниже.
 */
function monthGrid(ctx, today, rerender) {
  const [y, m] = view.month.split('-').map(Number);
  const clubs = ctx.store.all('clubs');
  const attendance = ctx.store.all('attendance');
  const children = ctx.store.all('children');
  const events = ctx.store.all('events');
  const nowTime = toLocalDateTime(ctx.now()).slice(11);
  const first = dateInMonth(view.month, 1);
  const blanks = weekday(first) - 1;
  const days = Array.from({ length: daysInMonth(y, m) }, (_, i) => dateInMonth(view.month, i + 1));
  const shift = (n) => {
    view.month = addMonths(view.month, n);
    view.selected = monthOf(today) === view.month ? today : dateInMonth(view.month, 1);
    view.monday = startOfWeek(view.selected);
    rerender();
  };
  const cell = (date) => {
    const lessons = lessonsOn(date, { clubs, attendance, children }).filter((l) => !l.movedTo && l.status !== 'cancelled');
    const dayEvents = eventsOn(date, events, children).filter((e) => !e.cancelled); // решение 124
    const kids = [...new Map([...lessons.map((l) => l.club.childId), ...dayEvents.map((e) => e.childId)].map((id) => [id, ctx.store.get('children', id)])).values()];
    const unmarked = lessons.some((l) => needsMark(l, date, today, nowTime));
    const names = kids.map((k) => k?.name).filter(Boolean).join(', ');
    return h('button', {
      type: 'button',
      class: ['week__day', 'month__day', date === view.selected ? 'is-on' : null, date === today ? 'is-today' : null, unmarked ? 'has-unmarked' : null],
      'aria-pressed': date === view.selected ? 'true' : 'false',
      'aria-label': `${formatDay(date)}${date === today ? ', сегодня' : ''}${lessons.length + dayEvents.length ? `, занятия: ${names}` : ''}${unmarked ? ', не отмечено посещение' : ''}`,
      'data-date': date,
      'data-lessons': String(lessons.length + dayEvents.length),
      on: { click: () => { view.selected = date; view.monday = startOfWeek(date); rerender(); } },
    }, h('span', { class: 'week__num', text: String(Number(date.slice(8))) }),
    h('span', { class: 'month__dots', 'aria-hidden': 'true' }, kids.slice(0, 3).map((k) => childDot(k))));
  };
  return h('div', { class: 'week month', 'data-role': 'month' },
    h('div', { class: 'week__head' },
      h('button', { type: 'button', class: 'btn btn--ghost week__nav', 'aria-label': 'Предыдущий месяц', 'data-key': 'month-prev', on: { click: () => shift(-1) } }, '‹'),
      h('p', { class: 'week__title', 'data-role': 'month-title', 'aria-live': 'polite', text: formatMonth(view.month) }),
      h('button', { type: 'button', class: 'btn btn--ghost week__nav', 'aria-label': 'Следующий месяц', 'data-key': 'month-next', on: { click: () => shift(1) } }, '›'),
    ),
    h('div', { class: 'month__wd', 'aria-hidden': 'true' }, WEEKDAY_SHORT.map((d) => h('span', { text: d }))),
    h('div', { class: 'week__days month__days', role: 'group', 'aria-label': 'Дни месяца' },
      Array.from({ length: blanks }, () => h('span', { class: 'month__blank' })),
      days.map(cell)),
  );
}

/** Занятия и разовые события дня (решение 124) — одним списком по времени. */
export function byTime(lessonItems, eventItems) {
  return [...lessonItems, ...eventItems].sort((a, b) => a.time.localeCompare(b.time)).map((x) => x.el);
}

function dayLessons(ctx, date, today) {
  const children = ctx.store.all('children');
  const lessons = lessonsOn(date, { clubs: ctx.store.all('clubs'), attendance: ctx.store.all('attendance'), children });
  const events = eventsOn(date, ctx.store.all('events'), children);
  const away = breakNotes(date, children);
  if (lessons.length === 0 && events.length === 0) return [away, h('p', { class: 'card empty__text', text: 'В этот день занятий нет' })];
  const nowTime = toLocalDateTime(ctx.now()).slice(11);
  return [away, h('ul', { class: 'list', 'data-role': 'day-lessons' }, byTime(lessons.map((lesson) => ({ time: lesson.time, el: lessonEl(lesson) })), events.map((ev) => ({ time: ev.time, el: eventRow(ctx, ev) }))))];

  function lessonEl(lesson) {
    const { club, time, status, movedTo } = lesson;
    const child = ctx.store.get('children', club.childId);
    const due = needsMark(lesson, date, today, nowTime);
    return h('li', { class: ['row', 'row--lesson', ...childTone(child), due ? 'is-due' : null, status === 'cancelled' || movedTo ? 'is-off' : null], 'data-club': club.id },
      h('p', { class: 'row__time', text: time }),
      h('div', { class: 'row__main' }, h('p', { class: 'row__title', text: club.title }), h('p', { class: 'row__meta' }, childDot(child), lessonMeta(child, club)), lessonComment(club)),
      due ? h('p', { class: 'row__due', 'data-role': 'needs-mark', text: 'Занятие прошло — отметьте посещение' }) : null,
      attendanceControls(ctx, { ...lesson, date, today, keyPrefix: `att-${club.id}-${date}` }));
  }
}

/** «абонемент до 19 декабря · осталось 15 дней» — две строки на узком экране; текст строки не меняется. */
function balanceParts(text) {
  const [first, ...rest] = text.split(' · ');
  if (rest.length === 0) return text;
  return [h('span', { class: 'balance__part' }, first, h('span', { class: 'balance__sep', text: ' · ' })), h('span', { class: 'balance__part', text: rest.join(' · ') })];
}

function clubCard(ctx, club, today) {
  const child = ctx.store.get('children', club.childId);
  const b = clubBalance(club, data(ctx), today);
  return h('li', {},
    h('button', { type: 'button', class: ['row', 'row--btn', ...childTone(child)], 'data-club': club.id, 'data-key': `club-${club.id}`, on: { click: () => openClubDetails(ctx, club.id) } },
      h('span', { class: 'row__main' },
        h('span', { class: 'row__title', text: club.title }),
        h('span', { class: 'row__meta' }, childDot(child), [child?.name, scheduleText(scheduleOn(club, today))].filter(Boolean).join(' · '))),
      h('span', { class: ['row__balance', !b.paid || b.expired ? 'is-unpaid' : null], 'data-role': 'balance' }, balanceParts(balanceText(b)))));
}

/** «+ Добавить» (решение 125): кружок или разовое событие на выбранный день. */
export function openAddChooser(ctx, date) {
  const item = (key, title, meta, onClick) => h('li', {},
    h('button', { type: 'button', class: ['row', 'row--btn'], 'data-key': key, on: { click: onClick } },
      h('span', { class: 'row__main' }, h('span', { class: 'row__title', text: title }), h('span', { class: 'row__meta', text: meta }))));
  return openSheet({
    title: 'Что добавить?',
    content: (layer) => h('ul', { class: 'list', 'data-role': 'add-chooser' },
      item('add-club', 'Кружок', 'Регулярные занятия по графику', () => { layer.close(); openClubForm(ctx); }),
      item('add-event-choice', 'Разовое событие', `Врач, мастер-класс, экскурсия · ${formatDay(date)}`, () => { layer.close(); openEventForm(ctx, null, { date }); })),
  });
}

export function renderLessons(ctx) {
  const today = ctx.today();
  const rerender = () => ctx.rerender();
  if (!view.monday) {
    view.monday = startOfWeek(today);
    view.selected = today;
  }
  const clubs = ctx.store.all('clubs');
  const active = clubs.filter(isActive);
  const archived = clubs.filter((c) => !isActive(c));

  return h('section', { class: 'screen', 'data-screen': 'lessons' },
    h('div', { class: 'screen__head' },
      h('h1', { class: 'screen__title', text: 'Занятия' }),
      h('button', { type: 'button', class: 'btn btn--primary', 'data-key': 'add', on: { click: () => openAddChooser(ctx, view.selected) } }, '+ Добавить')),
    modeSwitch(rerender),
    view.mode === 'month' ? monthGrid(ctx, today, rerender) : weekStrip(ctx, today, rerender),
    // Решение 113: картинка с расписанием недели (в «Месяце» — недели выбранного дня).
    ctx.store.all('clubs').some(isActive) ? h('button', {
      type: 'button', class: 'btn btn--ghost btn--wide share-week', 'data-key': 'share-week',
      on: { click: () => openShareWeek(ctx, view.monday) },
    }, 'Отправить расписание недели') : null,
    h('section', { class: 'block', 'aria-labelledby': 'sec-day' },
      h('h2', { class: 'block__title', id: 'sec-day', 'data-role': 'day-title', text: view.selected === today ? `Сегодня, ${formatDay(view.selected)}` : `${WEEKDAY_FULL[weekday(view.selected) - 1]}, ${formatDay(view.selected)}` }),
      dayLessons(ctx, view.selected, today),
      // Решение 124: разовое событие на выбранный день.
      h('button', { type: 'button', class: 'btn btn--ghost btn--wide', 'data-key': 'add-event', on: { click: () => openEventForm(ctx, null, { date: view.selected }) } }, `+ Событие на ${formatDay(view.selected)}`)),
    h('section', { class: 'block', 'aria-labelledby': 'sec-clubs' },
      h('h2', { class: 'block__title', id: 'sec-clubs', text: 'Кружки' }),
      active.length
        ? h('ul', { class: 'list', 'data-role': 'clubs' }, active.map((c) => clubCard(ctx, c, today)))
        : h('p', { class: 'card empty__text', text: 'Кружков пока нет. Добавьте кнопкой «+ Добавить» → «Кружок».' }),
      archived.length
        ? h('details', { class: 'later' },
          h('summary', { class: 'later__summary' }, `Архив (${archived.length})`),
          h('ul', { class: 'list' }, archived.map((c) => clubCard(ctx, c, today))))
        : null),
  );
}
