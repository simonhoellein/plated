import { h, icon } from '../lib/dom.js';
import { placeAtAnchor } from './contextMenu.js';

let closeOpen = null;
let nextId = 0;

export function closeUnitSuggestions() {
  closeOpen?.();
}

export function unitSuggestions(input, getUnits) {
  const id = `unit-suggestions-${++nextId}`;
  const button = h('button', {
    type: 'button',
    class: 'unit-suggestions-toggle',
    tabindex: '-1',
    'aria-label': input.getAttribute('aria-label'),
  }, icon('down', 'ico select-chevron'));
  const wrap = h('div', { class: 'unit-field' }, input, button);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');

  let menu = null;
  let active = -1;
  let choosing = false;

  function close() {
    if (!menu) return;
    menu.remove();
    menu = null;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('scroll', scroll, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('blur', close);
    if (closeOpen === close) closeOpen = null;
  }

  function outside(event) {
    if (!wrap.contains(event.target) && !menu?.contains(event.target)) close();
  }

  function scroll(event) {
    if (!menu?.contains(event.target)) close();
  }

  function choose(value) {
    close();
    input.focus();
    if (input.value === value) return;
    input.value = value;
    choosing = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    choosing = false;
  }

  function show(all = false) {
    const query = all ? '' : input.value.toLocaleLowerCase();
    const units = getUnits().filter((unit) => unit.toLocaleLowerCase().includes(query));
    if (!units.length) {
      close();
      return;
    }
    if (!menu) {
      closeUnitSuggestions();
      menu = h('div', { id, class: 'ctx-menu select-menu unit-suggestions', role: 'listbox' });
      document.body.append(menu);
      closeOpen = close;
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('scroll', scroll, true);
      window.addEventListener('resize', close);
      window.addEventListener('blur', close);
      input.setAttribute('aria-expanded', 'true');
    }
    active = -1;
    input.removeAttribute('aria-activedescendant');
    menu.replaceChildren(...units.map((unit, index) => {
      const option = h('div', { id: `${id}-${index}`, class: 'ctx-item', role: 'option', 'aria-selected': 'false' },
        h('span', { class: 'ctx-label' }, unit));
      option.addEventListener('pointerdown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(unit));
      return option;
    }));
    menu.classList.remove('up');
    placeAtAnchor(menu, wrap.getBoundingClientRect());
  }

  input.addEventListener('input', () => {
    if (!choosing) show();
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!menu) show(true);
      if (!menu) return;
      event.preventDefault();
      event.stopPropagation();
      const options = [...menu.children];
      active = active < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options.forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
      input.setAttribute('aria-activedescendant', options[active].id);
      options[active].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && menu && active >= 0) {
      event.preventDefault();
      event.stopPropagation();
      choose(menu.children[active].textContent);
    } else if (event.key === 'Escape' && menu) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      close();
    }
  });
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    input.focus();
    if (menu) close();
    else show(true);
  });
  return wrap;
}
