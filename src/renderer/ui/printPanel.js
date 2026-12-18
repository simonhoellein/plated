import { h, fill, icon } from '../lib/dom.js';
import { state, updateSettings, on, emit, saveNow } from '../lib/store.js';
import { api } from '../lib/api.js';
import { sortRecipes, categoryName, categoryColor, recipeTitle } from '../../shared/model.js';
import { pageSize, sheetSize } from '../../shared/paper.js';
import { printRecipes } from './preview.js';
import { toast } from './dialogs.js';

const root = () => document.getElementById('panel-print');
let printers = null;
let summaryEl = null;

function setPrint(patch, rebuild = false) {
  updateSettings({ print: { ...state.settings.print, ...patch } });
  if (rebuild) buildPrintPanel();
}

function selectionChanged() {
  emit('print-selection');
}

async function loadPrinters() {
  try {
    printers = await api.printers();
  } catch {
    printers = [];
  }
  if (state.panel === 'print') buildPrintPanel();
}

function sizeLabel(size) {
  const fmt = (n) => String(Math.round(n * 10) / 10).replace('.', state.settings.uiLanguage === 'de' ? ',' : '.');
  return `${fmt(size.w)} × ${fmt(size.h)} mm`;
}

function recipeList() {
  const t = state.t;
  const list = sortRecipes(state.library.filter((e) => e.file || e.recipe.id === state.currentId), state.settings.categories, (e) => e.recipe);
  const out = [];
  let group = null;
  for (const { recipe } of list) {
    const cat = categoryName(state.settings.categories, recipe.category) || t('library.noCategory');
    if (cat !== group) {
      group = cat;
      const color = categoryColor(state.settings.categories, recipe.category);
      out.push(h('div', { class: 'list-group' }, h('span', { class: 'cat-dot', style: { background: color || 'transparent' } }), h('span', {}, cat)));
    }
    out.push(h('label', { class: 'check' }, h('input', {
      type: 'checkbox',
      checked: state.printSelection.has(recipe.id),
      onchange: (e) => {
        if (e.target.checked) state.printSelection.add(recipe.id);
        else state.printSelection.delete(recipe.id);
        selectionChanged();
      },
    }), h('span', {}, recipeTitle(recipe, t('state.untitled')))));
  }
  return out;
}

// Prints or exports the given recipes, by default the ones selected in the Print panel.
export async function runJob(kind, recipes = null) {
  const t = state.t;
  await saveNow();
  recipes = recipes || printRecipes();
  if (!recipes.length) {
    toast(t('print.nothing'), 'error');
    return;
  }
  const p = state.settings.print;
  const options = {
    twoUp: p.twoUp, cutMarks: p.cutMarks, copies: p.copies, printer: p.printer, systemDialog: p.systemDialog,
    separate: p.separate, openAfter: p.openAfter, duplex: p.duplex, paperWeight: p.paperWeight,
  };
  document.body.classList.add('busy');
  try {
    if (kind === 'print') {
      await api.print({ recipes, options });
      toast(t('print.done'), 'success');
    } else {
      const res = await api.exportPdf({ recipes, options });
      if (res) toast(res.paths.length > 1 ? t('print.exportedMany', { n: res.paths.length }) : t('print.exported'), 'success');
    }
  } catch (err) {
    toast(err.code === 'CANCELLED' ? t('print.cancelled') : t('toast.error', { error: err.message }), err.code === 'CANCELLED' ? '' : 'error');
  } finally {
    document.body.classList.remove('busy');
  }
}

export function summaryText({ pages, papers, duplex }) {
  return duplex && duplex !== 'off'
    ? state.t('print.summaryDuplex', { pages, papers })
    : state.t('print.summary', { pages, sheets: papers });
}

export function exportCurrent() {
  if (state.recipe && !state.printSelection.size) state.printSelection.add(state.recipe.id);
  return runJob('pdf');
}

export function buildPrintPanel() {
  const t = state.t;
  const p = state.settings.print;
  if (printers === null) {
    printers = [];
    loadPrinters();
  }
  const page = pageSize(state.settings.style);
  const sheet = sheetSize(page, true);
  const n = state.printSelection.size;
  summaryEl = h('div', { class: 'print-summary' });

  fill(root(),
    h('header', { class: 'panel-head' }, h('h2', {}, t('print.title')), h('p', {}, t('print.intro'))),
    h('div', { class: 'section-head' },
      h('h3', {}, t('print.selected', { n })),
      h('div', { class: 'btn-group' },
        h('button', {
          type: 'button',
          class: 'small ghost',
          disabled: !state.recipe,
          onclick: () => {
            state.printSelection = new Set(state.recipe ? [state.recipe.id] : []);
            selectionChanged();
          },
        }, t('print.current')),
        h('button', {
          type: 'button',
          class: 'small ghost',
          disabled: !n,
          onclick: () => {
            state.printSelection = new Set();
            selectionChanged();
          },
        }, t('print.none')))),
    h('div', { class: 'print-list' }, recipeList()),

    h('div', { class: 'grid2' },
      h('label', {}, t('print.copies'), h('input', {
        type: 'number', min: 1, max: 99, value: p.copies,
        onchange: (e) => setPrint({ copies: Math.min(Math.max(Math.round(Number(e.target.value) || 1), 1), 99) }),
      })),
      h('label', {}, t('style.paperSize'), h('input', { type: 'text', disabled: true, value: sizeLabel(page) }))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: p.twoUp, onchange: (e) => setPrint({ twoUp: e.target.checked }, true) }), icon('cards'), t('print.twoUp')),
    p.twoUp ? h('p', { class: 'hint' }, t('print.twoUpHint', { page: sizeLabel(page), sheet: sizeLabel(sheet) })) : null,
    p.twoUp ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: p.cutMarks, onchange: (e) => setPrint({ cutMarks: e.target.checked }) }), t('print.cutMarks')) : null,

    h('label', { style: { marginTop: '12px' } }, t('print.duplex'), h('select', {
      onchange: (e) => setPrint({ duplex: e.target.value }, true),
    }, [['off', 'print.duplexOff'], ['long', 'print.duplexLong'], ['short', 'print.duplexShort']]
      .map(([v, key]) => h('option', { value: v, selected: p.duplex === v }, t(key))))),
    p.duplex !== 'off' ? h('p', { class: 'hint' }, t('print.duplexHint')) : null,
    h('label', {}, t('print.paperWeight'), h('select', {
      onchange: (e) => setPrint({ paperWeight: e.target.value }),
    }, [['plain', 'print.weightPlain'], ['heavy', 'print.weightHeavy'], ['card', 'print.weightCard']]
      .map(([v, key]) => h('option', { value: v, selected: p.paperWeight === v }, t(key))))),
    h('p', { class: 'hint' }, t('print.weightHint')),

    h('h3', {}, t('print.printer')),
    h('select', {
      'aria-label': t('print.printer'),
      onchange: (e) => setPrint({ printer: e.target.value }),
    }, h('option', { value: '', selected: !p.printer, dataset: { icon: 'print' } }, t('print.defaultPrinter')),
    (printers || []).map((pr) => h('option', { value: pr.name, selected: p.printer === pr.name, dataset: { icon: 'print' } }, pr.displayName))),
    h('label', { class: 'check', style: { marginTop: '10px' } }, h('input', { type: 'checkbox', checked: p.systemDialog, onchange: (e) => setPrint({ systemDialog: e.target.checked }) }), t('print.systemDialog')),
    h('p', { class: 'hint' }, t('print.scaleHint')),

    summaryEl,
    h('div', { class: 'print-actions' },
      h('button', { type: 'button', class: 'primary', disabled: !n, onclick: () => runJob('print') }, icon('print'), t('print.print')),
      h('button', { type: 'button', disabled: !n, onclick: () => runJob('pdf') }, icon('pdf'), t('print.exportPdf'))),
    n > 1 ? h('label', { class: 'check', style: { marginTop: '12px' } }, h('input', { type: 'checkbox', checked: p.separate, onchange: (e) => setPrint({ separate: e.target.checked }) }), t('print.separate')) : null,
    h('label', { class: 'check', style: { marginTop: n > 1 ? '0' : '12px' } }, h('input', { type: 'checkbox', checked: p.openAfter, onchange: (e) => setPrint({ openAfter: e.target.checked }) }), t('print.openAfter')),
  );
  summaryEl.hidden = true;
}

document.addEventListener('print-summary', (e) => {
  if (!summaryEl) return;
  summaryEl.hidden = false;
  summaryEl.replaceChildren(h('strong', {}, summaryText(e.detail)));
});

on('library', () => {
  if (state.panel === 'print') buildPrintPanel();
});

on('print-selection', () => {
  if (state.panel === 'print') buildPrintPanel();
});
