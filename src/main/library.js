import { shell } from 'electron';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { RECIPE_EXT, normalizeRecipe, recipeFileName, today, uid } from '../shared/model.js';

// The library is a plain folder with one <Title>.plated.json per recipe. The renderer only
// ever names files by their base name; every path is resolved and checked here.

let dir = null;
let watcher = null;
let watchTimer = null;
const ownWrites = new Map();
const OWN_WRITE_MS = 2000;

export function libraryDir() {
  return dir;
}

export async function openLibrary(folder) {
  await fs.mkdir(folder, { recursive: true });
  dir = path.resolve(folder);
  return dir;
}

export function isRecipeFile(name) {
  return typeof name === 'string'
    && name.endsWith(RECIPE_EXT)
    && name.length > RECIPE_EXT.length
    && path.basename(name) === name
    && !name.startsWith('.');
}

function resolve(name) {
  if (!dir) throw new Error('No recipe folder is open');
  if (!isRecipeFile(name)) throw new Error(`Not a recipe file name: ${name}`);
  return path.join(dir, name);
}

function markOwn(name) {
  ownWrites.set(name, Date.now());
}

export function recipePath(name) {
  return resolve(name);
}

export async function listRecipes() {
  if (!dir) return { recipes: [], errors: [] };
  const recipes = [];
  const errors = [];
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    return { recipes, errors: [err.message] };
  }
  for (const name of names.filter(isRecipeFile)) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
      recipes.push({ file: name, recipe: normalizeRecipe(raw) });
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }
  // Copies of a file made outside the app share the id; the later ones get a new one in memory
  // and on their next save.
  const seen = new Set();
  for (const entry of recipes) {
    if (seen.has(entry.recipe.id)) entry.recipe.id = uid();
    seen.add(entry.recipe.id);
  }
  return { recipes, errors };
}

function readId(file) {
  try {
    return JSON.parse(fsSync.readFileSync(file, 'utf8'))?.id || null;
  } catch {
    return null;
  }
}

// The file follows the title: "Kaiserschmarrn.plated.json". A title used by another recipe
// gets a number, "Kaiserschmarrn 2.plated.json".
function targetName(recipe, current) {
  for (let n = 1; n < 1000; n += 1) {
    const name = recipeFileName(recipe, n === 1 ? '' : ` ${n}`);
    if (current && name.toLowerCase() === current.toLowerCase()) return name;
    const file = path.join(dir, name);
    if (!fsSync.existsSync(file)) return name;
    if (readId(file) === recipe.id) return name;
  }
  return `${recipe.id}${RECIPE_EXT}`;
}

function prepare({ recipe: raw, file: current }) {
  if (!dir) throw new Error('No recipe folder is open');
  const recipe = normalizeRecipe(raw);
  recipe.updated = today();
  const known = isRecipeFile(current) && fsSync.existsSync(resolve(current)) ? current : null;
  const name = targetName(recipe, known);
  return { recipe, name, previous: known && known !== name ? known : null };
}

function finish(name, previous) {
  if (previous && previous.toLowerCase() !== name.toLowerCase()) {
    markOwn(previous);
    fsSync.rmSync(resolve(previous), { force: true });
  }
}

export async function saveRecipe(payload) {
  const { recipe, name, previous } = prepare(payload);
  const file = resolve(name);
  const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
  markOwn(name);
  await fs.writeFile(tmp, `${JSON.stringify(recipe, null, 2)}\n`);
  await fs.rename(tmp, file);
  finish(name, previous);
  return { file: name, recipe };
}

// Used while the window closes, when an async round trip may not finish.
export function saveRecipeSync(payload) {
  const { recipe, name, previous } = prepare(payload);
  const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
  markOwn(name);
  fsSync.writeFileSync(tmp, `${JSON.stringify(recipe, null, 2)}\n`);
  fsSync.renameSync(tmp, resolve(name));
  finish(name, previous);
  return { file: name, recipe };
}

// Deleted recipes go to the system trash. Without one, they move to a hidden .deleted folder.
export async function deleteRecipe(name) {
  const file = resolve(name);
  markOwn(name);
  try {
    await shell.trashItem(file);
  } catch {
    const bin = path.join(dir, '.deleted');
    await fs.mkdir(bin, { recursive: true });
    await fs.rename(file, path.join(bin, `${Date.now()}-${name}`));
  }
  return true;
}

// A file whose recipe id is already in the library gets a new id, so it becomes a copy.
// With skipExisting it is left out instead (loading the examples twice).
export async function importFiles(paths, { skipExisting = false } = {}) {
  const { recipes } = await listRecipes();
  const ids = new Set(recipes.map((r) => r.recipe.id));
  const imported = [];
  for (const source of paths) {
    const recipe = normalizeRecipe(JSON.parse(await fs.readFile(source, 'utf8')));
    if (ids.has(recipe.id) && skipExisting) continue;
    if (ids.has(recipe.id)) recipe.id = uid();
    ids.add(recipe.id);
    imported.push(await saveRecipe({ recipe, file: null }));
  }
  return imported;
}

// Changes from outside the app (sync tools, a second window, a text editor) are reported
// to the renderer, which reloads the list. The app's own writes are left out.
export function watchLibrary(onChange) {
  watcher?.close();
  watcher = null;
  if (!dir) return;
  try {
    watcher = fsSync.watch(dir, (_event, name) => {
      if (!name || !isRecipeFile(String(name))) return;
      const own = ownWrites.get(String(name));
      if (own && Date.now() - own < OWN_WRITE_MS) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(onChange, 250);
    });
    watcher.on('error', () => {
      watcher?.close();
      watcher = null;
    });
  } catch (err) {
    console.warn('Cannot watch the recipe folder:', err.message);
  }
}

export function stopWatching() {
  watcher?.close();
  watcher = null;
}
