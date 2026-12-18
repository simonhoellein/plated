// The preview next to the editor: the current recipe as card pages, or the print sheets
// while the Print panel is open. It uses the same renderer as the PDF.

import { h, debounce } from '../lib/dom.js';
import { state, on, updateSettings } from '../lib/store.js';
import { renderRecipe, renderSheets } from '../lib/render.js';
import { pageSize, MM_TO_PX } from '../../shared/paper.js';
import { SAMPLE_RECIPE } from '../../shared/sample.js';
import { sortRecipes } from '../../shared/model.js';
import { summaryText } from './printPanel.js';

const stage = () => document.getElementById('previewStage');
const measure = () => document.getElementById('measure');
let token = 0;
let lastSizes = [];

function ctx() {
  return { style: state.settings.style, categories: state.settings.categories, author: state.settings.author };
}

// The recipes of the print job, in library order, each repeated for its copies.
export function printRecipes() {
  const chosen = state.library.filter((e) => state.printSelection.has(e.recipe.id));
  return sortRecipes(chosen, state.settings.categories, (e) => e.recipe)
    .map((e) => (e.recipe.id === state.currentId && state.recipe ? state.recipe : e.recipe));
}

function zoomFor(w, height) {
  const z = state.settings.ui.zoom;
  if (z !== 'fit') return Number(z);
  const box = document.getElementById('preview').getBoundingClientRect();
  const fit = Math.min((box.height - 96) / height, (box.width - 64) / w);
  return Math.max(0.25, Math.min(fit, 1.6));
}

function frame(node, w, height, caption) {
  const scale = zoomFor(w, height);
  node.style.transform = `scale(${scale})`;
  const holder = h('div', { class: 'page-frame', style: { width: `${w * scale}px`, height: `${height * scale}px` } }, node);
  return h('div', { class: 'page-holder' }, holder, h('span', { class: 'page-caption' }, caption));
}

function setInfo(text, warnings = []) {
  document.getElementById('previewInfo').textContent = text;
  document.getElementById('warnings').replaceChildren(...warnings.map((w) => h('div', {}, state.t(w))));
}

function paperLabel() {
  const style = state.settings.style;
  const page = pageSize(style);
  return style.paper === 'custom' ? `${page.w} × ${page.h} mm` : state.t(`paper.${style.paper}`);
}

async function draw() {
  const my = ++token;
  const t = state.t;
  const host = measure();
  if (state.panel === 'print') {
    const recipes = printRecipes();
    if (!recipes.length) {
      stage().replaceChildren(h('div', { class: 'empty-hint' }, h('strong', {}, t('print.nothing'))));
      setInfo('');
      return;
    }
    const copies = state.settings.print.copies;
    const list = recipes.flatMap((r) => Array.from({ length: copies }, () => r));
    const res = await renderSheets(list, ctx(), state.settings.print, host);
    if (my !== token) return;
    const w = res.sheet.w * MM_TO_PX;
    const hgt = res.sheet.h * MM_TO_PX;
    lastSizes = [w, hgt];
    const duplex = state.settings.print.duplex !== 'off';
    const caption = (i) => (duplex
      ? `${t('preview.sheet', { n: Math.floor(i / 2) + 1 })} · ${t(i % 2 ? 'preview.back' : 'preview.front')}`
      : t('preview.sheet', { n: i + 1 }));
    stage().replaceChildren(h('div', { class: 'pages' }, res.sheets.map((s, i) => frame(s, w, hgt, caption(i)))));
    const detail = { pages: res.pages, papers: res.papers, duplex: state.settings.print.duplex };
    setInfo(`${res.sheet.w} × ${res.sheet.h} mm · ${summaryText(detail)}`, res.warnings);
    document.dispatchEvent(new CustomEvent('print-summary', { detail }));
    return;
  }
  const recipe = state.recipe || (state.panel === 'style' ? SAMPLE_RECIPE : null);
  if (!recipe) {
    stage().replaceChildren();
    setInfo('');
    return;
  }
  const res = await renderRecipe(recipe, ctx(), host);
  if (my !== token) return;
  const page = pageSize(state.settings.style);
  const w = page.w * MM_TO_PX;
  const hgt = page.h * MM_TO_PX;
  lastSizes = [w, hgt];
  stage().replaceChildren(h('div', { class: 'pages' }, res.pages.map((p, i) => frame(p, w, hgt, t('preview.page', { n: i + 1 })))));
  const count = res.pages.length === 1 ? t('preview.onePage') : t('preview.pages', { n: res.pages.length });
  setInfo(`${paperLabel()} · ${count}`, res.warnings);
}

const schedule = debounce(() => draw().catch((err) => console.error('Preview failed', err)), 120);

export function refreshPreview(now = false) {
  if (now) schedule.flush();
  else schedule();
}

function rescale() {
  if (!lastSizes.length) return;
  const [w, hgt] = lastSizes;
  const scale = zoomFor(w, hgt);
  stage().querySelectorAll('.page-frame').forEach((f) => {
    f.style.width = `${w * scale}px`;
    f.style.height = `${hgt * scale}px`;
    f.firstChild.style.transform = `scale(${scale})`;
  });
}

export function initPreview() {
  const zoom = document.getElementById('zoom');
  zoom.value = state.settings.ui.zoom;
  zoom.addEventListener('change', () => {
    updateSettings({ ui: { ...state.settings.ui, zoom: zoom.value } }, { silent: true });
    rescale();
  });
  new ResizeObserver(() => rescale()).observe(document.getElementById('preview'));
  stage().classList.add('pages-stage');
}

on('recipe:changed', () => refreshPreview());
on('recipe:replaced', () => refreshPreview(true));
on('settings', () => refreshPreview());
on('library', () => {
  if (state.panel === 'print') refreshPreview();
});
on('print-selection', () => refreshPreview());
on('panel', () => refreshPreview(true));

