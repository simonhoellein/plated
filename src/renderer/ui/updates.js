import { h, fill, icon } from '../lib/dom.js';
import { state, on, emit } from '../lib/store.js';
import { api } from '../lib/api.js';
import { openDialog, toast } from './dialogs.js';
import { releaseFile, updateCommand } from '../../shared/release.js';

// Tells the user when a newer release is out, and how to install it on their system.

const PACKAGES = ['pacman', 'deb', 'rpm', 'suse'];
let noticeFor = null;
let helpBody = null;

const install = () => state.appInfo.install || { kind: 'source', appImage: null };

export function statusText(st = state.updates) {
  const t = state.t;
  if (!st) return '';
  if (st.state === 'checking') return t('update.checking');
  if (st.state === 'error') return t('update.failed', { error: st.error });
  if (st.newer) return t('update.available', { v: st.latest, current: st.current });
  if (st.state === 'done') return st.latest ? t('update.latest', { v: st.current }) : t('update.noRelease');
  return '';
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  button.replaceChildren(icon('check'), state.t('update.copied'));
  setTimeout(() => button.isConnected && button.replaceChildren(icon('copy'), state.t('update.copy')), 1500);
}

function command(text) {
  const button = h('button', { type: 'button', class: 'small ghost', onclick: (e) => copy(text, e.currentTarget) }, icon('copy'), state.t('update.copy'));
  return h('div', { class: 'command' }, h('code', {}, text), button);
}

function packageSteps(kind, version) {
  const t = state.t;
  return [
    h('li', {}, t('update.step.download', { file: releaseFile(kind, version) })),
    h('li', {}, t('update.step.install'), command(updateCommand(kind, version))),
    h('li', {}, t('update.step.restart')),
  ];
}

function steps(kind, version) {
  const t = state.t;
  if (PACKAGES.includes(kind)) return packageSteps(kind, version);
  if (kind === 'appimage') {
    return [
      h('li', {}, t('update.step.download', { file: releaseFile(kind, version) })),
      h('li', {}, t('update.step.appimageRun'), command(updateCommand(kind, version))),
      h('li', {}, t('update.step.appimageStart')),
      h('li', {}, t('update.step.appimageRemove'), install().appImage ? h('code', { class: 'path' }, install().appImage) : null),
    ];
  }
  if (kind === 'mac') {
    return [
      h('li', {}, t('update.step.macBuild'), command(updateCommand(kind, version))),
      h('li', {}, t('update.step.macCopy')),
    ];
  }
  if (kind === 'source') {
    return [
      h('li', {}, t('update.step.source'), command(updateCommand(kind, version))),
      h('li', {}, t('update.step.sourceStart'), command('npm start')),
    ];
  }
  // A Linux package plated could not identify: the commands for every package format.
  return [
    h('li', {}, t('update.step.downloadAny')),
    h('li', {}, t('update.step.install'), PACKAGES.map((k) => [h('div', { class: 'hint' }, t(`update.kind.${k}`)), command(updateCommand(k, version))])),
    h('li', {}, t('update.step.restart')),
  ];
}

const busy = (inst) => ['downloading', 'verifying', 'installing'].includes(inst?.state);
const megabytes = (bytes) => (bytes / 1048576).toFixed(1);

// What "Update now" does for each kind, said before it starts.
function autoGroup(kind) {
  if (PACKAGES.includes(kind)) return 'package';
  return kind;
}

function errorText(inst) {
  const t = state.t;
  const key = `update.error.${inst.code}`;
  const text = t(key);
  return text === key ? t('update.error.failed') : text;
}

async function chooseSource() {
  try {
    if (await api.chooseUpdateSource()) startInstall();
  } catch (err) {
    toast(err.code === 'notSource' ? state.t('update.error.notSource') : err.message, 'error');
  }
}

function autoSection(kind, st) {
  const t = state.t;
  const inst = st.install || {};
  const nodes = [];
  if (inst.state === 'downloading') {
    nodes.push(h('p', {}, t('update.downloading', { v: inst.version })));
    nodes.push(h('progress', { class: 'update-progress', max: inst.total || null, value: inst.total ? inst.received : null }));
    if (inst.received) nodes.push(h('p', { class: 'hint' }, inst.total ? t('update.size', { done: megabytes(inst.received), total: megabytes(inst.total) }) : t('update.sizeOpen', { done: megabytes(inst.received) })));
  } else if (inst.state === 'verifying') {
    nodes.push(h('p', {}, t('update.verifying')), h('progress', { class: 'update-progress' }));
  } else if (inst.state === 'installing') {
    nodes.push(h('p', {}, t(PACKAGES.includes(kind) ? 'update.installingPackage' : 'update.installing')), h('progress', { class: 'update-progress' }));
  } else if (inst.state === 'ready') {
    nodes.push(h('p', { class: 'update-status newer' }, t('update.ready', { v: inst.version })));
  } else if (inst.state === 'error') {
    nodes.push(h('p', { class: 'update-error', role: 'alert' }, icon('alert'), h('span', {}, errorText(inst), ' ', h('span', { class: 'hint' }, inst.error))));
    if (inst.code === 'noSource') nodes.push(h('button', { type: 'button', class: 'small', onclick: chooseSource }, icon('folder'), t('update.chooseSource')));
  } else {
    nodes.push(h('p', {}, t(`update.auto.${autoGroup(kind)}`)));
  }
  if (inst.output && inst.state !== 'idle') {
    const log = h('pre', { class: 'update-log' }, inst.output);
    nodes.push(log);
    requestAnimationFrame(() => {
      log.scrollTop = log.scrollHeight;
    });
  }
  return h('div', { class: 'update-auto' }, nodes);
}

function manualSection(kind, version, downloads) {
  const t = state.t;
  return [
    h('h3', {}, t('update.how', { kind: t(`update.kind.${kind}`) })),
    h('ol', { class: 'update-steps' }, steps(kind, version)),
    downloads ? h('p', { class: 'hint' }, t('update.checksums')) : null,
  ];
}

function mainButton(self, direct, st) {
  const t = state.t;
  const inst = st?.install || {};
  if (self) {
    if (inst.state === 'ready') return h('button', { type: 'button', class: 'primary', autofocus: true, onclick: restartNow }, icon('sync'), t('update.restart'));
    return h('button', { type: 'button', class: 'primary', disabled: busy(inst), onclick: () => startInstall() },
      icon('import'), t(busy(inst) ? 'update.updating' : inst.state === 'error' ? 'update.retry' : 'update.now'));
  }
  return direct ? h('button', {
    type: 'button', class: 'primary', onclick: () => api.openUpdateLink('download').catch((err) => toast(err.message, 'error')),
  }, icon('import'), t('update.download')) : null;
}

function paintHelp(close) {
  const t = state.t;
  const st = state.updates;
  const { kind, selfUpdate } = install();
  const version = st?.latest || null;
  const downloads = kind !== 'mac' && kind !== 'source';
  const self = Boolean(selfUpdate && st?.newer);
  const direct = Boolean(st?.newer && releaseFile(kind, version));
  const inst = st?.install || {};
  const manual = manualSection(kind, version, downloads);
  // Keeps "Update by hand" open or closed while the dialog repaints during the update.
  const wasOpen = helpBody.querySelector('details.update-manual')?.open;
  fill(helpBody,
    h('h2', {}, t('update.title')),
    h('p', { class: `update-status${st?.newer ? ' newer' : ''}` }, statusText() || t('settings.version', { v: state.appInfo.version })),
    self ? autoSection(kind, st) : null,
    self ? h('details', { class: 'disclosure update-manual', open: wasOpen || inst.state === 'error' }, h('summary', {}, t('update.manual')), manual) : manual,
    h('div', { class: 'dialog-buttons' },
      h('button', { type: 'button', class: 'ghost', disabled: st?.state === 'checking' || busy(inst), onclick: () => checkNow() }, icon('sync'), t('update.check')),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', onclick: () => api.openUpdateLink('release').catch((err) => toast(err.message, 'error')) }, icon('external'), t('update.releasePage')),
      mainButton(self, direct, st),
      h('button', { type: 'button', class: self || direct ? '' : 'primary', autofocus: !self && !direct, onclick: () => close(null) }, t('dialog.close'))),
  );
}

// options.start: begins the update right away, e.g. from "Update now" in the corner note.
export function showUpdateHelp({ start = false } = {}) {
  dismissNotice();
  if (start) startInstall();
  return openDialog((close) => {
    helpBody = h('div', { class: 'update-help' });
    helpBody.close = close;
    paintHelp(close);
    return helpBody;
  }).finally(() => {
    helpBody = null;
  });
}

async function startInstall() {
  if (busy(state.updates?.install)) return;
  try {
    await api.installUpdate();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function restartNow() {
  try {
    await api.restartForUpdate();
  } catch (err) {
    toast(err.message, 'error');
  }
}

export async function checkNow() {
  try {
    await api.checkUpdates();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function dismissNotice() {
  document.getElementById('updateNotice')?.remove();
}

// Opens the dialog for an "Update now" button. Packages and the AppImage start at once; a
// source folder is only changed from the dialog.
export function openUpdate() {
  const { kind, selfUpdate } = install();
  showUpdateHelp({ start: Boolean(selfUpdate && state.updates?.newer && kind !== 'source' && kind !== 'mac') });
}

// Once per new version and session: a note in the corner that stays until it is answered.
function showNotice(st) {
  if (noticeFor === st.latest || helpBody) return;
  noticeFor = st.latest;
  dismissNotice();
  const t = state.t;
  document.getElementById('toasts').append(h('div', { class: 'toast update-notice', id: 'updateNotice', role: 'status' },
    h('span', {}, t('update.notice', { v: st.latest })),
    h('button', { type: 'button', class: 'primary', onclick: () => openUpdate() }, t(install().selfUpdate ? 'update.now' : 'update.howShort')),
    h('button', { type: 'button', class: 'ghost', onclick: dismissNotice }, t('update.later'))));
}

// An update that finished or failed while the dialog was closed.
function showInstallNotice(inst) {
  dismissNotice();
  const t = state.t;
  if (inst.state === 'error') {
    toast(`${errorText(inst)} ${inst.error}`, 'error');
    return;
  }
  document.getElementById('toasts').append(h('div', { class: 'toast update-notice', id: 'updateNotice', role: 'status' },
    h('span', {}, t('update.ready', { v: inst.version })),
    h('button', { type: 'button', class: 'primary', onclick: restartNow }, t('update.restart')),
    h('button', { type: 'button', class: 'ghost', onclick: dismissNotice }, t('update.later'))));
}

function paintTopbar() {
  const button = document.getElementById('btnUpdate');
  const st = state.updates;
  button.hidden = !st?.newer;
  if (!st?.newer) return;
  const label = state.t('update.pill', { v: st.latest });
  button.lastChild.textContent = label;
  button.title = statusText(st);
}

function applyStatus(st, { notify = true } = {}) {
  const wasManual = state.updates?.manual;
  const before = state.updates?.install?.state;
  state.updates = { ...st, manual: st.state === 'checking' ? wasManual : false };
  paintTopbar();
  if (helpBody?.isConnected) paintHelp(helpBody.close);
  const after = st.install?.state;
  if (after !== before && (after === 'ready' || after === 'error') && !helpBody) showInstallNotice(st.install);
  else if (st.newer && notify && !helpBody && !busy(st.install) && after !== 'ready') showNotice(st);
  // A check started from the Help menu answers even when there is nothing new.
  if (wasManual && st.state !== 'checking' && !st.newer && !helpBody) toast(statusText(st), st.state === 'error' ? 'error' : 'success');
  emit('updates');
}

// From the Help menu: shows the dialog right away when an update is known, otherwise checks.
export async function checkFromMenu() {
  if (state.updates?.newer) {
    showUpdateHelp();
    return;
  }
  state.updates = { ...(state.updates || {}), manual: true };
  await checkNow();
}

export async function initUpdates() {
  document.getElementById('btnUpdate').addEventListener('click', () => showUpdateHelp());
  api.onUpdateStatus((st) => applyStatus(st));
  try {
    applyStatus(await api.updateStatus());
  } catch (err) {
    console.warn('No update status', err);
  }
}

on('settings', (patch) => {
  if ('uiLanguage' in patch) {
    paintTopbar();
    if (document.getElementById('updateNotice')) {
      noticeFor = null;
      showNotice(state.updates);
    }
  }
});
