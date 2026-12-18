// Settings that belong to a recipe library rather than to one person: the categories the
// recipes refer to, the unit suggestions and the card style. They live in plated-library.json
// inside the library, so everyone who works on a shared library sees the same ones.

import { normalizeCategories } from './model.js';
import { normalizeUnits } from './units.js';
import { normalizeStyle } from './style.js';

export const LIBRARY_CONFIG_FILE = 'plated-library.json';
export const LIBRARY_KEYS = ['categories', 'units', 'style'];

export function normalizeLibraryConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    version: 1,
    categories: normalizeCategories(r.categories),
    units: normalizeUnits(r.units),
    style: normalizeStyle(r.style),
  };
}

export function libraryConfigJson(config) {
  return `${JSON.stringify(normalizeLibraryConfig(config), null, 2)}\n`;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Did one side reorder the entries it shares with the base?
function reordered(list, base) {
  const ids = new Set(base.map((c) => c.id));
  const common = list.map((c) => c.id).filter((id) => ids.has(id));
  const present = new Set(common);
  return !same(common, base.map((c) => c.id).filter((id) => present.has(id)));
}

function mergeCategories(base, mine, theirs) {
  const map = (list) => new Map(list.map((c) => [c.id, c]));
  const b = map(base);
  const m = map(mine);
  const t = map(theirs);
  const keep = (id) => {
    if (m.has(id) && t.has(id)) return true;
    if (!b.has(id)) return true;
    if (!m.has(id) && !t.has(id)) return false;
    // Removed on one side: it stays only if the other side changed it meanwhile.
    return m.has(id) ? !same(m.get(id), b.get(id)) : !same(t.get(id), b.get(id));
  };
  const field = (id, key) => {
    const bv = b.get(id)?.[key];
    const mv = m.get(id)[key];
    const tv = t.get(id)[key];
    return mv !== bv && tv === bv ? mv : tv;
  };
  const primary = reordered(mine, base) && !reordered(theirs, base) ? mine : theirs;
  const secondary = primary === mine ? theirs : mine;
  const ids = [...primary.map((c) => c.id), ...secondary.map((c) => c.id).filter((id) => !primary.some((c) => c.id === id))];
  return ids.filter(keep).map((id) => (m.has(id) && t.has(id)
    ? { id, name: field(id, 'name'), color: field(id, 'color') }
    : { ...(m.get(id) || t.get(id)) }));
}

function mergeUnits(base, mine, theirs) {
  const key = (u) => u.toLowerCase();
  const b = new Set(base.map(key));
  const m = new Set(mine.map(key));
  const t = new Set(theirs.map(key));
  const removed = (k) => b.has(k) && (!m.has(k) || !t.has(k));
  return [...theirs, ...mine.filter((u) => !t.has(key(u)))].filter((u) => !removed(key(u)));
}

function mergeValues(base, mine, theirs) {
  if (isObject(mine) && isObject(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      out[k] = mergeValues(isObject(base) ? base[k] : undefined, mine[k], theirs[k]);
    }
    return out;
  }
  return !same(mine, base) && same(theirs, base) ? mine : theirs;
}

// Three-way merge of two edits of the same plated-library.json. Changes made on only one side
// are kept; where both sides changed the same value, theirs (the server copy) wins. Without a
// common base, both sides count as changed.
export function mergeLibraryConfig(base, mine, theirs) {
  const m = normalizeLibraryConfig(mine);
  const t = normalizeLibraryConfig(theirs);
  const b = base ? normalizeLibraryConfig(base) : { categories: [], units: [], style: null };
  return normalizeLibraryConfig({
    categories: mergeCategories(b.categories, m.categories, t.categories),
    units: mergeUnits(b.units, m.units, t.units),
    style: mergeValues(b.style, m.style, t.style),
  });
}

// What `source` has that `target` lacks: categories by id, units by name (any case).
export function missingFrom(target, source) {
  const t = normalizeLibraryConfig(target);
  const s = normalizeLibraryConfig(source);
  const ids = new Set(t.categories.map((c) => c.id));
  const units = new Set(t.units.map((u) => u.toLowerCase()));
  return {
    categories: s.categories.filter((c) => !ids.has(c.id)),
    units: s.units.filter((u) => !units.has(u.toLowerCase())),
  };
}

// Adds what `source` has and `target` lacks. Nothing is removed or renamed; a category that
// exists on both sides keeps the target's name and colour.
export function addMissing(target, source) {
  const t = normalizeLibraryConfig(target);
  const missing = missingFrom(t, source);
  return normalizeLibraryConfig({
    ...t,
    categories: [...t.categories, ...missing.categories],
    units: [...t.units, ...missing.units],
  });
}
