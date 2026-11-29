// Точка входа: каркас, нижнее меню, кнопка «Назад».

import { backAction, HOME_TAB } from './core/back.js';
import { installGlobalHandlers, reportError, setErrorNotifier } from './core/errors.js';
import { createBackground } from './app/background.js';
import { initStore, setBackground } from './data/index.js';
import { getPlatform } from './platform/index.js';
import { h, replaceChildren } from './ui/dom.js';
import { closeTopLayer, layerCount, setEscapeHandler } from './ui/layers.js';
import { mountToast, showToast } from './ui/toast.js';
import { renderTab, TABS } from './screens/tabs.js';

const state = { tab: HOME_TAB };

async function start() {
  const platform = getPlatform();
  const root = document.getElementById('app');
  mountToast(document.body);
  setErrorNotifier(showToast);

  const store = initStore(platform);
  const loaded = await store.load();
  if (loaded.status === 'recovered') {
    reportError(new Error(`Повреждённые данные: ${loaded.errors.join('; ')}`),
      'Не удалось прочитать сохранённые данные. Они отложены отдельно, приложение открыто пустым.');
  }
  const background = createBackground({ store, platform });
  setBackground(background);
  background.start();

  const main = h('main', { class: 'app__main', id: 'main', tabindex: '-1' });
  const navButtons = new Map();
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Разделы' },
    TABS.map((tab) => {
      const btn = h('button', {
        type: 'button',
        class: 'tabbar__item',
        'data-tab': tab.id,
        on: { click: () => showTab(tab.id) },
      }, tab.label);
      navButtons.set(tab.id, btn);
      return btn;
    }),
  );

  function showTab(id) {
    state.tab = id;
    for (const [tabId, btn] of navButtons) {
      if (tabId === id) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    replaceChildren(main, renderTab(id));
  }

  function onBack() {
    const action = backAction({ layers: layerCount(), tab: state.tab });
    if (action === 'close-layer') closeTopLayer();
    else if (action === 'go-home') showTab(HOME_TAB);
    else platform.exitApp();
  }

  replaceChildren(root, main, nav);
  setEscapeHandler(onBack);
  platform.onBack(onBack);
  showTab(HOME_TAB);
}

installGlobalHandlers();
start().catch((error) => reportError(error, 'Не удалось запустить приложение.'));
