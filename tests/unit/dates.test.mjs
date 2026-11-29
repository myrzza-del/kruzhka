import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addMonths, dateInMonth, diffDays, endOfMonth, isDateString, isMonthString, isTimeString,
  startOfWeek, toDateString, toLocalDateTime, today, weekday,
} from '../../web/js/core/dates.js';

function inZone(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

test('проверка строк даты, месяца и времени', () => {
  assert.ok(isDateString('2026-11-03'));
  assert.ok(isDateString('2028-02-29'));
  for (const bad of ['2026-02-29', '2026-13-01', '2026-11-31', '2026-1-3', '03.11.2026', '', null, '2026-11-03T00:00']) {
    assert.equal(isDateString(bad), false, String(bad));
  }
  assert.ok(isMonthString('2026-11'));
  assert.equal(isMonthString('2026-00'), false);
  assert.ok(isTimeString('19:00'));
  assert.ok(isTimeString('00:00'));
  for (const bad of ['24:00', '9:00', '19:60', '19-00']) assert.equal(isTimeString(bad), false, bad);
});

test('«сегодня» — по часам устройства, а не по UTC', () => {
  const instant = new Date('2026-11-29T21:30:00Z');
  assert.equal(inZone('UTC', () => today(instant)), '2026-11-29');
  assert.equal(inZone('Europe/Moscow', () => today(instant)), '2026-11-30');
  assert.equal(inZone('Asia/Kamchatka', () => today(instant)), '2026-11-30');
  assert.equal(inZone('America/Los_Angeles', () => today(instant)), '2026-11-29');
  assert.equal(inZone('Europe/Moscow', () => toLocalDateTime(instant)), '2026-11-30T00:30');
});

test('около полуночи: 23:59 и 00:00 по местному времени — разные дни', () => {
  for (const tz of ['Europe/Moscow', 'Asia/Vladivostok', 'Europe/Kaliningrad', 'UTC']) {
    inZone(tz, () => {
      assert.equal(toDateString(new Date(2026, 10, 30, 23, 59, 59)), '2026-11-30', tz);
      assert.equal(toDateString(new Date(2026, 11, 1, 0, 0, 0)), '2026-12-01', tz);
    });
  }
});

test('календарная арифметика не зависит от пояса и перехода на летнее время', () => {
  for (const tz of ['UTC', 'Europe/Moscow', 'Europe/Berlin', 'America/New_York', 'Pacific/Kiritimati']) {
    inZone(tz, () => {
      assert.equal(addDays('2026-03-28', 1), '2026-03-29', tz); // в Европе ночь перевода часов
      assert.equal(addDays('2026-03-28', 2), '2026-03-30', tz);
      assert.equal(addDays('2026-10-24', 7), '2026-10-31', tz);
      assert.equal(diffDays('2026-03-01', '2026-04-01'), 31, tz);
      assert.equal(weekday('2026-11-03'), 2, tz); // вторник
    });
  }
});

test('сложение дней и разница', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(diffDays('2026-11-29', '2026-12-04'), 5);
  assert.equal(diffDays('2026-11-29', '2026-11-27'), -2);
  assert.throws(() => addDays('2026-02-30', 1));
});

test('дни недели и начало недели (понедельник)', () => {
  assert.equal(weekday('2026-11-02'), 1); // понедельник
  assert.equal(weekday('2026-11-05'), 4); // четверг
  assert.equal(weekday('2026-11-08'), 7); // воскресенье
  assert.equal(startOfWeek('2026-11-08'), '2026-11-02');
  assert.equal(startOfWeek('2026-11-02'), '2026-11-02');
  assert.equal(startOfWeek('2027-01-01'), '2026-12-28');
});

test('месяцы', () => {
  assert.equal(endOfMonth('2026-11-03'), '2026-11-30');
  assert.equal(endOfMonth('2027-02-10'), '2027-02-28');
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(dateInMonth('2026-11', 5), '2026-11-05');
  assert.equal(dateInMonth('2027-02', 28), '2027-02-28');
});
