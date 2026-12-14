// Резервная копия (разделы 9 и 11). Файл JSON:
// { app: 'kruzhka', format: 1, exportedAt, appVersion, data: <состояние со schemaVersion> }.
// Восстановление проверяет версию схемы, все поля, типы, длину строк и ссылки;
// при любой ошибке данные не меняются.

import { isDateString } from '../core/dates.js';
import { migrate, validateState } from './schema.js';

export const BACKUP_APP = 'kruzhka';
export const BACKUP_FORMAT = 1;
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export class BackupError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'BackupError';
    this.details = details;
  }
}

const isPlainObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;

/** Имя файла: kruzhka-backup-2026-11-26.json */
export function backupFileName(today) {
  return `kruzhka-backup-${today}.json`;
}

export function makeBackup(state, { exportedAt, appVersion }) {
  return JSON.stringify({ app: BACKUP_APP, format: BACKUP_FORMAT, exportedAt, appVersion, data: state }, null, 1);
}

/**
 * Разбирает и проверяет файл копии.
 * @param {string} text
 * @returns {{ data: object, exportedAt: string }}
 * @throws {BackupError} с понятным сообщением
 */
export function parseBackup(text) {
  if (typeof text !== 'string' || text.length === 0) throw new BackupError('Файл пустой.');
  if (text.length > MAX_BACKUP_BYTES) throw new BackupError('Файл слишком большой для резервной копии Кружки.');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError('Файл повреждён или это не резервная копия Кружки.');
  }
  if (!isPlainObject(raw) || raw.app !== BACKUP_APP) throw new BackupError('Это не резервная копия Кружки.');
  const allowed = new Set(['app', 'format', 'exportedAt', 'appVersion', 'data']);
  const extra = Object.keys(raw).filter((k) => !allowed.has(k));
  if (extra.length) throw new BackupError('Файл копии содержит лишние данные.', extra);
  if (raw.format !== BACKUP_FORMAT) throw new BackupError('Неизвестный формат резервной копии.');
  // Дата создания — отметка времени ISO с годом 1900–2200 (как все даты приложения).
  if (typeof raw.exportedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(raw.exportedAt)
    || Number.isNaN(Date.parse(raw.exportedAt)) || !isDateString(raw.exportedAt.slice(0, 10))) {
    throw new BackupError('Файл копии повреждён: нет даты создания.');
  }
  if (raw.appVersion !== undefined && (typeof raw.appVersion !== 'string' || raw.appVersion.length > 20)) {
    throw new BackupError('Файл копии повреждён: неверная версия приложения.');
  }
  let data;
  try {
    data = migrate(raw.data);
  } catch (e) {
    if (/более новой версией/.test(e.message)) throw new BackupError('Копия создана более новой версией приложения. Обновите приложение.');
    throw new BackupError('Файл копии повреждён.', [e.message]);
  }
  const errors = validateState(data);
  if (errors.length) throw new BackupError('Файл копии повреждён: данные не прошли проверку.', errors);
  return { data, exportedAt: raw.exportedAt };
}

const DAY_MS = 86_400_000;
export const BACKUP_HINT_DAYS = 30;

/**
 * Подсказка через 30 дней без копии. Отсчёт — от последней копии, а если копий
 * не было — от первой записи. Пустому приложению подсказка не нужна.
 */
export function needsBackupHint(snapshot, now) {
  let from = snapshot.settings.lastBackupAt;
  if (!from) {
    const stamps = ['children', 'institutions', 'clubs', 'payments', 'attendance']
      .flatMap((c) => snapshot[c].map((r) => r.createdAt));
    if (stamps.length === 0) return false;
    from = stamps.sort()[0];
  }
  return now.getTime() - Date.parse(from) >= BACKUP_HINT_DAYS * DAY_MS;
}
