// Turns a recipe into card pages. The preview and the print page both use it.
//
// 1. Every part of the card becomes a block element (title, meta line, a baking stage,
//    a heading, one ingredient row, one step …).
// 2. The blocks are measured in a hidden card of the real content width.
// 3. paginate() (src/shared/layout.js) decides the page breaks.
// 4. The blocks move into page elements of the real paper size.

import { filledIngredientGroups, filledSteps, filledStages, stepNumbers, categoryName, categoryColor, recipeTitle } from '../../shared/model.js';
import { textOn } from '../../shared/colors.js';
import { formatAmount } from '../../shared/units.js';
import { heatModeSvg, STAGE_ICONS, formatDuration, formatTemp } from '../../shared/baking.js';
import { cardStrings, formatCardDate } from '../../shared/i18n.js';
import { pageSize, sheetSize, slotOffsets, layoutSheets, paperCount, MM_TO_PX } from '../../shared/paper.js';
import { paginate } from '../../shared/layout.js';

const MIN_TITLE_PT = 12;
const RUNNING_GAP_MM = 4;
// Gap between the tag's bottom and the top of the text area. The tag sits as low as it can,
// away from the edge printers cannot reach.
const TAG_GAP_MM = 0.5;
const PT_TO_MM = 25.4 / 72;
// Must match the 4.2 mm the amount column gives up in card.css (.c-ing).
const AMOUNT_GAP_MM = 4.2;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(inner) {
  const wrap = document.createElement('span');
  wrap.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
  return wrap.firstChild;
}

const fontStack = (font) => `"${String(font).replace(/["\\]/g, '')}"`;

export function applyStyle(node, style) {
  const s = node.style;
  s.setProperty('--c-font', fontStack(style.font));
  s.setProperty('--c-text', style.colors.text);
  s.setProperty('--c-primary', style.colors.primary);
  s.setProperty('--c-accent', style.colors.accent);
  s.setProperty('--fs-title', `${style.sizes.title}pt`);
  s.setProperty('--fs-meta', `${style.sizes.meta}pt`);
  s.setProperty('--fs-heading', `${style.sizes.heading}pt`);
  s.setProperty('--fs-body', `${style.sizes.body}pt`);
  s.setProperty('--fs-notes', `${style.sizes.notes}pt`);
  s.setProperty('--amount-col', `${style.amountColumn}mm`);
}

export async function loadCardFont(style) {
  const family = fontStack(style.font);
  try {
    await Promise.all([document.fonts.load(`400 12pt ${family}`), document.fonts.load(`700 12pt ${family}`)]);
  } catch {
    // An unknown system font falls back to Absans in the CSS.
  }
  await document.fonts.ready;
}

function block(node, { keepWithNext = false, breakBefore = false } = {}) {
  return { node, keepWithNext, breakBefore };
}

function metaParts(recipe, ctx, words) {
  const { style } = ctx;
  const parts = [];
  if (style.show.portions) {
    const amount = recipe.portions.amount.trim();
    const label = recipe.portions.label.trim();
    const fallback = amount === '1' ? words.portion : words.portions;
    if (amount || label) parts.push(['', [amount, label || (amount ? fallback : '')].filter(Boolean).join(' ')]);
  }
  // The person who created the recipe; recipes from before owners existed show your name.
  const author = recipe.owner || ctx.author?.trim();
  if (style.show.author && author) parts.push(['', author]);
  if (style.show.date) {
    const date = formatCardDate(recipe.created, style.cardLanguage);
    if (date) parts.push(['', date]);
  }
  return parts;
}

function stageBlock(stage, index, count, words) {
  const row = el('div', `c-stage${index === 0 ? ' first' : ''}`);
  if (count > 1) row.append(el('span', 'num', `${index + 1}.`));
  const value = (icon, text, extra = '') => {
    const v = el('span', `v${extra}`);
    v.append(svg(icon));
    if (text) v.append(el('span', '', text));
    row.append(v);
  };
  value(heatModeSvg(stage.mode), words.modes[stage.mode] || '', ' mode');
  const temp = formatTemp(stage);
  if (temp) value(STAGE_ICONS.temp, temp);
  const time = formatDuration(stage);
  if (time) value(STAGE_ICONS.time, time);
  if (words.racks[stage.rack]) value(STAGE_ICONS.rack, words.racks[stage.rack]);
  if (stage.preheat) value(STAGE_ICONS.preheat, words.preheat);
  if (stage.note.trim()) row.append(el('span', 'note', stage.note.trim()));
  return row;
}

// All blocks of one recipe, in reading order.
export function buildBlocks(recipe, ctx) {
  const words = cardStrings(ctx.style.cardLanguage);
  const blocks = [];
  const title = el('h1', 'c-title fit', recipeTitle(recipe, '\u00a0'));
  blocks.push(block(title, { keepWithNext: true }));

  const parts = metaParts(recipe, ctx, words);
  const stages = filledStages(recipe);
  if (parts.length) {
    const meta = el('div', 'c-meta');
    parts.forEach(([cls, text], i) => {
      if (i) meta.append(el('span', 'dot', '·'));
      meta.append(el('span', cls, text));
    });
    blocks.push(block(meta, { keepWithNext: true }));
  }
  stages.forEach((stage, i) => blocks.push(block(stageBlock(stage, i, stages.length, words), { keepWithNext: i < stages.length - 1 })));

  let lead = true;
  const heading = (text, breakBefore) => {
    const h = el('div', `c-heading${lead ? ' lead' : ''}`, text);
    lead = false;
    blocks.push(block(h, { keepWithNext: true, breakBefore }));
  };

  const groups = filledIngredientGroups(recipe);
  const mode = recipe.ingredients.mode;
  if (groups.length) {
    heading(words.ingredients, recipe.breaks.beforeIngredients);
    for (const group of groups) {
      if (group.title) blocks.push(block(el('div', 'c-group', group.title), { keepWithNext: true }));
      for (const item of group.items) {
        if (mode === 'list') {
          const row = el('div', 'c-bullet');
          row.append(el('span', 'mark'), el('span', 'txt', [formatAmount(item), item.name.trim()].filter(Boolean).join(' ')));
          blocks.push(block(row));
        } else {
          const row = el('div', 'c-ing');
          row.append(el('span', 'amt', formatAmount(item)), el('span', 'name', item.name.trim()));
          blocks.push(block(row));
        }
      }
    }
  }

  const steps = filledSteps(recipe);
  if (steps.length) {
    heading(words.steps, recipe.breaks.beforeSteps);
    // Subheadings do not count; the numbers run on across them unless a subheading restarts
    // them. A page break on the first step under a subheading moves up to the subheading,
    // so it never ends a page alone.
    const numbers = stepNumbers(steps);
    steps.forEach((step, i) => {
      const prev = steps[i - 1];
      const next = steps[i + 1];
      if (step.heading) {
        const breakBefore = i > 0 && (step.breakBefore || Boolean(next?.breakBefore));
        blocks.push(block(el('div', 'c-group', step.text.trim()), { keepWithNext: true, breakBefore }));
        return;
      }
      const row = el('div', `c-step${i === 0 ? ' lead' : ''}`);
      row.append(el('span', 'mark', `${numbers[i]}.`), el('span', 'txt', step.text.trim()));
      blocks.push(block(row, { breakBefore: i > 0 && step.breakBefore && !prev.heading }));
    });
  }

  const notes = recipe.notes.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (notes.length) {
    heading(words.notes, recipe.breaks.beforeNotes);
    notes.forEach((text, i) => blocks.push(block(el('div', `c-note${i === 0 ? ' lead' : ''}`, text))));
  }
  return blocks;
}

const mm = (v) => `${v}mm`;

function contentBox(page, style) {
  const m = style.margins;
  return {
    left: m.left,
    top: m.top,
    width: Math.max(page.w - m.left - m.right, 20),
    height: Math.max(page.h - m.top - m.bottom, 20),
  };
}

function newPageElement(page, style) {
  const node = el('div', 'card-page');
  applyStyle(node, style);
  node.style.width = mm(page.w);
  node.style.height = mm(page.h);
  return node;
}

function contentElement(box) {
  const content = el('div', 'card-content');
  Object.assign(content.style, { left: mm(box.left), top: mm(box.top), width: mm(box.width) });
  return content;
}

// 'shrink': a long title gets smaller in half-point steps until it fits on one line.
// 'wrap': the title keeps its size and breaks onto more lines.
function fitTitle(title, base, mode) {
  title.style.fontSize = `${base}pt`;
  if (mode === 'wrap') {
    title.classList.remove('fit');
    return false;
  }
  const overflows = () => title.scrollWidth > title.clientWidth + 0.5;
  let size = base;
  while (overflows() && size > MIN_TITLE_PT) {
    size -= 0.5;
    title.style.fontSize = `${size}pt`;
  }
  // Even the smallest size is too wide: let it wrap rather than cut it off.
  const tooLong = overflows();
  title.classList.remove('fit');
  return tooLong;
}

// The category as a coloured tag in the upper right corner, in the top margin above the title.
function categoryTag(recipe, ctx, box) {
  if (!ctx.style.show.category) return null;
  const name = categoryName(ctx.categories, recipe.category);
  if (!name) return null;
  const color = categoryColor(ctx.categories, recipe.category) || ctx.style.colors.primary;
  const tag = el('div', 'c-tag');
  tag.append(el('span', null, name));
  tag.style.setProperty('--tag-bg', color);
  tag.style.setProperty('--tag-fg', textOn(color));
  tag.style.right = mm(ctx.style.margins.right);
  // The height of .c-tag in card.css.
  const height = ((ctx.style.sizes.meta - 1) * 1.3 + 2.6) * PT_TO_MM;
  tag.style.top = mm(Math.max(box.top - TAG_GAP_MM - height, 2.5));
  return tag;
}

// Returns { pages: [element], warnings: [key] }. `host` is an attached element the
// measuring happens in; it is left empty afterwards.
export async function renderRecipe(recipe, ctx, host) {
  let { style } = ctx;
  await loadCardFont(style);
  const page = pageSize(style);
  const box = contentBox(page, style);
  const warnings = [];

  const measurePage = newPageElement(page, style);
  measurePage.style.height = 'auto';
  const measure = contentElement(box);
  measure.style.position = 'static';
  measurePage.append(measure);
  host.append(measurePage);

  const blocks = buildBlocks(recipe, ctx);
  for (const b of blocks) measure.append(b.node);
  if (fitTitle(blocks[0].node, style.sizes.title, recipe.titleFit)) warnings.push('preview.titleTooLong');

  // The amount column grows for long amounts such as "4 Stangen", for all rows of the recipe.
  const widest = Math.max(0, ...[...measure.querySelectorAll('.c-ing .amt')].map((n) => n.scrollWidth));
  const needed = widest / MM_TO_PX + AMOUNT_GAP_MM + 0.3;
  if (needed > style.amountColumn) {
    style = { ...style, amountColumn: Math.ceil(needed * 2) / 2 };
    applyStyle(measurePage, style);
  }

  // Follow-on pages carry the title in the top margin, like a Word header; their text
  // starts below it.
  const running = el('div', 'c-running', recipeTitle(recipe, '\u00a0'));
  measure.append(running);
  const runningTop = Math.max(style.margins.top - 5, 3);
  const runningBottom = runningTop + running.getBoundingClientRect().height / MM_TO_PX;
  const restTop = Math.max(style.margins.top, runningBottom + RUNNING_GAP_MM);

  const measured = blocks.map((b) => ({
    height: b.node.getBoundingClientRect().height,
    spaceBefore: parseFloat(getComputedStyle(b.node).paddingTop) || 0,
    keepWithNext: b.keepWithNext,
    breakBefore: b.breakBefore,
  }));
  measurePage.remove();

  const result = paginate(measured, {
    first: box.height * MM_TO_PX,
    rest: (page.h - restTop - style.margins.bottom) * MM_TO_PX,
  });
  if (result.overflow.length) warnings.push('preview.overflow');

  const total = result.pages.length;
  const pages = result.pages.map((indexes, p) => {
    const node = newPageElement(page, style);
    const content = contentElement(p > 0 ? { ...box, top: restTop } : box);
    if (p > 0) {
      const header = running.cloneNode(true);
      Object.assign(header.style, { left: mm(box.left), top: mm(runningTop), width: mm(box.width) });
      node.append(header);
    }
    indexes.forEach((i, n) => {
      const b = blocks[i].node;
      b.classList.toggle('at-top', n === 0);
      content.append(b);
    });
    node.append(content);
    if (p === 0) {
      const tag = categoryTag(recipe, { ...ctx, style }, box);
      if (tag) node.append(tag);
    }
    if (total > 1) {
      const folio = el('div', 'c-folio', `${p + 1}  /  ${total}`);
      folio.style.left = mm(box.left);
      folio.style.bottom = mm(Math.min(Math.max(style.margins.bottom * 0.35, 5), 8));
      node.append(folio);
    }
    return node;
  });
  return { pages, warnings };
}

// Print sheets for several recipes: every page goes on a sheet of the card size, or two
// pages side by side on a sheet of double width. With duplex the sides alternate front and
// back (see layoutSheets in src/shared/paper.js).
export async function renderSheets(recipes, ctx, { twoUp = false, cutMarks = true, duplex = 'off' } = {}, host) {
  const page = pageSize(ctx.style);
  const sheet = sheetSize(page, twoUp);
  const offsets = slotOffsets(page, twoUp);
  const recipePages = [];
  const warnings = new Set();
  for (const recipe of recipes) {
    const res = await renderRecipe(recipe, ctx, host);
    recipePages.push(res.pages);
    res.warnings.forEach((w) => warnings.add(w));
  }
  const sides = layoutSheets(recipePages, { twoUp, duplex });
  const sheets = sides.map((slots) => {
    const node = el('div', 'sheet');
    node.style.width = mm(sheet.w);
    node.style.height = mm(sheet.h);
    slots.forEach((p, i) => {
      if (!p) return;
      p.style.left = mm(offsets[i].x);
      p.style.top = mm(offsets[i].y);
      node.append(p);
    });
    if (twoUp && cutMarks) {
      for (const top of [0, sheet.h - 5]) {
        const cut = el('div', 'cut');
        Object.assign(cut.style, { left: mm(offsets[1].x), top: mm(top), height: mm(5) });
        node.append(cut);
      }
    }
    return node;
  });
  return {
    sheets,
    pages: recipePages.reduce((n, p) => n + p.length, 0),
    papers: paperCount(sheets.length, duplex),
    sheet,
    warnings: [...warnings],
  };
}
