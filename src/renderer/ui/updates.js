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

function paintHelp(close) {
  const t = state.t;
  const st = state.updates;
  const { kind } = install();
  const version = st?.latest || null;
  const downloads = kind !== 'mac' && kind !== 'source';
  const direct = Boolean(st?.newer && releaseFile(kind, version));
  fill(helpBody,
    h('h2', {}, t('update.title')),
    h('p', { class: `update-status${st?.newer ? ' newer' : ''}` }, statusText() || t('settings.version', { v: state.appInfo.version })),
    h('h3', {}, t('update.how', { kind: t(`update.kind.${kind}`) })),
    h('ol', { class: 'update-steps' }, steps(kind, version)),
    downloads ? h('p', { class: 'hint' }, t('update.checksums')) : null,
    h('div', { class: 'dialog-buttons' },
      h('button', { type: 'button', class: 'ghost', disabled: st?.state === 'checking', onclick: () => checkNow() }, icon('sync'), t('update.check')),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', onclick: () => api.openUpdateLink('release').catch((err) => toast(err.message, 'error')) }, icon('external'), t('update.releasePage')),
      direct ? h('button', {
        type: 'button', class: 'primary', onclick: () => api.openUpdateLink('download').catch((err) => toast(err.message, 'error')),
      }, icon('import'), t('update.download')) : null,
      h('button', { type: 'button', class: direct ? '' : 'primary', autofocus: true, onclick: () => close(null) }, t('dialog.close'))),
  );
}

export function showUpdateHelp() {
  dismissNotice();
  return openDialog((close) => {
    helpBody = h('div', { class: 'update-help' });
    helpBody.close = close;
    paintHelp(close);
    return helpBody;
  }).finally(() => {
    helpBody = null;
  });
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

// Once per new version and session: a note in the corner that stays until it is answered.
function showNotice(st) {
  if (noticeFor === st.latest || helpBody) return;
  noticeFor = st.latest;
  dismissNotice();
  const t = state.t;
  document.getElementById('toasts').append(h('div', { class: 'toast update-notice', id: 'updateNotice', role: 'status' },
    h('span', {}, t('update.notice', { v: st.latest })),
    h('button', { type: 'button', class: 'primary', onclick: () => showUpdateHelp() }, t('update.howShort')),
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
  state.updates = { ...st, manual: st.state === 'checking' ? wasManual : false };
  paintTopbar();
  if (helpBody?.isConnected) paintHelp(helpBody.close);
  if (st.newer && notify && !helpBody) showNotice(st);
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
