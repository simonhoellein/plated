// App state: settings, the recipe library and the recipe being edited, with undo/redo
// and saving in the background. Panels read `state` and listen to events.

import { api } from './api.js';
import { debounce } from './dom.js';
import { translator } from '../../shared/i18n.js';
import { normalizeRecipe, createRecipe, emptyStage, recipeTitle, today, uid } from '../../shared/model.js';

export const state = {
  settings: null,
  t: translator('en'),
  library: [], // [{ file, recipe }]
  dir: '',
  currentId: null,
  recipe: null, // working copy of the current recipe
  file: null,
  saveState: 'saved', // saved | edited | saving | error
  panel: 'recipes',
  filter: { q: '', type: 'all', category: '' },
  printSelection: new Set(),
  appInfo: { version: '' },
  storage: null, // where the library is and how its sync goes, see storageStatus() in main
};

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
}

export function emit(event, data) {
  for (const fn of listeners.get(event) || []) fn(data);
}

// ---- Settings ----

const persistSettings = debounce(async (patch) => {
  try {
    await api.setSettings(patch);
  } catch (err) {
    emit('toast', { text: state.t('toast.error', { error: err.message }), kind: 'error' });
  }
}, 300);
let pendingPatch = {};

// Updates settings right away in the UI and stores them shortly after.
export function updateSettings(patch, { silent = false } = {}) {
  state.settings = { ...state.settings, ...patch };
  pendingPatch = { ...pendingPatch, ...patch };
  persistSettings({ ...pendingPatch });
  if ('uiLanguage' in patch) state.t = translator(state.settings.uiLanguage);
  if (!silent) emit('settings', patch);
}

export async function flushSettings() {
  if (!Object.keys(pendingPatch).length) return;
  await persistSettings.flush({ ...pendingPatch });
  pendingPatch = {};
}

// Categories, units or style of the library changed elsewhere (another person, a sync merge),
// or the author name came from Nextcloud.
export function applyLibrarySettings(patch) {
  const changed = Object.fromEntries(Object.entries(patch || {})
    .filter(([k, v]) => ['categories', 'units', 'style', 'author'].includes(k) && JSON.stringify(v) !== JSON.stringify(state.settings[k])));
  if (!Object.keys(changed).length) return;
  state.settings = { ...state.settings, ...changed };
  emit('settings', changed);
  emit('settings-remote', changed);
}

// Before the library is switched: everything still open is written to the current one.
export async function prepareSwitch() {
  await saveNow();
  await flushSettings();
}

// ---- Library ----

export function entry(id) {
  return state.library.find((e) => e.recipe.id === id) || null;
}

// A new recipe nobody has typed into yet is not written to disk.
export function isBlank(recipe) {
  if (!recipe) return true;
  if (recipe.title.trim() || recipe.notes.trim() || recipe.portions.amount.trim()) return false;
  if (recipe.steps.some((s) => s.text.trim())) return false;
  if (recipe.ingredients.groups.some((g) => g.title.trim() || g.items.some((i) => i.name.trim() || i.amount.trim()))) return false;
  return true;
}

let lastSavedJson = '';

// reloadCurrent: take the stored version of the open recipe even if it has unsaved edits
// (after a sync conflict was resolved with the other version).
export async function loadLibrary({ reloadCurrent = false } = {}) {
  const res = await api.listRecipes();
  state.dir = res.dir;
  const unsaved = state.library.filter((e) => !e.file);
  state.library = [...res.recipes, ...unsaved.filter((u) => !res.recipes.some((r) => r.recipe.id === u.recipe.id))];
  if (state.currentId) {
    const current = entry(state.currentId);
    if (!current) {
      if (state.saveState !== 'edited') select(null);
    } else if (current.file) {
      state.file = current.file;
      const json = JSON.stringify(current.recipe);
      if ((state.saveState === 'saved' || reloadCurrent) && json !== lastSavedJson && json !== JSON.stringify(state.recipe)) {
        scheduleSave.cancel();
        replaceWorking(current.recipe);
        lastSavedJson = json;
        if (reloadCurrent) setSaveState('saved');
        emit('toast', { text: state.t('toast.reloaded', { title: recipeTitle(current.recipe, state.t('state.untitled')) }) });
      }
    }
  }
  for (const id of [...state.printSelection]) if (!entry(id)) state.printSelection.delete(id);
  for (const err of res.errors || []) console.warn('Recipe not loaded:', err);
  emit('library');
}

// ---- Current recipe, history and saving ----

let undoStack = [];
let redoStack = [];
let snapshot = '';
let lastKey = '';
let lastTime = 0;
let editVersion = 0;
const COALESCE_MS = 900;

function setSaveState(s) {
  state.saveState = s;
  emit('save-state');
}

function replaceWorking(recipe) {
  state.recipe = normalizeRecipe(JSON.parse(JSON.stringify(recipe)));
  snapshot = JSON.stringify(state.recipe);
  emit('recipe:replaced');
}

// The library was switched underneath (other folder, server connected or disconnected).
// prepareSwitch() saved everything before, so nothing is written into the new library here.
export function forgetLibrary() {
  scheduleSave.cancel();
  state.saveState = 'saved';
  state.currentId = null;
  state.recipe = null;
  state.file = null;
  state.library = [];
  state.printSelection.clear();
  undoStack = [];
  redoStack = [];
  lastSavedJson = '';
  emit('recipe:replaced');
  emit('selection');
}

export function select(id) {
  if (id === state.currentId && state.recipe) return;
  saveNow();
  const previous = state.currentId && entry(state.currentId);
  if (previous && !previous.file && isBlank(state.recipe)) {
    state.library = state.library.filter((e) => e !== previous);
    emit('library');
  }
  const next = id ? entry(id) : null;
  state.currentId = next ? id : null;
  state.file = next?.file || null;
  undoStack = [];
  redoStack = [];
  lastKey = '';
  lastSavedJson = next ? JSON.stringify(next.recipe) : '';
  setSaveState(next && !next.file && !isBlank(next.recipe) ? 'edited' : 'saved');
  if (next) replaceWorking(next.recipe);
  else {
    state.recipe = null;
    emit('recipe:replaced');
  }
  emit('selection');
}

// Call after changing state.recipe. Changes to the same field in quick succession share one
// undo step. `structure` tells the editor to rebuild its rows.
export function change(key, { structure = false } = {}) {
  if (!state.recipe) return;
  const now = Date.now();
  if (key !== lastKey || now - lastTime > COALESCE_MS || structure) {
    undoStack.push(snapshot);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
  }
  lastKey = structure ? '' : key;
  lastTime = now;
  snapshot = JSON.stringify(state.recipe);
  editVersion += 1;
  const e = entry(state.currentId);
  if (e) e.recipe = state.recipe;
  setSaveState('edited');
  scheduleSave();
  emit('recipe:changed', { key, structure });
  if (structure) emit('recipe:structure');
  if (key === 'title' || key === 'category' || key === 'type' || key === 'owner') emit('library');
}

export function mutate(key, fn) {
  if (!state.recipe) return;
  fn(state.recipe);
  change(key, { structure: true });
}

function restore(json) {
  state.recipe = normalizeRecipe(JSON.parse(json));
  snapshot = json;
  lastKey = '';
  editVersion += 1;
  const e = entry(state.currentId);
  if (e) e.recipe = state.recipe;
  setSaveState('edited');
  scheduleSave();
  emit('recipe:replaced');
  emit('library');
}

export function canUndo() {
  return undoStack.length > 0;
}

export function canRedo() {
  return redoStack.length > 0;
}

export function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot);
  restore(undoStack.pop());
}

export function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot);
  restore(redoStack.pop());
}

const scheduleSave = debounce(() => saveNow(), 700);

export async function saveNow() {
  scheduleSave.cancel();
  if (!state.recipe || state.saveState === 'saved' || state.saveState === 'saving') return;
  if (isBlank(state.recipe) && !state.file) {
    setSaveState('saved');
    return;
  }
  const version = editVersion;
  const id = state.recipe.id;
  setSaveState('saving');
  try {
    const res = await api.saveRecipe({ recipe: state.recipe, file: state.file });
    const e = entry(id);
    if (e) {
      e.file = res.file;
      if (state.currentId !== id || version === editVersion) e.recipe = res.recipe;
    }
    if (state.currentId === id) {
      state.file = res.file;
      state.recipe.updated = res.recipe.updated;
      lastSavedJson = JSON.stringify(res.recipe);
    }
    if (state.currentId === id) {
      if (version !== editVersion) {
        setSaveState('edited');
        scheduleSave();
      } else setSaveState('saved');
    }
    emit('library');
  } catch (err) {
    if (state.currentId === id) setSaveState('error');
    emit('toast', { text: state.t('toast.saveFailed', { error: err.message }), kind: 'error' });
  }
}

// While the window closes there is no time for an async save.
export function saveOnClose() {
  if (!state.recipe || state.saveState === 'saved') return;
  if (isBlank(state.recipe) && !state.file) return;
  try {
    api.saveRecipeSync({ recipe: state.recipe, file: state.file });
  } catch (err) {
    console.error(err);
  }
}

export function newRecipe() {
  const f = state.filter;
  const recipe = createRecipe({
    owner: state.settings.author,
    type: f.type === 'baking' ? 'baking' : 'cooking',
    category: f.category && f.category !== '__none' ? f.category : '',
  });
  if (recipe.type === 'baking') recipe.baking.stages = [emptyStage()];
  state.library.push({ file: null, recipe });
  emit('library');
  select(recipe.id);
  emit('focus-title');
}

// The working copy for the open recipe, the stored one otherwise.
function recipeById(id) {
  return id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe || null;
}

export async function duplicateRecipe(id = state.currentId) {
  const source = recipeById(id);
  if (!source) return;
  if (id === state.currentId) await saveNow();
  const copy = normalizeRecipe({
    ...JSON.parse(JSON.stringify(source)),
    id: uid(),
    owner: state.settings.author,
    title: `${recipeTitle(source, state.t('state.untitled'))} (2)`,
    created: today(),
  });
  const res = await api.saveRecipe({ recipe: copy, file: null });
  state.library.push({ file: res.file, recipe: res.recipe });
  emit('library');
  select(copy.id);
  emit('focus-title');
}

// Moves the recipe's file to the trash. Deleting the open recipe opens its neighbour in the list.
export async function deleteRecipe(id = state.currentId) {
  const e = entry(id);
  if (!e) return;
  const current = id === state.currentId;
  const list = visibleOrder();
  const index = list.indexOf(id);
  if (current) scheduleSave.cancel();
  if (e.file) await api.deleteRecipe(e.file);
  state.library = state.library.filter((x) => x !== e);
  state.printSelection.delete(id);
  if (current) {
    state.saveState = 'saved';
    state.currentId = null;
    const remaining = list.filter((x) => x !== id);
    select(remaining[Math.min(index, remaining.length - 1)] || null);
  }
  emit('library');
}

// Changes a recipe from outside the editor (list context menu, category moves in the
// settings). The open recipe goes through undo and autosave; others are saved right away.
export async function updateRecipe(id, key, fn) {
  if (id === state.currentId && state.recipe) {
    mutate(key, fn);
    return;
  }
  const e = entry(id);
  if (!e) return;
  const recipe = normalizeRecipe(JSON.parse(JSON.stringify(e.recipe)));
  fn(recipe);
  const res = await api.saveRecipe({ recipe, file: e.file });
  e.file = res.file;
  e.recipe = res.recipe;
  emit('library');
}

// Set by the library panel: the ids in the order they are shown.
let orderProvider = () => state.library.map((e) => e.recipe.id);
export function setOrderProvider(fn) {
  orderProvider = fn;
}
export function visibleOrder() {
  return orderProvider();
}
