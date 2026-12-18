import { api } from './lib/api.js';
import {
  state, on, emit, loadLibrary, select, newRecipe, duplicateRecipe, deleteCurrent, undo, redo, canUndo, canRedo,
  saveNow, saveOnClose, flushSettings,
} from './lib/store.js';
import { translator } from '../shared/i18n.js';
import { recipeTitle } from '../shared/model.js';
import { buildLibrary, renderList, focusSearch } from './ui/library.js';
import { initEditor, rebuild, focusTitle, updateUnitList } from './ui/editor.js';
import { initPreview, refreshPreview } from './ui/preview.js';
import { buildStylePanel } from './ui/stylePanel.js';
import { buildPrintPanel, exportCurrent } from './ui/printPanel.js';
import { buildSettingsPanel } from './ui/settingsPanel.js';
import { toast, confirmDialog } from './ui/dialogs.js';

const $ = (id) => document.getElementById(id);
const PANELS = ['recipes', 'style', 'print', 'settings'];

function translateStatic() {
  const t = state.t;
  document.documentElement.lang = state.settings.uiLanguage;
  document.querySelectorAll('[data-i18n]').forEach((n) => {
    n.textContent = t(n.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((n) => {
    n.title = t(n.dataset.i18nTitle);
    n.setAttribute('aria-label', t(n.dataset.i18nTitle).replace(/\s*\(.*\)$/, ''));
  });
}

function buildPanel(panel) {
  if (panel === 'recipes') buildLibrary();
  else if (panel === 'style') buildStylePanel();
  else if (panel === 'print') buildPrintPanel();
  else if (panel === 'settings') buildSettingsPanel();
}

export function showPanel(panel) {
  if (!PANELS.includes(panel)) return;
  if (panel === 'print' && !state.printSelection.size && state.recipe) state.printSelection.add(state.recipe.id);
  state.panel = panel;
  document.body.dataset.panel = panel;
  document.querySelectorAll('#rail button').forEach((b) => {
    const active = b.dataset.panel === panel;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.side-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === panel));
  buildPanel(panel);
  emit('panel', panel);
}

function updateTopbar() {
  const t = state.t;
  const name = $('recipeName');
  name.replaceChildren();
  if (!state.recipe) {
    name.append(Object.assign(document.createElement('span'), { className: 'state-none', textContent: t('state.none') }));
  } else {
    name.append(document.createTextNode(recipeTitle(state.recipe, t('state.untitled'))));
    const s = state.saveState;
    const label = { saved: 'state.saved', edited: 'state.edited', saving: 'state.saving', error: 'state.error' }[s];
    const badge = document.createElement('span');
    badge.className = `state${s === 'saved' ? '' : ' dirty'}${s === 'error' ? ' error' : ''}`;
    badge.textContent = t(label);
    name.append(badge);
  }
  document.title = state.recipe ? `${recipeTitle(state.recipe, t('state.untitled'))} – plated` : 'plated';
  $('btnUndo').disabled = !canUndo();
  $('btnRedo').disabled = !canRedo();
  $('btnDuplicate').disabled = !state.recipe;
  $('btnDelete').disabled = !state.recipe;
}

async function deleteRecipe() {
  if (!state.recipe) return;
  const t = state.t;
  const title = recipeTitle(state.recipe, t('state.untitled'));
  if (!(await confirmDialog({ title: t('top.delete'), text: t('confirm.delete', { title }), ok: t('dialog.delete'), danger: true }))) return;
  try {
    await deleteCurrent();
    toast(t('toast.deleted', { title }), 'success');
  } catch (err) {
    toast(t('toast.error', { error: err.message }), 'error');
  }
}

function startNew() {
  if (state.panel !== 'recipes') showPanel('recipes');
  newRecipe();
}

function onMenu(action) {
  if (action.startsWith('panel:')) showPanel(action.slice(6));
  else if (action === 'new') startNew();
  else if (action === 'duplicate') duplicateRecipe().catch((err) => toast(err.message, 'error'));
  else if (action === 'import') api.importRecipes().then((l) => l.length && toast(state.t('toast.imported', { n: l.length }), 'success')).catch((err) => toast(err.message, 'error'));
  else if (action === 'export') exportCurrent();
  else if (action === 'print') showPanel('print');
  else if (action === 'undo') {
    if (!nativeEdit('undo')) undo();
  } else if (action === 'redo') {
    if (!nativeEdit('redo')) redo();
  } else if (action === 'find') {
    showPanel('recipes');
    focusSearch();
  }
}

// Undo in the search box or a settings field undoes the typing there, not recipe edits.
function nativeEdit(command) {
  const a = document.activeElement;
  if (!a || !/^(INPUT|TEXTAREA)$/.test(a.tagName) || $('editor').contains(a)) return false;
  document.execCommand(command);
  return true;
}

function bindTopbar() {
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('btnNew').addEventListener('click', startNew);
  $('btnDuplicate').addEventListener('click', () => duplicateRecipe().catch((err) => toast(err.message, 'error')));
  $('btnDelete').addEventListener('click', deleteRecipe);
  $('btnPrint').addEventListener('click', () => showPanel('print'));
  $('rail').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-panel]');
    if (b) showPanel(b.dataset.panel);
  });
}

async function start() {
  state.settings = await api.getSettings();
  state.t = translator(state.settings.uiLanguage);
  state.appInfo = await api.appInfo().catch(() => ({ version: '' }));
  document.body.classList.toggle('library-collapsed', state.settings.ui.libraryCollapsed);
  translateStatic();
  bindTopbar();
  initEditor();
  initPreview();
  api.onMenu(onMenu);
  api.onLibraryChanged(() => loadLibrary().catch((err) => console.error(err)));

  await loadLibrary();
  showPanel('recipes');
  const first = $('panel-recipes').querySelector('.recipe-item');
  select(first ? first.dataset.id : null);
  rebuild();
  updateTopbar();
  refreshPreview(true);

  window.addEventListener('beforeunload', () => {
    saveOnClose();
    flushSettings();
  });
}

on('save-state', updateTopbar);
on('selection', updateTopbar);
on('recipe:changed', ({ key }) => {
  if (key === 'title') updateTopbar();
  else {
    $('btnUndo').disabled = !canUndo();
    $('btnRedo').disabled = !canRedo();
  }
});
on('recipe:replaced', updateTopbar);
on('focus-title', () => focusTitle());
on('open-panel', (panel) => showPanel(panel));
on('toast', ({ text, kind }) => toast(text, kind));
on('library', updateUnitList);
on('library-folder', async () => {
  await saveNow();
  select(null);
  state.library = [];
  await loadLibrary();
  const first = $('panel-recipes').querySelector('.recipe-item');
  if (first) select(first.dataset.id);
  if (state.panel === 'settings') buildSettingsPanel();
});
on('settings', (patch) => {
  if ('uiLanguage' in patch) {
    translateStatic();
    buildPanel(state.panel);
    rebuild();
    updateTopbar();
  }
  if ('ui' in patch) {
    document.body.classList.toggle('library-collapsed', state.settings.ui.libraryCollapsed);
    rebuild();
    refreshPreview();
  }
  if ('categories' in patch || 'style' in patch) {
    if (state.panel === 'recipes') renderList();
    if (state.recipe && 'categories' in patch) rebuild();
  }
});

start().catch((err) => {
  console.error(err);
  toast(`plated could not start: ${err.message}`, 'error');
});
