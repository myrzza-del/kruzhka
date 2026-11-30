// Адаптер платформы для Android (Capacitor). Тот же набор методов, что у браузерного
// адаптера (web.js). Плагины берутся через мост window.Capacitor — без сборки и без
// npm-пакетов в коде страницы.
//
// Напоминания (раздел 10): только локальные уведомления; без точных будильников
// (isExactNotification: false — иначе плагин на Android 12+ открывает экран
// «Будильники и напоминания»); allowWhileIdle: true; нажатие открывает платёж.

import { safeHttpUrl } from '../core/url.js';

export const CHANNEL_ID = 'payments';
export const CHANNEL_NAME = 'Напоминания об оплате';
/** Значок уведомлений (монохромный), добавляется на шаге 6 F2. */
export const SMALL_ICON = 'ic_stat_kruzhka';

/** «ГГГГ-ММ-ДДTЧЧ:ММ» по местному времени → момент времени. */
export function localDateTimeToDate(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(at);
  if (!m) throw new RangeError(`Неверное время напоминания: ${at}`);
  const [, y, mo, d, h, mi] = m.map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0);
}

/** Задача приложения → уведомление плагина. */
export function toNativeNotification(task) {
  return {
    id: task.id,
    title: task.title,
    body: task.text,
    channelId: CHANNEL_ID,
    smallIcon: SMALL_ICON,
    schedule: { at: localDateTimeToDate(task.at).toISOString(), allowWhileIdle: true },
    isExactNotification: false,
    // Своё «at» и платёж храним в extra: так сравнение с планом не зависит от того,
    // в каком виде плагин вернёт время.
    extra: { paymentId: task.paymentId, at: task.at },
  };
}

/** Запланированное уведомление плагина → задача приложения (или null, если не наше). */
export function fromNativeNotification(n) {
  const extra = n?.extra;
  if (!extra || typeof extra.paymentId !== 'string' || typeof extra.at !== 'string') return null;
  return { id: n.id, at: extra.at, title: n.title, text: n.body, paymentId: extra.paymentId };
}

/** Разрешение плагина → 'granted' | 'denied' | 'prompt'. */
export function mapPermission(display) {
  if (display === 'granted' || display === 'denied') return display;
  return 'prompt'; // 'prompt' и 'prompt-with-rationale'
}

export function createCapacitorPlatform(cap = globalThis.Capacitor) {
  const plugin = (name) => cap.registerPlugin(name);
  const Preferences = plugin('Preferences');
  const LocalNotifications = plugin('LocalNotifications');
  const App = plugin('App');
  const Share = plugin('Share');
  const Filesystem = plugin('Filesystem');
  const AppLauncher = plugin('AppLauncher');

  let channelReady = null;
  const ensureChannel = () => {
    channelReady ??= LocalNotifications.createChannel({
      id: CHANNEL_ID, name: CHANNEL_NAME, description: 'Напоминания о сроках платежей', importance: 4, visibility: 1,
    }).catch((e) => {
      channelReady = null;
      throw e;
    });
    return channelReady;
  };

  return {
    name: 'android',

    storage: {
      async get(key) {
        return (await Preferences.get({ key })).value ?? null;
      },
      async set(key, value) {
        await Preferences.set({ key, value: String(value) });
      },
      async remove(key) {
        await Preferences.remove({ key });
      },
    },

    notifications: {
      async checkPermission() {
        return mapPermission((await LocalNotifications.checkPermissions()).display);
      },
      async requestPermission() {
        return mapPermission((await LocalNotifications.requestPermissions()).display);
      },
      async schedule(tasks) {
        if (tasks.length === 0) return;
        await ensureChannel();
        await LocalNotifications.schedule({ notifications: tasks.map(toNativeNotification) });
      },
      async cancel(ids) {
        if (ids.length === 0) return;
        await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
      },
      async getPending() {
        const { notifications = [] } = await LocalNotifications.getPending();
        return notifications.map(fromNativeNotification).filter(Boolean);
      },
      /** Нажатие на уведомление: fn(paymentId). Плагин сохраняет событие до подписки. */
      onTap(fn) {
        LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
          const id = event?.notification?.extra?.paymentId;
          if (typeof id === 'string') fn(id);
        });
      },
    },

    /** Кабинет оплаты — во внешнем браузере (раздел 1). Только http/https. */
    openUrl(url) {
      const safe = safeHttpUrl(url);
      if (!safe) throw new Error('Ссылка разрешена только http или https');
      return AppLauncher.openUrl({ url: safe });
    },

    /** Резервная копия: файл во временной папке и системное окно «Поделиться». */
    async shareFile({ name, text }) {
      if (!/^[\w.-]+$/.test(name)) throw new Error('Недопустимое имя файла');
      const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
      await Share.share({ title: name, files: [uri], dialogTitle: 'Сохранить резервную копию' });
    },

    exitApp() {
      return App.exitApp();
    },

    /** Системная кнопка «Назад». С подпиской система сама ничего не делает. */
    onBack(fn) {
      App.addListener('backButton', () => fn());
    },

    onResume(fn) {
      App.addListener('resume', () => fn());
    },
  };
}
