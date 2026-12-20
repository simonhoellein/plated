// The recipe form. It is rebuilt when the recipe or its structure changes (rows added,
// removed or moved, undo). Typing only updates the model, so the focus stays put.

import { h, icon, iconButton, rawSvg, autoGrow } from '../lib/dom.js';
import { state, on, change, mutate, updateSettings, emit } from '../lib/store.js';
import { emptyIngredient, emptyGroup, emptyStep, emptyStage, stepNumbers, SECTION_BREAKS } from '../../shared/model.js';
import { HEAT_MODES, RACKS } from '../../shared/baking.js';
import { cardStrings } from '../../shared/i18n.js';
import { parseIngredientText, customUnits } from '../../shared/units.js';
import { confirmDialog, pasteDialog } from './dialogs.js';
import { enhanceSelect } from './select.js';
import { closeUnitSuggestions, unitSuggestions } from './unitSuggestions.js';

const root = () => document.getElementById('editor');

// Same rule as a group line in parseIngredientText (src/shared/units.js).
const HEADING_LINE = /^[^\d].{0,40}:$/;

// ---- Paths: every input carries data-path, e.g. "ing.0.3.name", "step.2.text" ----

function target(recipe, path) {
  const p = path.split('.');
  switch (p[0]) {
    case 'title':
    case 'category':
    case 'owner':
    case 'notes':
      return [recipe, p[0]];
    case 'portions':
      return [recipe.portions, p[1]];
    case 'group':
      return [recipe.ingredients.groups[+p[1]], 'title'];
    case 'ing':
      return [recipe.ingredients.groups[+p[1]].items[+p[2]], p[3]];
    case 'stage':
      return [recipe.baking.stages[+p[1]], p[2]];
    case 'step':
      return [recipe.steps[+p[1]], p[2]];
    case 'breaks':
      return [recipe.breaks, p[1]];
    default:
      return [null, null];
  }
}

function setPath(path, value) {
  const [obj, key] = target(state.recipe, path);
  if (!obj) return;
  obj[key] = value;
  change(path);
}

// ---- Focus restore after a rebuild ----

let pendingFocus = null;

function focusPath(path, caret = 'end') {
  pendingFocus = { path, caret };
}

function applyFocus() {
  if (!pendingFocus) return;
  const { path, caret } = pendingFocus;
  pendingFocus = null;
  const node = root().querySelector(`[data-path="${CSS.escape(path)}"]`);
  if (!node) return;
  node.focus();
  if (typeof node.setSelectionRange === 'function' && node.type !== 'checkbox') {
    const pos = caret === 'start' ? 0 : caret === 'end' ? node.value.length : caret;
    try {
      node.setSelectionRange(pos, pos);
    } catch {
      // number inputs have no selection
    }
  }
  node.scrollIntoView({ block: 'nearest' });
}

// ---- Fields ----

function input(path, attrs = {}) {
  const [obj, key] = target(state.recipe, path);
  return h('input', { type: 'text', autocomplete: 'off', spellcheck: 'true', ...attrs, value: obj?.[key] ?? '', dataset: { path } });
}

function textarea(path, attrs = {}) {
  const [obj, key] = target(state.recipe, path);
  const node = h('textarea', { rows: 1, spellcheck: 'true', ...attrs, dataset: { path } });
  node.value = obj?.[key] ?? '';
  return node;
}

function checkbox(path, label) {
  const [obj, key] = target(state.recipe, path);
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: Boolean(obj?.[key]), dataset: { path } }), label);
}

function segmented(items, current, onPick, label) {
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label }, items.map(([value, text, ico]) => h('button', {
    type: 'button',
    role: 'radio',
    class: value === current ? 'active' : '',
    'aria-checked': String(value === current),
    onclick: () => value !== current && onPick(value),
  }, ico ? icon(ico) : null, text)));
}

// ---- Sections ----

function header() {
  const t = state.t;
  const r = state.recipe;
  const collapsed = state.settings.ui.libraryCollapsed;
  return h('div', { class: 'ed-head' },
    collapsed ? iconButton('sidebar', t('library.expand'), { onclick: () => updateSettings({ ui: { ...state.settings.ui, libraryCollapsed: false } }) }) : null,
    segmented([['cooking', t('type.cooking'), 'pot'], ['baking', t('type.baking'), 'whisk']], r.type, (type) => mutate('type', (rec) => {
      rec.type = type;
      if (type === 'baking' && !rec.baking.stages.length) rec.baking.stages.push(emptyStage());
    }), t('editor.title')),
    ownerSelect(),
    h('span', { class: 'meta', title: state.file || '' }, r.updated ? new Intl.DateTimeFormat(state.settings.uiLanguage).format(new Date(`${r.updated}T12:00`)) : ''));
}

// Who created the recipe. The choices are your own name and everyone who owns a recipe in
// the library. The field is a quiet button showing the name, so it is exactly as wide as the name.
function ownerSelect() {
  const t = state.t;
  const r = state.recipe;
  const names = new Set([state.settings.author.trim(), r.owner, ...state.library.map((e) => e.recipe.owner)].filter(Boolean));
  const text = h('span', { class: 'owner-name' }, r.owner || t('editor.noOwner'));
  const button = h('button', {
    type: 'button',
    class: `owner-field${r.owner ? '' : ' empty'}`,
    title: [r.owner, t('editor.ownerHint')].filter(Boolean).join('\n'),
  }, icon('user'), text, icon('down', 'ico select-chevron'));
  const select = h('select', {
    dataset: { path: 'owner' },
    'aria-label': t('editor.owner'),
    onchange: (e) => {
      text.textContent = e.target.value || t('editor.noOwner');
      button.classList.toggle('empty', !e.target.value);
    },
  },
  h('option', { value: '', selected: !r.owner }, t('editor.noOwner')),
  [...names].sort((a, b) => a.localeCompare(b)).map((name) => h('option', { value: name, selected: r.owner === name, dataset: { icon: 'user' } }, name)));
  enhanceSelect(select, { trigger: button });
  return h('span', { class: 'owner-wrap' }, button, select);
}

function metaFields() {
  const t = state.t;
  const r = state.recipe;
  const cats = state.settings.categories;
  const known = cats.some((c) => c.id === r.category);
  const wrap = r.titleFit === 'wrap';
  return [
    h('div', { class: 'title-row' },
      input('title', { class: 'title-input', placeholder: t('editor.titlePlaceholder'), 'aria-label': t('editor.title'), maxlength: 200 }),
      h('button', {
        type: 'button',
        class: `icon title-fit${wrap ? ' on' : ''}`,
        title: t('editor.titleWrap'),
        'aria-label': t('editor.titleWrap'),
        'aria-pressed': String(wrap),
        onclick: () => mutate('titleFit', (rec) => {
          rec.titleFit = rec.titleFit === 'wrap' ? 'shrink' : 'wrap';
        }),
      }, icon('wrap'))),
    h('div', { class: 'grid-meta' },
      h('label', {}, t('editor.category'), h('select', { dataset: { path: 'category' } },
        h('option', { value: '', selected: !r.category, dataset: { swatch: '' } }, t('editor.noCategory')),
        cats.map((c) => h('option', { value: c.id, selected: r.category === c.id, dataset: { swatch: c.color } }, c.name)),
        !known && r.category ? h('option', { value: r.category, selected: true, dataset: { swatch: '' } }, r.category) : null,
        h('option', { value: '__edit', dataset: { action: '', icon: 'settings' } }, t('editor.editCategories')))),
      h('label', {}, t('editor.portions'), input('portions.amount', { placeholder: '4', inputmode: 'decimal', maxlength: 20 })),
      h('label', {}, t('editor.portionsLabel'), input('portions.label', {
        placeholder: cardStrings(state.settings.style.cardLanguage).portions, maxlength: 60,
      }))),
  ];
}

function stageCard(stage, s, count) {
  const t = state.t;
  const words = cardStrings(state.settings.style.cardLanguage);
  const label = (id) => words.modes[id] || id;
  return h('div', { class: 'stage' },
    h('div', { class: 'stage-head' },
      h('strong', {}, count > 1 ? `${t('editor.stage', { n: s + 1 })} · ` : '', h('span', { class: 'mode-name' }, label(stage.mode))),
      iconButton('x', t('editor.removeStage'), {
        class: 'row-x',
        onclick: () => mutate('stage', (rec) => rec.baking.stages.splice(s, 1)),
      })),
    h('div', { class: 'mode-picker', role: 'radiogroup', 'aria-label': t('editor.heatMode') }, HEAT_MODES.map((m) => h('button', {
      type: 'button',
      role: 'radio',
      class: stage.mode === m.id ? 'active' : '',
      'aria-checked': String(stage.mode === m.id),
      title: label(m.id),
      'aria-label': label(m.id),
      onclick: () => mutate(`stage.${s}.mode`, (rec) => {
        rec.baking.stages[s].mode = m.id;
      }),
    }, rawSvg(m.svg)))),
    h('div', { class: 'stage-grid' },
      h('label', {}, t('editor.temp'), h('div', { class: 'field-row' }, input(`stage.${s}.temp`, { placeholder: '180', inputmode: 'numeric', maxlength: 12 }), h('span', { class: 'suffix' }, '°C'))),
      h('label', {}, t('editor.duration'), h('div', { class: 'field-row' },
        input(`stage.${s}.duration`, { placeholder: '35-40', maxlength: 16 }),
        h('select', { class: 'unit-select', dataset: { path: `stage.${s}.durationUnit` }, 'aria-label': t('editor.duration') },
          h('option', { value: 'min', selected: stage.durationUnit === 'min' }, 'min'),
          h('option', { value: 'h', selected: stage.durationUnit === 'h' }, 'h')))),
      h('label', {}, t('editor.rack'), h('select', { dataset: { path: `stage.${s}.rack` } },
        RACKS.map((v) => h('option', { value: v, selected: stage.rack === v }, t(v ? `editor.rack.${v}` : 'editor.rackNone')))))),
    h('div', { class: 'grid2' },
      checkbox(`stage.${s}.preheat`, t('editor.preheat')),
      h('label', {}, input(`stage.${s}.note`, { placeholder: t('editor.stageNotePlaceholder'), 'aria-label': t('editor.stageNote'), maxlength: 120 }))));
}

function bakingSection() {
  const t = state.t;
  const stages = state.recipe.baking.stages;
  return h('section', { class: 'ed-sec' },
    h('div', { class: 'sec-head' }, h('h3', {}, icon('whisk'), t('editor.baking'))),
    stages.map((stage, s) => stageCard(stage, s, stages.length)),
    h('div', { class: 'sec-tools' }, h('button', {
      type: 'button',
      class: 'small ghost',
      onclick: () => mutate('stage', (rec) => {
        const last = rec.baking.stages[rec.baking.stages.length - 1];
        rec.baking.stages.push(emptyStage(last ? { mode: last.mode } : {}));
      }),
    }, icon('plus'), t('editor.addStage'))));
}

function ingredientRow(item, g, i, mode) {
  const t = state.t;
  const base = `ing.${g}.${i}`;
  const grip = h('span', { class: 'grip', draggable: 'true', title: t('editor.drag'), dataset: { drag: `ing:${g}:${i}` } }, icon('grip'));
  const remove = iconButton('x', t('editor.removeRow'), { class: 'row-x', tabindex: '-1', dataset: { remove: `ing:${g}:${i}` } });
  if (mode === 'list') {
    return h('div', { class: 'row ing-row list', dataset: { row: `ing:${g}:${i}` } },
      grip, input(`${base}.name`, { placeholder: t('editor.ingredient'), 'aria-label': t('editor.ingredient') }), remove);
  }
  return h('div', { class: 'row ing-row table', dataset: { row: `ing:${g}:${i}` } },
    grip,
    input(`${base}.amount`, { class: 'amount', placeholder: t('editor.amount'), 'aria-label': t('editor.amount'), maxlength: 24 }),
    unitSuggestions(input(`${base}.unit`, { class: 'unit', placeholder: t('editor.unit'), 'aria-label': t('editor.unit'), maxlength: 24, spellcheck: 'false' }),
      () => [...document.getElementById('unitList').options].map((option) => option.value)),
    input(`${base}.name`, { placeholder: t('editor.ingredient'), 'aria-label': t('editor.ingredient') }),
    remove);
}

function ingredientsSection() {
  const t = state.t;
  const ing = state.recipe.ingredients;
  const many = ing.groups.length > 1;
  return h('section', { class: 'ed-sec' },
    h('div', { class: 'sec-head' },
      h('h3', {}, t('editor.ingredients')),
      segmented([['table', t('editor.modeTable')], ['list', t('editor.modeList')]], ing.mode, async (mode) => {
        const recipe = state.recipe;
        if (mode === 'list' && !(await confirmDialog({
          title: t('editor.modeListConfirmTitle'),
          text: t('editor.modeListConfirmText'),
          ok: t('editor.modeList'),
        }))) return;
        if (state.recipe !== recipe) return;
        mutate('ingmode', (rec) => {
          if (mode === 'list') {
            for (const group of rec.ingredients.groups) {
              for (const item of group.items) {
                item.amount = '';
                item.unit = '';
              }
            }
          }
          rec.ingredients.mode = mode;
        });
      }, t('editor.ingredients'))),
    ing.groups.map((group, g) => h('div', { class: 'ing-group' },
      many || group.title ? h('div', { class: 'group-head' },
        input(`group.${g}`, { placeholder: t('editor.groupTitle'), 'aria-label': t('editor.groupTitle'), maxlength: 80 }),
        many ? iconButton('x', t('editor.removeGroup'), { class: 'row-x', style: { opacity: 1 }, onclick: () => mutate('group', (rec) => rec.ingredients.groups.splice(g, 1)) }) : null) : null,
      group.items.map((item, i) => ingredientRow(item, g, i, ing.mode)),
      h('div', { class: 'row', dataset: { row: `ing:${g}:${group.items.length}`, tail: '1' } }),
      h('div', { class: 'sec-tools' }, h('button', {
        type: 'button',
        class: 'small ghost',
        onclick: () => {
          focusPath(`ing.${g}.${group.items.length}.${ing.mode === 'list' ? 'name' : 'amount'}`);
          mutate('ing', (rec) => rec.ingredients.groups[g].items.push(emptyIngredient()));
        },
      }, icon('plus'), t('editor.addIngredient'))))),
    h('div', { class: 'sec-tools' },
      h('button', {
        type: 'button',
        class: 'small ghost',
        onclick: () => {
          focusPath(`group.${state.recipe.ingredients.groups.length}`);
          mutate('group', (rec) => rec.ingredients.groups.push(emptyGroup({ items: [emptyIngredient()] })));
        },
      }, icon('plus'), t('editor.addGroup')),
      h('button', { type: 'button', class: 'small ghost', onclick: pasteIngredients }, icon('paste'), t('editor.pasteText'))));
}

function stepHeadingRow(step, s) {
  const t = state.t;
  return h('div', { class: `row step-row step-head${step.breakBefore && s > 0 ? ' has-break' : ''}`, dataset: { row: `step:${s}` } },
    h('span', { class: 'grip', draggable: 'true', title: t('editor.drag'), dataset: { drag: `step:${s}` } }, icon('grip')),
    input(`step.${s}.text`, { placeholder: t('editor.stepHeading'), 'aria-label': t('editor.stepHeading'), maxlength: 80 }),
    h('button', {
      type: 'button',
      class: `break-toggle restart-toggle${step.restartNumbering ? ' on' : ''}`,
      title: t('editor.restartNumbering'),
      'aria-label': t('editor.restartNumbering'),
      'aria-pressed': String(step.restartNumbering),
      tabindex: '-1',
      onclick: () => mutate(`step.${s}.restart`, (rec) => {
        rec.steps[s].restartNumbering = !rec.steps[s].restartNumbering;
      }),
    }, icon('renumber')),
    breakToggle(step, s),
    iconButton('x', t('editor.removeHeading'), { class: 'row-x', tabindex: '-1', dataset: { remove: `step:${s}` } }));
}

function breakToggle(step, s) {
  const t = state.t;
  if (s === 0) return h('span');
  return h('button', {
    type: 'button',
    class: `break-toggle${step.breakBefore ? ' on' : ''}`,
    title: t('editor.breakBeforeStep'),
    'aria-label': t('editor.breakBeforeStep'),
    'aria-pressed': String(step.breakBefore),
    tabindex: '-1',
    onclick: () => mutate(`step.${s}.break`, (rec) => {
      rec.steps[s].breakBefore = !rec.steps[s].breakBefore;
    }),
  }, icon('pagebreak'));
}

function stepsSection() {
  const t = state.t;
  const steps = state.recipe.steps;
  const numbers = stepNumbers(steps);
  return h('section', { class: 'ed-sec' },
    h('div', { class: 'sec-head' }, h('h3', {}, t('editor.steps'))),
    steps.map((step, s) => {
      if (step.heading) return stepHeadingRow(step, s);
      const number = numbers[s];
      return h('div', { class: `row step-row${step.breakBefore && s > 0 ? ' has-break' : ''}`, dataset: { row: `step:${s}` } },
        h('span', { class: 'grip', draggable: 'true', title: t('editor.drag'), dataset: { drag: `step:${s}` } }, icon('grip')),
        h('span', { class: 'num' }, `${number}.`),
        textarea(`step.${s}.text`, { placeholder: t('editor.stepPlaceholder'), 'aria-label': `${t('editor.steps')} ${number}` }),
        breakToggle(step, s),
        iconButton('x', t('editor.removeStep'), { class: 'row-x', tabindex: '-1', dataset: { remove: `step:${s}` } }));
    }),
    h('div', { class: 'row', dataset: { row: `step:${steps.length}`, tail: '1' } }),
    h('div', { class: 'sec-tools' },
      h('button', {
        type: 'button',
        class: 'small ghost',
        onclick: () => {
          focusPath(`step.${steps.length}.text`);
          mutate('step', (rec) => rec.steps.push(emptyStep()));
        },
      }, icon('plus'), t('editor.addStep')),
      h('button', {
        type: 'button',
        class: 'small ghost',
        onclick: () => {
          focusPath(`step.${steps.length}.text`);
          mutate('step', (rec) => rec.steps.push(emptyStep({ heading: true }), emptyStep()));
        },
      }, icon('plus'), t('editor.addGroup'))),
    h('p', { class: 'hint' }, t('editor.stepsHint')));
}

function notesSection() {
  const t = state.t;
  return h('section', { class: 'ed-sec' },
    h('div', { class: 'sec-head' }, h('h3', {}, t('editor.notes'))),
    textarea('notes', { class: 'notes', rows: 3, placeholder: t('editor.notesPlaceholder'), 'aria-label': t('editor.notes') }));
}

function pagesSection() {
  const t = state.t;
  const labels = {
    beforeIngredients: t('editor.breakBeforeIngredients'),
    beforeSteps: t('editor.breakBeforeSteps'),
    beforeNotes: t('editor.breakBeforeNotes'),
  };
  const open = state.settings.ui.sections.editorPages ?? SECTION_BREAKS.some((k) => state.recipe.breaks[k]);
  const details = h('details', { class: 'section', open },
    h('summary', {}, t('editor.pages')),
    SECTION_BREAKS.map((k) => checkbox(`breaks.${k}`, labels[k])),
    h('p', { class: 'hint' }, t('editor.pagesHint')));
  details.addEventListener('toggle', () => updateSettings({ ui: { ...state.settings.ui, sections: { ...state.settings.ui.sections, editorPages: details.open } } }, { silent: true }));
  return h('div', { class: 'ed-sec pages-sec' }, details);
}

function emptyState() {
  const t = state.t;
  const collapsed = state.settings.ui.libraryCollapsed;
  return h('div', { class: 'editor-inner' },
    collapsed ? h('div', { class: 'ed-head' }, iconButton('sidebar', t('library.expand'), { onclick: () => updateSettings({ ui: { ...state.settings.ui, libraryCollapsed: false } }) })) : null,
    h('div', { class: 'library-empty' }, h('strong', {}, t('editor.emptyTitle')), h('p', {}, t('editor.emptyText'))));
}

export function rebuild() {
  closeUnitSuggestions();
  const el = root();
  const scroll = el.scrollTop;
  if (!state.recipe) {
    el.replaceChildren(emptyState());
    return;
  }
  const r = state.recipe;
  el.replaceChildren(h('div', { class: 'editor-inner' },
    header(),
    metaFields(),
    r.type === 'baking' ? bakingSection() : null,
    ingredientsSection(),
    stepsSection(),
    notesSection(),
    pagesSection()));
  el.style.setProperty('--ing-amount', '#f5a37a');
  el.querySelectorAll('textarea').forEach(autoGrow);
  el.scrollTop = scroll;
  updateUnitList();
  applyFocus();
}

export function updateUnitList() {
  const list = document.getElementById('unitList');
  const units = state.settings.units;
  const extra = customUnits(state.library.map((e) => e.recipe), units);
  list.replaceChildren(...[...units, ...extra].map((u) => h('option', { value: u })));
}

// ---- Editing actions ----

async function pasteIngredients() {
  const res = await pasteDialog();
  if (!res || !res.text.trim()) return;
  const groups = parseIngredientText(res.text, state.settings.units);
  if (!groups.length) return;
  mutate('ing', (rec) => {
    const current = rec.ingredients.groups;
    if (res.replace) rec.ingredients.groups = groups.map((g) => emptyGroup(g));
    else {
      const last = current[current.length - 1];
      last.items = last.items.filter((i) => i.name.trim() || i.amount.trim() || i.unit.trim());
      const [first, ...rest] = groups;
      if (!first.title || !last.items.length) {
        if (first.title && !last.title) last.title = first.title;
        last.items.push(...first.items.map(emptyIngredient));
        rec.ingredients.groups.push(...rest.map((g) => emptyGroup(g)));
      } else rec.ingredients.groups.push(...groups.map((g) => emptyGroup(g)));
    }
    if (groups.some((g) => g.items.some((i) => i.amount || i.unit))) rec.ingredients.mode = 'table';
  });
}

// Several lines pasted into an ingredient row become rows below it.
function pasteIntoRow(event, g, i) {
  const text = event.clipboardData?.getData('text/plain') || '';
  if (!/\n/.test(text.trim())) return;
  event.preventDefault();
  const groups = parseIngredientText(text, state.settings.units);
  if (!groups.length) return;
  mutate('ing', (rec) => {
    const items = rec.ingredients.groups[g].items;
    const row = items[i];
    const empty = !row.name.trim() && !row.amount.trim() && !row.unit.trim();
    const [first, ...rest] = groups;
    if (first.title && !rec.ingredients.groups[g].title.trim()) rec.ingredients.groups[g].title = first.title;
    items.splice(empty ? i : i + 1, empty ? 1 : 0, ...first.items.map(emptyIngredient));
    rec.ingredients.groups.splice(g + 1, 0, ...rest.map((x) => emptyGroup(x)));
    if (groups.some((x) => x.items.some((it) => it.amount || it.unit))) rec.ingredients.mode = 'table';
    const lastIndex = (empty ? i : i + 1) + first.items.length - 1;
    focusPath(rest.length ? `ing.${g + rest.length}.${rest[rest.length - 1].items.length - 1}.name` : `ing.${g}.${lastIndex}.name`);
  });
}

// Several lines pasted into an empty step become one step each; "1." numbering goes, and a
// line ending in a colon ("Für die Creme:") becomes a subheading.
function pasteIntoStep(event, s) {
  const text = event.clipboardData?.getData('text/plain') || '';
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || state.recipe.steps[s].text.trim()) return;
  event.preventDefault();
  const steps = lines.map((l) => (HEADING_LINE.test(l)
    ? emptyStep({ text: l.slice(0, -1).trim(), heading: true })
    : emptyStep({ text: l.replace(/^\d+[.)]\s*/, '') })));
  focusPath(`step.${s + steps.length - 1}.text`);
  mutate('step', (rec) => rec.steps.splice(s, 1, ...steps));
}

function onKeydown(event) {
  const path = event.target.dataset?.path;
  if (!path || event.isComposing) return;
  const p = path.split('.');
  const r = state.recipe;

  if (p[0] === 'ing') {
    const g = +p[1];
    const i = +p[2];
    const items = r.ingredients.groups[g].items;
    const first = r.ingredients.mode === 'list' ? 'name' : 'amount';
    if (event.key === 'Enter') {
      event.preventDefault();
      focusPath(`ing.${g}.${i + 1}.${first}`);
      mutate('ing', (rec) => rec.ingredients.groups[g].items.splice(i + 1, 0, emptyIngredient()));
    } else if (event.key === 'Backspace' && event.target.value === '' && event.target.selectionStart === 0) {
      const row = items[i];
      if (row.name || row.amount || row.unit || items.length === 1) return;
      event.preventDefault();
      focusPath(i > 0 ? `ing.${g}.${i - 1}.name` : `ing.${g}.0.${first}`);
      mutate('ing', (rec) => rec.ingredients.groups[g].items.splice(i, 1));
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target.tagName === 'INPUT' && p[3] !== 'unit') {
      const j = event.key === 'ArrowDown' ? i + 1 : i - 1;
      const next = root().querySelector(`[data-path="ing.${g}.${j}.${p[3]}"]`);
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  } else if (p[0] === 'step' && p[2] === 'text' && r.steps[+p[1]].heading) {
    const s = +p[1];
    if (event.key === 'Enter') {
      event.preventDefault();
      focusPath(`step.${s + 1}.text`, 'start');
      if (r.steps[s + 1] && !r.steps[s + 1].heading) applyFocus();
      else mutate('step', (rec) => rec.steps.splice(s + 1, 0, emptyStep()));
    } else if (event.key === 'Backspace' && event.target.value === '' && r.steps.length > 1) {
      event.preventDefault();
      focusPath(`step.${Math.max(s - 1, 0)}.text`, s > 0 ? 'end' : 'start');
      mutate('step', (rec) => rec.steps.splice(s, 1));
    }
  } else if (p[0] === 'step' && p[2] === 'text') {
    const s = +p[1];
    const ta = event.target;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      const before = ta.value.slice(0, ta.selectionStart);
      const after = ta.value.slice(ta.selectionEnd);
      focusPath(`step.${s + 1}.text`, 'start');
      mutate('step', (rec) => {
        rec.steps[s].text = before.replace(/\s+$/, '');
        rec.steps.splice(s + 1, 0, emptyStep({ text: after.replace(/^\s+/, '') }));
      });
    } else if (event.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0 && s > 0) {
      const prev = r.steps[s - 1].text;
      // Step text never merges into a subheading; an empty step under one goes away.
      if (r.steps[s - 1].heading && ta.value) return;
      event.preventDefault();
      focusPath(`step.${s - 1}.text`, prev.length + (prev && ta.value ? 1 : 0));
      mutate('step', (rec) => {
        rec.steps[s - 1].text = prev && ta.value ? `${prev} ${ta.value}` : prev + ta.value;
        rec.steps.splice(s, 1);
      });
    }
  } else if (p[0] === 'group' && event.key === 'Enter') {
    event.preventDefault();
    const g = +p[1];
    focusPath(`ing.${g}.0.${r.ingredients.mode === 'list' ? 'name' : 'amount'}`);
    applyFocus();
  } else if (p[0] === 'title' && event.key === 'Enter') {
    event.preventDefault();
    root().querySelector('[data-path="category"]')?.focus();
  }
}

function onInput(event) {
  const node = event.target;
  const path = node.dataset?.path;
  if (!path || !state.recipe) return;
  if (node.type === 'checkbox') {
    setPath(path, node.checked);
    return;
  }
  if (path === 'category' && node.value === '__edit') {
    node.value = state.recipe.category;
    emit('settings-tab', 'library');
    emit('open-panel', 'settings');
    return;
  }
  setPath(path, node.value);
  if (node.tagName === 'TEXTAREA') autoGrow(node);
}

function onClick(event) {
  const btn = event.target.closest('[data-remove]');
  if (!btn) return;
  const [kind, a, b] = btn.dataset.remove.split(':');
  if (kind === 'ing') {
    mutate('ing', (rec) => {
      const items = rec.ingredients.groups[+a].items;
      items.splice(+b, 1);
      if (!items.length && rec.ingredients.groups.length === 1) items.push(emptyIngredient());
    });
  } else if (kind === 'step') {
    mutate('step', (rec) => rec.steps.splice(+a, 1));
  }
}

function onPaste(event) {
  const path = event.target.dataset?.path;
  if (!path) return;
  const p = path.split('.');
  if (p[0] === 'ing') pasteIntoRow(event, +p[1], +p[2]);
  else if (p[0] === 'step' && p[2] === 'text') pasteIntoStep(event, +p[1]);
}

// ---- Drag and drop to reorder ingredients (also across groups) and steps ----

let drag = null;

function rowFromEvent(event) {
  const row = event.target.closest('[data-row]');
  if (!row || !drag) return null;
  const [kind] = row.dataset.row.split(':');
  return kind === drag.kind ? row : null;
}

function clearDrop() {
  root().querySelectorAll('.drop-before, .drop-after, .dragging').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'dragging'));
}

function onDragStart(event) {
  const handle = event.target.closest?.('[data-drag]');
  if (!handle) return;
  const [kind, a, b] = handle.dataset.drag.split(':');
  drag = { kind, g: +a, i: kind === 'ing' ? +b : +a };
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', '');
  const row = handle.closest('[data-row]');
  event.dataTransfer.setDragImage(row, 20, 16);
  requestAnimationFrame(() => row.classList.add('dragging'));
}

function onDragOver(event) {
  const row = rowFromEvent(event);
  if (!row) return;
  event.preventDefault();
  root().querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
  const rect = row.getBoundingClientRect();
  const after = !row.dataset.tail && event.clientY > rect.top + rect.height / 2;
  row.classList.add(after ? 'drop-after' : 'drop-before');
}

function onDrop(event) {
  const row = rowFromEvent(event);
  if (!row) return;
  event.preventDefault();
  const after = row.classList.contains('drop-after');
  const [kind, a, b] = row.dataset.row.split(':');
  const from = drag;
  clearDrop();
  drag = null;
  if (kind === 'ing') {
    const g = +a;
    let i = +b + (after ? 1 : 0);
    mutate('ing', (rec) => {
      const source = rec.ingredients.groups[from.g].items;
      const [item] = source.splice(from.i, 1);
      if (from.g === g && from.i < i) i -= 1;
      rec.ingredients.groups[g].items.splice(i, 0, item);
      if (!source.length) source.push(emptyIngredient());
    });
  } else {
    let i = +a + (after ? 1 : 0);
    mutate('step', (rec) => {
      const [step] = rec.steps.splice(from.i, 1);
      if (from.i < i) i -= 1;
      rec.steps.splice(i, 0, step);
    });
  }
}

export function initEditor() {
  const el = root();
  el.addEventListener('input', onInput);
  el.addEventListener('keydown', onKeydown);
  el.addEventListener('click', onClick);
  el.addEventListener('paste', onPaste);
  el.addEventListener('dragstart', onDragStart);
  el.addEventListener('dragover', onDragOver);
  el.addEventListener('dragleave', (event) => {
    if (!el.contains(event.relatedTarget)) clearDrop();
  });
  el.addEventListener('drop', onDrop);
  el.addEventListener('dragend', () => {
    clearDrop();
    drag = null;
  });
}

export function focusTitle() {
  focusPath('title');
  applyFocus();
}

on('recipe:replaced', rebuild);
on('recipe:structure', rebuild);
