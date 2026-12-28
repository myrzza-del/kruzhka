// Фоновая работа приложения: автоплатежи кружков и согласование напоминаний.
// Запускается при старте, после каждого изменения данных и при возврате в приложение.

import { toLocalDateTime, today } from '../core/dates.js';
import { reportError } from '../core/errors.js';
import { ensureAllClubPayments } from '../domain/actions.js';
import { liveTaskIds, planTasks, syncTasks } from '../domain/reminders.js';
import { widgetSnapshot } from '../domain/widget.js';

/** Служебное состояние напоминаний (не данные пользователя, не входит в копию). */
export const REMINDERS_STATE_KEY = 'reminders';

/**
 * @param {{ store: object, platform: object, clock?: () => Date,
 *   onPermissionChange?: (p: string) => void, onMissed?: (tasks: object[]) => void }} deps
 */
export function createBackground({
  store, platform, clock = () => new Date(), onPermissionChange = () => {}, onMissed = () => {},
}) {
  let queue = Promise.resolve();
  // Разрешение на уведомления (вопрос 54): без него задачи не ставятся — доставить
  // их всё равно нельзя, — а экраны показывают «Напоминания не включены».
  let permission = 'prompt';
  // planned — что поставлено в прошлый раз; done — сегодняшние напоминания, время
  // которых уже прошло (М8: после смены времени они не ставятся второй раз).
  let state = null;

  /** Задачи выполняются строго по очереди, чтобы согласования не пересекались. */
  function enqueue(job) {
    const run = queue.then(job);
    queue = run.catch((e) => reportError(e, 'Не удалось обновить напоминания.'));
    return run.catch(() => null);
  }

  async function checkPermission() {
    const next = await platform.notifications.checkPermission();
    if (next !== permission) {
      permission = next;
      onPermissionChange(permission);
    }
    return permission;
  }

  async function loadState() {
    if (state) return;
    try {
      const raw = JSON.parse(await platform.storage.get(REMINDERS_STATE_KEY));
      state = raw && typeof raw === 'object' ? { planned: raw.planned ?? {}, done: raw.done ?? {} } : null;
    } catch {
      state = null;
    }
    state ??= { planned: {}, done: {} };
  }

  /**
   * @returns {Promise<object[]>} сегодняшние напоминания, время которых прошло с прошлой сверки
   */
  async function sync({ force = false } = {}) {
    await loadState();
    const now = clock();
    const nowLocal = toLocalDateTime(now);
    const day = today(now);
    const passed = Object.entries(state.planned).filter(([, t]) => t.at <= nowLocal);
    for (const [id, t] of passed) state.done[id] = t.at.slice(0, 10);
    for (const [id, d] of Object.entries(state.done)) if (d !== day) delete state.done[id];

    const data = { payments: store.all('payments'), settings: store.settings() };
    const granted = (await checkPermission()) === 'granted';
    const plan = granted ? planTasks(data, now).filter((t) => !state.done[t.id]) : [];
    await syncTasks(platform.notifications, plan, { force });
    state.planned = Object.fromEntries(plan.map((t) => [t.id, { at: t.at, paymentId: t.paymentId, text: t.text }]));
    await platform.storage.set(REMINDERS_STATE_KEY, JSON.stringify(state));
    // М6: из шторки — уведомления по оплаченным, удалённым и выключенным напоминаниям.
    await platform.notifications.removeDelivered(granted ? liveTaskIds(data) : []);
    return passed.filter(([, t]) => t.at.slice(0, 10) === day).map(([id, t]) => ({ id: Number(id), ...t }));
  }

  const syncReminders = () => enqueue(() => sync());

  // Виджет (решение 108): передаём занятия, только если они изменились.
  let lastWidget = null;
  const syncWidget = () => enqueue(async () => {
    if (!platform.widget) return;
    const data = { children: store.all('children'), clubs: store.all('clubs'), attendance: store.all('attendance'), events: store.all('events') };
    const json = JSON.stringify(widgetSnapshot(data, today(clock())));
    if (json === lastWidget) return;
    await platform.widget.update(json);
    lastWidget = json;
  });

  const ensurePayments = () => enqueue(async () => {
    await store.transact((tx) => ensureAllClubPayments(tx, today(clock())));
  });

  return {
    /**
     * При запуске, возврате в приложение и после восстановления копии: автоплатежи,
     * затем полная перепостановка напоминаний (В1). Сегодняшние напоминания, время
     * которых наступило, пока приложение было закрыто, и которых нет в шторке,
     * передаются в onMissed (В3).
     */
    refresh() {
      ensurePayments();
      syncWidget();
      return enqueue(async () => {
        const missed = await sync({ force: true });
        if (missed.length === 0) return;
        const inShade = new Set(await platform.notifications.getDeliveredIds());
        const still = missed.filter((t) => !inShade.has(t.id) && store.get('payments', t.paymentId)?.paidDate === null);
        if (still.length) onMissed(still);
      });
    },
    syncReminders,
    syncWidget,
    /** Последнее известное состояние разрешения: 'granted' | 'denied' | 'prompt'. */
    permission: () => permission,
    /** Подписка на изменения данных. */
    start() {
      store.subscribe(() => { syncReminders(); syncWidget(); });
      platform.onResume(() => { this.refresh(); });
      return this.refresh();
    },
    /** Дождаться завершения всех задач (для тестов). */
    idle() {
      return queue;
    },
  };
}
