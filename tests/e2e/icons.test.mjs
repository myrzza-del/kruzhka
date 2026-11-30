// F2, шаг 6: иконки по пикселям в Chromium (те же контуры, что в ресурсах Android).

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './helpers.mjs';
import { NOTIFICATION_SVG, svg } from '../../android/icon-src/generate.mjs';

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

/** Рисует картинку на холсте и возвращает пиксели RGBA. */
async function pixels(markupOrDataUrl, size) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ({ src, size }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, size, size);
      return Array.from(g.getImageData(0, 0, size, size).data);
    }, { src: markupOrDataUrl, size });
  } finally {
    await page.close();
  }
}
const svgUrl = (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`;

test('рисунок адаптивной иконки целиком внутри безопасного круга (радиус 33 из 108)', async () => {
  const size = 432; // 4 px на единицу сетки
  const data = await pixels(svgUrl(svg({ size, background: null })), size);
  const scale = size / 108;
  let painted = 0;
  const outside = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[(y * size + x) * 4 + 3] === 0) continue;
      painted += 1;
      const dx = (x + 0.5) / scale - 54;
      const dy = (y + 0.5) / scale - 54;
      if (Math.hypot(dx, dy) > 33) outside.push(`${x},${y}`);
    }
  }
  assert.ok(painted > 10000, 'рисунок не пустой');
  assert.deepEqual(outside.slice(0, 5), [], `${outside.length} точек вне безопасного круга`);
});

test('значок уведомлений: только белые точки (любая прозрачность), рисунок различим', async () => {
  const size = 96;
  const data = await pixels(svgUrl(NOTIFICATION_SVG), size);
  let opaque = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.slice(i, i + 4);
    if (a === 0) continue;
    assert.ok(r === 255 && g === 255 && b === 255, `цветная точка rgba(${r},${g},${b},${a})`);
    if (a === 255) opaque += 1;
  }
  assert.ok(opaque > size * size * 0.2, 'значок занимает заметную часть площади');
  // Галочка — вырез: в центре корпуса кружки прозрачно.
  const center = (y, x) => data[(y * size + x) * 4 + 3];
  assert.equal(center(Math.round(((55.5 - 30) / 52) * size), Math.round(((49 - 30.5) / 52) * size)), 0, 'галочка вырезана');
});

test('иконка RuStore: непрозрачная, фон цвета приложения', async () => {
  const png = await readFile(fileURLToPath(new URL('../../store/icon-512.png', import.meta.url)));
  const data = await pixels(`data:image/png;base64,${png.toString('base64')}`, 512);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) assert.fail(`прозрачная точка №${(i - 3) / 4}`);
  }
  assert.deepEqual(data.slice(0, 3), [0x1f, 0x5f, 0xa6], 'угол — синий фон');
});
