// Стенд «как на телефоне» для проверок в Chromium (F2, после находки К1).
// В страницу до её скриптов внедряется то же, что внедряет Capacitor на Android
// (Bridge.getJSInjector): глобальный объект, НАСТОЯЩИЙ native-bridge.js из
// @capacitor/android и объявления плагинов, сгенерированные как в JSExport.getPluginJS —
// по списку методов из исходников плагинов (@PluginMethod). Вместо Android отвечает
// подставной window.androidBridge: те же сообщения {callbackId, pluginId, methodName,
// options} и ответы через Capacitor.fromNative. Если адаптер вызовет то, чего в
// настоящем Capacitor нет (как registerPlugin), страница упадёт — тест это увидит.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const NM = join(ROOT, 'node_modules/@capacitor');
export const PLUGIN_PACKAGES = ['app', 'app-launcher', 'filesystem', 'local-notifications', 'preferences', 'share'];
/** Методы базового класса com.getcapacitor.Plugin с @PluginMethod. */
const BASE_METHODS = ['checkPermissions', 'requestPermissions', 'removeAllListeners'];

async function sources(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await sources(p));
    else if (/\.(java|kt)$/.test(e.name)) out.push(await readFile(p, 'utf8'));
  }
  return out;
}

/** {Имя плагина: [методы]} по исходникам Android-части плагинов. */
export async function pluginMethods() {
  const result = {};
  for (const pkg of PLUGIN_PACKAGES) {
    const text = (await sources(join(NM, pkg, 'android/src'))).join('\n');
    const name = /@CapacitorPlugin\(\s*name\s*=\s*"(\w+)"/.exec(text)?.[1];
    if (!name) throw new Error(`Не найдено имя плагина в @capacitor/${pkg}`);
    const methods = [...text.matchAll(/@PluginMethod(?:\([^)]*\))?\s+(?:(?:public|override|open)\s+)*(?:void|fun)\s+(\w+)\s*\(/g)].map((m) => m[1]);
    // PluginHandle берёт pluginClass.getMethods() — с методами базового класса Plugin.
    const all = [...methods, ...BASE_METHODS];
    result[name] = [...new Set(all)].filter((m) => m !== 'addListener' && m !== 'removeListener').sort();
  }
  // Встроенные плагины Capacitor (Bridge.registerAllPlugins: CapacitorCookies, WebView,
  // CapacitorHttp, SystemBars) и свой плагин оболочки (решение 108: виджет).
  const core = join(NM, 'android/capacitor/src/main/java/com/getcapacitor/plugin');
  for (const text of [...await sources(core), ...await sources(join(ROOT, 'android/app/src/main/java'))]) {
    // Без name в аннотации Capacitor берёт имя класса (PluginHandle).
    if (!/@CapacitorPlugin\b/.test(text)) continue;
    const name = /@CapacitorPlugin\(\s*name\s*=\s*"(\w+)"/.exec(text)?.[1] ?? /public class (\w+) extends Plugin\b/.exec(text)?.[1];
    if (!name) continue;
    const methods = [...text.matchAll(/@PluginMethod(?:\([^)]*\))?\s+(?:(?:public)\s+)*void\s+(\w+)\s*\(/g)].map((m) => m[1]);
    result[name] = [...new Set([...methods, ...BASE_METHODS])].sort();
  }
  return result;
}

/** Скрипт, который Capacitor внедряет в страницу (без cordova). */
export async function capacitorInjection() {
  const bridge = await readFile(join(NM, 'android/capacitor/src/main/assets/native-bridge.js'), 'utf8');
  const methods = await pluginMethods();
  const plugins = Object.entries(methods).map(([id, list]) => `(function(w) {
var a = (w.Capacitor = w.Capacitor || {});
var p = (a.Plugins = a.Plugins || {});
var t = (p['${id}'] = {});
t.addListener = function(eventName, callback) {
  return w.Capacitor.addListener('${id}', eventName, callback);
}
${list.map((m) => `t['${m}'] = function(_options) {\nreturn w.Capacitor.nativePromise('${id}', '${m}', _options)\n}`).join('\n')}
})(window);`).join('\n');
  return `window.Capacitor = { DEBUG: true, isLoggingEnabled: false, Plugins: {} };\n${bridge}\n${plugins}\n`;
}

/**
 * Подставной Android: отвечает на сообщения моста. Выполняется в странице.
 * window.__native: calls, pending, emit(event, data), listenerCount(event), setPermission(p).
 */
export function installFakeAndroid({ permission = 'prompt', openCompleted = true, shareError = null, widget: widgetState = {} }) {
  const widget = { registered: true, pinSupported: true, placed: 0, ...widgetState };
  const calls = [];
  const listeners = {};
  const pending = new Map();
  const delivered = new Set();
  let perm = permission;
  const reply = (msg, data, error) => setTimeout(() => window.Capacitor.fromNative({
    callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName,
    success: !error, data: error ? undefined : (data ?? {}), error: error ? { message: error } : undefined,
  }), 0);
  const impl = {
    Preferences: {
      get: ({ key }) => ({ value: localStorage.getItem(`native:${key}`) }),
      set: ({ key, value }) => { localStorage.setItem(`native:${key}`, value); },
      remove: ({ key }) => { localStorage.removeItem(`native:${key}`); },
    },
    LocalNotifications: {
      checkPermissions: () => ({ display: perm }),
      requestPermissions: () => { perm = 'granted'; return { display: perm }; },
      createChannel: () => ({}),
      schedule: ({ notifications }) => {
        for (const n of notifications) pending.set(n.id, n);
        return { notifications: notifications.map((n) => ({ id: n.id })) };
      },
      cancel: ({ notifications }) => { for (const n of notifications) pending.delete(n.id); },
      getPending: () => ({ notifications: [...pending.values()] }),
      getDeliveredNotifications: () => ({ notifications: [...delivered].map((id) => ({ id })) }),
      removeDeliveredNotificationsById: ({ ids }) => { for (const id of ids) delivered.delete(id); },
    },
    App: { exitApp: () => ({}) },
    Share: { share: () => { if (shareError) throw new Error(shareError); return {}; } },
    Filesystem: {
      writeFile: ({ path }) => ({ uri: `file:///data/user/0/ru.kruzhka.app/cache/${path}` }),
      readdir: () => ({ files: [] }),
      deleteFile: () => ({}),
    },
    AppLauncher: { openUrl: () => ({ completed: openCompleted }) },
    SystemBars: { setStyle: () => ({}) },
    KruzhkaWidget: {
      update: () => ({}),
      status: () => (widget.legacy ? { ...widget } : {
        ...widget,
        kinds: Object.fromEntries(['today', 'next', 'week'].map((k) => [k, { registered: widget.registered, placed: widget.byKind?.[k] ?? (k === 'today' ? widget.placed : 0) }])),
      }),
      pin: ({ kind = 'today' } = {}) => {
        if (!widget.pinSupported) return { requested: false };
        widget.byKind = { ...widget.byKind, [kind]: (widget.byKind?.[kind] ?? (kind === 'today' ? widget.placed : 0)) + 1 };
        return { requested: true };
      },
    },
  };
  window.androidBridge = {
    postMessage(json) {
      const msg = JSON.parse(json);
      if (msg.type === 'js.error' || msg.pluginId === 'Console') return;
      calls.push({ plugin: msg.pluginId, method: msg.methodName, arg: msg.options ?? null });
      if (msg.methodName === 'addListener') {
        (listeners[msg.options.eventName] ??= []).push(msg.callbackId);
        return; // события придут позже через emit
      }
      if (msg.methodName === 'removeListener') return;
      const fn = impl[msg.pluginId]?.[msg.methodName];
      if (!fn) { reply(msg, null, `${msg.pluginId}.${msg.methodName} не реализован в подставном Android`); return; }
      try {
        reply(msg, fn(msg.options ?? {}));
      } catch (e) {
        reply(msg, null, e.message);
      }
    },
  };
  window.__native = {
    calls, pending, delivered,
    setPermission: (p) => { perm = p; },
    listenerCount: (event) => (listeners[event] ?? []).length,
    emit: (event, data) => {
      for (const callbackId of listeners[event] ?? []) {
        window.Capacitor.fromNative({ callbackId, pluginId: '', methodName: 'addListener', success: true, data: data ?? {}, save: true });
      }
    },
  };
}
