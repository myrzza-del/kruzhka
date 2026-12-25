// Адаптер платформы для Android (Capacitor). Тот же набор методов, что у браузерного
// адаптера (web.js). Плагины берутся из window.Capacitor.Plugins — их объявляет сам
// Capacitor при запуске (JSExport.getPluginJS); пакет @capacitor/core в страницу
// не подключён, поэтому Capacitor.registerPlugin в приложении НЕТ (находка К1 проверки F2).
//
// Напоминания (раздел 10): только локальные уведомления; разрешение на точные
// будильники не запрашивается. На Android 12+ — неточные (isExactNotification: false,
// иначе плагин открывает экран «Будильники и напоминания»); на Android 8–11 точные
// будильники разрешены без запроса — там они точные (решение владельца по В2).

import { safeHttpUrl } from '../core/url.js';

export const CHANNEL_ID = 'payments';
export const CHANNEL_NAME = 'Напоминания об оплате';
/** Значок уведомлений (монохромный), drawable/ic_stat_kruzhka. */
export const SMALL_ICON = 'ic_stat_kruzhka';
/** Префикс файлов резервной копии во временной папке. */
export const BACKUP_PREFIX = 'kruzhka-backup-';
/** Префикс картинок «Поделиться» (решение 113) во временной папке. */
export const SHARE_PREFIX = 'kruzhka-share-';

/** Основная версия Android из строки WebView или null. */
export function androidMajor(userAgent = globalThis.navigator?.userAgent ?? '') {
  const m = /Android (\d+)/.exec(userAgent);
  return m ? Number(m[1]) : null;
}

/** Точные будильники без запроса доступны только до Android 12. */
export function exactAllowed(userAgent) {
  const v = androidMajor(userAgent);
  return v !== null && v < 12;
}

/** «ГГГГ-ММ-ДДTЧЧ:ММ» по местному времени → момент времени. */
export function localDateTimeToDate(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(at);
  if (!m) throw new RangeError(`Неверное время напоминания: ${at}`);
  const [, y, mo, d, h, mi] = m.map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0);
}

/** Задача приложения → уведомление плагина. */
export function toNativeNotification(task, { exact = false } = {}) {
  return {
    id: task.id,
    title: task.title,
    body: task.text,
    channelId: CHANNEL_ID,
    smallIcon: SMALL_ICON,
    schedule: { at: localDateTimeToDate(task.at).toISOString(), allowWhileIdle: true },
    isExactNotification: exact,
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

const isCancel = (e) => /cancel/i.test(String(e?.message ?? e));

export function createCapacitorPlatform(cap = globalThis.Capacitor, { userAgent } = {}) {
  const plugin = (name) => {
    const p = cap?.Plugins?.[name];
    if (!p) throw new Error(`Плагин ${name} недоступен`);
    return p;
  };
  const Preferences = plugin('Preferences');
  const LocalNotifications = plugin('LocalNotifications');
  const App = plugin('App');
  const Share = plugin('Share');
  const Filesystem = plugin('Filesystem');
  const AppLauncher = plugin('AppLauncher');
  const exact = exactAllowed(userAgent);
  // Свой плагин оболочки (MainActivity): передаёт занятия виджету. В старой оболочке
  // его может не быть — тогда виджета нет и передавать нечего.
  const Widget = cap?.Plugins?.KruzhkaWidget ?? null;
  // Встроенный плагин Capacitor 8: цвет значков строки состояния и навигации (решение 121).
  const SystemBars = cap?.Plugins?.SystemBars ?? null;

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

  /** Удаляет старые файлы резервной копии (или картинок — prefix) из временной папки. */
  async function clearBackupFiles(keep = null, prefix = BACKUP_PREFIX) {
    let files = [];
    try {
      files = (await Filesystem.readdir({ path: '', directory: 'CACHE' })).files ?? [];
    } catch {
      return; // папки ещё нет
    }
    for (const f of files) {
      const name = typeof f === 'string' ? f : f.name;
      if (name?.startsWith(prefix) && name !== keep) {
        await Filesystem.deleteFile({ path: name, directory: 'CACHE' });
      }
    }
  }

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
      exact,
      async checkPermission() {
        return mapPermission((await LocalNotifications.checkPermissions()).display);
      },
      async requestPermission() {
        return mapPermission((await LocalNotifications.requestPermissions()).display);
      },
      async schedule(tasks) {
        if (tasks.length === 0) return;
        await ensureChannel();
        await LocalNotifications.schedule({ notifications: tasks.map((t) => toNativeNotification(t, { exact })) });
      },
      async cancel(ids) {
        if (ids.length === 0) return;
        await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
      },
      async getPending() {
        const { notifications = [] } = await LocalNotifications.getPending();
        return notifications.map(fromNativeNotification).filter(Boolean);
      },
      /** Номера уведомлений, которые сейчас в шторке. */
      async getDeliveredIds() {
        const { notifications = [] } = await LocalNotifications.getDeliveredNotifications();
        return notifications.map((n) => n.id);
      },
      /** Убирает из шторки уведомления, которых нет в keepIds (оплачен, удалён, …). */
      async removeDelivered(keepIds) {
        const keep = new Set(keepIds);
        const ids = (await this.getDeliveredIds()).filter((id) => !keep.has(id));
        if (ids.length) await LocalNotifications.removeDeliveredNotificationsById({ ids });
      },
      /** Нажатие на уведомление: fn(paymentId). Плагин сохраняет событие до подписки. */
      onTap(fn) {
        LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
          const id = event?.notification?.extra?.paymentId;
          if (typeof id === 'string') fn(id);
        });
      },
    },

    /**
     * Кабинет оплаты — во внешнем браузере (раздел 1). Только http/https.
     * @returns {Promise<boolean>} открылась ли ссылка
     */
    async openUrl(url) {
      const safe = safeHttpUrl(url);
      if (!safe) throw new Error('Ссылка разрешена только http или https');
      const result = await AppLauncher.openUrl({ url: safe });
      return result?.completed === true;
    },

    /**
     * Резервная копия: файл во временной папке и системное окно «Поделиться».
     * @returns {Promise<{ shared: boolean }>} shared = false, если окно закрыли без выбора
     */
    async shareFile({ name, text }) {
      if (!/^[\w.-]+$/.test(name)) throw new Error('Недопустимое имя файла');
      await clearBackupFiles();
      const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
      try {
        await Share.share({ title: name, files: [uri], dialogTitle: 'Сохранить резервную копию' });
        return { shared: true };
      } catch (e) {
        if (isCancel(e)) return { shared: false };
        throw e;
      }
    },

    /**
     * Решение 113: картинка PNG и текст со ссылкой — в системное окно «Поделиться».
     * @returns {Promise<{ shared: boolean }>}
     */
    async shareImage({ name, base64, text, title }) {
      if (!/^[\w.-]+\.png$/.test(name)) throw new Error('Недопустимое имя файла');
      await clearBackupFiles(null, SHARE_PREFIX);
      const { uri } = await Filesystem.writeFile({ path: name, data: base64, directory: 'CACHE' });
      try {
        await Share.share({ title, text, files: [uri], dialogTitle: 'Отправить' });
        return { shared: true };
      } catch (e) {
        if (isCancel(e)) return { shared: false };
        throw e;
      }
    },

    /** Удаляет файлы резервной копии и картинок из временной папки («Стереть все данные»). */
    async clearSharedFiles() {
      await clearBackupFiles();
      await clearBackupFiles(null, SHARE_PREFIX);
    },

    /** Виджет «Занятия на сегодня» (решение 108); null, если оболочка его не знает. */
    widget: Widget ? {
      update: (data) => Widget.update({ data }),
      /** Решение 110: { registered, pinSupported, placed } — для «Ещё» → «Виджет». */
      status: () => Widget.status(),
      /** Просит оболочку поставить виджет: { requested }. kind — today, next или week (решение 122). */
      pin: (kind = 'today') => Widget.pin({ kind }),
      /** Решение 112: нажатие на виджет — fn('home'). Событие сохраняется до подписки. */
      onOpen(fn) {
        Widget.addListener('open', (e) => { if (e?.tab === 'home') fn('home'); });
      },
    } : null,

    /** Решение 121: тёмный фон — светлые значки строки состояния, и наоборот. */
    async setSystemBars(dark) {
      if (!SystemBars) return;
      await SystemBars.setStyle({ style: dark ? 'DARK' : 'LIGHT' });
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
