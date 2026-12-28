// Рисование картинок «Поделиться» (решение 113) на холсте. Весь текст ставится через
// fillText — разметка в названиях остаётся текстом. Ширина 1080 px.

import { FOOTER } from '../domain/share.js';

export const WIDTH = 1080;
const PAD = 64;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const C = { primary: '#1f5fa6', text: '#1b1d21', muted: '#4f5560', line: '#dfe3e8', bg: '#ffffff', soft: '#f4f5f7' };

const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;

/** Обрезает строку многоточием по ширине. */
export function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Однобуквенные слова («и», «в», «с») не остаются в конце строки — идут вместе со следующим. */
export function glueShort(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].length === 1 && i < words.length - 1) { words[i + 1] = `${words[i]} ${words[i + 1]}`; continue; }
    out.push(words[i]);
  }
  return out;
}

/** Разбивает текст на строки по ширине; лишнее — многоточием в последней строке. */
export function wrap(ctx, text, maxWidth, maxLines) {
  const words = glueShort(text.split(/\s+/).filter(Boolean));
  const lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (ctx.measureText(next).width <= maxWidth || !cur) { cur = next; continue; }
    lines.push(cur);
    cur = words[i];
    if (lines.length === maxLines - 1) { cur = words.slice(i).join(' '); break; }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines).map((l) => fit(ctx, l, maxWidth));
}

function header(ctx, title, sub, height) {
  ctx.fillStyle = C.primary;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(60, 800);
  ctx.fillText(fit(ctx, title, WIDTH - 2 * PAD), PAD, 110);
  ctx.font = font(40, 500);
  ctx.globalAlpha = 0.92;
  ctx.fillText(fit(ctx, sub, WIDTH - 2 * PAD), PAD, 172);
  ctx.globalAlpha = 1;
}

function footer(ctx, y) {
  ctx.fillStyle = C.soft;
  ctx.fillRect(0, y, WIDTH, 110);
  ctx.fillStyle = C.muted;
  ctx.font = font(34, 600);
  ctx.textAlign = 'center';
  ctx.fillText(FOOTER, WIDTH / 2, y + 68);
  ctx.textAlign = 'left';
}

const dot = (ctx, x, y, r, color) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
};

const HEAD = 230;
const DAY_H = 88;
const ROW_H = 92;
const LINE_H = 54;
const COMMENT_H = 44; // строка комментария кружка (решение 118)
const FOOT = 110;
const TITLE_X = PAD + 170;

/** Строки названий занятий (до двух) — от них зависит высота картинки. */
function layout(ctx, plan) {
  ctx.font = font(44, 600);
  return plan.days.map((d) => d.lessons.map((l) => wrap(ctx, l.title, WIDTH - TITLE_X - PAD, 2)));
}

/** Высота картинки недели. */
export function weekHeight(plan, titles = plan.days.map((d) => d.lessons.map(() => ['']))) {
  const rows = plan.days.reduce((n, d, di) => n + d.lessons.reduce((m, l, li) => m + ROW_H
    + (titles[di][li].length - 1) * LINE_H + (l.comment ? COMMENT_H : 0), 0), 0);
  const body = plan.days.length ? plan.days.length * DAY_H + rows + 24 : 160;
  return HEAD + body + FOOT;
}

/** Расписание недели: по дням — время, кружок (до двух строк), ребёнок (точка его цвета), кабинет или место. */
export function drawWeek(canvas, plan) {
  canvas.width = WIDTH;
  const titles = layout(canvas.getContext('2d'), plan);
  canvas.height = weekHeight(plan, titles);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  header(ctx, 'Расписание на неделю', plan.period, HEAD - 20);
  let y = HEAD;
  if (!plan.days.length) {
    ctx.fillStyle = C.muted;
    ctx.font = font(42, 500);
    ctx.fillText('На этой неделе занятий нет', PAD, y + 90);
    y += 160;
  }
  plan.days.forEach((day, di) => {
    ctx.fillStyle = C.text;
    ctx.font = font(44, 800);
    ctx.fillText(day.label, PAD, y + 62);
    y += DAY_H;
    day.lessons.forEach((l, li) => {
      ctx.fillStyle = C.text;
      ctx.font = font(44, 700);
      ctx.fillText(l.time, PAD, y + 50);
      ctx.font = font(44, 600);
      titles[di][li].forEach((line, i) => ctx.fillText(line, TITLE_X, y + 50 + i * LINE_H));
      const extra = (titles[di][li].length - 1) * LINE_H;
      dot(ctx, TITLE_X + 12, y + 76 + extra, 11, l.color);
      ctx.fillStyle = C.muted;
      ctx.font = font(34, 400);
      ctx.fillText(fit(ctx, [l.child, l.where].filter(Boolean).join(' · '), WIDTH - TITLE_X - 36 - PAD), TITLE_X + 36, y + 88 + extra);
      if (l.comment) {
        ctx.font = `italic ${font(32, 400)}`;
        ctx.fillText(fit(ctx, l.comment, WIDTH - TITLE_X - 36 - PAD), TITLE_X + 36, y + 88 + extra + COMMENT_H);
      }
      y += ROW_H + extra + (l.comment ? COMMENT_H : 0);
    });
    ctx.fillStyle = C.line;
    ctx.fillRect(PAD, y + 8, WIDTH - 2 * PAD, 2);
  });
  footer(ctx, canvas.height - FOOT);
  return canvas;
}

/** Карточка оплаты 1080×1080: когда, что, сколько, ребёнок, срок. */
export function drawPayment(canvas, card) {
  canvas.width = WIDTH;
  canvas.height = WIDTH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, WIDTH, WIDTH);
  header(ctx, card.when, 'Напоминание об оплате', 210);
  let y = 330;
  ctx.fillStyle = C.text;
  ctx.font = font(68, 800);
  for (const line of wrap(ctx, card.title, WIDTH - 2 * PAD, 2)) {
    ctx.fillText(line, PAD, y);
    y += 84;
  }
  y += 46;
  ctx.font = font(96, 800);
  ctx.fillStyle = C.primary;
  ctx.fillText(card.amount, PAD, y);
  y += 110;
  if (card.child) {
    dot(ctx, PAD + 16, y - 16, 16, card.color);
    ctx.fillStyle = C.text;
    ctx.font = font(48, 600);
    ctx.fillText(fit(ctx, card.child, WIDTH - 2 * PAD - 50), PAD + 50, y);
    y += 90;
  }
  ctx.fillStyle = C.muted;
  ctx.font = font(48, 500);
  ctx.fillText(card.due, PAD, y);
  footer(ctx, WIDTH - FOOT);
  return canvas;
}

/** Высота карточки занятия: не меньше квадрата, длинные поля добавляют строки. */
function lessonLayout(ctx, card) {
  ctx.font = font(68, 800);
  const title = wrap(ctx, card.title, WIDTH - 2 * PAD, 2);
  ctx.font = font(44, 500);
  const rows = card.rows.map(([label, value]) => [label, wrap(ctx, value, WIDTH - 2 * PAD, label === 'Комментарий' ? 3 : 2)]);
  const body = 330 + title.length * 84 + (card.child ? 100 : 20) + rows.reduce((n, [, lines]) => n + 52 + lines.length * 58 + 30, 0);
  return { title, rows, height: Math.max(WIDTH, body + 40 + FOOT) };
}

/** Карточка занятия (решение 119): день и время, название, ребёнок, поля кружка. */
export function drawLesson(canvas, card) {
  canvas.width = WIDTH;
  const { title, rows, height } = lessonLayout(canvas.getContext('2d'), card);
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, WIDTH, height);
  header(ctx, card.when, card.kind ?? 'Занятие', 210);
  let y = 330;
  ctx.fillStyle = C.text;
  ctx.font = font(68, 800);
  for (const line of title) { ctx.fillText(line, PAD, y); y += 84; }
  if (card.child) {
    dot(ctx, PAD + 16, y - 2, 16, card.color);
    ctx.fillStyle = C.text;
    ctx.font = font(48, 600);
    ctx.fillText(fit(ctx, card.child, WIDTH - 2 * PAD - 50), PAD + 50, y + 14);
    y += 100;
  } else y += 20;
  for (const [label, lines] of rows) {
    ctx.fillStyle = C.muted;
    ctx.font = font(34, 600);
    ctx.fillText(label, PAD, y + 34);
    y += 52;
    ctx.fillStyle = C.text;
    ctx.font = font(44, 500);
    for (const line of lines) { ctx.fillText(line, PAD, y + 44); y += 58; }
    y += 30;
  }
  footer(ctx, height - FOOT);
  return canvas;
}

/** PNG в base64 (без префикса data:). */
export const toBase64Png = (canvas) => canvas.toDataURL('image/png').split(',')[1];
