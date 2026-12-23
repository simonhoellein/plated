import { h, fill, icon, iconButton } from '../lib/dom.js';
import {
  state, updateSettings, on, updateRecipe, emit, prepareSwitch,
} from '../lib/store.js';
import { api } from '../lib/api.js';
import { categoryId, nextCategoryColor } from '../../shared/model.js';
import { DEFAULT_UNITS, normalizeUnits } from '../../shared/units.js';
import { DEFAULT_VIEWER_URL, normalizeViewerUrl } from '../../shared/share.js';
import {
  chooseDialog, connectedDialog, copyDialog, removeServerDialog, settingsSyncDialog, toast, waitDialog,
} from './dialogs.js';
import { updateUnitList } from './editor.js';
import { errorText, resolveConflict, syncText } from './sync.js';
import { checkNow, openUpdate, showUpdateHelp, statusText } from './updates.js';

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
      options: [{ value: '', label: t('editor.noCategory'), swatch: '' }, ...others.map((c) => ({ value: c.id, label: c.name, swatch: c.color }))],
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
  setup: false, kind: 'nextcloud', server: '', folder: 'plated', url: '', user: '', password: '',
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

// After a new connection: what is shared now, then whether to copy the local recipes.
async function afterConnect(result) {
  state.storage = result.status;
  await connectedDialog({ label: result.status.label, shared: result.shared, displayName: result.displayName });
  if (result.shared === 'server') await offerSettingsSync({ quiet: true });
  await offerCopy({ quiet: true });
}

const hasDiff = (diff) => Boolean(diff) && [diff.toServer, diff.toLocal].some((p) => p.categories.length + p.units.length > 0);

// Categories and units that only the local folder or only the server has.
async function offerSettingsSync({ quiet = false } = {}) {
  const t = state.t;
  const diff = await api.settingsDiff();
  if (!hasDiff(diff)) {
    if (!quiet) toast(t('libsync.same'));
    return;
  }
  const direction = await settingsSyncDialog(diff);
  if (!direction) return;
  await api.syncSettings(direction);
  toast(t('libsync.done'), 'success');
  renderStorage();
}

// Copies local recipes to the server. quiet: say nothing when there is nothing to copy.
async function offerCopy({ quiet = false } = {}) {
  const t = state.t;
  const candidates = await api.localRecipes();
  if (!candidates.some((c) => !c.onServer)) {
    if (!quiet) toast(t(candidates.length ? 'copy.allThere' : 'copy.none'));
    return;
  }
  const files = await copyDialog(candidates);
  if (!files?.length) return;
  const { copied, skipped } = await api.copyLocal(files);
  toast(t('copy.done', { n: copied.length }) + (skipped ? ` ${t('copy.skipped', { n: skipped })}` : ''), 'success');
  renderStorage();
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
    const relogin = Boolean(state.storage?.server);
    let result;
    try {
      result = await api.connectNextcloud({ server: server.trim(), folder: folder.trim() });
    } finally {
      wait.close();
    }
    form.setup = false;
    if (relogin) {
      state.storage = result.status;
      toast(t('storage.connected', { label: result.status.label }), 'success');
    } else await afterConnect(result);
  });
}

function connectWebdav(url, user, password) {
  const t = state.t;
  return run(async () => {
    await prepareSwitch();
    const relogin = Boolean(state.storage?.server);
    const result = await api.connectWebdav({ url: url.trim(), user: user.trim(), password });
    form.setup = false;
    if (relogin) {
      state.storage = result.status;
      toast(t('storage.connected', { label: result.status.label }), 'success');
    } else await afterConnect(result);
  });
}

function switchTo(which) {
  const st = state.storage;
  if (which === 'remote' && !st?.server) {
    form.setup = true;
    renderStorage();
    return;
  }
  if (which === 'local' && st?.active !== 'remote') {
    form.setup = false;
    renderStorage();
    return;
  }
  if ((which === 'remote') === (st?.active === 'remote')) return;
  run(async () => {
    await prepareSwitch();
    state.storage = await api.switchStorage(which);
  });
}

function disconnect() {
  const t = state.t;
  return run(async () => {
    await prepareSwitch();
    if (state.storage?.active === 'remote') state.storage = await api.syncNow().catch(() => state.storage);
    const choice = await removeServerDialog({ pending: state.storage?.sync?.pending || 0 });
    if (!choice) return;
    const { status, imported } = await api.disconnect(choice);
    state.storage = status;
    toast(choice.importAll ? t(imported === 1 ? 'storage.disconnectedImportedOne' : 'storage.disconnectedImported', { n: imported }) : t('storage.disconnected'), 'success');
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

function backendSwitch(st) {
  const t = state.t;
  const remote = st.active === 'remote' || (!st.server && form.setup);
  const option = (which, label, on) => h('button', {
    type: 'button',
    role: 'radio',
    class: on ? 'active' : '',
    'aria-checked': String(on),
    disabled: busy || st.login === 'pending',
    onclick: () => switchTo(which),
  }, icon(which === 'remote' ? 'cloud' : 'folder'), label);
  return h('div', { class: 'segmented storage-switch', role: 'radiogroup', 'aria-label': t('settings.storage') },
    option('local', t('storage.local'), !remote),
    option('remote', st.server ? t(st.server.type === 'nextcloud' ? 'storage.nextcloud' : 'storage.webdav') : t('storage.server'), remote));
}

function localFolder() {
  const t = state.t;
  return [
    h('div', { class: 'path-box' }, state.dir || state.settings.libraryPath),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'small', onclick: chooseFolder }, icon('folder'), t('settings.change')),
      h('button', { type: 'button', class: 'small ghost', onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')) }, t('settings.reveal'))),
    h('p', { class: 'hint' }, t('settings.libraryHint')),
  ];
}

function setupForm(st) {
  const t = state.t;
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
    h('p', { class: 'hint' }, t('storage.intro')),
    h('div', { class: 'segmented storage-kind' }, kindButton('nextcloud', t('storage.nextcloud')), kindButton('webdav', t('storage.webdav'))),
    nextcloud ? [
      field(t('storage.serverAddress'), 'server', { placeholder: 'cloud.example.com', inputmode: 'url' }),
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
  ];
}

function relogin(server) {
  const t = state.t;
  if (server.type === 'nextcloud') {
    return h('div', { class: 'btn-row' }, h('button', {
      type: 'button', class: 'small primary', disabled: busy, onclick: () => loginNextcloud(server.server, server.folder),
    }, icon('cloud'), t('storage.relogin')));
  }
  return [
    field(t('storage.password'), 'password', { type: 'password', autocomplete: 'current-password' }),
    h('div', { class: 'btn-row' }, h('button', {
      type: 'button', class: 'small primary', disabled: busy, onclick: () => connectWebdav(server.url, server.user, form.password),
    }, icon('cloud'), t('storage.relogin'))),
  ];
}

// A hint that fills in once `load` answers, so the panel does not wait for it. The last answer
// shows right away on the next paint and the hint is reloaded after every sync, so it neither
// flashes nor changes height.
const hintCache = new Map();
let hintLoaders = [];

function lateHint(name, load) {
  const key = `${name}\n${state.storage?.server?.label}\n${state.settings.uiLanguage}`;
  const node = h('p', { class: 'hint' }, hintCache.get(key) ?? '…');
  const reload = () => load().then((text) => {
    hintCache.set(key, text);
    if (node.textContent !== text) node.textContent = text;
  }).catch(() => {
    node.textContent = '';
  });
  hintLoaders.push(reload);
  reload();
  return node;
}

function localRecipesHint() {
  const t = state.t;
  return lateHint('local', async () => {
    const list = await api.localRecipes();
    const open = list.filter((c) => !c.onServer).length;
    if (!list.length) return t('copy.none');
    return open ? t(open === 1 ? 'copy.openOne' : 'copy.open', { n: open }) : t('copy.allThere');
  });
}

function settingsHint() {
  const t = state.t;
  return lateHint('settings', async () => {
    const diff = await api.settingsDiff();
    if (!hasDiff(diff)) return t('libsync.same');
    const count = (p) => p.categories.length + p.units.length;
    return t('libsync.summary', { local: count(diff.toServer), server: count(diff.toLocal) });
  });
}

function serverView(st) {
  const t = state.t;
  const { sync, server } = st;
  const fail = (err) => toast(t('toast.error', { error: errorText(err) }), 'error');
  return [
    h('div', { class: 'path-box' }, server.label),
    h('p', { class: 'hint' }, t('storage.connectedAs', { user: server.displayName ? `${server.displayName} (${server.user})` : server.user })),
    h('p', { class: `sync-line ${sync.state}`, role: 'status', title: syncText(sync) }, syncText(sync)),
    sync.state === 'auth' ? relogin(server) : null,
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
      st.reveal === 'web' ? h('button', {
        type: 'button', class: 'small', onclick: () => api.revealLibrary().catch((err) => toast(err.message, 'error')),
      }, icon('external'), t('storage.openWeb')) : null),
    h('p', { class: 'hint' }, t('storage.sharedHint')),

    h('h3', {}, t('storage.localRecipes')),
    localRecipesHint(),
    h('div', { class: 'btn-row' }, h('button', {
      type: 'button',
      class: 'small primary',
      disabled: busy,
      onclick: () => offerCopy().catch(fail),
    }, icon('upload'), t('storage.copyLocal'))),

    h('h3', {}, t('libsync.heading')),
    settingsHint(),
    h('div', { class: 'btn-row' }, h('button', {
      type: 'button',
      class: 'small',
      disabled: busy,
      onclick: () => offerSettingsSync().catch(fail),
    }, icon('sync'), t('libsync.button'))),
  ];
}

// A server is set up, but the switch is on the local folder.
function pausedServer(st) {
  const t = state.t;
  return [
    h('h3', {}, t('storage.server')),
    h('p', { class: 'hint' }, `${st.server.label} · ${t('storage.paused')}`),
  ];
}

// What decides the layout of the storage section. Only a change here repaints it; a new sync
// state, time or pending count just rewrites the status line.
function storageShape() {
  const st = state.storage || {};
  return JSON.stringify([
    st.active, st.server, st.login, st.secureStorage, st.reveal, Boolean(st.sync), st.sync?.state === 'auth',
    st.sync?.conflicts.map((c) => [c.id, c.title]), busy, form.setup, form.kind, state.settings.uiLanguage,
  ]);
}

let paintedShape = '';
let paintedSyncState = '';

function paintStorage() {
  const st = state.storage || { active: 'local', server: null, secureStorage: true };
  const remote = st.active === 'remote' && st.sync;
  hintLoaders = [];
  const content = [backendSwitch(st)];
  if (remote) content.push(serverView(st));
  else if (!st.server && form.setup) content.push(setupForm(st));
  else {
    content.push(localFolder());
    if (st.server) content.push(pausedServer(st));
  }
  if (st.server) {
    content.push(h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'small ghost danger', disabled: busy, onclick: disconnect }, state.t('storage.disconnect'))));
  }
  if (!st.secureStorage && (st.server || form.setup)) content.push(h('p', { class: 'hint warn' }, state.t('storage.sessionOnly')));
  fill(storageEl, content);
  paintedShape = storageShape();
  paintedSyncState = st.sync?.state || '';
}

function updateSyncLine() {
  const sync = state.storage?.sync;
  const line = storageEl.querySelector('.sync-line');
  if (!line || !sync) return;
  const text = syncText(sync);
  if (line.textContent !== text) line.textContent = text;
  line.title = text;
  line.className = `sync-line ${sync.state}`;
  // A finished sync may have brought recipes or library settings.
  if (sync.state === 'idle' && paintedSyncState !== 'idle') hintLoaders.forEach((reload) => reload());
  paintedSyncState = sync.state;
}

// Repaints the storage section after something changed in it.
function renderStorage() {
  if (!storageEl?.isConnected) return;
  // While typing only the status line changes, so the field keeps its focus.
  const active = document.activeElement;
  if (storageEl.contains(active) && active.tagName === 'INPUT') updateSyncLine();
  else paintStorage();
}

// A status update from main: repaints only when the layout has to change.
function storageChanged() {
  if (!storageEl?.isConnected) return;
  if (storageShape() === paintedShape) updateSyncLine();
  else renderStorage();
}

// Also shown in the welcome screen on the first start.
export function storageSection() {
  storageEl = h('div', { class: 'storage-section' });
  paintStorage();
  return storageEl;
}

// While a Nextcloud library is open, the author is the full name from Nextcloud.
function authorFromServer() {
  const st = state.storage;
  return st?.active === 'remote' && st.server?.type === 'nextcloud' && Boolean(st.server.displayName);
}

function generalTab() {
  const t = state.t;
  const s = state.settings;
  return [
    h('label', {}, t('settings.language'), h('select', {
      onchange: (e) => updateSettings({ uiLanguage: e.target.value }),
    }, h('option', { value: 'de', selected: s.uiLanguage === 'de' }, 'Deutsch'), h('option', { value: 'en', selected: s.uiLanguage === 'en' }, 'English'))),
    authorFromServer()
      ? h('div', { class: 'static-field' }, h('span', { class: 'static-label' }, t('settings.author')), h('div', { class: 'path-box static-value' }, icon('user'), s.author))
      : h('label', {}, t('settings.author'), h('input', {
        type: 'text',
        value: s.author,
        maxlength: 120,
        placeholder: t('settings.authorPlaceholder'),
        onchange: (e) => updateSettings({ author: e.target.value }),
      })),
    authorFromServer() ? h('p', { class: 'hint' }, t('settings.authorFromServer')) : null,
    h('label', {}, t('settings.shareUrl'), h('input', {
      type: 'url',
      value: s.shareUrl,
      maxlength: 500,
      placeholder: DEFAULT_VIEWER_URL,
      onchange: (e) => {
        const value = normalizeViewerUrl(e.target.value);
        if (e.target.value.trim() && !value) toast(t('settings.shareUrlInvalid'), 'error');
        e.target.value = value;
        updateSettings({ shareUrl: value });
      },
    })),
    h('p', { class: 'hint' }, t('settings.shareUrlHint')),

    h('h3', {}, t('settings.about')),
    h('p', { class: 'hint' }, 'plated · ', t('settings.version', { v: state.appInfo.version })),
    updateRow(),
    h('label', { class: 'check' }, h('input', {
      type: 'checkbox',
      checked: s.checkUpdates,
      onchange: (e) => updateSettings({ checkUpdates: e.target.checked }),
    }), t('update.auto')),
    h('p', { class: 'hint' }, t('update.autoHint')),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'small', disabled: state.updates?.state === 'checking', onclick: () => checkNow() }, icon('sync'), t('update.checkNow')),
      state.updates?.newer && state.appInfo.install?.selfUpdate
        ? h('button', { type: 'button', class: 'small primary', onclick: () => openUpdate() }, t('update.now'))
        : h('button', { type: 'button', class: 'small ghost', onclick: () => showUpdateHelp() }, t('update.help'))),
  ];
}

function updateRow() {
  const text = statusText();
  return h('p', { class: `hint update-line${state.updates?.newer ? ' newer' : ''}${state.updates?.state === 'error' ? ' warn' : ''}` }, text);
}

const TABS = [
  ['general', 'settings.general', () => generalTab()],
  ['storage', 'settings.storage', () => storageSection()],
  ['library', 'settings.catsUnits', () => [h('div', {}, categoriesSection()), h('div', {}, unitsSection())]],
];
let tab = 'general';

function showTab(next) {
  if (next === tab) return;
  tab = next;
  buildSettingsPanel();
  root().scrollTop = 0;
}

export function buildSettingsPanel() {
  const t = state.t;
  storageEl = null;
  fill(root(),
    h('div', { class: 'settings-head' },
      h('header', { class: 'panel-head' }, h('h2', {}, t('settings.title'))),
      h('div', { class: 'settings-tabs', role: 'tablist', 'aria-label': t('settings.title') },
        TABS.map(([id, label]) => h('button', {
          type: 'button',
          role: 'tab',
          class: id === tab ? 'active' : '',
          'aria-selected': String(id === tab),
          onclick: () => showTab(id),
        }, t(label))))),
    h('div', { class: 'settings-body', role: 'tabpanel' }, TABS.find(([id]) => id === tab)[2]()),
  );
}

on('library', () => {
  if (state.panel === 'settings' && state.storage?.active !== 'remote') {
    const box = root().querySelector('.storage-section .path-box');
    if (box) box.textContent = state.dir || state.settings.libraryPath;
  }
});

on('storage', storageChanged);

// The update check finished or started: the About section shows the news.
on('updates', () => {
  if (state.panel === 'settings' && tab === 'general' && !root().contains(document.activeElement)) buildSettingsPanel();
});

// Asked for from elsewhere, e.g. "Edit categories" in the editor.
on('settings-tab', (next) => {
  if (TABS.some(([id]) => id === next)) tab = next;
});
