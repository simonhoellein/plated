import { CARD_PAPERS } from './paper.js';

// The card style is set once in the Style panel and applies to every recipe.
// The defaults reproduce the Word template (Rezept-Template.dotx): Absans, the Office accent colours,
// the font sizes and the page margins of the Word template.
export const DEFAULT_STYLE = {
  font: 'Absans',
  colors: { text: '#000000', primary: '#156082', accent: '#e97132' },
  sizes: { title: 36, meta: 9, heading: 14, body: 11, notes: 10 },
  margins: { top: 10, right: 6, bottom: 14, left: 15 },
  amountColumn: 20,
  paper: 'A5',
  customPaper: { w: 148, h: 210 },
  cardLanguage: 'de',
  show: { category: true, portions: true, date: true, author: false },
};

export const CARD_FONTS = ['Absans', 'Inter', 'Space Grotesk'];
export const CARD_LANGUAGES = ['de', 'en'];

export const SIZE_LIMITS = {
  title: [18, 60], meta: [6, 14], heading: [9, 24], body: [7, 16], notes: [6, 14],
};
export const MARGIN_LIMITS = [0, 40];
export const AMOUNT_LIMITS = [10, 40];

const clamp = (v, [min, max], fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
// A font family name only: letters, digits, spaces and a little punctuation. The name goes into
// CSS and the font loader, and a shared library may come from someone else.
const fontName = (v) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ._'&+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) : '');

export function normalizeStyle(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_STYLE;
  const pick = (obj, key, fn) => fn((obj && typeof obj === 'object' ? obj : {})[key], key);
  return {
    font: fontName(s.font) || d.font,
    colors: Object.fromEntries(Object.keys(d.colors).map((k) =>
      [k, pick(s.colors, k, (v) => (isColor(v) ? v.toLowerCase() : d.colors[k]))])),
    sizes: Object.fromEntries(Object.keys(d.sizes).map((k) =>
      [k, pick(s.sizes, k, (v) => clamp(v, SIZE_LIMITS[k], d.sizes[k]))])),
    margins: Object.fromEntries(Object.keys(d.margins).map((k) =>
      [k, pick(s.margins, k, (v) => clamp(v, MARGIN_LIMITS, d.margins[k]))])),
    amountColumn: clamp(s.amountColumn, AMOUNT_LIMITS, d.amountColumn),
    paper: CARD_PAPERS.includes(s.paper) ? s.paper : d.paper,
    customPaper: {
      w: clamp(s.customPaper?.w, [50, 500], d.customPaper.w),
      h: clamp(s.customPaper?.h, [50, 500], d.customPaper.h),
    },
    cardLanguage: CARD_LANGUAGES.includes(s.cardLanguage) ? s.cardLanguage : d.cardLanguage,
    show: Object.fromEntries(Object.keys(d.show).map((k) =>
      [k, pick(s.show, k, (v) => (typeof v === 'boolean' ? v : d.show[k]))])),
  };
}
