// Схема данных, проверка записей и миграции (разделы 2, 3, 11).
// Храним только то, что ввёл пользователь, и служебные поля. Вычисляемое
// (статус платежа, остаток занятий, суммы месяца) в схему не входит, и запись
// с лишним полем не пройдёт проверку.

import { isDateString, isMonthString, isTimeString } from '../core/dates.js';
import { isId } from '../core/ids.js';
import { MAX_AMOUNT } from '../core/money.js';
import { safeHttpUrl } from '../core/url.js';

// Версия 2 (F2): комментарий «Как оплатить» у платежа и учреждения (решение 81),
// «Не был» со списанием или переносом занятия (решение 82).
// Версия 3: цвет ребёнка (решение 88).
// Версия 4: цвета радуги (решение 92), срок абонемента у оплаты (решение 91).
// Версия 5: дата смены типа оплаты кружка (решение 97).
// Версия 6: месяцы, платежи за которые удалены вручную, — кружок их не создаёт заново (решение 101).
// Версия 7: преподаватель, место, кабинет; переносы занятий; отметка «Отменено» (решения 103, 104).
// Версия 8: прежние графики кружка — новый график с выбранной даты (решение 105).
// Версия 9: каникулы и болезни ребёнка (решение 106).
// Версия 10: комментарий кружка (решение 118). Версия 11: оформление (решение 121).
// Версия 12: разовые события и платёж события (решение 124).
export const SCHEMA_VERSION = 12;
/** Оформление (решение 121): как в системе, светлая, тёмная. */
export const THEMES = ['system', 'light', 'dark'];
export const BREAK_KINDS = ['vacation', 'sick'];
// Хранилище принимает до 200 символов (так было в версии 2); форма — до 100 (решение 85).
export const NOTE_MAX = 200;
/** Семь цветов радуги — порядок выбора в форме ребёнка. */
export const CHILD_COLORS = ['red', 'orange', 'yellow', 'green', 'lightblue', 'blue', 'violet'];
/** Порядок цветов по умолчанию: красный (как «просрочено») и жёлтый — последними. */
const DEFAULT_COLOR_ORDER = ['blue', 'green', 'orange', 'violet', 'lightblue', 'red', 'yellow'];
// Палитра версии 3 — нужна только миграциям.
const V3_COLORS = ['blue', 'green', 'orange', 'purple', 'raspberry', 'teal'];
const V3_TO_V4 = { blue: 'blue', green: 'green', orange: 'orange', purple: 'violet', raspberry: 'red', teal: 'lightblue' };

/** Цвет нового ребёнка: первый, которого нет у детей без архива; если заняты все — по кругу. */
export function nextChildColor(children) {
  const active = children.filter((c) => !c.archivedAt);
  const used = new Set(active.map((c) => c.color));
  return DEFAULT_COLOR_ORDER.find((c) => !used.has(c)) ?? DEFAULT_COLOR_ORDER[active.length % DEFAULT_COLOR_ORDER.length];
}

export const CATEGORIES = ['school_meals', 'school_fee', 'one_time', 'club', 'kindergarten', 'other'];
export const CHILD_KINDS = ['school', 'kindergarten'];
export const INSTITUTION_TYPES = ['school', 'kindergarten', 'club', 'other'];
export const PAY_TYPES = ['month', 'package', 'postpay'];
export const ATTENDANCE = ['present', 'absent', 'cancelled'];
export const REMINDER_OFFSETS = [3, 1, 0];
export const MAX_URL_LENGTH = 2000;
export const COLLECTIONS = ['children', 'institutions', 'payments', 'clubs', 'attendance', 'events'];

// ---- проверки отдельных значений: возвращают текст ошибки или null ----

const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const v = {
  id: () => (x) => (isId(x) ? null : 'нужен идентификатор'),
  idOrNull: () => (x) => (x === null || isId(x) ? null : 'нужен идентификатор или пусто'),
  text: (min, max) => (x) => {
    if (typeof x !== 'string') return 'нужна строка';
    const len = [...x.trim()].length;
    if (x !== x.trim()) return 'лишние пробелы по краям';
    if (len < min) return 'обязательное поле';
    if (len > max) return `не длиннее ${max} символов`;
    if (/[\u0000-\u001f\u007f]/.test(x)) return 'недопустимые символы';
    return null;
  },
  oneOf: (list) => (x) => (list.includes(x) ? null : `одно из: ${list.join(', ')}`),
  int: (min, max) => (x) => (Number.isInteger(x) && x >= min && x <= max ? null : `целое от ${min} до ${max}`),
  intOrNull: (min, max) => (x) => (x === null ? null : v.int(min, max)(x)),
  bool: () => (x) => (typeof x === 'boolean' ? null : 'да или нет'),
  money: () => (x) => (Number.isInteger(x) && x > 0 && x <= MAX_AMOUNT ? null : 'сумма больше нуля'),
  date: () => (x) => (isDateString(x) ? null : 'дата ГГГГ-ММ-ДД'),
  dateOrNull: () => (x) => (x === null || isDateString(x) ? null : 'дата ГГГГ-ММ-ДД или пусто'),
  monthOrNull: () => (x) => (x === null || isMonthString(x) ? null : 'месяц ГГГГ-ММ или пусто'),
  time: () => (x) => (isTimeString(x) ? null : 'время ЧЧ:ММ'),
  ts: () => (x) => (typeof x === 'string' && TS_RE.test(x) && !Number.isNaN(Date.parse(x)) ? null : 'нужна отметка времени'),
  tsOrNull: () => (x) => (x === null ? null : v.ts()(x)),
  urlOrNull: () => (x) => {
    if (x === null) return null;
    if (typeof x !== 'string' || x.length > MAX_URL_LENGTH) return 'ссылка слишком длинная';
    return safeHttpUrl(x) === x ? null : 'ссылка только http или https';
  },
  schedule: () => (x) => {
    if (!Array.isArray(x) || x.length < 1 || x.length > 7) return 'от одного до семи дней';
    const days = new Set();
    for (const item of x) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return 'неверный день графика';
      const keys = Object.keys(item).sort().join(',');
      if (keys !== 'time,weekday') return 'неверный день графика';
      if (!Number.isInteger(item.weekday) || item.weekday < 1 || item.weekday > 7) return 'день недели от 1 до 7';
      if (!isTimeString(item.time)) return 'время ЧЧ:ММ';
      if (days.has(item.weekday)) return 'день недели повторяется';
      days.add(item.weekday);
    }
    return null;
  },
  months: () => (x) => {
    if (!Array.isArray(x) || x.length > 1200) return 'список месяцев';
    if (!x.every(isMonthString) || new Set(x).size !== x.length) return 'месяцы ГГГГ-ММ без повторов';
    return null;
  },
  // Переносы занятий (решение 104): [{ date — по графику, toDate — куда, time }], дата по графику не повторяется.
  moves: () => (x) => {
    if (!Array.isArray(x) || x.length > 1000) return 'список переносов';
    const from = new Set();
    const to = new Set();
    for (const m of x) {
      if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).sort().join(',') !== 'date,time,toDate') return 'неверный перенос';
      if (!isDateString(m.date) || !isDateString(m.toDate) || !isTimeString(m.time)) return 'перенос: даты ГГГГ-ММ-ДД и время ЧЧ:ММ';
      if (from.has(m.date) || to.has(m.toDate)) return 'два переноса на одну дату';
      from.add(m.date);
      to.add(m.toDate);
    }
    return null;
  },
  // Прежние графики (решение 105): [{ until — последний день, schedule }] по возрастанию until.
  pastSchedules: () => (x) => {
    if (!Array.isArray(x) || x.length > 200) return 'список прежних графиков';
    let prev = '';
    for (const p of x) {
      if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).sort().join(',') !== 'schedule,until') return 'неверный прежний график';
      if (!isDateString(p.until) || p.until <= prev) return 'прежние графики: даты по возрастанию';
      const err = v.schedule()(p.schedule);
      if (err) return `прежний график: ${err}`;
      prev = p.until;
    }
    return null;
  },
  // Каникулы и болезни (решение 106): [{ from, to, kind }] по возрастанию, без пересечений.
  breaks: () => (x) => {
    if (!Array.isArray(x) || x.length > 500) return 'список периодов';
    let prevTo = '';
    for (const b of x) {
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).sort().join(',') !== 'from,kind,to') return 'неверный период';
      if (!isDateString(b.from) || !isDateString(b.to) || b.to < b.from) return 'период: даты ГГГГ-ММ-ДД, конец не раньше начала';
      if (!BREAK_KINDS.includes(b.kind)) return 'период: каникулы или болезнь';
      if (b.from <= prevTo) return 'периоды пересекаются или не по порядку';
      prevTo = b.to;
    }
    return null;
  },
  offsets: () => (x) => {
    if (!Array.isArray(x) || x.length < 1) return 'нужен хотя бы один срок';
    if (new Set(x).size !== x.length || !x.every((o) => REMINDER_OFFSETS.includes(o))) return 'сроки: 3, 1, 0 дней';
    return null;
  },
};

const stamps = { createdAt: v.ts(), updatedAt: v.ts() };

export const FIELDS = {
  children: {
    id: v.id(),
    name: v.text(1, 40),
    kind: v.oneOf(CHILD_KINDS),
    group: v.text(0, 20),
    birthYear: v.intOrNull(1990, 2100),
    institutionId: v.idOrNull(),
    color: v.oneOf(CHILD_COLORS),
    breaks: v.breaks(),
    archivedAt: v.tsOrNull(),
    ...stamps,
  },
  institutions: {
    id: v.id(),
    name: v.text(1, 60),
    type: v.oneOf(INSTITUTION_TYPES),
    cabinetUrl: v.urlOrNull(),
    note: v.text(0, NOTE_MAX),
    ...stamps,
  },
  payments: {
    id: v.id(),
    title: v.text(1, 60),
    childId: v.id(),
    category: v.oneOf(CATEGORIES),
    amount: v.money(),
    dueDate: v.date(),
    paidDate: v.dateOrNull(),
    institutionId: v.idOrNull(),
    cabinetUrl: v.urlOrNull(),
    note: v.text(0, NOTE_MAX),
    validUntil: v.dateOrNull(),
    remind: v.bool(),
    clubId: v.idOrNull(),
    clubMonth: v.monthOrNull(),
    eventId: v.idOrNull(),
    packageLessons: v.intOrNull(1, 99),
    auto: v.bool(),
    amountEdited: v.bool(),
    deletedAt: v.tsOrNull(),
    ...stamps,
  },
  clubs: {
    id: v.id(),
    childId: v.id(),
    title: v.text(1, 60),
    institutionId: v.idOrNull(),
    payType: v.oneOf(PAY_TYPES),
    price: v.money(),
    payDay: v.intOrNull(1, 28),
    packageSize: v.intOrNull(1, 99),
    startDate: v.date(),
    schedule: v.schedule(),
    payTypeSince: v.dateOrNull(),
    skippedMonths: v.months(),
    teacher: v.text(0, 60),
    place: v.text(0, 100),
    room: v.text(0, 20),
    comment: v.text(0, NOTE_MAX),
    moves: v.moves(),
    pastSchedules: v.pastSchedules(),
    archivedAt: v.tsOrNull(),
    ...stamps,
  },
  attendance: {
    id: v.id(),
    clubId: v.id(),
    date: v.date(),
    status: v.oneOf(ATTENDANCE),
    // «Был» — всегда списано; «Не был» — списано или перенесено (решение 82).
    charged: v.bool(),
    ...stamps,
  },
  // Разовое событие (решение 124): врач, мастер-класс. Платёж, если есть, ссылается на событие.
  events: {
    id: v.id(),
    childId: v.id(),
    title: v.text(1, 60),
    date: v.date(),
    time: v.time(),
    place: v.text(0, 100),
    comment: v.text(0, NOTE_MAX),
    cancelled: v.bool(),
    ...stamps,
  },
};

export const SETTINGS_FIELDS = {
  userName: v.text(0, 30),
  onboarded: v.bool(),
  remindersEnabled: v.bool(),
  reminderTime: v.time(),
  reminderOffsets: v.offsets(),
  lastBackupAt: v.tsOrNull(),
  theme: v.oneOf(THEMES),
  updatedAt: v.ts(),
};

/** Значения полей по умолчанию при создании записи. */
export const DEFAULTS = {
  children: { group: '', birthYear: null, institutionId: null, breaks: [], archivedAt: null },
  institutions: { cabinetUrl: null, note: '' },
  payments: {
    paidDate: null, institutionId: null, cabinetUrl: null, note: '', validUntil: null, remind: true, clubId: null,
    clubMonth: null, eventId: null, packageLessons: null, auto: false, amountEdited: false, deletedAt: null,
  },
  clubs: {
    institutionId: null, payDay: null, packageSize: null, payTypeSince: null, skippedMonths: [],
    teacher: '', place: '', room: '', comment: '', moves: [], pastSchedules: [], archivedAt: null,
  },
  attendance: { charged: true },
  events: { place: '', comment: '', cancelled: false },
};

export function defaultSettings(nowIso) {
  return {
    userName: '',
    onboarded: false,
    remindersEnabled: false,
    reminderTime: '19:00',
    reminderOffsets: [3, 1, 0],
    lastBackupAt: null,
    theme: 'system',
    updatedAt: nowIso,
  };
}

export function emptyState(nowIso) {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: defaultSettings(nowIso),
    children: [],
    institutions: [],
    payments: [],
    clubs: [],
    attendance: [],
    events: [],
  };
}

const isPlainObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
  && Object.getPrototypeOf(x) === Object.prototype;

function checkFields(fields, obj, where) {
  if (!isPlainObject(obj)) return [`${where}: запись должна быть объектом`];
  const errors = [];
  for (const key of Object.keys(obj)) {
    if (!Object.hasOwn(fields, key)) errors.push(`${where}: лишнее поле «${key}»`);
  }
  for (const [key, check] of Object.entries(fields)) {
    if (!Object.hasOwn(obj, key)) {
      errors.push(`${where}: нет поля «${key}»`);
      continue;
    }
    const err = check(obj[key]);
    if (err) errors.push(`${where}.${key}: ${err}`);
  }
  return errors;
}

/** Проверка одной записи коллекции, включая связи между полями. */
export function validateRecord(collection, rec) {
  const fields = FIELDS[collection];
  if (!fields) return [`неизвестная коллекция «${collection}»`];
  const where = `${collection}[${isPlainObject(rec) && typeof rec.id === 'string' ? rec.id.slice(0, 8) : '?'}]`;
  const errors = checkFields(fields, rec, where);
  if (errors.length) return errors;

  if (collection === 'clubs') {
    if (rec.payType === 'month' && (rec.payDay === null || rec.packageSize !== null)) {
      errors.push(`${where}: для абонемента нужен день оплаты и нет размера пакета`);
    }
    if (rec.payType === 'postpay' && (rec.payDay === null || rec.packageSize !== null)) {
      errors.push(`${where}: для оплаты по итогам месяца нужен день оплаты и нет размера пакета`);
    }
    if (rec.payType === 'package' && (rec.packageSize === null || rec.payDay !== null)) {
      errors.push(`${where}: для пакета нужно число занятий и нет дня оплаты`);
    }
  }
  if (collection === 'attendance' && rec.status === 'present' && rec.charged !== true) {
    errors.push(`${where}: «Был» всегда списывает занятие`);
  }
  if (collection === 'attendance' && rec.status === 'cancelled' && rec.charged !== false) {
    errors.push(`${where}: отменённое занятие не списывается`);
  }
  if (collection === 'payments') {
    if (rec.clubMonth !== null && rec.clubId === null) errors.push(`${where}: месяц кружка без кружка`);
    if (rec.auto && rec.clubId === null) errors.push(`${where}: автоплатёж без кружка`);
    if (rec.eventId !== null && rec.clubId !== null) errors.push(`${where}: платёж и кружка, и события`);
  }
  if (rec.updatedAt < rec.createdAt) errors.push(`${where}: изменено раньше, чем создано`);
  return errors;
}

export function validateSettings(settings) {
  return checkFields(SETTINGS_FIELDS, settings, 'settings');
}

/**
 * Полная проверка состояния: версия, все записи, уникальность и связи.
 * @returns {string[]} список ошибок; пустой — всё в порядке
 */
export function validateState(state) {
  if (!isPlainObject(state)) return ['данные должны быть объектом'];
  const errors = [];
  const allowed = new Set(['schemaVersion', 'settings', ...COLLECTIONS]);
  for (const key of Object.keys(state)) if (!allowed.has(key)) errors.push(`лишний раздел «${key}»`);
  if (state.schemaVersion !== SCHEMA_VERSION) errors.push(`версия схемы ${state.schemaVersion}, ожидается ${SCHEMA_VERSION}`);
  errors.push(...validateSettings(state.settings));
  for (const col of COLLECTIONS) {
    if (!Array.isArray(state[col])) {
      errors.push(`раздел «${col}» должен быть списком`);
      continue;
    }
    for (const rec of state[col]) errors.push(...validateRecord(col, rec));
  }
  if (errors.length) return errors;

  // Идентификаторы уникальны во всех коллекциях.
  const ids = new Set();
  for (const col of COLLECTIONS) {
    for (const rec of state[col]) {
      if (ids.has(rec.id)) errors.push(`повторяется идентификатор ${rec.id}`);
      ids.add(rec.id);
    }
  }
  const has = (col, id) => state[col].some((r) => r.id === id);
  const ref = (col, id, where) => {
    if (id !== null && !has(col, id)) errors.push(`${where}: ссылка на несуществующую запись ${col}`);
  };
  for (const c of state.children) ref('institutions', c.institutionId, `children[${c.id.slice(0, 8)}]`);
  for (const c of state.clubs) {
    ref('children', c.childId, `clubs[${c.id.slice(0, 8)}]`);
    ref('institutions', c.institutionId, `clubs[${c.id.slice(0, 8)}]`);
  }
  for (const p of state.payments) {
    const where = `payments[${p.id.slice(0, 8)}]`;
    ref('children', p.childId, where);
    ref('institutions', p.institutionId, where);
    ref('clubs', p.clubId, where);
  }
  for (const a of state.attendance) ref('clubs', a.clubId, `attendance[${a.id.slice(0, 8)}]`);
  for (const e of state.events) ref('children', e.childId, `events[${e.id.slice(0, 8)}]`);
  // Удалённое событие оставляет след только в удалённых платежах (они стираются через 30 дней).
  for (const p of state.payments) if (p.deletedAt === null) ref('events', p.eventId, `payments[${p.id.slice(0, 8)}]`);
  // Платёж события — тому же ребёнку; у события не больше одного неудалённого платежа.
  const eventPays = new Set();
  for (const p of state.payments) {
    if (p.eventId === null) continue;
    const ev = state.events.find((e) => e.id === p.eventId);
    if (ev && ev.childId !== p.childId) errors.push(`payments[${p.id.slice(0, 8)}]: ребёнок не совпадает с ребёнком события`);
    if (p.deletedAt !== null) continue;
    if (eventPays.has(p.eventId)) errors.push('два платежа одного события');
    eventPays.add(p.eventId);
  }

  // Связь «ребёнок: кружок» только в Club.childId: платёж кружка — тому же ребёнку.
  for (const p of state.payments) {
    if (p.clubId === null) continue;
    const club = state.clubs.find((c) => c.id === p.clubId);
    if (club && club.childId !== p.childId) errors.push(`payments[${p.id.slice(0, 8)}]: ребёнок не совпадает с ребёнком кружка`);
  }
  // Одно посещение на кружок в день.
  const visits = new Set();
  for (const a of state.attendance) {
    const key = `${a.clubId}|${a.date}`;
    if (visits.has(key)) errors.push(`две отметки за ${a.date} в одном кружке`);
    visits.add(key);
  }
  // Пара «кружок, месяц» уникальна среди неудалённых платежей.
  const months = new Set();
  for (const p of state.payments) {
    if (p.clubMonth === null || p.deletedAt !== null) continue;
    const key = `${p.clubId}|${p.clubMonth}`;
    if (months.has(key)) errors.push(`два платежа кружка за ${p.clubMonth}`);
    months.add(key);
  }
  return errors;
}

// ---- миграции ----

/**
 * Миграции: MIGRATIONS[n] переводит данные версии n в версию n + 1.
 */
export const MIGRATIONS = {
  // 1 → 2: пустой комментарий «Как оплатить»; по прежнему правилу «Не был» занятие
  // не списывал — старые отметки «Не был» становятся «не списано».
  1: (d) => ({
    ...d,
    institutions: Array.isArray(d.institutions) ? d.institutions.map((x) => ({ ...x, note: '' })) : d.institutions,
    payments: Array.isArray(d.payments) ? d.payments.map((x) => ({ ...x, note: '' })) : d.payments,
    attendance: Array.isArray(d.attendance) ? d.attendance.map((x) => ({ ...x, charged: x?.status === 'present' })) : d.attendance,
  }),
  // 2 → 3: цвета детям по порядку добавления; порядок записей в данных не меняется.
  2: (d) => {
    if (!Array.isArray(d.children)) return d;
    const order = d.children.map((_, i) => i)
      .sort((a, b) => String(d.children[a]?.createdAt).localeCompare(String(d.children[b]?.createdAt)) || a - b);
    const colorOf = new Map(order.map((i, k) => [i, V3_COLORS[k % V3_COLORS.length]]));
    return { ...d, children: d.children.map((x, i) => ({ ...x, color: colorOf.get(i) })) };
  },
  // 3 → 4: цвета радуги вместо шести прежних; у оплаты — своя дата окончания абонемента (пусто).
  3: (d) => ({
    ...d,
    children: Array.isArray(d.children) ? d.children.map((x) => ({ ...x, color: V3_TO_V4[x?.color] ?? x?.color })) : d.children,
    payments: Array.isArray(d.payments) ? d.payments.map((x) => ({ ...x, validUntil: null })) : d.payments,
  }),
  // 4 → 5: тип оплаты кружков не менялся.
  4: (d) => ({ ...d, clubs: Array.isArray(d.clubs) ? d.clubs.map((x) => ({ ...x, payTypeSince: null })) : d.clubs }),
  // 5 → 6: вручную удалённых платежей кружка ещё не было.
  5: (d) => ({ ...d, clubs: Array.isArray(d.clubs) ? d.clubs.map((x) => ({ ...x, skippedMonths: [] })) : d.clubs }),
  // 6 → 7: новые поля кружка пустые, переносов нет.
  6: (d) => ({ ...d, clubs: Array.isArray(d.clubs) ? d.clubs.map((x) => ({ ...x, teacher: '', place: '', room: '', moves: [] })) : d.clubs }),
  // 7 → 8: график кружка не менялся.
  7: (d) => ({ ...d, clubs: Array.isArray(d.clubs) ? d.clubs.map((x) => ({ ...x, pastSchedules: [] })) : d.clubs }),
  // 8 → 9: каникул и болезней ещё нет.
  8: (d) => ({ ...d, children: Array.isArray(d.children) ? d.children.map((x) => ({ ...x, breaks: [] })) : d.children }),
  // 9 → 10: комментария у кружков ещё нет (решение 118).
  9: (d) => ({ ...d, clubs: Array.isArray(d.clubs) ? d.clubs.map((x) => ({ ...x, comment: '' })) : d.clubs }),
  // 10 → 11: оформление «как в системе» (решение 121).
  10: (d) => ({ ...d, settings: d.settings && typeof d.settings === 'object' ? { ...d.settings, theme: 'system' } : d.settings }),
  // 11 → 12: разовые события (решение 124) — пустой список, у платежей нет события.
  11: (d) => ({
    ...d,
    payments: Array.isArray(d.payments) ? d.payments.map((x) => ({ ...x, eventId: null })) : d.payments,
    events: [],
  }),
};

/**
 * Приводит данные к текущей версии схемы. Исходный объект не меняется.
 * @throws {Error} если версия неизвестна или новее приложения
 */
export function migrate(data, { migrations = MIGRATIONS, target = SCHEMA_VERSION } = {}) {
  if (!isPlainObject(data)) throw new Error('Данные не похожи на данные Кружки');
  let version = data.schemaVersion;
  if (!Number.isInteger(version) || version < 1) throw new Error('Нет номера версии схемы');
  if (version > target) throw new Error('Данные созданы более новой версией приложения');
  let result = structuredClone(data);
  while (version < target) {
    const step = migrations[version];
    if (!step) throw new Error(`Нет миграции с версии ${version}`);
    result = step(result);
    version += 1;
    result.schemaVersion = version;
  }
  return result;
}
