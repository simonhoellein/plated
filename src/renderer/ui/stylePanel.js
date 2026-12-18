import { h, fill, icon } from '../lib/dom.js';
import { state, updateSettings, on } from '../lib/store.js';
import { DEFAULT_STYLE, CARD_FONTS, CARD_LANGUAGES, normalizeStyle, SIZE_LIMITS, MARGIN_LIMITS, AMOUNT_LIMITS } from '../../shared/style.js';
import { CARD_PAPERS } from '../../shared/paper.js';
import { confirmDialog } from './dialogs.js';

const root = () => document.getElementById('panel-style');

function setStyle(patch) {
  updateSettings({ style: normalizeStyle({ ...state.settings.style, ...patch }) });
}

// Collapsible section that remembers whether it was open.
function section(id, title, open, ...children) {
  const sections = state.settings.ui.sections;
  const details = h('details', { class: 'section', open: sections[id] ?? open }, h('summary', {}, title), ...children);
  details.addEventListener('toggle', () => updateSettings({ ui: { ...state.settings.ui, sections: { ...state.settings.ui.sections, [id]: details.open } } }, { silent: true }));
  return details;
}

function numberField(label, value, [min, max], step, onValue) {
  return h('label', {}, label, h('input', {
    type: 'number', min, max, step, value,
    onchange: (e) => {
      const n = Number(e.target.value);
      if (Number.isFinite(n)) onValue(n);
    },
  }));
}

function colorRow(key, label) {
  const value = state.settings.style.colors[key];
  const code = h('code', {}, value);
  return h('div', { class: 'color-row' },
    h('input', {
      type: 'color',
      value,
      'aria-label': label,
      oninput: (e) => {
        code.textContent = e.target.value;
        setStyle({ colors: { ...state.settings.style.colors, [key]: e.target.value } });
      },
    }),
    h('span', {}, label),
    code);
}

export function buildStylePanel() {
  const t = state.t;
  const s = state.settings.style;
  const custom = !CARD_FONTS.includes(s.font);

  const fontSelect = h('select', {
    'aria-label': t('style.font'),
    onchange: (e) => {
      if (e.target.value === '__other') {
        fontInput.hidden = false;
        fontInput.focus();
      } else {
        setStyle({ font: e.target.value });
        buildStylePanel();
      }
    },
  }, CARD_FONTS.map((f) => h('option', { value: f, selected: s.font === f, style: { fontFamily: f } }, f)),
  h('option', { value: '__other', selected: custom }, t('style.fontOther')));
  const fontInput = h('input', {
    type: 'text',
    hidden: !custom,
    value: custom ? s.font : '',
    placeholder: t('style.fontName'),
    style: { marginTop: '6px' },
    onchange: (e) => e.target.value.trim() && setStyle({ font: e.target.value.trim() }),
  });

  const sizes = [['title', 'style.sizeTitle'], ['meta', 'style.sizeMeta'], ['heading', 'style.sizeHeading'], ['body', 'style.sizeBody'], ['notes', 'style.sizeNotes']];
  const margins = [['top', 'style.top'], ['right', 'style.right'], ['bottom', 'style.bottom'], ['left', 'style.left']];
  const shows = [['category', 'style.showCategory'], ['portions', 'style.showPortions'], ['date', 'style.showDate'], ['author', 'style.showAuthor']];

  fill(root(),
    h('header', { class: 'panel-head' }, h('h2', {}, t('style.title')), h('p', {}, t('style.intro'))),

    section('stylePaper', t('style.paper'), true,
      h('label', {}, t('style.paperSize'), h('select', {
        onchange: (e) => {
          setStyle({ paper: e.target.value });
          buildStylePanel();
        },
      }, CARD_PAPERS.map((p) => h('option', { value: p, selected: s.paper === p }, t(`paper.${p}`))))),
      s.paper === 'custom' ? h('div', { class: 'size-grid' },
        numberField(t('style.width'), s.customPaper.w, [50, 500], 1, (w) => setStyle({ customPaper: { ...s.customPaper, w } })),
        numberField(t('style.height'), s.customPaper.h, [50, 500], 1, (hh) => setStyle({ customPaper: { ...s.customPaper, h: hh } }))) : null,
      h('div', { class: 'field-label' }, t('style.margins')),
      h('div', { class: 'size-grid four' }, margins.map(([k, key]) =>
        numberField(t(key), s.margins[k], MARGIN_LIMITS, 0.5, (v) => setStyle({ margins: { ...state.settings.style.margins, [k]: v } }))))),

    section('styleType', t('style.typeColors'), true,
      h('label', {}, t('style.font'), fontSelect, fontInput),
      colorRow('text', t('style.colorText')),
      colorRow('primary', t('style.colorPrimary')),
      colorRow('accent', t('style.colorAccent'))),

    section('styleSizes', t('style.sizes'), false,
      h('div', { class: 'size-grid five' }, sizes.map(([k, key]) =>
        numberField(t(key), s.sizes[k], SIZE_LIMITS[k], 0.5, (v) => setStyle({ sizes: { ...state.settings.style.sizes, [k]: v } })))),
      numberField(t('style.amountColumn'), s.amountColumn, AMOUNT_LIMITS, 0.5, (v) => setStyle({ amountColumn: v }))),

    section('styleContent', t('style.content'), true,
      shows.map(([k, key]) => h('label', { class: 'check' }, h('input', {
        type: 'checkbox',
        checked: s.show[k],
        onchange: (e) => setStyle({ show: { ...state.settings.style.show, [k]: e.target.checked } }),
      }), t(key))),
      s.show.author && !state.settings.author.trim() && !state.recipe?.owner ? h('p', { class: 'hint' }, t('style.authorHint')) : null,
      h('label', {}, t('style.cardLanguage'), h('select', {
        onchange: (e) => setStyle({ cardLanguage: e.target.value }),
      }, CARD_LANGUAGES.map((l) => h('option', { value: l, selected: s.cardLanguage === l }, l === 'de' ? 'Deutsch' : 'English'))))),

    h('div', { class: 'btn-row' }, h('button', {
      type: 'button',
      class: 'small',
      onclick: async () => {
        if (!(await confirmDialog({ title: t('style.reset'), text: t('style.resetConfirm') }))) return;
        updateSettings({ style: normalizeStyle(DEFAULT_STYLE) });
        buildStylePanel();
      },
    }, icon('undo'), t('style.reset'))),
    !state.recipe ? h('p', { class: 'hint sample-note' }, t('style.previewSample')) : null,
  );
}

on('selection', () => {
  if (state.panel === 'style') buildStylePanel();
});
