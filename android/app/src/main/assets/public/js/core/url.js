// Ссылки разрешены только http и https (требования, разделы 7 и 11).

/**
 * Возвращает нормализованную ссылку или null, если ссылка недопустима.
 * @param {unknown} value
 * @returns {string | null}
 */
export function safeHttpUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || /[\s\u0000-\u001f]/.test(text)) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  if (url.username || url.password) return null;
  return url.href;
}
