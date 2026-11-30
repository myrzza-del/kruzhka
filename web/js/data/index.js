// Единственный экземпляр хранилища приложения.

import { createStore } from './store.js';

let store = null;
let background = null;

export function initStore(platform) {
  store = createStore({ storage: platform.storage });
  return store;
}

export function setBackground(bg) {
  background = bg;
}

export function getBackground() {
  if (!background) throw new Error('Фоновые задачи не запущены');
  return background;
}

export function getStore() {
  if (!store) throw new Error('Хранилище не создано');
  return store;
}
