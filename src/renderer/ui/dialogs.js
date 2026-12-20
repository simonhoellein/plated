import { h, icon } from '../lib/dom.js';
import { state } from '../lib/store.js';

export function toast(text, kind = '') {
  const box = document.getElementById('toasts');
  const node = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, h('span', {}, text));
  box.append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 8000 : 3500);
}

// Shows the shared <dialog> with the given content. `build` gets a close(value) function
// and returns the body nodes. Escape and the backdrop resolve to null.
export function openDialog(build) {
  const dialog = document.getElementById('dialog');
  return new Promise((resolve) => {
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      dialog.close();
      resolve(value);
    };
    dialog.replaceChildren(...[build(close)].flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false));
    // The close event of a dialog closed just before arrives late; only a real close counts.
    dialog.onclose = () => {
      if (!dialog.open) close(null);
    };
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
  return openDialog((close) => [
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    buttons(close, ok || state.t('dialog.ok'), { danger }),
  ].filter(Boolean)).then(Boolean);
}

// options: [{ value, label, swatch? }]; resolves to the chosen value or null.
export function chooseDialog({ title, text, options, ok, initial }) {
  let select;
  return openDialog((close) => [
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    select = h('select', {}, options.map((o) => h('option', { value: o.value, selected: o.value === initial, dataset: o.swatch === undefined ? null : { swatch: o.swatch } }, o.label))),
    buttons(close, ok || state.t('dialog.ok'), { value: () => select.value }),
  ].filter(Boolean));
}

// Resolves to { text, replace } or null.
export function pasteDialog() {
  const t = state.t;
  let area;
  let replace;
  return openDialog((close) => [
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
  openDialog((done) => {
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
  return openDialog((close) => [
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

// After connecting: what is shared with everyone using the folder and what stays personal.
// shared: 'server' when the folder had its own library settings, 'yours' when yours went up.
export function connectedDialog({ label, shared, displayName }) {
  const t = state.t;
  return openDialog((close) => [
    h('h2', {}, t('connected.title')),
    h('p', {}, t('connected.text', { label })),
    h('p', {}, t('connected.shared')),
    h('ul', { class: 'dialog-list' },
      h('li', {}, t('connected.categories')),
      h('li', {}, t('connected.units')),
      h('li', {}, t('connected.style'))),
    h('p', {}, t(shared === 'server' ? 'connected.fromServer' : 'connected.fromYou')),
    h('p', { class: 'hint' }, t('connected.personal')),
    displayName ? h('p', {}, t('connected.author', { name: displayName })) : null,
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', class: 'primary', autofocus: true, onclick: () => close(true) }, t('dialog.ok'))),
  ].filter(Boolean));
}

// Which local recipes to copy to the server. candidates: [{ file, title, owner, onServer }].
// Resolves to the chosen file names or null.
export function copyDialog(candidates) {
  const t = state.t;
  const open_ = candidates.filter((c) => !c.onServer);
  const chosen = new Set(open_.map((c) => c.file));
  let all;
  let ok;
  const boxes = [];
  const refresh = () => {
    all.checked = chosen.size === open_.length && open_.length > 0;
    all.indeterminate = chosen.size > 0 && chosen.size < open_.length;
    ok.disabled = !chosen.size;
    ok.textContent = t('copy.ok', { n: chosen.size });
  };
  return openDialog((close) => {
    all = h('input', {
      type: 'checkbox',
      disabled: !open_.length,
      onchange: () => {
        if (all.checked) open_.forEach((c) => chosen.add(c.file));
        else chosen.clear();
        boxes.forEach((b) => { b.checked = chosen.has(b.value); });
        refresh();
      },
    });
    ok = h('button', { type: 'button', class: 'primary', onclick: () => close([...chosen]) });
    const rows = candidates.map((c) => {
      const box = h('input', {
        type: 'checkbox',
        value: c.file,
        checked: !c.onServer,
        disabled: c.onServer,
        onchange: (e) => {
          if (e.target.checked) chosen.add(c.file);
          else chosen.delete(c.file);
          refresh();
        },
      });
      if (!c.onServer) boxes.push(box);
      return h('label', { class: `check copy-row${c.onServer ? ' done' : ''}` }, box,
        h('span', { class: 'grow' }, c.title || t('state.untitled')),
        h('small', {}, c.onServer ? t('copy.onServer') : c.owner || ''));
    });
    const nodes = [
      h('h2', {}, t('copy.title')),
      h('p', {}, t('copy.text', { n: candidates.length })),
      h('label', { class: 'check copy-all' }, all, t('copy.all')),
      h('div', { class: 'copy-list' }, rows),
      h('p', { class: 'hint' }, t('copy.hint')),
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', onclick: () => close(null) }, t('copy.skip')),
        ok),
    ];
    refresh();
    return nodes;
  });
}

// Removing the server. Resolves to { importAll } or null.
export function removeServerDialog({ pending }) {
  const t = state.t;
  let box;
  let warn;
  const update = () => {
    warn.hidden = !pending || box.checked;
  };
  return openDialog((close) => {
    box = h('input', { type: 'checkbox', checked: true, onchange: () => update() });
    warn = h('p', { class: 'hint warn' }, t('storage.disconnectPending', { n: pending }));
    const nodes = [
      h('h2', {}, t('storage.disconnectTitle')),
      h('p', {}, t('storage.disconnectText')),
      h('label', { class: 'check' }, box, t('storage.importAll')),
      h('p', { class: 'hint' }, t('storage.importAllHint')),
      warn,
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', onclick: () => close(null) }, t('dialog.cancel')),
        h('button', { type: 'button', class: 'primary danger-primary', onclick: () => close({ importAll: box.checked }) }, t('storage.disconnect'))),
    ];
    update();
    return nodes;
  });
}

// Categories and units only one side has. diff: { toServer, toLocal } with { categories, units }
// as name lists. Resolves to 'toServer', 'toLocal', 'both' or null.
export function settingsSyncDialog(diff) {
  const t = state.t;
  const list = (part) => [
    part.categories.length ? h('p', {}, h('strong', {}, `${t('settings.categories')}: `), part.categories.join(', ')) : null,
    part.units.length ? h('p', {}, h('strong', {}, `${t('settings.units')}: `), part.units.join(', ')) : null,
  ];
  const has = (part) => part.categories.length + part.units.length > 0;
  const toServer = has(diff.toServer);
  const toLocal = has(diff.toLocal);
  return openDialog((close) => [
    h('h2', {}, t('libsync.title')),
    h('p', {}, t('libsync.text')),
    toServer ? [h('h3', {}, t('libsync.onlyLocal')), list(diff.toServer)] : null,
    toLocal ? [h('h3', {}, t('libsync.onlyServer')), list(diff.toLocal)] : null,
    h('p', { class: 'hint' }, t('libsync.hint')),
    h('div', { class: 'btn-col conflict-actions' },
      toServer && toLocal ? h('button', { type: 'button', class: 'primary', autofocus: true, onclick: () => close('both') }, icon('sync'), t('libsync.both')) : null,
      toServer ? h('button', { type: 'button', class: toLocal ? '' : 'primary', onclick: () => close('toServer') }, icon('upload'), t('libsync.toServer')) : null,
      toLocal ? h('button', { type: 'button', class: toServer ? '' : 'primary', onclick: () => close('toLocal') }, icon('import'), t('libsync.toLocal')) : null),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', onclick: () => close(null) }, t('conflict.later'))),
  ]);
}
