import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeRecipe, createRecipe, filledIngredientGroups, filledSteps, filledStages, sortRecipes, emptyStep, stepNumbers,
  normalizeCategories, categoryId, safeFileName, recipeFileName, DEFAULT_CATEGORIES, CATEGORY_PALETTE, nextCategoryColor,
  exportRecipeJson, resolveImportCategory,
} from '../src/shared/model.js';
import { textOn } from '../src/shared/colors.js';

test('normalizeRecipe fills in a complete recipe from an empty object', () => {
  const r = normalizeRecipe({});
  assert.equal(r.version, 1);
  assert.equal(r.type, 'cooking');
  assert.equal(r.ingredients.mode, 'table');
  assert.equal(r.ingredients.groups.length, 1);
  assert.deepEqual(r.breaks, { beforeIngredients: false, beforeSteps: false, beforeNotes: false });
  assert.match(r.id, /^[0-9a-f-]{36}$/);
  assert.equal(r.titleFit, 'shrink');
  assert.equal(normalizeRecipe({ titleFit: 'wrap' }).titleFit, 'wrap');
  assert.equal(normalizeRecipe({ titleFit: 'huge' }).titleFit, 'shrink');
  assert.equal(r.updated, r.created);
});

test('normalizeRecipe migrates older shapes and drops invalid values', () => {
  const r = normalizeRecipe({
    type: 'grilling',
    portions: 4,
    ingredients: { mode: 'weird', items: [{ amount: 250, unit: 'g', name: 'Butter' }] },
    steps: ['Rühren', { text: 'Backen', breakBefore: 1, restartNumbering: true }, { text: 'Belag', heading: 'yes', restartNumbering: 1 }],
    created: 'yesterday',
  });
  assert.equal(r.type, 'cooking');
  assert.deepEqual(r.portions, { amount: '4', label: '' });
  assert.equal(r.ingredients.mode, 'table');
  assert.deepEqual(r.ingredients.groups[0].items, [{ amount: '250', unit: 'g', name: 'Butter' }]);
  assert.deepEqual(r.steps, [
    { text: 'Rühren', breakBefore: false, heading: false, restartNumbering: false },
    { text: 'Backen', breakBefore: true, heading: false, restartNumbering: false },
    { text: 'Belag', breakBefore: false, heading: true, restartNumbering: true },
  ]);
  assert.match(r.created, /^\d{4}-\d{2}-\d{2}$/);
});

test('empty sections are left off the card, so a recipe can have Zutaten only', () => {
  const r = createRecipe({
    ingredients: { mode: 'list', groups: [{ title: 'Leer', items: [{ name: ' ' }] }, { title: '', items: [{ name: 'Zutat ohne Menge' }] }] },
  });
  assert.deepEqual(filledIngredientGroups(r), [{ title: '', items: [{ amount: '', unit: '', name: 'Zutat ohne Menge' }] }]);
  assert.deepEqual(filledSteps(r), []);
});

test('step subheadings without a step below them are left off the card', () => {
  const r = createRecipe({
    steps: [
      { text: 'Leer', heading: true },
      { text: 'Creme', heading: true },
      { text: 'Aufkochen' },
      { text: ' ' },
      { text: 'Sauce', heading: true },
    ],
  });
  assert.deepEqual(filledSteps(r).map((s) => s.text), ['Creme', 'Aufkochen']);
  assert.deepEqual(filledSteps(createRecipe({ steps: [{ text: 'Nur Titel', heading: true }] })), []);
});

test('step numbers run on across subheadings unless one restarts them', () => {
  const steps = [
    { text: 'Sauce', heading: true, restartNumbering: true },
    { text: 'a' },
    { text: 'b' },
    { text: 'Tofu', heading: true },
    { text: 'c' },
    { text: 'Reis', heading: true, restartNumbering: true },
    { text: 'd' },
    { text: 'e' },
  ].map(emptyStep);
  assert.deepEqual(stepNumbers(steps), [null, 1, 2, null, 3, null, 1, 2]);
  // Subheadings left off the card do not restart the numbers.
  const dropped = [
    { text: 'a' },
    { text: ' ', heading: true, restartNumbering: true },
    { text: 'b' },
    { text: 'Leer', heading: true, restartNumbering: true },
    { text: ' ' },
    { text: 'Tofu', heading: true },
    { text: 'c' },
  ].map(emptyStep);
  assert.deepEqual(stepNumbers(dropped), [1, null, 2, null, 3, null, 4]);
});

test('baking stages only count on baking recipes', () => {
  const stages = [{ mode: 'fan', temp: '180' }, { mode: 'top' }];
  assert.equal(filledStages(normalizeRecipe({ type: 'cooking', baking: { stages } })).length, 0);
  const baking = filledStages(normalizeRecipe({ type: 'baking', baking: { stages } }));
  assert.equal(baking.length, 1);
  assert.equal(baking[0].durationUnit, 'min');
});

test('old rack numbers become positions', () => {
  const racks = ['1', '2', '3', '4', '5', 'middle', '7', ''].map((rack) => normalizeRecipe({ type: 'baking', baking: { stages: [{ rack }] } }).baking.stages[0].rack);
  assert.deepEqual(racks, ['bottom', 'bottom', 'middle', 'top', 'top', 'middle', '', '']);
});

test('sortRecipes follows the category order, then the title', () => {
  const cats = [{ id: 'mains', name: 'Hauptgerichte' }, { id: 'desserts', name: 'Desserts' }];
  const list = [
    { title: 'Dessert B', category: 'desserts' },
    { title: 'Dessert A', category: 'desserts' },
    { title: 'Hauptgericht', category: 'mains' },
    { title: 'Rezept', category: 'gone' },
  ].map(normalizeRecipe);
  assert.deepEqual(sortRecipes(list, cats).map((r) => r.title), ['Hauptgericht', 'Dessert A', 'Dessert B', 'Rezept']);
});

test('categories: defaults, cleaning, colours and unique ids', () => {
  assert.equal(normalizeCategories(undefined).length, DEFAULT_CATEGORIES.length);
  assert.deepEqual(normalizeCategories([{ id: 'a', name: ' A ', color: '#ABCDEF' }, { id: 'a', name: 'B' }, { id: '', name: 'C' }]),
    [{ id: 'a', name: 'A', color: '#abcdef' }]);
  // Categories saved before colours existed get their default colour or a free palette colour.
  const [mains, custom] = normalizeCategories([{ id: 'mains', name: 'Hauptgerichte' }, { id: 'x', name: 'X', color: 'red' }]);
  assert.equal(mains.color, DEFAULT_CATEGORIES.find((c) => c.id === 'mains').color);
  assert.match(custom.color, /^#[0-9a-f]{6}$/);
  assert.notEqual(custom.color, mains.color);
  assert.equal(nextCategoryColor([{ color: CATEGORY_PALETTE[0] }]), CATEGORY_PALETTE[1]);
  assert.equal(categoryId('Saucen & Fonds', []), 'saucen-fonds');
  assert.equal(categoryId('Gebäck', [{ id: 'gebaeck' }]), 'gebaeck-2');
});

test('file names follow the title and stay inside the folder', () => {
  assert.equal(safeFileName('Rezept / Variante'), 'Rezept - Variante');
  assert.equal(safeFileName('../../etc/passwd'), '-..-etc-passwd');
  assert.equal(safeFileName('   '), 'Rezept');
  assert.equal(recipeFileName({ title: 'Rezept' }, ' 2'), 'Rezept 2.plated.json');
});

test('category tags get readable text', () => {
  for (const c of [...DEFAULT_CATEGORIES, ...CATEGORY_PALETTE.map((color) => ({ color, name: color }))]) assert.equal(textOn(c.color), '#ffffff', c.name);
  assert.equal(textOn('#f5e663'), '#1a1a1a');
});

test('exportRecipeJson adds the category and stays readable by normalizeRecipe', () => {
  const recipe = createRecipe({ title: 'Kuchen', category: 'dessert' });
  const data = JSON.parse(exportRecipeJson(recipe, { name: 'Dessert', color: '#AABBCC' }));
  assert.deepEqual(data.categoryInfo, { name: 'Dessert', color: '#aabbcc' });
  assert.deepEqual(normalizeRecipe(data), normalizeRecipe(recipe));
  assert.equal('categoryInfo' in JSON.parse(exportRecipeJson(recipe, null)), false);
});

test('resolveImportCategory keeps known ids, matches names and adds missing categories', () => {
  const cats = [{ id: 'dessert', name: 'Dessert', color: '#111111' }];
  const info = (name, color = '#222222') => ({ name, color });
  assert.deepEqual(resolveImportCategory({ category: 'dessert', categoryInfo: info('Other') }, cats), { category: 'dessert', categories: cats, added: null });
  assert.equal(resolveImportCategory({ category: 'nachtisch', categoryInfo: info('dessert') }, cats).category, 'dessert');
  assert.deepEqual(resolveImportCategory({ category: 'gone' }, cats), { category: 'gone', categories: cats, added: null });
  const res = resolveImportCategory({ category: 'suppe', categoryInfo: info('Suppen') }, cats);
  assert.deepEqual(res.added, { id: 'suppe', name: 'Suppen', color: '#222222' });
  assert.deepEqual(res.categories, [...cats, res.added]);
  assert.equal(resolveImportCategory({ category: 'x', categoryInfo: info('X', 'red') }, cats).added.color, nextCategoryColor(cats));
});
