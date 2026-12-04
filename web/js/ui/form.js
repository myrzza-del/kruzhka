// Поля форм. Ошибки показываются только после попытки сохранить:
// красная рамка и текст под полем (раздел 4).

import { h } from './dom.js';

let counter = 0;
const uid = (prefix) => `${prefix}-${++counter}`;

function wrap({ label, control, hint, describedTarget = control }) {
  const errorId = uid('err');
  const hintId = hint ? uid('hint') : null;
  const error = h('p', { class: 'field__error', id: errorId, hidden: true });
  const field = h('div', { class: 'field' },
    label,
    control,
    hint ? h('p', { class: 'field__hint', id: hintId, text: hint }) : null,
    error,
  );
  if (hintId) describedTarget.setAttribute('aria-describedby', hintId);
  return {
    el: field,
    setError(message) {
      field.classList.toggle('field--error', !!message);
      error.hidden = !message;
      error.textContent = message ?? '';
      if (message) {
        describedTarget.setAttribute('aria-invalid', 'true');
        describedTarget.setAttribute('aria-describedby', [hintId, errorId].filter(Boolean).join(' '));
      } else {
        describedTarget.removeAttribute('aria-invalid');
        if (hintId) describedTarget.setAttribute('aria-describedby', hintId);
        else describedTarget.removeAttribute('aria-describedby');
      }
    },
    focus() {
      describedTarget.focus();
    },
  };
}

/** Текстовое поле. */
export function textField({ label, name, value = '', maxLength, hint, type = 'text', inputmode, autocomplete = 'off', placeholder }) {
  const id = uid(name);
  const input = h('input', {
    class: 'field__input', id, name, type, value, maxlength: maxLength, inputmode, autocomplete, placeholder,
  });
  const f = wrap({ label: h('label', { class: 'field__label', for: id, text: label }), control: input, hint });
  return { ...f, input, value: () => input.value };
}

/** Многострочное поле. Переводы строк при сохранении заменяются пробелами (cleanNote). */
export function textAreaField({ label, name, value = '', hint, rows = 3 }) {
  const id = uid(name);
  const input = h('textarea', { class: 'field__input field__input--area', id, name, rows: String(rows), autocomplete: 'off' });
  input.value = value;
  const f = wrap({ label: h('label', { class: 'field__label', for: id, text: label }), control: input, hint });
  return { ...f, input, value: () => input.value };
}

/** Выбор одного варианта кнопками-переключателями. */
export function radioField({ label, name, options, value, variant = null }) {
  const group = h('div', { class: ['choice', variant ? `choice--${variant}` : null], role: 'radiogroup' });
  const legendId = uid('legend');
  group.setAttribute('aria-labelledby', legendId);
  const groupName = uid(name); // одно имя на группу, уникальное на странице
  const inputs = options.map((opt) => {
    const id = uid(name);
    const input = h('input', { type: 'radio', name: groupName, id, value: opt.value, checked: opt.value === value });
    group.append(h('label', { class: 'choice__item', for: id }, input, h('span', {}, opt.label)));
    return input;
  });
  const fs = h('fieldset', { class: 'field__set' }, h('legend', { class: 'field__label', id: legendId, text: label }), group);
  const f = wrap({ label: null, control: fs, describedTarget: group });
  return {
    ...f,
    focus: () => (inputs.find((i) => i.checked) ?? inputs[0]).focus(),
    value: () => inputs.find((i) => i.checked)?.value ?? null,
  };
}

/** Выпадающий список. options: [{ value, label }]. */
export function selectField({ label, name, options, value }) {
  const id = uid(name);
  const select = h('select', { class: 'field__input', id, name },
    options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
  const f = wrap({ label: h('label', { class: 'field__label', for: id, text: label }), control: select });
  return { ...f, input: select, value: () => select.value };
}

/** Флажок. */
export function checkboxField({ label, name, checked = false }) {
  const id = uid(name);
  const input = h('input', { type: 'checkbox', id, name, checked });
  const control = h('label', { class: 'check', for: id }, input, h('span', {}, label));
  const f = wrap({ label: null, control, describedTarget: input });
  return { ...f, input, value: () => input.checked };
}

/**
 * Форма в окне: поля, кнопка сохранения на всю ширину. validate(values) возвращает
 * { имяПоля: текст ошибки }. Ошибки появляются только после нажатия «Сохранить».
 * @param {{ fields: Record<string, ReturnType<typeof textField>>, submitText?: string,
 *   validate: (values: object) => Record<string, string>, onSubmit: (values: object) => Promise<void> }} opts
 */
export function makeForm({ fields, submitText = 'Сохранить', validate, onSubmit, extra = null }) {
  let busy = false;
  const button = h('button', { type: 'submit', class: 'btn btn--primary btn--wide' }, submitText);
  const form = h('form', { class: 'form', novalidate: true },
    Object.values(fields).map((f) => f.el),
    extra,
    h('div', { class: 'form__actions' }, button),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.value()]));
    const errors = validate(values);
    let first = null;
    for (const [k, f] of Object.entries(fields)) {
      f.setError(errors[k] ?? null);
      if (errors[k] && !first) first = f;
    }
    if (first) {
      first.focus();
      return;
    }
    busy = true;
    button.disabled = true;
    try {
      await onSubmit(values);
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
  return form;
}
