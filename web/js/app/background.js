// Фоновая работа приложения: автоплатежи кружков и согласование напоминаний.
// Запускается при старте, после каждого изменения данных и при возврате в приложение.

import { today } from '../core/dates.js';
import { reportError } from '../core/errors.js';
import { ensureAllClubPayments } from '../domain/actions.js';
import { planTasks, syncTasks } from '../domain/reminders.js';

/**
 * @param {{ store: object, platform: object, clock?: () => Date }} deps
 */
export function createBackground({ store, platform, clock = () => new Date() }) {
  let queue = Promise.resolve();

  /** Задачи выполняются строго по очереди, чтобы согласования не пересекались. */
  function enqueue(job) {
    queue = queue.then(job).catch((e) => reportError(e, 'Не удалось обновить напоминания.'));
    return queue;
  }

  const syncReminders = () => enqueue(async () => {
    const plan = planTasks({ payments: store.all('payments'), settings: store.settings() }, clock());
    await syncTasks(platform.notifications, plan);
  });

  const ensurePayments = () => enqueue(async () => {
    await store.transact((tx) => ensureAllClubPayments(tx, today(clock())));
  });

  return {
    /** При запуске и возврате в приложение: автоплатежи, затем перепланирование. */
    refresh() {
      ensurePayments();
      return syncReminders();
    },
    syncReminders,
    /** Подписка на изменения данных. */
    start() {
      store.subscribe(() => { syncReminders(); });
      platform.onResume(() => { this.refresh(); });
      return this.refresh();
    },
    /** Дождаться завершения всех задач (для тестов). */
    idle() {
      return queue;
    },
  };
}
