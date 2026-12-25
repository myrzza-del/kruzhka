// Адаптер платформы для браузера. На этапе F2 рядом появится адаптер Capacitor
// с тем же набором методов. Сеть не используется (раздел 2).

import { safeHttpUrl } from '../core/url.js';

const PREFIX = 'kruzhka:';

function createStorage() {
  return {
    async get(key) {
      return globalThis.localStorage.getItem(PREFIX + key);
    },
    async set(key, value) {
      globalThis.localStorage.setItem(PREFIX + key, String(value));
    },
    async remove(key) {
      globalThis.localStorage.removeItem(PREFIX + key);
    },
  };
}

// В браузере уведомлений Android нет: задачи хранятся в памяти, чтобы логику
// напоминаний можно было проверить тестами. Настоящие уведомления — этап F2.
function createNotifications() {
  const pending = new Map();
  const tapHandlers = [];
  // В браузере системного разрешения нет: задачи «доставляются» в список в памяти,
  // поэтому заглушка считает разрешение выданным (решение 64).
  let permission = 'granted';
  return {
    /** Нажатие на уведомление. В браузере уведомлений нет; tap() — для проверок. */
    onTap(fn) {
      tapHandlers.push(fn);
    },
    tap(paymentId) {
      for (const fn of tapHandlers) fn(paymentId);
    },
    async checkPermission() {
      return permission;
    },
    async requestPermission() {
      permission = 'granted';
      return permission;
    },
    async schedule(tasks) {
      for (const task of tasks) pending.set(task.id, { ...task });
    },
    async cancel(ids) {
      for (const id of ids) pending.delete(id);
    },
    async getPending() {
      return [...pending.values()];
    },
    /** В браузере шторки уведомлений нет. */
    async getDeliveredIds() {
      return [];
    },
    async removeDelivered() {},
  };
}

export function createWebPlatform(win = globalThis) {
  const backHandlers = [];
  const resumeHandlers = [];

  win.document.addEventListener('keydown', (event) => {
    // Escape вне окон работает как кнопка «Назад» Android.
    if (event.key === 'Escape' && !event.defaultPrevented && !win.document.querySelector('dialog[open]')) {
      event.preventDefault();
      for (const fn of backHandlers) fn();
    }
  });
  win.document.addEventListener('visibilitychange', () => {
    if (win.document.visibilityState === 'visible') for (const fn of resumeHandlers) fn();
  });

  return {
    name: 'web',
    storage: createStorage(),
    notifications: createNotifications(),

    /** Строки состояния у браузера нет (решение 121). */
    async setSystemBars() {},

    /** Открывает кабинет оплаты во внешнем браузере. Только http/https. */
    async openUrl(url) {
      const safe = safeHttpUrl(url);
      if (!safe) throw new Error('Ссылка разрешена только http или https');
      win.open(safe, '_blank', 'noopener,noreferrer');
      return true;
    },

    /** Отдаёт файл пользователю. В браузере — скачивание. */
    async shareFile({ name, text, mime = 'application/json' }) {
      const blob = new Blob([text], { type: mime });
      const href = URL.createObjectURL(blob);
      const a = win.document.createElement('a');
      a.href = href;
      a.download = name;
      a.hidden = true;
      win.document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 0);
      return { shared: true };
    },
    /** Решение 113: в браузере картинка скачивается файлом (текст со ссылкой не передаётся). */
    async shareImage({ name, base64 }) {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const href = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      const a = win.document.createElement('a');
      a.href = href;
      a.download = name;
      a.hidden = true;
      win.document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 0);
      return { shared: true };
    },
    /** В браузере временных файлов нет. */
    async clearSharedFiles() {},


    /** В браузере закрыть вкладку нельзя: сообщаем событием (для тестов). */
    exitApp() {
      win.dispatchEvent(new CustomEvent('kruzhka:exit'));
    },

    onBack(fn) {
      backHandlers.push(fn);
    },
    onResume(fn) {
      resumeHandlers.push(fn);
    },
  };
}
