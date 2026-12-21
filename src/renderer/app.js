import { api } from './lib/api.js';
import {
  state, on, emit, loadLibrary, select, newRecipe, undo, redo, canUndo, canRedo,
  saveOnClose, flushSettings, applyLibrarySettings, forgetLibrary,
} from './lib/store.js';
import { translator } from '../shared/i18n.js';
import { icon } from './lib/dom.js';
import { recipeTitle } from '../shared/model.js';
import { buildLibrary, renderList, focusSearch } from './ui/library.js';
import { initEditor, rebuild, focusTitle, updateUnitList } from './ui/editor.js';
import { initPreview, refreshPreview } from './ui/preview.js';
import { buildStylePanel } from './ui/stylePanel.js';
import { buildPrintPanel, exportCurrent } from './ui/printPanel.js';
import { buildSettingsPanel } from './ui/settingsPanel.js';
import { toast } from './ui/dialogs.js';
import { confirmDelete, duplicate, exportRecipeFile } from './ui/actions.js';
import { enhanceAllSelects } from './ui/select.js';
import { initUpdates, showUpdateHelp, checkFromMenu } from './ui/updates.js';
import { showOnboarding } from './ui/onboarding.js';
import './ui/sync.js';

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

// With a server library: whether the open recipe is on the server yet.
function syncBadge() {
  const sync = state.storage?.active === 'remote' ? state.storage.sync : null;
  if (!sync || !state.recipe || !state.file) return null;
  const t = state.t;
  let kind = 'synced';
  if (sync.conflicts.some((c) => c.recipeId === state.recipe.id)) kind = 'conflict';
  else if (state.saveState !== 'saved' || sync.pendingFiles.includes(state.file)) kind = sync.state === 'syncing' ? 'syncing' : 'waiting';
  const ico = { synced: 'cloud-check', waiting: 'cloud-wait', syncing: 'sync', conflict: 'alert' }[kind];
  const badge = document.createElement('span');
  badge.className = `sync-state ${kind}`;
  badge.title = state.storage.label;
  badge.append(icon(ico), Object.assign(document.createElement('span'), { textContent: t(`top.${kind}`) }));
  return badge;
}

function updateTopbar() {
  const t = state.t;
  const name = $('recipeName');
  const status = $('recipeStatus');
  if (!state.recipe) {
    name.replaceChildren(Object.assign(document.createElement('span'), { className: 'state-none', textContent: t('state.none') }));
    name.title = '';
    status.replaceChildren();
  } else {
    const title = recipeTitle(state.recipe, t('state.untitled'));
    if (name.textContent !== title || name.firstElementChild) name.textContent = title;
    name.title = title;
    const s = state.saveState;
    const label = { saved: 'state.saved', edited: 'state.edited', saving: 'state.saving', error: 'state.error' }[s];
    const badge = document.createElement('span');
    badge.className = `state${s === 'saved' ? '' : ' dirty'}${s === 'error' ? ' error' : ''}`;
    badge.textContent = t(label);
    status.replaceChildren(badge);
    const synced = syncBadge();
    if (synced) status.append(synced);
  }
  document.title = state.recipe ? `${recipeTitle(state.recipe, t('state.untitled'))} – plated` : 'plated';
  $('btnUndo').disabled = !canUndo();
  $('btnRedo').disabled = !canRedo();
  $('btnDuplicate').disabled = !state.recipe;
  $('btnDelete').disabled = !state.recipe;
}

function startNew() {
  if (state.panel !== 'recipes') showPanel('recipes');
  newRecipe();
}

function onMenu(action) {
  if (action.startsWith('panel:')) showPanel(action.slice(6));
  else if (action === 'new') startNew();
  else if (action === 'duplicate') duplicate();
  else if (action === 'import') api.importRecipes().then((l) => l.length && toast(state.t('toast.imported', { n: l.length }), 'success')).catch((err) => toast(err.message, 'error'));
  else if (action === 'export') exportCurrent();
  else if (action === 'exportFile') exportRecipeFile();
  else if (action === 'print') showPanel('print');
  else if (action === 'help:update') showUpdateHelp();
  else if (action === 'help:check') checkFromMenu();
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
  $('btnDuplicate').addEventListener('click', () => duplicate());
  $('btnDelete').addEventListener('click', () => confirmDelete());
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
  state.storage = await api.storageStatus().catch(() => null);
  document.body.classList.toggle('library-collapsed', state.settings.ui.libraryCollapsed);
  translateStatic();
  enhanceAllSelects();
  bindTopbar();
  initEditor();
  initPreview();
  api.onMenu(onMenu);
  api.onLibraryChanged(() => loadLibrary().catch((err) => console.error(err)));
  api.onLibrarySettings(applyLibrarySettings);
  // A quick background sync does not make the status lines blink: "syncing" only shows
  // when it takes a moment.
  let syncingTimer = null;
  api.onStorageStatus((status) => {
    clearTimeout(syncingTimer);
    const apply = () => {
      state.storage = status;
      emit('storage');
    };
    if (status?.sync?.state === 'syncing' && state.storage?.sync && state.storage.sync.state !== 'syncing') syncingTimer = setTimeout(apply, 600);
    else apply();
  });
  api.onStorageSwitched(() => emit('library-folder'));
  window.addEventListener('online', () => api.syncNow().catch(() => {}));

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

  await showOnboarding();
  initUpdates();
}

on('save-state', updateTopbar);
on('storage', updateTopbar);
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
// Another library is open now (folder changed, server connected or disconnected). Its
// categories, units and style come with it.
on('library-folder', async () => {
  forgetLibrary();
  const fresh = await api.getSettings();
  state.storage = await api.storageStatus().catch(() => state.storage);
  applyLibrarySettings(fresh);
  state.settings = { ...state.settings, libraryPath: fresh.libraryPath, storage: fresh.storage };
  await loadLibrary();
  buildPanel(state.panel);
  emit('storage');
  const first = $('panel-recipes').querySelector('.recipe-item');
  if (first) select(first.dataset.id);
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
  if ('units' in patch) updateUnitList();
});
// Changed by someone else: the panel showing these values is redrawn unless being typed in.
on('settings-remote', () => {
  const panel = document.querySelector('.side-panel.active');
  if ((state.panel === 'style' || state.panel === 'settings') && !panel?.contains(document.activeElement)) buildPanel(state.panel);
});

start().catch((err) => {
  console.error(err);
  toast(`plated could not start: ${err.message}`, 'error');
});
