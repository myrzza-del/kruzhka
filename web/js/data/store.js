// Хранилище данных поверх адаптера платформы (раздел 3).
// Все изменения идут через transact(): при ошибке проверки или записи состояние
// откатывается целиком, а сохранённые данные не меняются.

import { newId } from '../core/ids.js';
import { COLLECTIONS, DEFAULTS, emptyState, migrate, nextChildColor, validateRecord, validateSettings, validateState } from './schema.js';

export const DATA_KEY = 'data';
export const CORRUPT_KEY = 'data-corrupt';
export const PURGE_AFTER_DAYS = 30;

const DAY_MS = 86_400_000;

export class StoreError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'StoreError';
    this.details = details;
  }
}

/**
 * @param {{ storage: { get(k): Promise<string|null>, set(k, v): Promise<void> },
 *           clock?: () => Date, idGen?: () => string }} deps
 */
export function createStore({ storage, clock = () => new Date(), idGen = newId }) {
  let state = null;
  let lastStamp = '';
  const listeners = new Set();

  /** Отметка времени, строго растущая даже при нескольких изменениях за миллисекунду. */
  function stamp() {
    let iso = clock().toISOString();
    if (iso <= lastStamp) iso = new Date(Date.parse(lastStamp) + 1).toISOString();
    lastStamp = iso;
    return iso;
  }

  function requireLoaded() {
    if (!state) throw new StoreError('Данные ещё не загружены');
  }

  function purgeDeleted(draft) {
    const limit = clock().getTime() - PURGE_AFTER_DAYS * DAY_MS;
    const before = draft.payments.length;
    draft.payments = draft.payments.filter((p) => p.deletedAt === null || Date.parse(p.deletedAt) > limit);
    return before - draft.payments.length;
  }

  async function persist(next) {
    await storage.set(DATA_KEY, JSON.stringify(next));
  }

  function emit() {
    for (const fn of listeners) fn();
  }

  /**
   * Загружает данные. Повреждённые данные не теряются: исходный текст сохраняется
   * под отдельным ключом, приложение стартует пустым и сообщает об этом.
   * @returns {Promise<{ status: 'empty' | 'loaded' | 'recovered', purged: number, errors?: string[] }>}
   */
  async function load() {
    const raw = await storage.get(DATA_KEY);
    if (raw === null) {
      state = emptyState(stamp());
      return { status: 'empty', purged: 0 };
    }
    let errors;
    try {
      const parsed = JSON.parse(raw);
      const migrated = migrate(parsed);
      errors = validateState(migrated);
      if (errors.length === 0) {
        const purged = purgeDeleted(migrated);
        state = migrated;
        lastStamp = maxStamp(state);
        if (purged > 0 || migrated.schemaVersion !== parsed.schemaVersion) await persist(state);
        return { status: 'loaded', purged };
      }
    } catch (e) {
      errors = [e.message];
    }
    await storage.set(CORRUPT_KEY, raw);
    state = emptyState(stamp());
    return { status: 'recovered', purged: 0, errors };
  }

  /**
   * Атомарное изменение. fn получает объект tx с методами create, update,
   * softDelete, remove, updateSettings. Возвращает результат fn.
   */
  // Изменения выполняются строго по очереди: запись на Android асинхронная (мост
  // Capacitor), и без очереди второе изменение взяло бы состояние до первого — и первое
  // потерялось бы (найдено на стенде с настоящим мостом).
  let chain = Promise.resolve();
  function serial(job) {
    const run = chain.then(job);
    chain = run.catch(() => {});
    return run;
  }

  function transact(fn) {
    return serial(() => transactNow(fn));
  }

  async function transactNow(fn) {
    requireLoaded();
    const draft = structuredClone(state);
    const tx = makeTx(draft);
    const result = fn(tx);
    if (result instanceof Promise) throw new StoreError('Изменение должно быть синхронным');
    const errors = validateState(draft);
    if (errors.length) throw new StoreError('Данные не прошли проверку', errors);
    if (JSON.stringify(draft) === JSON.stringify(state)) return result; // ничего не изменилось
    await persist(draft); // если запись не удалась, state остаётся прежним
    state = draft;
    emit();
    return result;
  }

  function makeTx(draft) {
    const find = (col, id) => {
      if (!COLLECTIONS.includes(col)) throw new StoreError(`Неизвестная коллекция «${col}»`);
      const rec = draft[col].find((r) => r.id === id);
      if (!rec) throw new StoreError(`Запись не найдена: ${col} ${id}`);
      return rec;
    };
    const guardKeys = (patch) => {
      for (const key of ['id', 'createdAt', 'updatedAt', 'deletedAt']) {
        if (Object.hasOwn(patch, key)) throw new StoreError(`Поле «${key}» меняется только хранилищем`);
      }
    };
    return {
      create(col, fields) {
        if (!COLLECTIONS.includes(col)) throw new StoreError(`Неизвестная коллекция «${col}»`);
        guardKeys(fields);
        const now = stamp();
        const rec = { id: idGen(), ...DEFAULTS[col], ...structuredClone(fields), createdAt: now, updatedAt: now };
        if (col === 'children' && !Object.hasOwn(fields, 'color')) rec.color = nextChildColor(draft.children);
        const errors = validateRecord(col, rec);
        if (errors.length) throw new StoreError('Запись не прошла проверку', errors);
        draft[col].push(rec);
        return structuredClone(rec);
      },
      update(col, id, patch) {
        guardKeys(patch);
        const rec = find(col, id);
        Object.assign(rec, structuredClone(patch), { updatedAt: stamp() });
        const errors = validateRecord(col, rec);
        if (errors.length) throw new StoreError('Запись не прошла проверку', errors);
        return structuredClone(rec);
      },
      /** Мягкое удаление платежа: запись помечается и скрывается, физически удаляется через 30 дней. */
      softDelete(col, id) {
        if (col !== 'payments') throw new StoreError('Мягкое удаление только для платежей');
        const rec = find(col, id);
        const now = stamp();
        rec.deletedAt = now;
        rec.updatedAt = now;
      },
      /** Удаление без следа: отметки посещений и разовые события (решение 124). */
      remove(col, id) {
        if (col !== 'attendance' && col !== 'events') throw new StoreError('Удалять без следа можно только отметки посещений и события');
        find(col, id);
        draft[col] = draft[col].filter((r) => r.id !== id);
      },
      updateSettings(patch) {
        if (Object.hasOwn(patch, 'updatedAt')) throw new StoreError('Поле «updatedAt» меняется только хранилищем');
        Object.assign(draft.settings, structuredClone(patch), { updatedAt: stamp() });
        const errors = validateSettings(draft.settings);
        if (errors.length) throw new StoreError('Настройки не прошли проверку', errors);
      },
      /** Чтение внутри транзакции (видит несохранённые изменения). */
      all(col) {
        return draft[col].filter((r) => r.deletedAt == null).map((r) => structuredClone(r));
      },
    };
  }

  /**
   * Заменяет все данные (восстановление из копии, «Стереть все данные»).
   * Проверка до записи: при ошибке ничего не меняется.
   */
  function replaceAll(next) {
    return serial(() => replaceAllNow(next));
  }

  async function replaceAllNow(next) {
    requireLoaded();
    const draft = structuredClone(next);
    const errors = validateState(draft);
    if (errors.length) throw new StoreError('Данные не прошли проверку', errors);
    await persist(draft);
    state = draft;
    lastStamp = maxStamp(state) > lastStamp ? maxStamp(state) : lastStamp;
    emit();
  }

  /** «Стереть все данные»: пустое состояние, как при первом запуске; отложенная копия повреждённых данных тоже удаляется. */
  async function reset() {
    await replaceAll(emptyState(stamp()));
    await storage.remove(CORRUPT_KEY);
  }

  return {
    load,
    transact,
    replaceAll,
    reset,
    /** Активные записи: удалённые платежи не показываются. Возвращаются копии. */
    all(col) {
      requireLoaded();
      if (!COLLECTIONS.includes(col)) throw new StoreError(`Неизвестная коллекция «${col}»`);
      return state[col].filter((r) => r.deletedAt == null).map((r) => structuredClone(r));
    },
    get(col, id) {
      return this.all(col).find((r) => r.id === id) ?? null;
    },
    settings() {
      requireLoaded();
      return structuredClone(state.settings);
    },
    /** Полный снимок, включая удалённые платежи (для резервной копии). */
    snapshot() {
      requireLoaded();
      return structuredClone(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function maxStamp(state) {
  let max = state.settings.updatedAt;
  for (const col of COLLECTIONS) {
    for (const r of state[col]) {
      if (r.updatedAt > max) max = r.updatedAt;
      if (r.deletedAt && r.deletedAt > max) max = r.deletedAt;
    }
  }
  return max;
}
