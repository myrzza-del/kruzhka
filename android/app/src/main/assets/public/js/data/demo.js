// Демо-данные (решение 5 в QUESTIONS.md): отдельный файл, загружаются только по кнопке
// на пустом приложении и в логике не используются. Даты считаются от сегодняшнего дня,
// чтобы на Главной было что показать.

import { addDays, monthOf, startOfMonth } from '../core/dates.js';
import { createClub, markPaid, toggleAttendance } from '../domain/actions.js';
import { lessonTime } from '../domain/clubs.js';

/** Пусто ли приложение: нет детей, учреждений, кружков и платежей. */
export function isEmpty(store) {
  return ['children', 'institutions', 'clubs', 'payments'].every((c) => store.snapshot()[c].length === 0);
}

/** Добавляет демо-данные. Вызывать внутри store.transact(). */
export function addDemoData(tx, today) {
  const school = tx.create('institutions', { name: 'Школа № 5', type: 'school', cabinetUrl: 'https://example.ru/' });
  const kg = tx.create('institutions', { name: 'Детский сад «Солнышко»', type: 'kindergarten' });
  const masha = tx.create('children', { name: 'Маша', kind: 'school', group: '3 «Б»', institutionId: school.id });
  const petya = tx.create('children', { name: 'Петя', kind: 'kindergarten', group: 'Средняя', institutionId: kg.id });

  const pay = (child, title, category, amount, dueDate, extra = {}) => tx.create('payments', {
    title, childId: child.id, category, amount, dueDate, ...extra,
  });
  pay(masha, 'Питание', 'school_meals', 2_150_50, addDays(today, -2), { institutionId: school.id });
  pay(masha, 'Экскурсия в музей', 'one_time', 800_00, addDays(today, 4));
  pay(petya, 'Сад', 'kindergarten', 3_200_00, addDays(today, 9), { institutionId: kg.id });
  const paid = pay(masha, 'Рабочие тетради', 'school_fee', 640_00, addDays(today, -10));
  markPaid(tx, paid.id, addDays(today, -10) < startOfMonth(today) ? startOfMonth(today) : addDays(today, -10));

  const start = startOfMonth(today);
  const chess = createClub(tx, {
    childId: masha.id, title: 'Шахматы', payType: 'month', price: 4_000_00, payDay: 5, startDate: start,
    schedule: [{ weekday: 2, time: '17:00' }, { weekday: 4, time: '17:00' }],
  }, today);
  const drawing = createClub(tx, {
    childId: petya.id, title: 'Рисование', payType: 'package', price: 3_200_00, packageSize: 8, startDate: start,
    schedule: [{ weekday: 3, time: '16:00' }],
  }, today);
  const pack = tx.all('payments').find((p) => p.clubId === drawing.id);
  markPaid(tx, pack.id, start);

  // Оплачен абонемент текущего месяца и отмечены два прошедших занятия.
  const current = tx.all('payments').find((p) => p.clubId === chess.id && p.clubMonth === monthOf(today));
  if (current) markPaid(tx, current.id, current.dueDate <= today ? current.dueDate : today);
  let marked = 0;
  for (let d = addDays(today, -1); d >= start && marked < 2; d = addDays(d, -1)) {
    if (lessonTime(chess, d)) {
      toggleAttendance(tx, chess.id, d, 'present', today);
      marked += 1;
    }
  }
}
