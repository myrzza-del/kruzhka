// Порядок кнопки «Назад» (раздел 4): подтверждение, потом окно, потом Главная, потом выход.
// Подтверждение открывается поверх окна, поэтому оба лежат в одном стеке слоёв:
// закрывается верхний.

export const HOME_TAB = 'home';

/**
 * @param {{ layers: number, tab: string }} state
 * @returns {'close-layer' | 'go-home' | 'exit'}
 */
export function backAction({ layers, tab }) {
  if (layers > 0) return 'close-layer';
  if (tab !== HOME_TAB) return 'go-home';
  return 'exit';
}
