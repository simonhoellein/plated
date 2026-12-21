// A recipe holds only content. How it looks comes from the style in the settings,
// so every card in the library is printed the same way.

import { normalizeRack } from './baking.js';

export const SCHEMA_VERSION = 1;
export const RECIPE_TYPES = ['cooking', 'baking'];
export const INGREDIENT_MODES = ['table', 'list'];
export const SECTION_BREAKS = ['beforeIngredients', 'beforeSteps', 'beforeNotes'];
export const RECIPE_EXT = '.plated.json';

// Category colours are mid-dark tones with at least 4.6:1 contrast to white, so the white
// text on the card tag stays readable in print.
export const DEFAULT_CATEGORIES = [
  { id: 'starters', name: 'Vorspeisen', color: '#946d13' },
  { id: 'salads', name: 'Salate', color: '#46813e' },
  { id: 'soups', name: 'Suppen', color: '#aa5f2f' },
  { id: 'mains', name: 'Hauptgerichte', color: '#b23f38' },
  { id: 'sides', name: 'Beilagen', color: '#6d782d' },
  { id: 'sauces', name: 'Saucen & Fonds', color: '#7a4b2a' },
  { id: 'desserts', name: 'Desserts', color: '#b94d7e' },
  { id: 'pastry', name: 'Gebäck', color: '#8e5fb5' },
  { id: 'bread', name: 'Brot', color: '#936d41' },
  { id: 'drinks', name: 'Getränke', color: '#2e7bab' },
];

// Colours offered to new categories, in this order, skipping the ones already in use.
export const CATEGORY_PALETTE = [
  '#b23f38', '#aa5f2f', '#946d13', '#6d782d', '#46813e', '#297f77', '#2e7bab',
  '#4a5fb8', '#8e5fb5', '#b94d7e', '#7a4b2a', '#5f6672',
];

export const TITLE_FITS = ['shrink', 'wrap'];

export function uid() {
  return globalThis.crypto.randomUUID();
}

export function today(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const str = (value) => (value === null || value === undefined ? '' : String(value));
// Recipes can come from other people's files. The limits are far above any real recipe and
// only keep a hostile file from making the app slow.
const text = (value, max) => str(value).slice(0, max);
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);

// A person's name: one line, no control characters.
export function ownerName(value) {
  return str(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}
const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const filled = (text) => str(text).trim() !== '';

export function emptyIngredient(partial = {}) {
  return { amount: text(partial.amount, 40), unit: text(partial.unit, 40), name: text(partial.name, 500) };
}

export function emptyGroup(partial = {}) {
  const items = list(partial.items, 500).map(emptyIngredient);
  return { title: text(partial.title, 300), items };
}

export function emptyStep(partial = {}) {
  const heading = Boolean(partial.heading);
  return {
    text: text(partial.text, 10000),
    breakBefore: Boolean(partial.breakBefore),
    heading,
    // Only a subheading can restart the step numbers at 1.
    restartNumbering: heading && Boolean(partial.restartNumbering),
  };
}

// The number of every step, null for subheadings. Numbers run on across subheadings
// unless a subheading restarts them. Only a subheading that makes it onto the card (see
// filledSteps) can restart them, so the editor and the card always agree.
export function stepNumbers(steps) {
  let number = 0;
  return steps.map((s, i) => {
    if (s.heading) {
      if (s.restartNumbering && filled(s.text)) {
        const next = steps.slice(i + 1).find((n) => filled(n.text));
        if (next && !next.heading) number = 0;
      }
      return null;
    }
    number += 1;
    return number;
  });
}

export function emptyStage(partial = {}) {
  return {
    mode: text(partial.mode, 40) || 'top-bottom',
    temp: text(partial.temp, 40),
    duration: text(partial.duration, 40),
    durationUnit: partial.durationUnit === 'h' ? 'h' : 'min',
    rack: normalizeRack(partial.rack),
    preheat: Boolean(partial.preheat),
    note: text(partial.note, 1000),
  };
}

export function createRecipe(partial = {}) {
  return normalizeRecipe({
    id: uid(),
    ingredients: { mode: 'table', groups: [{ title: '', items: [emptyIngredient()] }] },
    steps: [emptyStep()],
    ...partial,
  });
}

// Takes anything parsed from a .plated.json file and returns a complete recipe of the
// current schema. Unknown fields are dropped, missing ones get their defaults.
export function normalizeRecipe(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const ingredients = r.ingredients && typeof r.ingredients === 'object' ? r.ingredients : {};
  let groups = list(ingredients.groups, 100).map(emptyGroup);
  // Version 0 drafts kept a flat item list.
  if (!groups.length && Array.isArray(ingredients.items)) groups = [emptyGroup({ items: ingredients.items })];
  if (!groups.length) groups = [emptyGroup()];
  const portions = r.portions && typeof r.portions === 'object' ? r.portions : { amount: r.portions };
  const baking = r.baking && typeof r.baking === 'object' ? r.baking : {};
  const breaks = r.breaks && typeof r.breaks === 'object' ? r.breaks : {};
  const created = isDate(r.created) ? r.created : today();
  return {
    version: SCHEMA_VERSION,
    id: text(r.id, 100) || uid(),
    title: text(r.title, 300),
    // Who created the recipe, as a display name. Informational only: anyone who can edit the
    // file can change it.
    owner: ownerName(r.owner),
    titleFit: TITLE_FITS.includes(r.titleFit) ? r.titleFit : 'shrink',
    type: RECIPE_TYPES.includes(r.type) ? r.type : 'cooking',
    category: text(r.category, 80),
    portions: { amount: text(portions.amount, 40), label: text(portions.label, 100) },
    created,
    updated: isDate(r.updated) ? r.updated : created,
    ingredients: {
      mode: INGREDIENT_MODES.includes(ingredients.mode) ? ingredients.mode : 'table',
      groups,
    },
    steps: list(r.steps, 1000).map((s) => emptyStep(typeof s === 'string' ? { text: s } : s)),
    baking: { stages: list(baking.stages, 50).map(emptyStage) },
    notes: text(r.notes, 20000),
    breaks: Object.fromEntries(SECTION_BREAKS.map((key) => [key, Boolean(breaks[key])])),
  };
}

// What actually goes on the card: empty rows, steps and stages are left out, and a
// section without content disappears, so a recipe can have Zutaten only.
export function filledIngredientGroups(recipe) {
  return recipe.ingredients.groups
    .map((g) => ({ title: g.title.trim(), items: g.items.filter((i) => filled(i.name) || filled(i.amount)) }))
    .filter((g) => g.items.length);
}

// A subheading without a step below it is left out, like an empty ingredient group.
export function filledSteps(recipe) {
  const steps = recipe.steps.filter((s) => filled(s.text));
  return steps.filter((s, i) => !s.heading || (steps[i + 1] && !steps[i + 1].heading));
}

export function filledStages(recipe) {
  if (recipe.type !== 'baking') return [];
  return recipe.baking.stages.filter((s) => filled(s.temp) || filled(s.duration) || filled(s.note) || filled(s.rack));
}

export function recipeTitle(recipe, fallback = '') {
  return str(recipe?.title).trim() || fallback;
}

export function categoryName(categories, id) {
  return (categories || []).find((c) => c.id === id)?.name || '';
}

// Ordered like the configured categories, recipes without a known category last, then by title.
export function sortRecipes(list, categories = [], get = (x) => x) {
  const order = new Map(categories.map((c, i) => [c.id, i]));
  const rank = (r) => (order.has(r.category) ? order.get(r.category) : categories.length);
  return [...list].sort((x, y) => {
    const a = get(x);
    const b = get(y);
    return rank(a) - rank(b) || recipeTitle(a).localeCompare(recipeTitle(b), 'de', { sensitivity: 'base' });
  });
}

export function categoryColor(categories, id) {
  return (categories || []).find((c) => c.id === id)?.color || '';
}

export function nextCategoryColor(existing = []) {
  const used = new Set(existing.map((c) => c.color?.toLowerCase()));
  return CATEGORY_PALETTE.find((c) => !used.has(c)) || CATEGORY_PALETTE[existing.length % CATEGORY_PALETTE.length];
}

// Categories stored before colours existed get the default colour of their id, or the next
// free palette colour.
export function normalizeCategories(value) {
  if (!Array.isArray(value)) return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  const seen = new Set();
  const out = [];
  for (const c of value.slice(0, 200)) {
    const id = text(c?.id, 80).trim();
    const name = text(c?.name, 60).trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const color = isColor(c.color) ? c.color.toLowerCase()
      : DEFAULT_CATEGORIES.find((d) => d.id === id)?.color || nextCategoryColor(out);
    out.push({ id, name, color });
  }
  return out;
}

export function categoryId(name, existing = []) {
  const base = str(name).toLowerCase()
    .replace(/[äöüß]/g, (ch) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[ch])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'category';
  const ids = new Set(existing.map((c) => c.id));
  let id = base;
  for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

export function safeFileName(name, fallback = 'Rezept') {
  const clean = str(name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  return clean || fallback;
}

export function recipeFileName(recipe, suffix = '') {
  return `${safeFileName(recipeTitle(recipe))}${suffix}${RECIPE_EXT}`;
}

// An exported recipe file: the recipe plus its category name and colour, so another library
// can recreate the category on import. normalizeRecipe drops categoryInfo, which keeps the
// file readable for older versions.
export function exportRecipeJson(recipe, category = null) {
  const out = normalizeRecipe(recipe);
  const name = text(category?.name, 60).trim();
  if (name) out.categoryInfo = { name, color: isColor(category.color) ? category.color.toLowerCase() : '' };
  return `${JSON.stringify(out, null, 2)}\n`;
}

// Maps the category of an imported file onto the library's categories. A known id stays; an
// unknown one is matched by categoryInfo.name, or added as a new category.
export function resolveImportCategory(raw, categories) {
  const id = text(raw?.category, 80);
  const info = raw?.categoryInfo && typeof raw.categoryInfo === 'object' ? raw.categoryInfo : null;
  const name = text(info?.name, 60).trim();
  if (categories.some((c) => c.id === id) || !name) return { category: id, categories, added: null };
  const match = categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (match) return { category: match.id, categories, added: null };
  const added = {
    id: categoryId(id || name, categories),
    name,
    color: isColor(info.color) ? info.color.toLowerCase() : nextCategoryColor(categories),
  };
  return { category: added.id, categories: [...categories, added], added };
}

export function searchText(recipe) {
  const parts = [recipe.title, recipe.owner];
  for (const g of recipe.ingredients.groups) {
    parts.push(g.title);
    for (const i of g.items) parts.push(i.name);
  }
  for (const s of recipe.steps) if (s.heading) parts.push(s.text);
  return parts.join(' ').toLowerCase();
}
