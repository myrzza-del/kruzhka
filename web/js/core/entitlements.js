// Тарифы (раздел 3). В версии 1.0 платных функций нет: has() всегда false.
// Платные функции подключаются только через этот объект.

export const Entitlements = Object.freeze({
  has(_feature) {
    return false;
  },
});
