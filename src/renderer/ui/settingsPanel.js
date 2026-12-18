import { h, fill, icon, iconButton } from '../lib/dom.js';
import {
  state, updateSettings, on, updateRecipe, emit, prepareSwitch,
} from '../lib/store.js';
import { api } from '../lib/api.js';
import { categoryId, nextCategoryColor } from '../../shared/model.js';
import { DEFAULT_UNITS, normalizeUnits } from '../../shared/units.js';
import {
  chooseDialog, confirmDialog, toast, waitDialog,
} from './dialogs.js';
import { updateUnitList } from './editor.js';
import { errorText, resolveConflict, syncText } from './sync.js';

const root = () => document.getElementById('panel-settings');

function setCategories(categories) {
  updateSettings({ categories });
  emit('library');
  buildSettingsPanel();
}

async function removeCategory(index) {
  const t = state.t;
  const cats = state.settings.categories;
  const cat = cats[index];
  const users = state.library.filter((e) => e.recipe.category === cat.id);
  if (users.length) {
    const others = cats.filter((c) => c.id !== cat.id);
    const target = await chooseDialog({
      title: t('settings.remove'),
      text: t('settings.categoryInUse', { name: cat.name, n: users.length }),
      options: [{ value: '', label: t('editor.noCategory') }, ...others.map((c) => ({ value: c.id, label: c.name }))],
      ok: t('dialog.move'),
    });
    if (target === null) return;
    try {
      for (const e of users) {
        await updateRecipe(e.recipe.id, 'category', (r) => {
          r.category = target;
        });
      }
    } catch (err) {
      toast(t('toast.error', { error: err.message }), 'error');
      return;
    }
  }
  setCategories(cats.filter((_, i) => i !== index));
}

function moveCategory(index, delta) {
  const cats = [...state.settings.categories];
  const j = index + delta;
  if (j < 0 || j >= cats.length) return;
  [cats[index], cats[j]] = [cats[j], cats[index]];
  setCategories(cats);
}

function categoriesSection() {
  const t = state.t;
  const cats = state.settings.categories;
  const addInput = h('input', { type: 'text', placeholder: t('settings.categoryAdd'), maxlength: 60 });
  const add = () => {
    const name = addInput.value.trim();
    if (!name) return;
    setCategories([...cats, { id: categoryId(name, cats), name, color: nextCategoryColor(cats) }]);
    root().querySelector('.add-cat input')?.focus();
  };
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
  return [
    h('h3', {}, t('settings.categories')),
    cats.map((c, i) => h('div', { class: 'cat-row' },
      h('input', {
        type: 'color',
        value: c.color,
        title: t('settings.categoryColor', { name: c.name }),
        'aria-label': t('settings.categoryColor', { name: c.name }),
        onchange: (e) => {
          updateSettings({ categories: state.settings.categories.map((x) => (x.id === c.id ? { ...x, color: e.target.value } : x)) });
          emit('library');
        },
      }),
      h('input', {
        type: 'text',
        value: c.name,
        maxlength: 60,
        'aria-label': t('settings.categories'),
        onchange: (e) => {
          const name = e.target.value.trim();
          if (!name) {
            e.target.value = c.name;
            return;
          }
          updateSettings({ categories: state.settings.categories.map((x) => (x.id === c.id ? { ...x, name } : x)) });
          emit('library');
        },
      }),
      iconButton('up', t('settings.moveUp'), { disabled: i === 0, onclick: () => moveCategory(i, -1) }),
      iconButton('down', t('settings.moveDown'), { disabled: i === cats.length - 1, onclick: () => moveCategory(i, 1) }),
      iconButton('trash', t('settings.remove'), { class: 'icon ghost danger', onclick: () => removeCategory(i) }))),
    h('div', { class: 'add-row add-cat' }, addInput, h('button', { type: 'button', onclick: add }, icon('plus'), t('settings.add'))),
  ];
}

function unitsSection() {
  const t = state.t;
  const units = state.settings.units;
  const setUnits = (list) => {
    updateSettings({ units: normalizeUnits(list) });
    updateUnitList();
    buildSettingsPanel();
  };
  const addInput = h('input', { type: 'text', placeholder: t('settings.unitAdd'), maxlength: 24 });
  const add = () => {
    if (!addInput.value.trim()) return;
    setUnits([...units, addInput.value.trim()]);
    root().querySelector('.add-unit input')?.focus();
  };
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
  return [
    h('h3', {}, t('settings.units')),
    h('p', { class: 'hint' }, t('settings.unitsHint')),
    h('div', { class: 'unit-chips' }, units.map((u) => h('span', { class: 'unit-chip' }, u,
      iconButton('x', `${t('settings.remove')}: ${u}`, { onclick: () => setUnits(units.filter((x) => x !== u)) })))),
    h('div', { class: 'add-row add-unit' }, addInput, h('button', { type: 'button', onclick: add }, icon('plus'), t('settings.add'))),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'small ghost', onclick: () => setUnits(DEFAULT_UNITS) }, t('settings.resetUnits'))),
  ];
}

// ---- Where the recipes are: the local folder or a server ----

// What was typed into the server forms survives the panel being rebuilt.
const form = {
  kind: 'nextcloud', server: '', folder: 'plated', url: '', user: '', password: '',
};
let storageEl = null;
let busy = false;

function field(label, key, attrs = {}) {
  return h('label', {}, label, h('input', {
    type: 'text',
    spellcheck: 'false',
    autocomplete: 'off',
    ...attrs,
    value: form[key],
    oninput: (e) => {
      form[key] = e.target.value;
    },
  }));
}

async function run(fn) {
  if (busy) return;
  busy = true;
  renderStorage();
  try {
    await fn();
  } catch (err) {
    if (err.code !== 'EABORT') toast(state.t('toast.error', { error: errorText(err) }), 'error');
  } finally {
    busy = false;
    form.password = '';
    renderStorage();
  }
}

// The login runs in the browser; the window waits behind a dialog, so nothing is edited while
// the library switches.
function loginNextcloud(server, folder) {
  const t = state.t;
  return run(async () => {
    await prepareSwitch();
    const wait = waitDialog({
      title: t('storage.waitTitle'),
      text: t('storage.waitText', { server: server.trim() }),
      onCancel: () => api.cancelLogin().catch(() => {}),
    });
    try {
      state.storage = await api.connectNextcloud({ server: server.trim(), folder: folder.trim() });
      toast(t('storage.connected', { label: state.storage.label }), 'success');
    } finally {
      wait.close();
    }
  });
}

function connectWebdav(url, user, password) {
  const t = state.t;
  return run(async () => {
    await prepareSwitch();
    state.storage = await api.connectWebdav({ url: url.trim(), user: user.trim(), password });
    toast(t('storage.connected', { label: state.storage.label }), 'success');
  });
}

function disconnect() {
  const t = state.t;
  return run(async () => {
    await prepareSwitch();
    state.storage = await api.syncNow().catch(() => state.storage);
    const pending = state.storage?.sync?.pending || 0;
    const ok = await confirmDialog({
      title: t('storage.disconnectTitle'),
      text: [t('storage.disconnectText'), pending ? t('storage.disconnectPending', { n: pending }) : ''].filter(Boolean).join(' '),
      ok: t('storage.disconnect'),
      danger: true,
    });
    if (!ok) return;
    state.storage = await api.disconnect();
    toast(t('storage.disconnected'), 'success');
  });
}

async function chooseFolder() {
  const t = state.t;
  try {
    await prepareSwitch();
    const next = await api.chooseLibrary();
    if (!next) return;
    state.settings = { ...state.settings, libraryPath: next.libraryPath };
    toast(t('toast.libraryChanged'), 'success');
  } catch (err) {
    toast(t('toast.error', { error: err.message }), 'error');
  }
}

function localView(st) {
  const t = state.t;
  const s = state.settings;
  const nextcloud = form.kind === 'nextcloud';
  const kindButton = (kind, label) => h('button', {
    type: 'button',
    class: form.kind === kind ? 'active' : '',
    'aria-pressed': String(form.kind === kind),
    onclick: () => {
      form.kind = kind;
      renderStorage();
    },
  }, label);
  const pending = busy || st.login === 'pending';
  return [
    h('h3', {}, t('settings.library')),
    h('div', { class: 'path-box' }, state.dir || s.libraryPath),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'small', onclick: chooseFolder }, icon('folder'), t('settings.change')),
      h('button', { type: 'button', class: 'small ghost', onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')) }, t('settings.reveal'))),
    h('p', { class: 'hint' }, t('settings.libraryHint')),

    h('h3', {}, t('settings.storage')),
    h('p', { class: 'hint' }, t('storage.intro')),
    h('div', { class: 'segmented storage-kind' }, kindButton('nextcloud', t('storage.nextcloud')), kindButton('webdav', t('storage.webdav'))),
    nextcloud ? [
      field(t('storage.server'), 'server', { placeholder: 'cloud.example.com', inputmode: 'url' }),
      field(t('storage.folder'), 'folder', { placeholder: 'plated' }),
      h('p', { class: 'hint' }, t('storage.folderHint')),
      h('div', { class: 'btn-row' }, h('button', {
        type: 'button',
        class: 'small primary',
        disabled: pending,
        onclick: () => loginNextcloud(form.server, form.folder),
      }, icon('cloud'), t('storage.login'))),
      h('p', { class: 'hint' }, t('storage.loginHint')),
    ] : [
      field(t('storage.url'), 'url', { placeholder: 'https://dav.example.com/rezepte/', inputmode: 'url' }),
      field(t('storage.user'), 'user', { autocomplete: 'username' }),
      field(t('storage.password'), 'password', { type: 'password', autocomplete: 'current-password' }),
      h('p', { class: 'hint' }, t('storage.passwordHint')),
      h('div', { class: 'btn-row' }, h('button', {
        type: 'button',
        class: 'small primary',
        disabled: pending,
        onclick: () => connectWebdav(form.url, form.user, form.password),
      }, icon('cloud'), t('storage.connect'))),
    ],
    st.secureStorage ? null : h('p', { class: 'hint warn' }, t('storage.sessionOnly')),
  ];
}

function remoteView(st) {
  const t = state.t;
  const sync = st.sync;
  const relogin = sync.state === 'auth' ? (st.type === 'nextcloud'
    ? h('div', { class: 'btn-row' }, h('button', {
      type: 'button', class: 'small primary', disabled: busy, onclick: () => loginNextcloud(st.server, st.folder),
    }, icon('cloud'), t('storage.relogin')))
    : [
      field(t('storage.password'), 'password', { type: 'password', autocomplete: 'current-password' }),
      h('div', { class: 'btn-row' }, h('button', {
        type: 'button', class: 'small primary', disabled: busy, onclick: () => connectWebdav(st.url, st.user, form.password),
      }, icon('cloud'), t('storage.relogin'))),
    ]) : null;
  return [
    h('h3', {}, t('settings.storage')),
    h('div', { class: 'path-box' }, st.label),
    h('p', { class: 'hint' }, t('storage.connectedAs', { user: st.user })),
    h('p', { class: `sync-line ${sync.state}`, role: 'status' }, syncText(sync)),
    relogin,
    sync.conflicts.length ? [
      h('h3', {}, t('storage.conflicts')),
      sync.conflicts.map((c) => h('div', { class: 'conflict-row' },
        icon('alert'),
        h('span', { class: 'grow' }, c.title || t('state.untitled')),
        h('button', { type: 'button', class: 'small', onclick: () => resolveConflict(c) }, t('storage.resolve')))),
    ] : null,
    h('div', { class: 'btn-row' },
      h('button', {
        type: 'button',
        class: 'small',
        disabled: busy || sync.state === 'auth',
        onclick: () => api.syncNow().catch((err) => toast(errorText(err), 'error')),
      }, icon('sync'), t('storage.syncNow')),
      st.reveal === 'web' ? h('button', { type: 'button', class: 'small ghost', onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')) }, t('storage.openWeb')) : null,
      h('button', { type: 'button', class: 'small ghost danger', disabled: busy, onclick: disconnect }, t('storage.disconnect'))),
    h('p', { class: 'hint' }, t('storage.sharedHint')),
    st.secureStorage ? null : h('p', { class: 'hint warn' }, t('storage.sessionOnly')),
  ];
}

function paintStorage() {
  const st = state.storage || { type: 'local', secureStorage: true };
  fill(storageEl, st.sync ? remoteView(st) : localView(st));
}

function renderStorage() {
  if (!storageEl?.isConnected) return;
  // A status update while typing only touches the status line, so the field keeps its focus.
  const active = document.activeElement;
  if (storageEl.contains(active) && active.tagName === 'INPUT') {
    const line = storageEl.querySelector('.sync-line');
    if (line) line.textContent = syncText();
    return;
  }
  paintStorage();
}

function storageSection() {
  storageEl = h('div', { class: 'storage-section' });
  paintStorage();
  return storageEl;
}

export function buildSettingsPanel() {
  const t = state.t;
  const s = state.settings;
  fill(root(),
    h('header', { class: 'panel-head' }, h('h2', {}, t('settings.title'))),
    h('h3', {}, t('settings.general')),
    h('label', {}, t('settings.language'), h('select', {
      onchange: (e) => updateSettings({ uiLanguage: e.target.value }),
    }, h('option', { value: 'de', selected: s.uiLanguage === 'de' }, 'Deutsch'), h('option', { value: 'en', selected: s.uiLanguage === 'en' }, 'English'))),
    h('label', {}, t('settings.author'), h('input', {
      type: 'text',
      value: s.author,
      maxlength: 120,
      placeholder: t('settings.authorPlaceholder'),
      onchange: (e) => updateSettings({ author: e.target.value }),
    })),

    storageSection(),

    h('div', {}, categoriesSection()),
    h('div', {}, unitsSection()),

    h('h3', {}, t('settings.about')),
    h('p', { class: 'hint' }, 'plated · ', t('settings.version', { v: state.appInfo.version })),
  );
}

on('library', () => {
  if (state.panel === 'settings' && !state.storage?.sync) {
    const box = root().querySelector('.storage-section .path-box');
    if (box) box.textContent = state.dir || state.settings.libraryPath;
  }
});

on('storage', renderStorage);
