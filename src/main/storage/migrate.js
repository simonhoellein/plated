// Copying recipes from the local folder into a server library, when someone connects and
// already has recipes. The local files stay as they are.

import { isRecipeFile } from './folder.js';
import { normalizeLibraryConfig } from '../../shared/libraryConfig.js';
import { recipeTitle } from '../../shared/model.js';

// [{ file, title, owner, onServer }] for every recipe in `from`. onServer: a recipe with the same
// id is already in `to` (copied before, or the same folder).
export async function copyCandidates(from, to) {
  const ids = new Set((await to.list()).recipes.map((r) => r.recipe.id));
  return (await from.list()).recipes
    .map(({ file, recipe }) => ({ file, title: recipeTitle(recipe), owner: recipe.owner, onServer: ids.has(recipe.id) }))
    .sort((a, b) => a.title.localeCompare(b.title, 'de', { sensitivity: 'base' }));
}

// Copies the chosen files. Recipes without an owner get `owner`; a recipe whose id is already in
// `to` is skipped, so copying twice does not make duplicates. Categories the copied recipes use
// and the server library lacks are added to it.
export async function copyRecipes(from, to, files, { owner = '' } = {}) {
  const wanted = new Set((Array.isArray(files) ? files : []).filter(isRecipeFile));
  const source = (await from.list()).recipes.filter((r) => wanted.has(r.file));
  const ids = new Set((await to.list()).recipes.map((r) => r.recipe.id));
  const copied = [];
  let skipped = 0;
  const used = new Set();
  for (const { recipe } of source) {
    if (ids.has(recipe.id)) {
      skipped += 1;
      continue;
    }
    ids.add(recipe.id);
    if (!recipe.owner && owner) recipe.owner = owner;
    copied.push(to.saveSync({ recipe, file: null }).file);
    if (recipe.category) used.add(recipe.category);
  }
  const fromConfig = from.readConfig();
  const toConfig = to.readConfig();
  if (fromConfig && toConfig) {
    const known = new Set(toConfig.categories.map((c) => c.id));
    const missing = fromConfig.categories.filter((c) => used.has(c.id) && !known.has(c.id));
    if (missing.length) to.writeConfig(normalizeLibraryConfig({ ...toConfig, categories: [...toConfig.categories, ...missing] }));
  }
  return { copied, skipped };
}
