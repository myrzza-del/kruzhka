// Единственный экземпляр хранилища приложения.

import { createStore } from './store.js';

let store = null;

export function initStore(platform) {
  store = createStore({ storage: platform.storage });
  return store;
}

export function getStore() {
  if (!store) throw new Error('Хранилище не создано');
  return store;
}
