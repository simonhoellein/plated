// Units for the ingredient table. The empty unit means "no unit" (2 Karotten).
export const DEFAULT_UNITS = ['g', 'kg', 'ml', 'l', 'TL', 'EL', 'Prise', 'Stk', 'Pck'];

// Recognised when pasting, besides the configured units. They are kept as typed.
const COMMON_WORDS = [
  'Bund', 'Becher', 'Dose', 'Dosen', 'Glas', 'Handvoll', 'Msp', 'Msp.', 'Pck.', 'Pkg', 'Päckchen', 'Prisen',
  'Scheibe', 'Scheiben', 'Schuss', 'Stange', 'Stangen', 'Stk.', 'Stück', 'Tasse', 'Tassen', 'Würfel',
  'Zehe', 'Zehen', 'Zweig', 'Zweige', 'cl', 'dl', 'cup', 'cups', 'tbsp', 'tsp', 'oz', 'lb',
];

export function normalizeUnits(value) {
  if (!Array.isArray(value)) return [...DEFAULT_UNITS];
  const seen = new Set();
  const out = [];
  for (const u of value.slice(0, 200)) {
    const unit = String(u ?? '').trim().slice(0, 24);
    if (!unit || seen.has(unit.toLowerCase())) continue;
    seen.add(unit.toLowerCase());
    out.push(unit);
  }
  return out;
}

const NUMBER = String.raw`(?:\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|[½¼¾⅓⅔⅛])`;
const AMOUNT = new RegExp(String.raw`^(${NUMBER}(?:\s*[-–]\s*${NUMBER})?)\s*`);
const BULLET = /^\s*(?:[-*•·–]|\d+[.)])\s+/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Splits "250 g Butter", "1 Prise Salz", "500g Pilze" or "Kuvertüre" into amount, unit and
// name. A known unit is returned in its configured spelling, so "1 tl" becomes "1 TL".
export function parseIngredientLine(line, units = DEFAULT_UNITS) {
  const text = String(line ?? '').replace(BULLET, '').trim();
  const out = { amount: '', unit: '', name: '' };
  const m = AMOUNT.exec(text);
  if (!m) {
    out.name = text;
    return out;
  }
  out.amount = m[1].replace(/\s+/g, '').replace('-', '–');
  let rest = text.slice(m[0].length);
  const candidates = [...units, ...COMMON_WORDS].sort((a, b) => b.length - a.length);
  for (const unit of candidates) {
    const re = new RegExp(`^${escape(unit)}(?=\\s|$)`, 'i');
    if (re.test(rest)) {
      const known = units.find((u) => u.toLowerCase() === unit.toLowerCase());
      out.unit = known || unit;
      rest = rest.slice(unit.length);
      break;
    }
  }
  out.name = rest.trim();
  return out;
}

// Pasted text becomes ingredient groups. A line ending in ":" ("Teig:") starts a new group.
export function parseIngredientText(text, units = DEFAULT_UNITS) {
  const groups = [{ title: '', items: [] }];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^[^\d].{0,40}:$/.test(line) && !BULLET.test(line)) {
      const current = groups[groups.length - 1];
      if (!current.items.length && !current.title) current.title = line.slice(0, -1).trim();
      else groups.push({ title: line.slice(0, -1).trim(), items: [] });
      continue;
    }
    groups[groups.length - 1].items.push(parseIngredientLine(line, units));
  }
  return groups.filter((g) => g.items.length || g.title);
}

export function formatAmount(item) {
  return [item.amount, item.unit].map((s) => String(s ?? '').trim()).filter(Boolean).join(' ');
}

// Units used in recipes that are not in the configured list, for the unit suggestions.
export function customUnits(recipes, units) {
  const known = new Set(units.map((u) => u.toLowerCase()));
  const found = new Map();
  for (const recipe of recipes) {
    for (const g of recipe.ingredients.groups) {
      for (const i of g.items) {
        const u = i.unit.trim();
        if (u && !known.has(u.toLowerCase()) && !found.has(u.toLowerCase())) found.set(u.toLowerCase(), u);
      }
    }
  }
  return [...found.values()].sort((a, b) => a.localeCompare(b, 'de'));
}
