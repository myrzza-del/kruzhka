// Выбор адаптера платформы. В F1 есть только браузерный; Capacitor подключается в F2.

import { createWebPlatform } from './web.js';

let platform = null;

export function getPlatform() {
  platform ??= createWebPlatform();
  return platform;
}
