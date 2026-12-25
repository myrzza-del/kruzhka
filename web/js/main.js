// Точка входа: загрузка данных, первый запуск, нижнее меню, кнопка «Назад».

import { watchTheme } from './ui/theme.js';
import { createBackground } from './app/background.js';
import { createContext } from './app/context.js';
import { backAction, HOME_TAB } from './core/back.js';
import { installGlobalHandlers, reportError, setErrorNotifier } from './core/errors.js';
import { initStore, setBackground } from './data/index.js';
import { getPlatform } from './platform/index.js';
import { openChildForm } from './screens/childForm.js';
import { checkPaymentReturn, openPaymentDetails } from './screens/paymentDetails.js';
import { renderOnboarding } from './screens/onboarding.js';
import { renderTab, TABS } from './screens/tabs.js';
import { h, replaceChildren } from './ui/dom.js';
import { closeAllLayers, closeTopLayer, layerCount, setEscapeHandler } from './ui/layers.js';
import { mountToast, showToast } from './ui/toast.js';

const state = { tab: HOME_TAB };
const DAY_CHECK_MS = 60_000;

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
  let onPermissionChange = () => {};
  let onMissed = () => {};
  const background = createBackground({
    store, platform, onPermissionChange: (p) => onPermissionChange(p), onMissed: (l) => onMissed(l),
  });
  setBackground(background);
  background.start();
  const ctx = createContext({ store, platform, background });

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

  /** Перерисовка текущей вкладки с сохранением фокуса (по data-key) и прокрутки. */
  function render() {
    const key = document.activeElement?.closest?.('#main [data-key]')?.dataset.key;
    const scroll = window.scrollY;
    replaceChildren(main, renderTab(state.tab, ctx));
    if (key) main.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
    window.scrollTo(0, scroll);
  }

  function showTab(id) {
    state.tab = id;
    for (const [tabId, btn] of navButtons) {
      if (tabId === id) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    replaceChildren(main, renderTab(id, ctx));
    window.scrollTo(0, 0);
  }
  ctx.openTab = showTab;
  ctx.rerender = render;
  onPermissionChange = () => { if (main.isConnected) render(); };
  // В3: напоминания за сегодня, наступившие при закрытом приложении, — блоком на Главной.
  onMissed = (list) => {
    const known = new Set(ctx.missed.map((t) => t.id));
    ctx.missed.push(...list.filter((t) => !known.has(t.id)));
    if (main.isConnected) render();
  };

  function onBack() {
    const action = backAction({ layers: layerCount(), tab: state.tab });
    if (action === 'close-layer') closeTopLayer();
    else if (action === 'go-home') showTab(HOME_TAB);
    else platform.exitApp();
  }

  function showApp() {
    replaceChildren(root, main, nav);
    showTab(HOME_TAB);
  }

  setEscapeHandler(onBack);
  platform.onBack(onBack);
  function showOnboarding() {
    replaceChildren(root, renderOnboarding(ctx, (next) => {
      showApp();
      if (next === 'child') openChildForm(ctx);
    }));
  }

  const syncTheme = watchTheme(() => store.settings().theme, platform);
  store.subscribe(() => {
    syncTheme();
    if (!main.isConnected) return;
    // После «Стереть все данные» приложение снова как при первом запуске.
    if (!store.settings().onboarded) {
      closeAllLayers();
      showOnboarding();
      return;
    }
    render();
  });
  platform.onResume(() => {
    if (!main.isConnected) return;
    render();
    checkPaymentReturn(ctx);
  });

  if (store.settings().onboarded) showApp();
  else showOnboarding();

  // Нажатие на уведомление открывает окно платежа (раздел 10).
  platform.notifications.onTap((paymentId) => {
    if (!main.isConnected || !store.get('payments', paymentId)) return;
    closeAllLayers();
    showTab('payments');
    openPaymentDetails(ctx, paymentId);
  });

  // Решение 112: нажатие на виджет открывает Главную, даже если приложение было свёрнуто
  // на другом разделе или с открытым окном.
  platform.widget?.onOpen?.((tab) => {
    if (!main.isConnected) return;
    closeAllLayers();
    showTab(tab);
  });

  // Смена дня, пока приложение открыто (например, после полуночи): досоздать
  // автоплатежи, перепланировать напоминания и обновить экран.
  let lastDay = ctx.today();
  setInterval(() => {
    const day = ctx.today();
    if (day === lastDay) return;
    lastDay = day;
    background.refresh();
    if (main.isConnected) render();
  }, DAY_CHECK_MS);
}

installGlobalHandlers();
start().catch((error) => reportError(error, 'Не удалось запустить приложение.'));
