// Цвет ребёнка (решение 88): точка рядом с именем и полоса слева у строки.
// Цвет только помогает глазу — имя ребёнка показывается всегда.

import { h } from '../ui/dom.js';

export function childDot(child) {
  return child ? h('span', { class: ['child-dot', `child-dot--${child.color}`], 'aria-hidden': 'true' }) : null;
}

/** Класс строки с полосой цвета ребёнка. */
export function childTone(child) {
  return child ? ['child-tone', `child--${child.color}`] : [];
}
