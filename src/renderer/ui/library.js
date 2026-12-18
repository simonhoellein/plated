import { h, fill, icon, iconButton } from '../lib/dom.js';
import { state, on, select, newRecipe, setOrderProvider, updateSettings } from '../lib/store.js';
import { sortRecipes, categoryName, categoryColor, recipeTitle, searchText } from '../../shared/model.js';
import { api } from '../lib/api.js';
import { toast } from './dialogs.js';

const root = () => document.getElementById('panel-recipes');
let listEl = null;
let countEl = null;
let searchEl = null;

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

export function renderList() {
  if (!listEl) return;
  const t = state.t;
  const entries = sorted();
  countEl.textContent = String(state.library.filter((e) => e.file || e.recipe.id === state.currentId).length);
  listEl.replaceChildren();
  if (!state.library.length) {
    listEl.append(h('div', { class: 'library-empty' },
      h('div', {}, t('library.empty')),
      h('button', { type: 'button', onclick: loadExamples }, icon('file'), t('library.examples'))));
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
    const sub = [t(`type.${recipe.type}`), recipe.portions.amount && `${recipe.portions.amount} ${recipe.portions.label || t('editor.portions')}`]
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
}

async function loadExamples() {
  try {
    const list = await api.importExamples();
    toast(state.t('toast.imported', { n: list.length }), 'success');
  } catch (err) {
    toast(state.t('toast.error', { error: err.message }), 'error');
  }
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
  h('option', { value: '', selected: !f.category }, t('library.allCategories')),
  state.settings.categories.map((c) => h('option', { value: c.id, selected: f.category === c.id }, c.name)),
  h('option', { value: '__none', selected: f.category === '__none' }, t('library.noCategory')));

  countEl = h('span', { class: 'badge' });
  listEl = h('div', { class: 'recipe-list', role: 'list' });

  fill(root(),
    h('header', { class: 'panel-head row' },
      h('h2', {}, t('library.title'), countEl),
      iconButton('sidebar', t('library.collapse'), { onclick: () => updateSettings({ ui: { ...state.settings.ui, libraryCollapsed: true } }) })),
    h('div', { class: 'library-tools' },
      h('div', { class: 'input-icon' }, icon('search'), searchEl),
      h('div', { class: 'segmented' }, typeButtons),
      categorySelect),
    listEl,
    h('footer', { class: 'library-foot' },
      h('button', { type: 'button', class: 'grow', onclick: newRecipe }, icon('plus'), t('library.new')),
      iconButton('import', t('library.import'), { onclick: importFiles }),
      iconButton('folder', t('library.reveal'), { onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')) })),
  );
  renderList();
}

setOrderProvider(() => sorted().map((e) => e.recipe.id));

on('library', renderList);
on('selection', renderList);
