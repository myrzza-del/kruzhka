// Выбор адаптера платформы: на Android (Capacitor) — нативный, в браузере — веб.

import { createCapacitorPlatform } from './capacitor.js';
import { createWebPlatform } from './web.js';

let platform = null;

export function isNative(win = globalThis) {
  return typeof win.Capacitor?.isNativePlatform === 'function' && win.Capacitor.isNativePlatform() === true;
}

export function getPlatform() {
  platform ??= isNative() ? createCapacitorPlatform(globalThis.Capacitor) : createWebPlatform();
  return platform;
}
