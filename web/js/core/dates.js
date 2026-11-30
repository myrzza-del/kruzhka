// Даты — календарные строки ГГГГ-ММ-ДД в локальном времени устройства, не UTC (раздел 2).
// Арифметика над такими строками ведётся «по календарю» через Date.UTC, поэтому
// часовой пояс и переходы на летнее время на неё не влияют.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86_400_000;

const pad = (n, len = 2) => String(n).padStart(len, '0');

export function isDateString(s) {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

export function isMonthString(s) {
  if (typeof s !== 'string') return false;
  const m = MONTH_RE.exec(s);
  return !!m && Number(m[1]) >= 1900 && Number(m[1]) <= 2200 && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

export function isTimeString(s) {
  return typeof s === 'string' && TIME_RE.test(s);
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parts(s) {
  if (!isDateString(s)) throw new RangeError(`Неверная дата: ${s}`);
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

function fromUtc(ms) {
  const dt = new Date(ms);
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

const utc = (s) => {
  const { y, m, d } = parts(s);
  return Date.UTC(y, m - 1, d);
};

/** Календарная дата момента времени по часам устройства. */
export function toDateString(date) {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** «ГГГГ-ММ-ДДTЧЧ:ММ» по часам устройства (формат задач напоминаний, раздел 10). */
export function toLocalDateTime(date) {
  return `${toDateString(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function today(now = new Date()) {
  return toDateString(now);
}

export function addDays(s, n) {
  return fromUtc(utc(s) + n * DAY_MS);
}

/** Сколько календарных дней от a до b (b − a). */
export function diffDays(a, b) {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

/** День недели: 1 — понедельник … 7 — воскресенье. */
export function weekday(s) {
  return ((new Date(utc(s)).getUTCDay() + 6) % 7) + 1;
}

export function monthOf(s) {
  return s.slice(0, 7);
}

export function startOfMonth(s) {
  return `${monthOf(s)}-01`;
}

export function endOfMonth(s) {
  const { y, m } = parts(s);
  return `${pad(y, 4)}-${pad(m)}-${pad(daysInMonth(y, m))}`;
}

/** «2026-11» + 2 → «2027-01». */
export function addMonths(month, n) {
  if (!isMonthString(month)) throw new RangeError(`Неверный месяц: ${month}`);
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1)}`;
}

/** День месяца с ограничением по длине месяца: («2027-02», 30) → «2027-02-28». */
export function dateInMonth(month, day) {
  if (!isMonthString(month)) throw new RangeError(`Неверный месяц: ${month}`);
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}

/** Понедельник недели, в которую попадает дата. */
export function startOfWeek(s) {
  return addDays(s, 1 - weekday(s));
}
