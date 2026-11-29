// Ещё → «Резервная копия», «Данные», «О приложении» (раздел 9).

import { APP_VERSION, POLICY_CONTACT, POLICY_DATE } from '../app/version.js';
import { reportError } from '../core/errors.js';
import { backupFileName, BackupError, makeBackup, MAX_BACKUP_BYTES, parseBackup } from '../data/backup.js';
import { addDemoData, isEmpty } from '../data/demo.js';
import { formatDayYear } from '../domain/labels.js';
import { toDateString } from '../core/dates.js';
import { h } from '../ui/dom.js';
import { confirmDialog, openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';

const DAY_MS = 86_400_000;
export const BACKUP_HINT_DAYS = 30;

/** Дата последней копии по местному времени: «26 ноября 2026» или null. */
export function lastBackupText(settings) {
  return settings.lastBackupAt ? formatDayYear(toDateString(new Date(settings.lastBackupAt))) : null;
}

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

async function saveBackup(ctx) {
  try {
    const now = ctx.now();
    const text = makeBackup(ctx.store.snapshot(), { exportedAt: now.toISOString(), appVersion: APP_VERSION });
    await ctx.platform.shareFile({ name: backupFileName(ctx.today()), text, mime: 'application/json' });
    await ctx.act((tx) => tx.updateSettings({ lastBackupAt: ctx.now().toISOString() }), 'Резервная копия сохранена');
  } catch (e) {
    reportError(e, 'Не удалось сохранить резервную копию.');
  }
}

async function restoreFromFile(ctx, file) {
  if (!file) return;
  let parsed;
  try {
    if (file.size > MAX_BACKUP_BYTES) throw new BackupError('Файл слишком большой для резервной копии Кружки.');
    parsed = parseBackup(await file.text());
  } catch (e) {
    if (e instanceof BackupError) {
      console.error('[Кружка] копия не прошла проверку', e.message, e.details);
      showToast(`${e.message} Данные не изменены.`);
    } else {
      reportError(e, 'Не удалось прочитать файл. Данные не изменены.');
    }
    return;
  }
  const when = formatDayYear(toDateString(new Date(parsed.exportedAt)));
  const ok = await confirmDialog({
    title: 'Восстановить из копии?',
    text: `Копия от ${when}. Все текущие данные будут заменены данными из копии.`,
    okText: 'Восстановить',
    danger: true,
  });
  if (!ok) return;
  try {
    await ctx.store.replaceAll(parsed.data);
    await ctx.background.refresh(); // автоплатежи и перепланирование напоминаний
    showToast('Данные восстановлены');
  } catch (e) {
    reportError(e, 'Не удалось восстановить данные. Данные не изменены.');
  }
}

async function wipeAll(ctx) {
  const first = await confirmDialog({
    title: 'Стереть все данные?',
    text: 'Будут удалены дети, платежи, кружки, посещения и настройки. Напоминания отменятся.',
    okText: 'Стереть',
    danger: true,
  });
  if (!first) return;
  const second = await confirmDialog({
    title: 'Точно стереть?',
    text: 'Это нельзя отменить. Если нужна копия, сначала сохраните её.',
    okText: 'Да, стереть всё',
    danger: true,
  });
  if (!second) return;
  try {
    await ctx.store.reset();
    await ctx.background.syncReminders();
    showToast('Все данные стёрты');
  } catch (e) {
    reportError(e, 'Не удалось стереть данные.');
  }
}

function openAbout() {
  const p = (text) => h('p', { class: 'policy__p', text });
  return openSheet({
    title: 'О приложении',
    content: () => h('div', { class: 'details policy' },
      h('p', { class: 'sheet__text', 'data-role': 'version' }, `Кружка Free, версия ${APP_VERSION}`),
      h('h3', { class: 'policy__title', text: 'Политика конфиденциальности' }),
      p(`Редакция от ${POLICY_DATE}`),
      p('Все данные, которые вы вводите (имена детей, класс или группа, год рождения, учреждения, платежи, кружки, посещения и настройки), хранятся только на этом телефоне. Приложение не передаёт их ни нам, ни третьим лицам.'),
      p('Регистрации и аккаунтов нет. Приложение не собирает аналитику, не показывает рекламу и не использует сторонние сервисы.'),
      p('Интернет используется только для одного действия: по кнопке «Открыть кабинет» ссылка на кабинет оплаты открывается во внешнем браузере. Деньги приложение не принимает.'),
      p('Резервная копия — это файл, который вы сами сохраняете и передаёте. Напоминания — локальные уведомления телефона.'),
      p('Удалить все данные можно в разделе «Ещё» → «Стереть все данные» или удалив приложение.'),
      p(`Ответственное лицо: ${POLICY_CONTACT.name}, ${POLICY_CONTACT.email}`),
    ),
  });
}

function rowButton({ title, meta, role, onClick, danger = false }) {
  return h('li', {},
    h('button', { type: 'button', class: ['row', 'row--btn', danger ? 'row--danger' : null], 'data-role': role, 'data-key': role, on: { click: onClick } },
      h('span', { class: 'row__main' },
        h('span', { class: 'row__title', text: title }),
        meta ? h('span', { class: 'row__meta', text: meta }) : null)));
}

function block(id, title, ...content) {
  return h('section', { class: 'block', 'aria-labelledby': id },
    h('h2', { class: 'block__title', id, text: title }), ...content);
}

export function renderDataBlocks(ctx) {
  const settings = ctx.store.settings();
  const last = lastBackupText(settings);
  const fileInput = h('input', {
    type: 'file', accept: 'application/json,.json', hidden: true, 'data-role': 'restore-input', 'aria-label': 'Файл резервной копии',
    on: {
      change: (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        restoreFromFile(ctx, file);
      },
    },
  });
  const empty = isEmpty(ctx.store);

  return [
    block('sec-backup', 'Резервная копия',
      needsBackupHint(ctx.store.snapshot(), ctx.now())
        ? h('p', { class: 'strip strip__text hint', 'data-role': 'backup-hint', text: 'Резервной копии не было больше 30 дней. Сохраните копию, чтобы не потерять данные при смене телефона.' })
        : null,
      h('p', { class: 'block__note', 'data-role': 'last-backup', text: last ? `Последняя копия: ${last}` : 'Копий ещё не было' }),
      h('ul', { class: 'list' },
        rowButton({ title: 'Сохранить копию', meta: 'Файл JSON через «Поделиться»', role: 'backup-save', onClick: () => saveBackup(ctx) }),
        rowButton({ title: 'Восстановить из файла', meta: 'Текущие данные будут заменены', role: 'backup-restore', onClick: () => fileInput.click() })),
      fileInput),
    block('sec-data', 'Данные',
      h('ul', { class: 'list' },
        empty
          ? rowButton({
            title: 'Загрузить демо-данные', meta: 'Чтобы посмотреть, как всё работает', role: 'demo',
            onClick: () => ctx.act((tx) => addDemoData(tx, ctx.today()), 'Демо-данные загружены'),
          })
          : null,
        rowButton({ title: 'Стереть все данные', meta: 'Нельзя отменить', role: 'wipe', danger: true, onClick: () => wipeAll(ctx) }))),
    block('sec-about', 'О приложении',
      h('ul', { class: 'list' },
        rowButton({ title: 'О приложении', meta: `Версия ${APP_VERSION} · политика конфиденциальности`, role: 'about', onClick: openAbout }))),
  ];
}
