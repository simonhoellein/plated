// Paper sizes in millimetres, portrait.
export const PAPERS = {
  A6: { w: 105, h: 148 },
  A5: { w: 148, h: 210 },
  A4: { w: 210, h: 297 },
  A3: { w: 297, h: 420 },
  Letter: { w: 215.9, h: 279.4 },
  HalfLetter: { w: 139.7, h: 215.9 },
};

// Sizes offered for the card itself; 'custom' takes the width and height from the style.
export const CARD_PAPERS = ['A6', 'A5', 'A4', 'Letter', 'HalfLetter', 'custom'];

// Paper names CUPS understands as media=…
const CUPS_NAMES = ['A6', 'A5', 'A4', 'A3', 'Letter'];

export const MIN_PAGE_MM = 50;
export const MAX_PAGE_MM = 500;

const clampMm = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, MIN_PAGE_MM), MAX_PAGE_MM) : fallback;
};

export function pageSize(style) {
  if (style?.paper === 'custom') {
    return { w: clampMm(style.customPaper?.w, 148), h: clampMm(style.customPaper?.h, 210) };
  }
  return { ...(PAPERS[style?.paper] || PAPERS.A5) };
}

// Two pages side by side on a sheet of double width: A5 cards on A4 landscape, A6 on A5,
// Half Letter on Letter. When a standard paper is within 1.5 mm, the sheet takes its exact
// size (two A5 pages are 296 mm wide, A4 is 297 mm) and the pages are centred on it.
export function sheetSize(page, twoUp) {
  if (!twoUp) return { ...page };
  const w = page.w * 2;
  for (const name of CUPS_NAMES) {
    const p = PAPERS[name];
    if (Math.abs(p.h - w) <= 1.5 && Math.abs(p.w - page.h) <= 1.5) return { w: p.h, h: p.w };
  }
  return { w: round(w), h: page.h };
}

export function slotsPerSheet(twoUp) {
  return twoUp ? 2 : 1;
}

// Where each page sits on its sheet, in mm.
export function slotOffsets(page, twoUp) {
  if (!twoUp) return [{ x: 0, y: 0 }];
  const sheet = sheetSize(page, true);
  const x = round((sheet.w - page.w * 2) / 2);
  const y = round((sheet.h - page.h) / 2);
  return [{ x, y }, { x: round(x + page.w), y }];
}

export const DUPLEX_MODES = ['off', 'long', 'short'];

// Distributes the pages of several recipes over sheet sides. Each side is an array with one
// entry per slot: a page, or null for an empty slot or blank back.
//
// Single-sided: pages fill the slots in order, so both pages of a two-page recipe share a
// 2-up sheet and a single page leaves the second slot for the next recipe.
//
// Duplex: every recipe starts on the front of a card and its next page goes on the back of
// the same card, so recipes are padded to an even number of pages. Sides alternate front,
// back. With two cards per sheet, flipping on the short edge (the side edges of a landscape
// sheet, turned like a book) mirrors the back, so each card's back lands in the other slot.
// Flipping on the long edge (top edge, turned like a calendar) keeps the slots.
export function layoutSheets(recipePages, { twoUp = false, duplex = 'off' } = {}) {
  if (duplex === 'off' || !DUPLEX_MODES.includes(duplex)) {
    const pages = recipePages.flat();
    const per = slotsPerSheet(twoUp);
    const sides = [];
    for (let i = 0; i < pages.length; i += per) {
      const side = pages.slice(i, i + per);
      while (side.length < per) side.push(null);
      sides.push(side);
    }
    return sides;
  }
  const cards = [];
  for (const pages of recipePages) {
    for (let i = 0; i < pages.length; i += 2) cards.push({ front: pages[i], back: pages[i + 1] ?? null });
  }
  const sides = [];
  if (!twoUp) {
    for (const card of cards) sides.push([card.front], [card.back]);
    return sides;
  }
  for (let i = 0; i < cards.length; i += 2) {
    const a = cards[i];
    const b = cards[i + 1] || { front: null, back: null };
    sides.push([a.front, b.front]);
    sides.push(duplex === 'short' ? [b.back, a.back] : [a.back, b.back]);
  }
  return sides;
}

// Physical sheets of paper for a number of printed sides.
export function paperCount(sides, duplex) {
  return duplex && duplex !== 'off' ? Math.ceil(sides / 2) : sides;
}

function round(n) {
  return Math.round(n * 100) / 100;
}

// The CUPS media name for a sheet. Landscape sheets use the portrait name; CUPS turns
// the page to fit.
export function mediaName(sheet) {
  const a = Math.min(sheet.w, sheet.h);
  const b = Math.max(sheet.w, sheet.h);
  for (const name of CUPS_NAMES) {
    const size = PAPERS[name];
    if (Math.abs(size.w - a) < 0.6 && Math.abs(size.h - b) < 0.6) return name;
  }
  return `Custom.${Math.round(a)}x${Math.round(b)}mm`;
}

export const MM_TO_PX = 96 / 25.4;

// Paper thickness: plain (up to about 105 g/m²), heavy (106–163 g/m²), card (164 g/m² and more).
export const PAPER_WEIGHTS = ['plain', 'heavy', 'card'];

// Matches a paper thickness to one of the MediaType choices a printer driver offers.
const MEDIA_TYPE_PATTERNS = {
  plain: [/^plain/i, /^stationery$/i, /^normal/i, /^standard/i],
  heavy: [/^(?!.*extra).*heavyweight$/i, /^thick$/i, /^(?!.*extra)heavy/i, /^thick/i, /^dick/i],
  card: [/card ?stock/i, /^cardstock/i, /^card/i, /extra.?(heavy|thick)/i, /^cover/i, /^karton/i],
};

export function pickMediaType(choices, weight) {
  for (const re of MEDIA_TYPE_PATTERNS[weight] || []) {
    const hit = choices.find((c) => re.test(c));
    if (hit) return hit;
  }
  return null;
}

