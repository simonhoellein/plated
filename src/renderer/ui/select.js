// Dropdowns in the app's own style. Each <select> stays in the page, hidden, and keeps its value
// and its change and input events, so the panels read and write it as before. A button in front
// of it shows the chosen option and opens the list as a menu.
//
// Options can carry:
//   data-swatch="#hex"  a colour dot, e.g. a category ('' draws an empty ring)
//   data-icon="name"    an icon from the sprite
//   data-action         an entry that does something instead of being a value, listed after a divider
// The option's font-family is used for its label, so the font list previews the fonts.

import { h, icon, fill } from '../lib/dom.js';
import { openContextMenu, closeContextMenu, contextMenuOpenFor } from './contextMenu.js';

const VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
const INDEX = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

function leadFor(option) {
  if (option.dataset.swatch !== undefined) {
    return h('span', { class: `select-swatch${option.dataset.swatch ? '' : ' empty'}`, style: { background: option.dataset.swatch || 'transparent' } });
  }
  return option.dataset.icon ? icon(option.dataset.icon) : null;
}

// The name of the field: the select's aria-label, or the text of the label around it.
function fieldName(select) {
  const own = select.getAttribute('aria-label');
  if (own) return own;
  const label = select.closest('label');
  if (!label) return '';
  return [...label.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ').trim();
}

function menuItems(select, choose) {
  const items = [];
  let inActions = false;
  for (const option of select.options) {
    if (option.hidden) continue;
    const action = option.dataset.action !== undefined;
    if (action && !inActions && items.length) items.push('separator');
    inActions = action;
    items.push({
      label: option.textContent,
      swatch: option.dataset.swatch,
      icon: option.dataset.icon,
      font: option.style.fontFamily,
      checked: action ? undefined : option.selected,
      disabled: option.disabled,
      onSelect: () => choose(option.value),
    });
  }
  return items;
}

// `trigger`: an existing button to open the list from. It then keeps its own content.
export function enhanceSelect(select, { trigger = null } = {}) {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = 'true';
  const custom = Boolean(trigger);
  const lead = h('span', { class: 'select-lead' });
  const text = h('span', { class: 'select-value' });
  if (!custom) {
    trigger = h('button', { type: 'button', class: ['select-btn', select.className].filter(Boolean).join(' ') },
      lead, text, icon('down', 'ico select-chevron'));
    select.before(trigger);
  }
  select.className = 'select-native';
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');

  const sync = () => {
    const option = select.selectedOptions[0];
    const label = option?.textContent.trim() ?? '';
    const name = fieldName(select);
    trigger.disabled = select.disabled;
    trigger.setAttribute('aria-label', name && label ? `${name}: ${label}` : name || label);
    if (custom) return;
    fill(lead, option ? leadFor(option) : null);
    lead.hidden = !lead.firstChild;
    text.textContent = label;
    text.style.fontFamily = option?.style.fontFamily || '';
  };

  // Code that sets the value directly still updates the button.
  for (const [prop, desc] of [['value', VALUE], ['selectedIndex', INDEX]]) {
    Object.defineProperty(select, prop, {
      configurable: true,
      get() {
        return desc.get.call(this);
      },
      set(v) {
        desc.set.call(this, v);
        sync();
      },
    });
  }

  const choose = (value) => {
    if (VALUE.get.call(select) === value) return;
    VALUE.set.call(select, value);
    sync();
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const openList = () => {
    if (select.disabled) return;
    trigger.setAttribute('aria-expanded', 'true');
    openContextMenu({
      anchor: trigger,
      items: menuItems(select, choose),
      label: fieldName(select),
      returnFocus: trigger,
      byKeyboard: true,
      variant: 'select',
      onClose: () => trigger.setAttribute('aria-expanded', 'false'),
    });
  };

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    if (contextMenuOpenFor(trigger)) closeContextMenu();
    else openList();
  });
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openList();
    }
  });
  select.addEventListener('change', sync);
  select.addEventListener('focus', () => trigger.focus());
  new MutationObserver(sync).observe(select, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'selected', 'label', 'aria-label', 'data-swatch', 'data-icon'],
  });
  sync();
  if (document.activeElement === select) trigger.focus();
}

function enhanceWithin(node) {
  if (node.matches('select')) enhanceSelect(node);
  else node.querySelectorAll('select:not([data-enhanced])').forEach((s) => enhanceSelect(s));
}

// Enhances every select in the page now and whenever one is added.
export function enhanceAllSelects() {
  enhanceWithin(document.body);
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) enhanceWithin(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
