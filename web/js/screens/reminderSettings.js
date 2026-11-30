// Настройки напоминаний (раздел 9): время (по умолчанию 19:00), сроки «за 3 дня»,
// «за 1 день», «в день оплаты» (минимум один), состояние разрешения.

import { isTimeString } from '../core/dates.js';
import { h } from '../ui/dom.js';
import { checkboxField, makeForm, textField } from '../ui/form.js';
import { openSheet } from '../ui/layers.js';
import { showToast } from '../ui/toast.js';

export const OFFSET_LABELS = { 3: 'За 3 дня', 1: 'За 1 день', 0: 'В день оплаты' };

const PERMISSION_TEXT = {
  granted: 'выдано',
  denied: 'не выдано. Его можно дать в настройках телефона',
  prompt: 'ещё не запрашивалось',
};

/** «Включены · 19:00 · за 3 дня, за 1 день, в день оплаты» или «Выключены». */
export function remindersSummary(settings, permission = 'granted') {
  if (!settings.remindersEnabled) return 'Выключены';
  if (permission !== 'granted') return 'Включены, но нет разрешения на уведомления — напоминания не придут';
  const offsets = [3, 1, 0].filter((o) => settings.reminderOffsets.includes(o)).map((o) => OFFSET_LABELS[o].toLowerCase());
  return `Включены · ${settings.reminderTime} · ${offsets.join(', ')}`;
}

/** Поле сроков: три флажка, минимум один. */
function offsetsField(selected) {
  const boxes = [3, 1, 0].map((o) => ({ o, f: checkboxField({ label: OFFSET_LABELS[o], name: `offset-${o}`, checked: selected.includes(o) }) }));
  const error = h('p', { class: 'field__error', id: 'offsets-error', hidden: true });
  const group = h('div', { class: 'choice choice--column', role: 'group', 'aria-labelledby': 'offsets-label' }, boxes.map((b) => b.f.el));
  const el = h('div', { class: 'field' }, h('p', { class: 'field__label', id: 'offsets-label', text: 'Когда напоминать' }), group, error);
  return {
    el,
    value: () => boxes.filter((b) => b.f.value()).map((b) => b.o),
    setError(msg) {
      el.classList.toggle('field--error', !!msg);
      error.hidden = !msg;
      error.textContent = msg ?? '';
      if (msg) group.setAttribute('aria-describedby', 'offsets-error');
      else group.removeAttribute('aria-describedby');
    },
    focus: () => boxes[0].f.focus(),
  };
}

export async function openReminderSettings(ctx) {
  const settings = ctx.store.settings();
  let permission = 'prompt';
  try {
    permission = await ctx.platform.notifications.checkPermission();
  } catch (e) {
    console.error('[Кружка] не удалось узнать разрешение', e);
  }
  const fields = {
    enabled: checkboxField({ label: 'Напоминать об оплатах', name: 'enabled', checked: settings.remindersEnabled }),
    time: textField({ label: 'Время напоминания', name: 'time', type: 'time', value: settings.reminderTime }),
    offsets: offsetsField(settings.reminderOffsets),
  };
  return openSheet({
    title: 'Напоминания',
    content: (layer) => makeForm({
      fields,
      extra: h('p', { class: 'form__note', 'data-role': 'permission' }, `Разрешение на уведомления: ${PERMISSION_TEXT[permission] ?? permission}`),
      validate: (v) => {
        const errors = {};
        if (!isTimeString(v.time)) errors.time = 'Укажите время';
        if (v.offsets.length === 0) errors.offsets = 'Выберите хотя бы один срок';
        return errors;
      },
      onSubmit: async (v) => {
        let enabled = v.enabled;
        let denied = false;
        // Разрешение спрашивается при включении и когда напоминания включены, а разрешения нет.
        if (enabled && (!settings.remindersEnabled || permission !== 'granted')) {
          // Разрешение спрашивается только по действию пользователя (раздел 10).
          const result = await ctx.platform.notifications.requestPermission();
          if (result !== 'granted') {
            enabled = false;
            denied = true;
          }
        }
        const ok = await ctx.act((tx) => tx.updateSettings({
          remindersEnabled: enabled, reminderTime: v.time, reminderOffsets: v.offsets,
        }), denied ? null : 'Сохранено');
        if (ok && denied) showToast('Без разрешения уведомления не придут. Его можно дать в настройках телефона.');
        if (ok) layer.close();
      },
    }),
  });
}
