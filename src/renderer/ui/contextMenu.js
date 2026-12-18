// A context menu in the app's own style. Items:
//   { label, icon?, swatch?, font?, shortcut?, checked?, disabled?, danger?, onSelect?, submenu?: [items] }
//   'separator'
// Keyboard: arrow keys move, Enter or Space picks, ArrowRight opens a submenu, ArrowLeft or
// Escape closes it, Tab or a click outside closes the whole menu, typing jumps to the first item
// starting with the typed letters. Focus returns to `returnFocus`.
// The 'select' variant is the list of a dropdown: swatch or icon in front, a check behind the
// chosen item, opened at the checked item and scrolling when it is long.

import { h, icon } from '../lib/dom.js';

let open = null;

export function closeContextMenu() {
  if (!open) return;
  const { menus, returnFocus, cleanup, onClose } = open;
  open = null;
  menus.forEach((m) => m.remove());
  cleanup();
  onClose?.();
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
}

function itemsOf(menu) {
  return [...menu.querySelectorAll(':scope > .ctx-item:not([aria-disabled="true"])')];
}

function focusItem(menu, index) {
  const items = itemsOf(menu);
  if (!items.length) return;
  items[(index + items.length) % items.length].focus();
}

let typed = '';
let typedAt = 0;

// Moves focus to the next item whose label starts with the typed letters.
function typeahead(menu, key, current) {
  const now = Date.now();
  typed = now - typedAt > 700 ? key.toLowerCase() : typed + key.toLowerCase();
  typedAt = now;
  const items = itemsOf(menu);
  const start = Math.max(0, items.indexOf(current) + (typed.length === 1 ? 1 : 0));
  const ordered = [...items.slice(start), ...items.slice(0, start)];
  ordered.find((n) => n.querySelector('.ctx-label')?.textContent.trim().toLowerCase().startsWith(typed))?.focus();
}

function isTypeahead(e) {
  return e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
}

// Opens below the anchor rect, or above it when there is more room there; scrolls if neither fits.
export function placeAtAnchor(menu, anchor) {
  const margin = 6;
  const gap = 4;
  const { innerWidth: vw, innerHeight: vh } = window;
  menu.style.minWidth = `${Math.round(anchor.width)}px`;
  menu.style.maxWidth = `${Math.max(320, Math.round(anchor.width))}px`;
  const below = vh - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  const natural = menu.scrollHeight + 2;
  const up = natural > below && above > below;
  const room = Math.min(up ? above : below, 440);
  menu.style.maxHeight = `${Math.floor(room)}px`;
  const rect = menu.getBoundingClientRect();
  const top = up ? anchor.top - gap - rect.height : anchor.bottom + gap;
  const left = Math.min(anchor.left, vw - rect.width - margin);
  menu.style.left = `${Math.max(margin, left)}px`;
  menu.style.top = `${Math.max(margin, top)}px`;
  if (up) menu.classList.add('up');
}

function place(menu, x, y, avoid = null) {
  const margin = 6;
  const { innerWidth: vw, innerHeight: vh } = window;
  const rect = menu.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + rect.width > vw - margin) left = avoid ? avoid.left - rect.width + 2 : vw - rect.width - margin;
  if (top + rect.height > vh - margin) top = Math.max(margin, vh - rect.height - margin);
  menu.style.left = `${Math.max(margin, left)}px`;
  menu.style.top = `${Math.max(margin, top)}px`;
}

function closeSubmenusAfter(level) {
  while (open && open.menus.length > level + 1) {
    const sub = open.menus.pop();
    sub.remove();
  }
  open?.menus[level]?.querySelectorAll('.ctx-item[aria-expanded="true"]').forEach((n) => n.setAttribute('aria-expanded', 'false'));
}

function openSubmenu(item, items, level, focusFirst) {
  closeSubmenusAfter(level);
  item.setAttribute('aria-expanded', 'true');
  const sub = buildMenu(items, level + 1, item.textContent);
  sub.opener = item;
  open.container.append(sub);
  open.menus.push(sub);
  const r = item.getBoundingClientRect();
  place(sub, r.right - 2, r.top - 5, r);
  if (focusFirst) focusItem(sub, 0);
}

function selectItemParts(it, hasLead) {
  const lead = it.swatch !== undefined ? h('span', { class: `ctx-swatch${it.swatch ? '' : ' empty'}`, style: { background: it.swatch || 'transparent' } })
    : it.icon ? icon(it.icon) : null;
  return [
    hasLead ? h('span', { class: 'ctx-lead' }, lead) : null,
    h('span', { class: 'ctx-label', style: it.font ? { fontFamily: it.font } : null }, it.label),
    it.checked ? icon('check', 'ico ctx-check') : null,
  ];
}

function menuItemParts(it, hasChecks) {
  return [
    hasChecks ? h('span', { class: 'ctx-lead' },
      it.swatch !== undefined ? h('span', { class: 'ctx-swatch', style: { background: it.swatch || 'transparent' } })
        : it.checked ? icon('check', 'ico ctx-check') : null) : null,
    it.icon ? icon(it.icon) : null,
    h('span', { class: 'ctx-label' }, it.label),
    it.swatch !== undefined && it.checked ? icon('check', 'ico ctx-check') : null,
    it.shortcut ? h('span', { class: 'ctx-shortcut' }, it.shortcut) : null,
    it.submenu ? icon('right', 'ico ctx-arrow') : null,
  ];
}

function buildMenu(items, level, label, variant = 'menu') {
  const isSelect = variant === 'select';
  const menu = h('div', { class: `ctx-menu${isSelect ? ' select-menu' : ''}`, role: 'menu', 'aria-label': label, tabindex: '-1' });
  const hasChecks = items.some((it) => it !== 'separator' && (it.checked !== undefined || it.swatch));
  const hasLead = items.some((it) => it !== 'separator' && (it.swatch !== undefined || it.icon));
  for (const it of items) {
    if (it === 'separator') {
      menu.append(h('div', { class: 'ctx-sep', role: 'separator' }));
      continue;
    }
    const role = it.checked !== undefined ? 'menuitemradio' : 'menuitem';
    const node = h('div', {
      class: `ctx-item${it.danger ? ' danger' : ''}`,
      role,
      tabindex: '-1',
      'aria-disabled': it.disabled ? 'true' : null,
      'aria-checked': it.checked !== undefined ? String(Boolean(it.checked)) : null,
      'aria-haspopup': it.submenu ? 'menu' : null,
      'aria-expanded': it.submenu ? 'false' : null,
    },
    isSelect ? selectItemParts(it, hasLead) : menuItemParts(it, hasChecks));

    const activate = (byKey) => {
      if (it.disabled) return;
      if (it.submenu) {
        openSubmenu(node, it.submenu, level, byKey);
        return;
      }
      closeContextMenu();
      it.onSelect?.();
    };
    node.addEventListener('click', () => activate(false));
    node.addEventListener('mouseenter', () => {
      if (it.disabled) return;
      node.focus({ preventScroll: true });
      if (it.submenu) openSubmenu(node, it.submenu, level, false);
      else closeSubmenusAfter(level);
    });
    node.addEventListener('keydown', (e) => {
      const list = itemsOf(menu);
      const i = list.indexOf(node);
      if (e.key === 'ArrowDown') focusItem(menu, i + 1);
      else if (e.key === 'ArrowUp') focusItem(menu, i - 1);
      else if (e.key === 'Home') focusItem(menu, 0);
      else if (e.key === 'End') focusItem(menu, list.length - 1);
      else if (e.key === 'Enter' || e.key === ' ') activate(true);
      else if (e.key === 'ArrowRight' && it.submenu) activate(true);
      else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && level > 0) {
        const { opener } = menu;
        closeSubmenusAfter(level - 1);
        opener?.focus();
      } else if (e.key === 'Escape' || e.key === 'Tab') closeContextMenu();
      else if (isTypeahead(e)) typeahead(menu, e.key, node);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    menu.append(node);
  }
  return menu;
}

export function contextMenuOpenFor(node) {
  return Boolean(open && node && open.owner === node);
}

// Opens a menu at viewport coordinates x/y, or along the `anchor` element. `byKeyboard`
// focuses the first item, or the checked one in a 'select' menu. Inside an open modal dialog
// the menu is put into the dialog, which sits above everything else.
export function openContextMenu({ x, y, anchor = null, items, label = '', returnFocus = null, byKeyboard = false, onClose = null, variant = 'menu' }) {
  closeContextMenu();
  const container = anchor?.closest('dialog[open]') || document.body;
  const menu = buildMenu(items, 0, label, variant);
  container.append(menu);
  if (anchor) placeAtAnchor(menu, anchor.getBoundingClientRect());
  else place(menu, x, y);
  const onDown = (e) => {
    // A press on the anchor is left to its own click handler, which toggles the menu.
    if (!open?.menus.some((m) => m.contains(e.target)) && !anchor?.contains(e.target)) closeContextMenu();
  };
  const dismiss = () => closeContextMenu();
  const onScroll = (e) => {
    if (!open?.menus.some((m) => m.contains(e.target))) closeContextMenu();
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', dismiss);
  window.addEventListener('resize', dismiss);
  document.addEventListener('scroll', onScroll, true);
  open = {
    menus: [menu],
    container,
    owner: anchor,
    returnFocus,
    onClose,
    cleanup() {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
      document.removeEventListener('scroll', onScroll, true);
    },
  };
  const checked = variant === 'select' ? itemsOf(menu).findIndex((n) => n.getAttribute('aria-checked') === 'true') : -1;
  if (checked >= 0) {
    const node = itemsOf(menu)[checked];
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
  } else if (byKeyboard) focusItem(menu, 0);
  else menu.focus({ preventScroll: true });
  menu.addEventListener('keydown', (e) => {
    if (e.target !== menu) return;
    if (e.key === 'ArrowDown' || e.key === 'Home') focusItem(menu, 0);
    else if (e.key === 'ArrowUp' || e.key === 'End') focusItem(menu, -1);
    else if (e.key === 'Escape' || e.key === 'Tab') closeContextMenu();
    else if (isTypeahead(e)) typeahead(menu, e.key, null);
    else return;
    e.preventDefault();
  });
}
