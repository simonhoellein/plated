import { h, fill, icon, iconButton } from '../lib/dom.js';
import { state, on, emit, entry, select, newRecipe, setOrderProvider, updateSettings } from '../lib/store.js';
import { sortRecipes, categoryName, categoryColor, recipeTitle, searchText } from '../../shared/model.js';
import { api } from '../lib/api.js';
import { toast } from './dialogs.js';
import { openContextMenu } from './contextMenu.js';
import { syncChip } from './sync.js';
import {
  confirmDelete, duplicate, rename, setCategory, setType, printOnly, togglePrint, exportPdf, exportRecipeFile, reveal, copyShareLink,
} from './actions.js';

const root = () => document.getElementById('panel-recipes');
let listEl = null;
let countEl = null;
let searchEl = null;
let footEl = null;

// Local folder: the file manager. Nextcloud: its web interface. Plain WebDAV: nothing.
function revealKind() {
  return state.storage ? state.storage.reveal : 'folder';
}

function filtered() {
  const { q, type, category } = state.filter;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const known = new Set(state.settings.categories.map((c) => c.id));
  return state.library.filter(({ recipe }) => {
    if (type !== 'all' && recipe.type !== type) return false;
    if (category === '__none' && known.has(recipe.category)) return false;
    if (category && category !== '__none' && recipe.category !== category) return false;
    if (!words.length) return true;
    const text = searchText(recipe);
    return words.every((w) => text.includes(w));
  });
}

function sorted() {
  return sortRecipes(filtered(), state.settings.categories, (e) => e.recipe);
}

let renaming = null;

export function renderList() {
  if (!listEl || renaming) return;
  const t = state.t;
  const focusedId = listEl.contains(document.activeElement) ? document.activeElement.closest('.recipe-item')?.dataset.id : null;
  const entries = sorted();
  countEl.textContent = String(state.library.filter((e) => e.file || e.recipe.id === state.currentId).length);
  listEl.replaceChildren();
  if (!state.library.length) {
    listEl.append(h('div', { class: 'library-empty' }, t('library.empty')));
    return;
  }
  if (!entries.length) {
    listEl.append(h('div', { class: 'library-empty' }, t('library.noMatch')));
    return;
  }
  let group = null;
  for (const { recipe, file } of entries) {
    const cat = categoryName(state.settings.categories, recipe.category) || t('library.noCategory');
    const color = categoryColor(state.settings.categories, recipe.category);
    if (cat !== group) {
      group = cat;
      listEl.append(h('div', { class: 'list-group' }, h('span', { class: 'cat-dot', style: { background: color || 'transparent' } }), h('span', {}, cat)));
    }
    const title = recipeTitle(recipe);
    const sub = [t(`type.${recipe.type}`), recipe.portions.amount && `${recipe.portions.amount} ${recipe.portions.label || t('editor.portions')}`, recipe.owner]
      .filter(Boolean).join(' · ');
    listEl.append(h('button', {
      type: 'button',
      class: `recipe-item${recipe.id === state.currentId ? ' active' : ''}${title ? '' : ' untitled'}`,
      'aria-current': recipe.id === state.currentId ? 'true' : null,
      dataset: { id: recipe.id },
      title: file || '',
      style: color ? { '--cat': color } : null,
      onclick: () => select(recipe.id),
    }, icon(recipe.type === 'baking' ? 'whisk' : 'pot'), h('span', { class: 'txt' }, h('strong', {}, title || t('state.untitled')), h('small', {}, sub))));
  }
  listEl.querySelector('.recipe-item.active')?.scrollIntoView({ block: 'nearest' });
  if (focusedId) itemEl(focusedId)?.focus({ preventScroll: true });
}

function itemEl(id) {
  return listEl?.querySelector(`.recipe-item[data-id="${CSS.escape(id)}"]`) || null;
}

function recipeOf(id) {
  return id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe;
}

// Renames in place: the list row turns into a text field. Enter or leaving the field keeps
// the new title, Escape cancels.
export function startRename(id) {
  const btn = itemEl(id);
  const recipe = recipeOf(id);
  if (!btn || !recipe) return;
  const t = state.t;
  renaming = id;
  const input = h('input', {
    type: 'text',
    class: 'rename-input',
    value: recipe.title,
    placeholder: t('state.untitled'),
    'aria-label': t('ctx.renameLabel'),
    maxlength: 200,
  });
  const row = h('div', { class: 'recipe-item renaming', style: btn.getAttribute('style') ? { cssText: btn.getAttribute('style') } : null },
    icon(recipe.type === 'baking' ? 'whisk' : 'pot'), input);
  btn.replaceWith(row);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    renaming = null;
    if (commit) rename(id, input.value);
    renderList();
    itemEl(id)?.focus({ preventScroll: true });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  input.addEventListener('blur', () => finish(true));
}

function menuItems(id) {
  const t = state.t;
  const e = entry(id);
  const recipe = recipeOf(id);
  const cats = state.settings.categories;
  const known = cats.some((c) => c.id === recipe.category);
  const inPrint = state.printSelection.has(id);
  const typeItem = (type) => ({ label: t(`type.${type}`), checked: recipe.type === type, onSelect: () => setType(id, type) });
  return [
    id !== state.currentId ? { label: t('ctx.open'), icon: 'file', onSelect: () => select(id) } : null,
    { label: t('ctx.rename'), icon: 'edit', shortcut: 'F2', onSelect: () => startRename(id) },
    {
      label: t('ctx.category'),
      icon: 'tag',
      submenu: [
        ...cats.map((c) => ({ label: c.name, swatch: c.color, checked: recipe.category === c.id, onSelect: () => setCategory(id, c.id) })),
        { label: t('editor.noCategory'), swatch: '', checked: !known, onSelect: () => setCategory(id, '') },
        'separator',
        { label: t('editor.editCategories'), onSelect: () => {
          emit('settings-tab', 'library');
          emit('open-panel', 'settings');
        } },
      ],
    },
    { label: t('ctx.type'), icon: recipe.type === 'baking' ? 'whisk' : 'pot', submenu: [typeItem('cooking'), typeItem('baking')] },
    { label: t('ctx.duplicate'), icon: 'copy', onSelect: () => duplicate(id) },
    'separator',
    { label: t('ctx.print'), icon: 'print', onSelect: () => printOnly(id) },
    { label: t(inPrint ? 'ctx.removeFromPrint' : 'ctx.addToPrint'), icon: inPrint ? 'minus' : 'plus', onSelect: () => togglePrint(id) },
    { label: t('ctx.exportPdf'), icon: 'pdf', onSelect: () => exportPdf(id) },
    { label: t('ctx.exportFile'), icon: 'file', onSelect: () => exportRecipeFile(id) },
    { label: t('ctx.share'), icon: 'link', onSelect: () => copyShareLink(id) },
    'separator',
    revealKind() === 'web'
      ? { label: t('storage.openWeb'), icon: 'external', disabled: !e?.file, onSelect: () => reveal(id) }
      : { label: t('ctx.reveal'), icon: 'folder', disabled: !e?.file || !revealKind(), onSelect: () => reveal(id) },
    'separator',
    { label: t('ctx.delete'), icon: 'trash', danger: true, shortcut: t('ctx.deleteKey'), onSelect: () => confirmDelete(id) },
  ].filter(Boolean);
}

function showMenu(btn, x, y, byKeyboard) {
  const id = btn.dataset.id;
  btn.classList.add('ctx-target');
  openContextMenu({
    x,
    y,
    items: menuItems(id),
    label: state.t('ctx.menuLabel', { title: recipeTitle(recipeOf(id), state.t('state.untitled')) }),
    returnFocus: byKeyboard ? btn : null,
    byKeyboard,
    onClose: () => itemEl(id)?.classList.remove('ctx-target'),
  });
}

function onContextMenu(e) {
  const btn = e.target.closest('.recipe-item[data-id]');
  if (!btn) return;
  e.preventDefault();
  showMenu(btn, e.clientX, e.clientY, false);
}

function onListKeydown(e) {
  const btn = e.target.closest('.recipe-item[data-id]');
  if (!btn || e.target !== btn) return;
  const id = btn.dataset.id;
  if (e.key === 'F2') startRename(id);
  else if (e.key === 'Delete') confirmDelete(id);
  else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    const r = btn.getBoundingClientRect();
    showMenu(btn, r.left + 24, r.bottom - 4, true);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const items = [...listEl.querySelectorAll('.recipe-item[data-id]')];
    items[items.indexOf(btn) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  } else return;
  e.preventDefault();
}

async function importFiles() {
  try {
    const list = await api.importRecipes();
    if (list.length) toast(state.t('toast.imported', { n: list.length }), 'success');
  } catch (err) {
    toast(state.t('toast.error', { error: err.message }), 'error');
  }
}

export function focusSearch() {
  searchEl?.focus();
  searchEl?.select();
}

export function buildLibrary() {
  const t = state.t;
  const f = state.filter;
  const typeButtons = ['all', 'cooking', 'baking'].map((type) => h('button', {
    type: 'button',
    class: f.type === type ? 'active' : '',
    'aria-pressed': String(f.type === type),
    onclick: () => {
      state.filter.type = type;
      buildLibrary();
    },
  }, type === 'all' ? t('library.all') : t(`type.${type}`)));

  searchEl = h('input', {
    type: 'search',
    value: f.q,
    placeholder: t('library.search'),
    'aria-label': t('library.search'),
    oninput: (e) => {
      state.filter.q = e.target.value;
      renderList();
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        const first = listEl.querySelector('.recipe-item');
        if (first) select(first.dataset.id);
      }
    },
  });

  const categorySelect = h('select', {
    'aria-label': t('editor.category'),
    onchange: (e) => {
      state.filter.category = e.target.value;
      renderList();
    },
  },
  h('option', { value: '', selected: !f.category, dataset: { icon: 'tag' } }, t('library.allCategories')),
  state.settings.categories.map((c) => h('option', { value: c.id, selected: f.category === c.id, dataset: { swatch: c.color } }, c.name)),
  h('option', { value: '__none', selected: f.category === '__none', dataset: { swatch: '' } }, t('library.noCategory')));

  countEl = h('span', { class: 'badge' });
  listEl = h('div', { class: 'recipe-list', role: 'list', oncontextmenu: onContextMenu, onkeydown: onListKeydown });

  fill(root(),
    h('header', { class: 'panel-head row' },
      h('h2', {}, t('library.title'), countEl),
      iconButton('sidebar', t('library.collapse'), { onclick: () => updateSettings({ ui: { ...state.settings.ui, libraryCollapsed: true } }) })),
    h('div', { class: 'library-tools' },
      h('div', { class: 'input-icon' }, icon('search'), searchEl),
      h('div', { class: 'segmented' }, typeButtons),
      categorySelect),
    listEl,
    footEl = h('footer', { class: 'library-foot' }),
  );
  renderFooter();
  renderList();
}

function renderFooter() {
  if (!footEl) return;
  const t = state.t;
  const reveal = () => api.revealLibrary().catch((err) => toast(err.message, 'error'));
  const kind = revealKind();
  footEl.replaceChildren(...[
    h('button', { type: 'button', class: 'grow', onclick: newRecipe }, icon('plus'), t('library.new')),
    syncChip(),
    iconButton('import', t('library.import'), { onclick: importFiles }),
    kind === 'web' ? iconButton('external', t('storage.openWeb'), { onclick: reveal }) : null,
    kind === 'folder' ? iconButton('folder', t('library.reveal'), { onclick: reveal }) : null,
  ].filter(Boolean));
}

setOrderProvider(() => sorted().map((e) => e.recipe.id));

on('library', renderList);
on('selection', renderList);
on('storage', renderFooter);
