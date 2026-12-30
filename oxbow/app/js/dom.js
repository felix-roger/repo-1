/** Small DOM helpers. Text always goes in as text, never as HTML. */

export const $ = (id) => document.getElementById(id);

export function el(tag, { className, text, ...attributes } = {}, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** Fills a <dl> with [term, value] pairs. */
export function fillPairs(list, pairs) {
  list.replaceChildren(...pairs.map(([term, value]) => (
    el('div', {}, [el('dt', { text: term }), el('dd', { text: value })])
  )));
}

/** Wires a segmented control and returns a function that sets the pressed option. */
export function segmented(name, onSelect) {
  const buttons = [...document.querySelectorAll(`[data-segments="${name}"] button`)];
  for (const button of buttons) button.addEventListener('click', () => onSelect(button.dataset.value));
  return (value) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.value === value));
  };
}

export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
