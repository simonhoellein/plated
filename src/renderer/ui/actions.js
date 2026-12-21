// Actions on a recipe by id, shared by the top bar, the list context menu and the
// list's keyboard shortcuts. They confirm where needed and report the result.

import { state, entry, emit, duplicateRecipe, deleteRecipe, updateRecipe } from '../lib/store.js';
import { api } from '../lib/api.js';
import { emptyStage, recipeTitle } from '../../shared/model.js';
import { shareLink, LONG_LINK } from '../../shared/share.js';
import { confirmDialog, toast } from './dialogs.js';
import { runJob } from './printPanel.js';

const fail = (err) => toast(state.t('toast.error', { error: err.message }), 'error');

function titleOf(id) {
  const recipe = id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe;
  return recipeTitle(recipe, state.t('state.untitled'));
}

export async function confirmDelete(id = state.currentId) {
  if (!id || !entry(id)) return;
  const t = state.t;
  const title = titleOf(id);
  if (!(await confirmDialog({ title: t('top.delete'), text: t('confirm.delete', { title }), ok: t('dialog.delete'), danger: true }))) return;
  try {
    await deleteRecipe(id);
    toast(t('toast.deleted', { title }), 'success');
  } catch (err) {
    fail(err);
  }
}

export function duplicate(id = state.currentId) {
  if (!id) return;
  if (state.panel !== 'recipes') emit('open-panel', 'recipes');
  duplicateRecipe(id).catch(fail);
}

export function rename(id, title) {
  const clean = String(title ?? '').trim();
  if (!clean || clean === titleOf(id)) return;
  updateRecipe(id, 'title', (r) => {
    r.title = clean;
  }).catch(fail);
}

export function setCategory(id, category) {
  updateRecipe(id, 'category', (r) => {
    r.category = category;
  }).catch(fail);
}

export function setType(id, type) {
  updateRecipe(id, 'type', (r) => {
    r.type = type;
    if (type === 'baking' && !r.baking.stages.length) r.baking.stages.push(emptyStage());
  }).catch(fail);
}

// Opens the Print panel with only this recipe selected.
export function printOnly(id) {
  state.printSelection = new Set([id]);
  emit('open-panel', 'print');
  emit('print-selection');
}

export function togglePrint(id) {
  if (state.printSelection.has(id)) state.printSelection.delete(id);
  else state.printSelection.add(id);
  emit('print-selection');
  toast(state.t(state.printSelection.has(id) ? 'toast.addedToPrint' : 'toast.removedFromPrint', { title: titleOf(id), n: state.printSelection.size }));
}

export function exportPdf(id) {
  const recipe = id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe;
  if (recipe) runJob('pdf', [recipe]);
}

// Saves the recipe as a .plated.json file, with its category name and colour for importing.
export async function exportRecipeFile(id = state.currentId) {
  const recipe = id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe;
  if (!recipe) return;
  try {
    const cat = state.settings.categories.find((c) => c.id === recipe.category);
    const res = await api.exportRecipeFile({ recipe, category: cat ? { name: cat.name, color: cat.color } : null });
    if (res) toast(state.t('toast.fileExported', { title: titleOf(id) }), 'success');
  } catch (err) {
    fail(err);
  }
}

// Copies a link to the web viewer that carries the whole recipe (see src/shared/share.js).
export async function copyShareLink(id) {
  const recipe = id === state.currentId && state.recipe ? state.recipe : entry(id)?.recipe;
  if (!recipe) return;
  const t = state.t;
  try {
    const cat = state.settings.categories.find((c) => c.id === recipe.category);
    const link = await shareLink(state.settings.shareUrl, recipe, cat ? { name: cat.name, color: cat.color } : null);
    await api.copyText(link);
    if (link.length > LONG_LINK) toast(t('toast.shareLong', { title: titleOf(id) }));
    else toast(t('toast.shareCopied', { title: titleOf(id) }), 'success');
  } catch (err) {
    fail(err);
  }
}

export function reveal(id) {
  const file = entry(id)?.file;
  if (!file) return;
  api.revealRecipe(file).catch(fail);
}
