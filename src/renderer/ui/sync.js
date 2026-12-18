// The network library in the interface: the sync status in the recipe list footer and the
// questions about conflicts.

import { h, icon } from '../lib/dom.js';
import { state, on, emit, loadLibrary, saveNow } from '../lib/store.js';
import { api } from '../lib/api.js';
import { chooseDialog, conflictDialog, toast } from './dialogs.js';

// Error codes from main that have a better text than the technical message.
const ERROR_CODES = ['EOFFLINE', 'EAUTH', 'EINSECURE', 'ENOTNEXTCLOUD', 'EORIGIN', 'ETIMEOUT', 'ENOTFOUND', 'EFORBIDDEN', 'EQUOTA'];

export function errorText(err) {
  const t = state.t;
  return ERROR_CODES.includes(err?.code) ? t(`error.${err.code}`) : (err?.error || err?.message || String(err));
}

export function isRemote() {
  return Boolean(state.storage?.sync);
}

// "Synced at 14:05", "Offline · 2 changes waiting", …
export function syncText(sync = state.storage?.sync) {
  const t = state.t;
  if (!sync) return '';
  const parts = [];
  if (sync.state === 'idle') {
    const time = sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString(state.settings.uiLanguage, { hour: '2-digit', minute: '2-digit' }) : '';
    parts.push(time ? t('sync.idleAt', { time }) : t('sync.idle'));
  } else if (sync.state === 'error') {
    parts.push(`${t('sync.error')}: ${errorText({ code: sync.code, message: sync.error })}`);
  } else {
    parts.push(t(`sync.${sync.state}`));
  }
  if (sync.pending) parts.push(sync.pending === 1 ? t('sync.pendingOne') : t('sync.pending', { n: sync.pending }));
  if (sync.conflicts.length) parts.push(sync.conflicts.length === 1 ? t('sync.conflictOne') : t('sync.conflictCount', { n: sync.conflicts.length }));
  return parts.join(' · ');
}

export async function resolveConflict(conflict) {
  const t = state.t;
  const action = await conflictDialog(conflict);
  if (!action) return;
  try {
    await saveNow();
    state.storage = await api.resolveConflict({ id: conflict.id, action });
    await loadLibrary({ reloadCurrent: conflict.recipeId === state.currentId });
    emit('storage');
    toast(t('sync.resolved'), 'success');
  } catch (err) {
    toast(t('toast.error', { error: errorText(err) }), 'error');
  }
}

export async function openConflicts() {
  const conflicts = state.storage?.sync?.conflicts || [];
  if (conflicts.length <= 1) {
    if (conflicts[0]) await resolveConflict(conflicts[0]);
    return;
  }
  const t = state.t;
  const id = await chooseDialog({
    title: t('storage.conflicts'),
    text: t('sync.chooseConflict'),
    options: conflicts.map((c) => ({ value: c.id, label: c.title || t('state.untitled') })),
    ok: t('storage.resolve'),
  });
  const chosen = conflicts.find((c) => c.id === id);
  if (chosen) await resolveConflict(chosen);
}

// The footer button: shows the state, opens what needs attention.
export function syncChip() {
  const sync = state.storage?.sync;
  if (!sync) return null;
  let kind = sync.state;
  if (sync.conflicts.length) kind = 'conflict';
  const label = syncText(sync);
  return h('button', {
    type: 'button',
    class: `sync-chip ${kind}`,
    title: `${state.storage.label}\n${label}`,
    onclick: () => {
      if (kind === 'conflict') openConflicts();
      else if (kind === 'auth') {
        emit('settings-tab', 'storage');
        emit('open-panel', 'settings');
      } else api.syncNow().catch((err) => toast(errorText(err), 'error'));
    },
  }, icon(kind === 'conflict' || kind === 'auth' || kind === 'error' ? 'alert' : kind === 'syncing' ? 'sync' : 'cloud'), h('span', {}, label));
}

// A conflict on the open recipe is asked about right away, once. Others wait in the footer.
const asked = new Set();
function askAboutCurrent() {
  const conflict = state.storage?.sync?.conflicts.find((c) => c.recipeId && c.recipeId === state.currentId && !asked.has(c.id));
  if (!conflict || document.getElementById('dialog').open) return;
  asked.add(conflict.id);
  resolveConflict(conflict);
}

on('storage', askAboutCurrent);
on('selection', askAboutCurrent);
