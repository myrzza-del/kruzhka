// Ошибки логируются и показываются понятным сообщением, не глотаются молча (раздел 2).

let notify = null;

/** Подключает показ сообщения об ошибке пользователю. */
export function setErrorNotifier(fn) {
  notify = fn;
}

/**
 * Записывает ошибку в журнал и показывает пользователю понятный текст.
 * @param {unknown} error
 * @param {string} [message] текст для пользователя
 */
export function reportError(error, message = 'Что-то пошло не так. Попробуйте ещё раз.') {
  console.error('[Кружка]', error);
  if (notify) {
    try {
      notify(message);
    } catch (e) {
      console.error('[Кружка] не удалось показать сообщение', e);
    }
  }
}

/** Ловит необработанные ошибки страницы. */
export function installGlobalHandlers(target = globalThis) {
  target.addEventListener('error', (event) => reportError(event.error ?? event.message));
  target.addEventListener('unhandledrejection', (event) => reportError(event.reason));
}
