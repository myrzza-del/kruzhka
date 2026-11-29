// Первый запуск (раздел 5): без регистрации, телефона, e-mail и пароля.

import { greeting } from '../domain/greeting.js';
import { h } from '../ui/dom.js';
import { textField } from '../ui/form.js';

const len = (s) => [...s.trim()].length;

/**
 * @param {object} ctx
 * @param {(next: 'child' | 'home') => void} onFinish
 */
export function renderOnboarding(ctx, onFinish) {
  const name = textField({ label: 'Как к вам обращаться', name: 'userName', hint: 'Необязательно, до 30 символов', autocomplete: 'given-name' });

  async function finish(withName, next) {
    const userName = withName ? name.value().trim() : '';
    if (withName && len(userName) > 30) {
      name.setError('Не длиннее 30 символов');
      name.focus();
      return;
    }
    const ok = await ctx.act((tx) => tx.updateSettings({ onboarded: true, userName }));
    if (ok) onFinish(next);
  }

  const form = h('form', { class: 'form', novalidate: true },
    name.el,
    h('div', { class: 'form__actions' },
      h('button', { type: 'submit', class: 'btn btn--primary btn--wide' }, 'Продолжить'),
      h('button', { type: 'button', class: 'btn btn--ghost btn--wide', on: { click: () => finish(false, 'home') } }, 'Пропустить'),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    finish(true, 'child');
  });

  return h('main', { class: 'welcome', id: 'main' },
    h('p', { class: 'welcome__hello', text: greeting(ctx.now().getHours()) }),
    h('h1', { class: 'welcome__title', text: 'Кружка' }),
    h('p', { class: 'welcome__lead', text: 'Платежи за школу, сад и кружки, посещения и напоминания в одном месте.' }),
    h('p', { class: 'welcome__privacy', text: 'Данные хранятся только на этом телефоне' }),
    form,
  );
}
