// Копирует Android-модули Capacitor и плагинов из node_modules в android/vendor,
// чтобы проект собирался в Android Studio без Node и без node_modules
// (решение 117). Запускается из npm run android:sync; тест сверяет копии побайтно.
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const MODULES = {
  'capacitor-android': '@capacitor/android/capacitor',
  'capacitor-app': '@capacitor/app/android',
  'capacitor-app-launcher': '@capacitor/app-launcher/android',
  'capacitor-filesystem': '@capacitor/filesystem/android',
  'capacitor-local-notifications': '@capacitor/local-notifications/android',
  'capacitor-preferences': '@capacitor/preferences/android',
  'capacitor-share': '@capacitor/share/android',
};
export const skip = (src) => !/[\\/](build|\.gradle)([\\/]|$)/.test(src.split('node_modules')[1] ?? src);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, from] of Object.entries(MODULES)) {
    const dest = join(ROOT, 'android/vendor', name);
    await rm(dest, { recursive: true, force: true });
    await cp(join(ROOT, 'node_modules', from), dest, { recursive: true, filter: skip });
  }
  console.log('android/vendor обновлён');
}
