// A context menu in the app's own style. Items:
//   { label, icon?, swatch?, shortcut?, checked?, disabled?, danger?, onSelect?, submenu?: [items] }
//   'separator'
// Keyboard: arrow keys move, Enter or Space picks, ArrowRight opens a submenu, ArrowLeft or
// Escape closes it, Tab or a click outside closes the whole menu. Focus returns to `returnFocus`.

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
  document.body.append(sub);
  open.menus.push(sub);
  const r = item.getBoundingClientRect();
  place(sub, r.right - 2, r.top - 5, r);
  if (focusFirst) focusItem(sub, 0);
}

function buildMenu(items, level, label) {
  const menu = h('div', { class: 'ctx-menu', role: 'menu', 'aria-label': label, tabindex: '-1' });
  const hasChecks = items.some((it) => it !== 'separator' && (it.checked !== undefined || it.swatch));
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
    hasChecks ? h('span', { class: 'ctx-lead' },
      it.swatch !== undefined ? h('span', { class: 'ctx-swatch', style: { background: it.swatch || 'transparent' } })
        : it.checked ? icon('check', 'ico ctx-check') : null) : null,
    it.icon ? icon(it.icon) : null,
    h('span', { class: 'ctx-label' }, it.label),
    it.swatch !== undefined && it.checked ? icon('check', 'ico ctx-check') : null,
    it.shortcut ? h('span', { class: 'ctx-shortcut' }, it.shortcut) : null,
    it.submenu ? icon('right', 'ico ctx-arrow') : null);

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
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    menu.append(node);
  }
  return menu;
}

// Opens a menu at viewport coordinates x/y. `byKeyboard` focuses the first item.
export function openContextMenu({ x, y, items, label = '', returnFocus = null, byKeyboard = false, onClose = null }) {
  closeContextMenu();
  const menu = buildMenu(items, 0, label);
  document.body.append(menu);
  place(menu, x, y);
  const onDown = (e) => {
    if (!open?.menus.some((m) => m.contains(e.target))) closeContextMenu();
  };
  const dismiss = () => closeContextMenu();
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', dismiss);
  window.addEventListener('resize', dismiss);
  document.addEventListener('scroll', dismiss, true);
  open = {
    menus: [menu],
    returnFocus,
    onClose,
    cleanup() {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
      document.removeEventListener('scroll', dismiss, true);
    },
  };
  if (byKeyboard) focusItem(menu, 0);
  else menu.focus({ preventScroll: true });
  menu.addEventListener('keydown', (e) => {
    if (e.target !== menu) return;
    if (e.key === 'ArrowDown' || e.key === 'Home') focusItem(menu, 0);
    else if (e.key === 'ArrowUp' || e.key === 'End') focusItem(menu, -1);
    else if (e.key === 'Escape' || e.key === 'Tab') closeContextMenu();
    else return;
    e.preventDefault();
  });
}
