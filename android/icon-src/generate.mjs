// Иконки «Кружки» из одного исходника (F2, шаг 6).
// Запуск: npm run icons. Пишет векторные ресурсы Android, SVG и PNG для магазина.
// Рисунок: белая кружка с паром и галочкой («оплачено») на синем фоне.
// Сетка адаптивной иконки Android: 108×108, видимая часть — центральные 72×72,
// гарантированно видимая при любой маске — круг радиусом 33 с центром (54, 54).

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RES = join(ROOT, 'android/app/src/main/res');

export const BRAND = '#1F5FA6'; // основной синий приложения (web/css/app.css, --primary)
export const WHITE = '#FFFFFFFF';

/** Корпус кружки с вырезанной галочкой (правило заливки evenOdd). */
export const BODY_WITH_CHECK = 'M34,38H66V66A8,8 0 0 1 58,74H42A8,8 0 0 1 34,66Z'
  + 'M41,55.5L45,51.5L49,55.5L57,47.5L61,51.5L49,63.5Z';
/** Ручка. */
/** Ручка; заходит в корпус на 2 единицы, чтобы на стыке не было светлого шва. */
export const HANDLE = 'M64,44H70A9,9 0 0 1 70,62H64V57H70A4,4 0 0 0 70,49H64Z';
/** Пар — три линии. */
export const STEAM = 'M42,33C40,30.5 44,28.5 42,26M50,33C48,30.5 52,28.5 50,26M58,33C56,30.5 60,28.5 58,26';
export const STEAM_WIDTH = 2.6;

const xml = (body) => `<?xml version="1.0" encoding="utf-8"?>\n<!-- Создано android/icon-src/generate.mjs — правьте исходник, а не этот файл. -->\n${body}\n`;

function vectorPaths(color, { steam = true } = {}) {
  return [
    `    <path android:fillColor="${color}" android:fillType="evenOdd" android:pathData="${BODY_WITH_CHECK}" />`,
    `    <path android:fillColor="${color}" android:pathData="${HANDLE}" />`,
    steam ? `    <path android:fillColor="#00000000" android:strokeColor="${color}" android:strokeWidth="${STEAM_WIDTH}" android:strokeLineCap="round" android:pathData="${STEAM}" />` : null,
  ].filter(Boolean).join('\n');
}

/** Все файлы, которые создаёт генератор: путь → содержимое. */
export function androidFiles() {
  const vector108 = (color) => xml(`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
${vectorPaths(color)}
</vector>`);
  const adaptive = xml(`<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>`);
  return {
    'drawable/ic_launcher_foreground.xml': vector108(WHITE),
    // Для тематических иконок Android 13+: система сама перекрашивает рисунок.
    'drawable/ic_launcher_monochrome.xml': vector108('#FF000000'),
    // Значок уведомлений: только белое на прозрачном (раздел 10), без пара — мелко.
    'drawable/ic_stat_kruzhka.xml': xml(`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="52" android:viewportHeight="52">
    <group android:translateX="-30.5" android:translateY="-30">
${vectorPaths(WHITE, { steam: false }).replace(/^ {4}/gm, '        ')}
    </group>
</vector>`),
    // Заставка Android 8–11: синий фон и кружка по центру.
    'drawable/splash.xml': xml(`<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/ic_launcher_background" />
    <item android:drawable="@drawable/ic_launcher_foreground" android:gravity="center"
        android:width="216dp" android:height="216dp" />
</layer-list>`),
    'mipmap-anydpi-v26/ic_launcher.xml': adaptive,
    'mipmap-anydpi-v26/ic_launcher_round.xml': adaptive,
    'values/ic_launcher_background.xml': xml(`<resources>
    <color name="ic_launcher_background">${BRAND}</color>
</resources>`),
  };
}

/** SVG тех же контуров: для просмотра, проверок и иконки магазина. */
export function svg({ size = 432, viewBox = '0 0 108 108', background = BRAND, color = '#FFFFFF', steam = true, translate = null } = {}) {
  const g = translate ? ` transform="translate(${translate})"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}">`
    + (background ? `<rect x="-200" y="-200" width="600" height="600" fill="${background}"/>` : '')
    + `<g${g}><path fill="${color}" fill-rule="evenodd" d="${BODY_WITH_CHECK}"/><path fill="${color}" d="${HANDLE}"/>`
    + (steam ? `<path fill="none" stroke="${color}" stroke-width="${STEAM_WIDTH}" stroke-linecap="round" d="${STEAM}"/>` : '')
    + '</g></svg>';
}

/** Иконка магазина: видимая часть адаптивной иконки (центральные 72×72) на 512×512. */
export const STORE_SVG = svg({ size: 512, viewBox: '18 18 72 72' });
/** Значок уведомлений как SVG (те же координаты, что в ic_stat_kruzhka.xml). */
export const NOTIFICATION_SVG = svg({ size: 96, viewBox: '0 0 52 52', background: null, steam: false, translate: '-30.5 -30' });

async function main() {
  for (const [rel, text] of Object.entries(androidFiles())) {
    const p = join(RES, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, text);
  }
  await mkdir(join(ROOT, 'store'), { recursive: true });
  await writeFile(join(ROOT, 'store/icon-512.svg'), STORE_SVG + '\n');

  // PNG для магазина рисует Chromium (Playwright есть только у разработчика).
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0">${STORE_SVG}</body></html>`);
    await page.locator('svg').screenshot({ path: join(ROOT, 'store/icon-512.png'), omitBackground: false });
  } finally {
    await browser.close();
  }
  console.log('Иконки созданы');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
