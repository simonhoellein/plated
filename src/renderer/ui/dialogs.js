import { h } from '../lib/dom.js';
import { state } from '../lib/store.js';

export function toast(text, kind = '') {
  const box = document.getElementById('toasts');
  const node = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, h('span', {}, text));
  box.append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 8000 : 3500);
}

// Shows the shared <dialog> with the given content. `build` gets a close(value) function
// and returns the body nodes. Escape and the backdrop resolve to null.
function open(build) {
  const dialog = document.getElementById('dialog');
  return new Promise((resolve) => {
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      dialog.close();
      resolve(value);
    };
    dialog.replaceChildren(...build(close));
    dialog.onclose = () => close(null);
    dialog.onclick = (event) => {
      if (event.target === dialog) close(null);
    };
    dialog.showModal();
    dialog.querySelector('[autofocus]')?.focus();
  });
}

function buttons(close, okLabel, { danger = false, value = true } = {}) {
  const t = state.t;
  return h('div', { class: 'dialog-buttons' },
    h('button', { type: 'button', onclick: () => close(null) }, t('dialog.cancel')),
    h('button', {
      type: 'button',
      class: danger ? 'primary danger-primary' : 'primary',
      onclick: () => close(typeof value === 'function' ? value() : value),
      autofocus: true,
    }, okLabel));
}

export function confirmDialog({ title, text, ok, danger = false }) {
  return open((close) => [
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    buttons(close, ok || state.t('dialog.ok'), { danger }),
  ].filter(Boolean)).then(Boolean);
}

// options: [{ value, label }]; resolves to the chosen value or null.
export function chooseDialog({ title, text, options, ok, initial }) {
  let select;
  return open((close) => [
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    select = h('select', {}, options.map((o) => h('option', { value: o.value, selected: o.value === initial }, o.label))),
    buttons(close, ok || state.t('dialog.ok'), { value: () => select.value }),
  ].filter(Boolean));
}

// Resolves to { text, replace } or null.
export function pasteDialog() {
  const t = state.t;
  let area;
  let replace;
  return open((close) => [
    h('h2', {}, t('paste.title')),
    h('p', {}, t('paste.text')),
    area = h('textarea', { class: 'paste', rows: 10, autofocus: true, placeholder: '250 g Butter\n1 Prise Salz\nTeig:\n…' }),
    h('label', { class: 'check', style: { marginTop: '12px' } }, replace = h('input', { type: 'checkbox' }), t('paste.replace')),
    buttons(close, t('paste.apply'), { value: () => ({ text: area.value, replace: replace.checked }) }),
  ]);
}

// A modal note while something runs elsewhere (the login in the browser). It blocks the
// window, so nothing is edited while the library may switch. Escape and Cancel call onCancel.
export function waitDialog({ title, text, onCancel }) {
  let close = () => {};
  open((done) => {
    close = () => done(null);
    return [
      h('h2', {}, title),
      h('p', {}, text),
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', autofocus: true, onclick: () => onCancel?.() }, state.t('dialog.cancel'))),
    ];
  }).then(() => onCancel?.());
  return {
    close: () => {
      onCancel = null;
      close();
    },
  };
}

// A sync conflict. Resolves to one of conflict.actions or null (decide later).
export function conflictDialog(conflict) {
  const t = state.t;
  const title = conflict.title || t('state.untitled');
  return open((close) => [
    h('h2', {}, t('conflict.title', { title })),
    h('p', {}, t(`conflict.${conflict.kind}`)),
    h('div', { class: 'btn-col conflict-actions' }, conflict.actions.map((action, i) => h('button', {
      type: 'button',
      class: i === 0 ? 'primary' : '',
      autofocus: i === 0,
      onclick: () => close(action),
    }, t(`conflict.${conflict.kind}.${action}`)))),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', onclick: () => close(null) }, t('conflict.later'))),
  ]);
}
