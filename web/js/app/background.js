// Фоновая работа приложения: автоплатежи кружков и согласование напоминаний.
// Запускается при старте, после каждого изменения данных и при возврате в приложение.

import { today } from '../core/dates.js';
import { reportError } from '../core/errors.js';
import { ensureAllClubPayments } from '../domain/actions.js';
import { planTasks, syncTasks } from '../domain/reminders.js';

/**
 * @param {{ store: object, platform: object, clock?: () => Date }} deps
 */
export function createBackground({ store, platform, clock = () => new Date(), onPermissionChange = () => {} }) {
  let queue = Promise.resolve();
  // Разрешение на уведомления (вопрос 54): без него задачи не ставятся — доставить
  // их всё равно нельзя, — а экраны показывают «Напоминания не включены».
  let permission = 'prompt';

  /** Задачи выполняются строго по очереди, чтобы согласования не пересекались. */
  function enqueue(job) {
    queue = queue.then(job).catch((e) => reportError(e, 'Не удалось обновить напоминания.'));
    return queue;
  }

  async function checkPermission() {
    const next = await platform.notifications.checkPermission();
    if (next !== permission) {
      permission = next;
      onPermissionChange(permission);
    }
    return permission;
  }

  const syncReminders = () => enqueue(async () => {
    const granted = (await checkPermission()) === 'granted';
    const plan = granted ? planTasks({ payments: store.all('payments'), settings: store.settings() }, clock()) : [];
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
    /** Последнее известное состояние разрешения: 'granted' | 'denied' | 'prompt'. */
    permission: () => permission,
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
