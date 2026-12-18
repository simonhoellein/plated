import { h, fill, icon, iconButton } from '../lib/dom.js';
import { state, updateSettings, on, updateRecipe, emit } from '../lib/store.js';
import { api } from '../lib/api.js';
import { categoryId, nextCategoryColor } from '../../shared/model.js';
import { DEFAULT_UNITS, normalizeUnits } from '../../shared/units.js';
import { chooseDialog, toast } from './dialogs.js';
import { updateUnitList } from './editor.js';

const root = () => document.getElementById('panel-settings');

function setCategories(categories) {
  updateSettings({ categories });
  emit('library');
  buildSettingsPanel();
}

async function removeCategory(index) {
  const t = state.t;
  const cats = state.settings.categories;
  const cat = cats[index];
  const users = state.library.filter((e) => e.recipe.category === cat.id);
  if (users.length) {
    const others = cats.filter((c) => c.id !== cat.id);
    const target = await chooseDialog({
      title: t('settings.remove'),
      text: t('settings.categoryInUse', { name: cat.name, n: users.length }),
      options: [{ value: '', label: t('editor.noCategory') }, ...others.map((c) => ({ value: c.id, label: c.name }))],
      ok: t('dialog.move'),
    });
    if (target === null) return;
    try {
      for (const e of users) {
        await updateRecipe(e.recipe.id, 'category', (r) => {
          r.category = target;
        });
      }
    } catch (err) {
      toast(t('toast.error', { error: err.message }), 'error');
      return;
    }
  }
  setCategories(cats.filter((_, i) => i !== index));
}

function moveCategory(index, delta) {
  const cats = [...state.settings.categories];
  const j = index + delta;
  if (j < 0 || j >= cats.length) return;
  [cats[index], cats[j]] = [cats[j], cats[index]];
  setCategories(cats);
}

function categoriesSection() {
  const t = state.t;
  const cats = state.settings.categories;
  const addInput = h('input', { type: 'text', placeholder: t('settings.categoryAdd'), maxlength: 60 });
  const add = () => {
    const name = addInput.value.trim();
    if (!name) return;
    setCategories([...cats, { id: categoryId(name, cats), name, color: nextCategoryColor(cats) }]);
    root().querySelector('.add-cat input')?.focus();
  };
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
  return [
    h('h3', {}, t('settings.categories')),
    cats.map((c, i) => h('div', { class: 'cat-row' },
      h('input', {
        type: 'color',
        value: c.color,
        title: t('settings.categoryColor', { name: c.name }),
        'aria-label': t('settings.categoryColor', { name: c.name }),
        onchange: (e) => {
          updateSettings({ categories: state.settings.categories.map((x) => (x.id === c.id ? { ...x, color: e.target.value } : x)) });
          emit('library');
        },
      }),
      h('input', {
        type: 'text',
        value: c.name,
        maxlength: 60,
        'aria-label': t('settings.categories'),
        onchange: (e) => {
          const name = e.target.value.trim();
          if (!name) {
            e.target.value = c.name;
            return;
          }
          updateSettings({ categories: state.settings.categories.map((x) => (x.id === c.id ? { ...x, name } : x)) });
          emit('library');
        },
      }),
      iconButton('up', t('settings.moveUp'), { disabled: i === 0, onclick: () => moveCategory(i, -1) }),
      iconButton('down', t('settings.moveDown'), { disabled: i === cats.length - 1, onclick: () => moveCategory(i, 1) }),
      iconButton('trash', t('settings.remove'), { class: 'icon ghost danger', onclick: () => removeCategory(i) }))),
    h('div', { class: 'add-row add-cat' }, addInput, h('button', { type: 'button', onclick: add }, icon('plus'), t('settings.add'))),
  ];
}

function unitsSection() {
  const t = state.t;
  const units = state.settings.units;
  const setUnits = (list) => {
    updateSettings({ units: normalizeUnits(list) });
    updateUnitList();
    buildSettingsPanel();
  };
  const addInput = h('input', { type: 'text', placeholder: t('settings.unitAdd'), maxlength: 24 });
  const add = () => {
    if (!addInput.value.trim()) return;
    setUnits([...units, addInput.value.trim()]);
    root().querySelector('.add-unit input')?.focus();
  };
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
  return [
    h('h3', {}, t('settings.units')),
    h('p', { class: 'hint' }, t('settings.unitsHint')),
    h('div', { class: 'unit-chips' }, units.map((u) => h('span', { class: 'unit-chip' }, u,
      iconButton('x', `${t('settings.remove')}: ${u}`, { onclick: () => setUnits(units.filter((x) => x !== u)) })))),
    h('div', { class: 'add-row add-unit' }, addInput, h('button', { type: 'button', onclick: add }, icon('plus'), t('settings.add'))),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'small ghost', onclick: () => setUnits(DEFAULT_UNITS) }, t('settings.resetUnits'))),
  ];
}

export function buildSettingsPanel() {
  const t = state.t;
  const s = state.settings;
  fill(root(),
    h('header', { class: 'panel-head' }, h('h2', {}, t('settings.title'))),
    h('h3', {}, t('settings.general')),
    h('label', {}, t('settings.language'), h('select', {
      onchange: (e) => updateSettings({ uiLanguage: e.target.value }),
    }, h('option', { value: 'de', selected: s.uiLanguage === 'de' }, 'Deutsch'), h('option', { value: 'en', selected: s.uiLanguage === 'en' }, 'English'))),
    h('label', {}, t('settings.author'), h('input', {
      type: 'text',
      value: s.author,
      maxlength: 120,
      placeholder: t('settings.authorPlaceholder'),
      onchange: (e) => updateSettings({ author: e.target.value }),
    })),

    h('h3', {}, t('settings.library')),
    h('div', { class: 'path-box' }, state.dir || s.libraryPath),
    h('div', { class: 'btn-row' },
      h('button', {
        type: 'button',
        class: 'small',
        onclick: async () => {
          try {
            const next = await api.chooseLibrary();
            if (!next) return;
            state.settings = { ...state.settings, libraryPath: next.libraryPath };
            emit('library-folder');
            toast(t('toast.libraryChanged'), 'success');
          } catch (err) {
            toast(t('toast.error', { error: err.message }), 'error');
          }
        },
      }, icon('folder'), t('settings.change')),
      h('button', { type: 'button', class: 'small ghost', onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')) }, t('settings.reveal'))),
    h('p', { class: 'hint' }, t('settings.libraryHint')),

    h('div', {}, categoriesSection()),
    h('div', {}, unitsSection()),

    h('h3', {}, t('settings.about')),
    h('p', { class: 'hint' }, 'plated · ', t('settings.version', { v: state.appInfo.version })),
  );
}

on('library', () => {
  if (state.panel === 'settings') {
    const box = root().querySelector('.path-box');
    if (box) box.textContent = state.dir || state.settings.libraryPath;
  }
});
