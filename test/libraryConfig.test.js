import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { LIBRARY_CONFIG_FILE, mergeLibraryConfig, normalizeLibraryConfig } from '../src/shared/libraryConfig.js';
import { normalizeRecipe } from '../src/shared/model.js';
import { normalizeStyle } from '../src/shared/style.js';
import { FolderLibrary, MAX_RECIPE_BYTES } from '../src/main/storage/folder.js';
import { normalizeStorage, accountKey } from '../src/main/storage/account.js';

const base = () => normalizeLibraryConfig({});
const ids = (cfg) => cfg.categories.map((c) => c.id);

test('library settings merge: changes from both sides are kept', () => {
  const mine = base();
  mine.categories.find((c) => c.id === 'soups').name = 'Suppen & Eintöpfe';
  mine.categories.push({ id: 'grill', name: 'Grillen', color: '#123456' });
  mine.units = mine.units.filter((u) => u !== 'Pck');
  const theirs = base();
  theirs.categories.find((c) => c.id === 'soups').color = '#654321';
  theirs.categories = theirs.categories.filter((c) => c.id !== 'drinks');
  theirs.units.push('Becher');
  const merged = mergeLibraryConfig(base(), mine, theirs);
  assert.deepEqual(merged.categories.find((c) => c.id === 'soups'), { id: 'soups', name: 'Suppen & Eintöpfe', color: '#654321' });
  assert.ok(ids(merged).includes('grill'));
  assert.ok(!ids(merged).includes('drinks'));
  assert.ok(merged.units.includes('Becher'));
  assert.ok(!merged.units.includes('Pck'));
});

test('library settings merge: on a real clash the server copy wins, and an edit beats a delete', () => {
  const mine = base();
  mine.style.colors.accent = '#111111';
  mine.categories = mine.categories.filter((c) => c.id !== 'bread');
  const theirs = base();
  theirs.style.colors.accent = '#222222';
  theirs.categories.find((c) => c.id === 'bread').name = 'Brot & Brötchen';
  const merged = mergeLibraryConfig(base(), mine, theirs);
  assert.equal(merged.style.colors.accent, '#222222');
  assert.equal(merged.categories.find((c) => c.id === 'bread')?.name, 'Brot & Brötchen');
});

test('library settings merge: a reorder on one side is kept', () => {
  const mine = base();
  mine.categories.reverse();
  const theirs = base();
  theirs.units.push('Tasse');
  const merged = mergeLibraryConfig(base(), mine, theirs);
  assert.deepEqual(ids(merged), ids(mine));
  assert.ok(merged.units.includes('Tasse'));
});

test('library settings merge without a common base keeps both sides\' categories', () => {
  const mine = normalizeLibraryConfig({ categories: [{ id: 'a', name: 'A mine', color: '#000000' }, { id: 'b', name: 'B', color: '#000000' }] });
  const theirs = normalizeLibraryConfig({ categories: [{ id: 'a', name: 'A theirs', color: '#000000' }, { id: 'c', name: 'C', color: '#000000' }] });
  const merged = mergeLibraryConfig(null, mine, theirs);
  assert.deepEqual(ids(merged), ['a', 'c', 'b']);
  assert.equal(merged.categories[0].name, 'A theirs');
});

test('the folder library reads and writes plated-library.json and skips oversized files', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plated-folder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const library = await new FolderLibrary(dir).open();
  assert.equal(library.readConfig(), null);
  library.writeConfig({ units: ['g', 'Becher'] });
  assert.deepEqual(library.readConfig().units, ['g', 'Becher']);
  assert.ok(fs.existsSync(path.join(dir, LIBRARY_CONFIG_FILE)));
  library.saveSync({ recipe: normalizeRecipe({ title: 'Klein' }), file: null });
  fs.writeFileSync(path.join(dir, 'Riesig.plated.json'), `{"title":"${'x'.repeat(MAX_RECIPE_BYTES)}"}`);
  const { recipes, errors } = await library.list();
  assert.deepEqual(recipes.map((r) => r.recipe.title), ['Klein']);
  assert.equal(errors.length, 1);
  assert.throws(() => library.resolve('../x.plated.json'));
});

test('the storage setting only accepts complete, safe server entries', () => {
  assert.deepEqual(normalizeStorage(undefined), { type: 'local' });
  assert.deepEqual(normalizeStorage({ type: 'nextcloud', server: 'http://cloud.example.com', user: 'a', loginName: 'a' }), { type: 'local' });
  assert.deepEqual(normalizeStorage({ type: 'webdav', url: 'https://dav.example.com/r', user: '' }), { type: 'local' });
  const nc = normalizeStorage({ type: 'nextcloud', server: 'cloud.example.com', user: 'id1', loginName: 'alice', folder: '/Rezepte/' });
  assert.deepEqual(nc, { type: 'nextcloud', server: 'https://cloud.example.com/', user: 'id1', loginName: 'alice', folder: 'Rezepte' });
  assert.notEqual(accountKey(nc), accountKey({ ...nc, folder: 'Andere' }));
});

test('recipes and styles from other people are kept within sane limits', () => {
  const r = normalizeRecipe({ title: 'x'.repeat(5000), steps: Array.from({ length: 5000 }, () => 'a'), category: 'c'.repeat(500) });
  assert.equal(r.title.length, 300);
  assert.equal(r.steps.length, 1000);
  assert.equal(r.category.length, 80);
  assert.equal(normalizeStyle({ font: 'Inter"; } body { display: none' }).font, 'Inter body display none');
  assert.equal(normalizeStyle({ font: '<>' }).font, 'Absans');
});
