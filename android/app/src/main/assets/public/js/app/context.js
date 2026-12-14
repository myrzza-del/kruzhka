// Контекст приложения для экранов: данные, платформа, часы, переходы.

import { today as todayOf } from '../core/dates.js';
import { reportError } from '../core/errors.js';
import { showToast } from '../ui/toast.js';

/**
 * @param {{ store: object, platform: object, background: object, clock?: () => Date }} deps
 */
export function createContext({ store, platform, background, clock = () => new Date() }) {
  const ctx = {
    store,
    platform,
    background,
    now: () => clock(),
    today: () => todayOf(clock()),
    /** Разрешение на уведомления по последней проверке. */
    permission: () => background.permission(),
    /** Сегодняшние напоминания, наступившие при закрытом приложении (В3). */
    missed: [],
    /** Назначается оболочкой: переход на вкладку. */
    openTab: () => {},

    /**
     * Выполняет изменение данных; при ошибке правила показывает её текст,
     * при прочих — общий текст. Возвращает true при успехе.
     */
    async act(fn, successText) {
      try {
        await store.transact(fn);
        if (successText) showToast(successText);
        return true;
      } catch (e) {
        if (e?.name === 'DomainError') showToast(e.message);
        else reportError(e, 'Не удалось сохранить. Попробуйте ещё раз.');
        return false;
      }
    },

    /** Включение напоминаний: разрешение спрашивается только по кнопке (раздел 10). */
    async enableReminders() {
      try {
        const result = await platform.notifications.requestPermission();
        if (result !== 'granted') {
          showToast('Без разрешения уведомления не придут. Его можно дать в настройках телефона.');
          return false;
        }
        if (store.settings().remindersEnabled) {
          // Напоминания уже были включены, не хватало разрешения (например, после
          // восстановления копии на новом телефоне): данные не меняются — перепланировать.
          await background.syncReminders();
          showToast('Напоминания включены');
          return true;
        }
        return ctx.act((tx) => tx.updateSettings({ remindersEnabled: true }), 'Напоминания включены');
      } catch (e) {
        reportError(e, 'Не удалось включить напоминания.');
        return false;
      }
    },
  };
  return ctx;
}
