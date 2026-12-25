// Оформление (решение 121): «Как в системе» — без атрибута, CSS следует prefers-color-scheme;
// «Светлая» и «Тёмная» — атрибут data-theme у <html>.

/** Применяет тему к документу. */
export function applyTheme(theme, root = document.documentElement) {
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else delete root.dataset.theme;
}

/** Тёмная ли тема на деле: выбранная или, для «Как в системе», тема телефона. */
export function isDark(theme, systemDark) {
  return theme === 'dark' || (theme !== 'light' && systemDark);
}

/**
 * Держит тему в порядке: применяет к странице и сообщает оболочке цвет значков строки
 * состояния. Тема телефона может смениться при открытом приложении — тогда тоже.
 * @returns {() => void} вызвать после смены настройки
 */
export function watchTheme(getTheme, platform, win = globalThis) {
  const mq = win.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  let last = null;
  const sync = () => {
    const theme = getTheme();
    applyTheme(theme, win.document.documentElement);
    const dark = isDark(theme, Boolean(mq?.matches));
    if (dark === last) return;
    last = dark;
    platform.setSystemBars?.(dark)?.catch?.(() => {});
  };
  mq?.addEventListener?.('change', sync);
  sync();
  return sync;
}
