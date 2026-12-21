import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { RECIPE_EXT, normalizeRecipe, recipeFileName, resolveImportCategory, today, uid } from '../../shared/model.js';
import { LIBRARY_CONFIG_FILE, libraryConfigJson, normalizeLibraryConfig } from '../../shared/libraryConfig.js';

// A recipe library on disk: a plain folder with one <Title>.plated.json per recipe and the
// shared plated-library.json. The local backend uses it on the folder the user picked, the
// network backend on its cache folder. The renderer only ever names files by their base name;
// every path is resolved and checked here.

// Recipe files are a few kilobytes. Anything much larger did not come from plated.
export const MAX_RECIPE_BYTES = 1024 * 1024;
const OWN_WRITE_MS = 2000;

export function isRecipeFile(name) {
  return typeof name === 'string'
    && name.endsWith(RECIPE_EXT)
    && name.length > RECIPE_EXT.length
    && path.basename(name) === name
    && !name.startsWith('.')
    && !/[\\/\0]/.test(name);
}

export function isLibraryFile(name) {
  return name === LIBRARY_CONFIG_FILE || isRecipeFile(name);
}

export class FolderLibrary {
  // trash(file): moves a file to the system trash; without it deleted files are removed.
  // fileMode: permissions for written files. onWrite(name): called after every own change.
  constructor(dir, { trash = null, fileMode, onWrite = () => {} } = {}) {
    this.dir = path.resolve(dir);
    this.trash = trash;
    this.fileMode = fileMode;
    this.onWrite = onWrite;
    this.ownWrites = new Map();
    this.watcher = null;
    this.watchTimer = null;
  }

  async open({ dirMode } = {}) {
    await fs.mkdir(this.dir, { recursive: true, mode: dirMode });
    if (dirMode !== undefined) await fs.chmod(this.dir, dirMode);
    return this;
  }

  resolve(name) {
    if (!isRecipeFile(name)) throw new Error(`Not a recipe file name: ${name}`);
    return path.join(this.dir, name);
  }

  markOwn(name) {
    this.ownWrites.set(name, Date.now());
  }

  async list() {
    const recipes = [];
    const errors = [];
    let names = [];
    try {
      names = await fs.readdir(this.dir);
    } catch (err) {
      return { recipes, errors: [err.message] };
    }
    for (const name of names.filter(isRecipeFile)) {
      try {
        const file = path.join(this.dir, name);
        if ((await fs.stat(file)).size > MAX_RECIPE_BYTES) throw new Error('File is too large');
        recipes.push({ file: name, recipe: normalizeRecipe(JSON.parse(await fs.readFile(file, 'utf8'))) });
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

  readId(file) {
    try {
      return JSON.parse(fsSync.readFileSync(file, 'utf8'))?.id || null;
    } catch {
      return null;
    }
  }

  // The file follows the title: "Rezept.plated.json". A title used by another recipe
  // gets a number, "Rezept 2.plated.json".
  targetName(recipe, current) {
    for (let n = 1; n < 1000; n += 1) {
      const name = recipeFileName(recipe, n === 1 ? '' : ` ${n}`);
      if (current && name.toLowerCase() === current.toLowerCase()) return name;
      const file = path.join(this.dir, name);
      if (!fsSync.existsSync(file)) return name;
      if (this.readId(file) === recipe.id) return name;
    }
    return `${recipe.id}${RECIPE_EXT}`;
  }

  writeAtomic(name, text) {
    const tmp = path.join(this.dir, `.${name}.${process.pid}.tmp`);
    this.markOwn(name);
    fsSync.writeFileSync(tmp, text, { mode: this.fileMode });
    fsSync.renameSync(tmp, path.join(this.dir, name));
  }

  // Saving is synchronous on purpose: files are small, and the network backend relies on no
  // save interleaving with its own reads and writes of the cache.
  saveSync({ recipe: raw, file: current }) {
    const recipe = normalizeRecipe(raw);
    recipe.updated = today();
    const known = isRecipeFile(current) && fsSync.existsSync(this.resolve(current)) ? current : null;
    const name = this.targetName(recipe, known);
    this.writeAtomic(name, `${JSON.stringify(recipe, null, 2)}\n`);
    if (known && known !== name && known.toLowerCase() !== name.toLowerCase()) {
      this.markOwn(known);
      fsSync.rmSync(this.resolve(known), { force: true });
    }
    this.onWrite(name);
    return { file: name, recipe };
  }

  async save(payload) {
    return this.saveSync(payload);
  }

  // With a trash, deleted recipes go there. Where the trash fails, they move to a hidden
  // .deleted folder. Without a trash (the network cache), the file is removed; the server
  // keeps its own trash.
  async delete(name) {
    const file = this.resolve(name);
    this.markOwn(name);
    if (!this.trash) {
      fsSync.rmSync(file, { force: true });
    } else {
      try {
        await this.trash(file);
      } catch {
        const bin = path.join(this.dir, '.deleted');
        await fs.mkdir(bin, { recursive: true });
        await fs.rename(file, path.join(bin, `${Date.now()}-${name}`));
      }
    }
    this.onWrite(name);
    return true;
  }

  // A file whose recipe id is already in the library gets a new id, so it becomes a copy.
  // Categories are mapped with resolveImportCategory; the result lists the extended categories.
  async importFiles(paths, categories = []) {
    const { recipes } = await this.list();
    const ids = new Set(recipes.map((r) => r.recipe.id));
    const imported = [];
    let cats = categories;
    for (const source of paths) {
      if ((await fs.stat(source)).size > MAX_RECIPE_BYTES) throw new Error(`${path.basename(source)}: file is too large`);
      const raw = JSON.parse(await fs.readFile(source, 'utf8'));
      const resolved = resolveImportCategory(raw, cats);
      cats = resolved.categories;
      const recipe = normalizeRecipe({ ...raw, category: resolved.category });
      if (ids.has(recipe.id)) recipe.id = uid();
      ids.add(recipe.id);
      imported.push(this.saveSync({ recipe, file: null }));
    }
    return { imported, categories: cats, added: cats !== categories };
  }

  // plated-library.json, or null when the library has none yet.
  readConfig() {
    try {
      const file = path.join(this.dir, LIBRARY_CONFIG_FILE);
      if (fsSync.statSync(file).size > MAX_RECIPE_BYTES) return null;
      return normalizeLibraryConfig(JSON.parse(fsSync.readFileSync(file, 'utf8')));
    } catch {
      return null;
    }
  }

  writeConfig(config) {
    const json = libraryConfigJson(config);
    const file = path.join(this.dir, LIBRARY_CONFIG_FILE);
    try {
      if (fsSync.readFileSync(file, 'utf8') === json) return normalizeLibraryConfig(config);
    } catch {
      // Not there yet.
    }
    this.writeAtomic(LIBRARY_CONFIG_FILE, json);
    this.onWrite(LIBRARY_CONFIG_FILE);
    return normalizeLibraryConfig(config);
  }

  // Changes from outside the app (sync tools, a second window, a text editor) are reported
  // as onChange (recipes) or onConfig (plated-library.json). The app's own writes are left out.
  watch(onChange, onConfig = () => {}) {
    this.stopWatching();
    try {
      this.watcher = fsSync.watch(this.dir, (_event, raw) => {
        const name = raw ? String(raw) : '';
        if (!isLibraryFile(name)) return;
        const own = this.ownWrites.get(name);
        if (own && Date.now() - own < OWN_WRITE_MS) return;
        if (name === LIBRARY_CONFIG_FILE) {
          onConfig();
          return;
        }
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(onChange, 250);
      });
      this.watcher.on('error', () => this.stopWatching());
    } catch (err) {
      console.warn('Cannot watch the recipe folder:', err.message);
    }
  }

  stopWatching() {
    clearTimeout(this.watchTimer);
    this.watcher?.close();
    this.watcher = null;
  }
}
