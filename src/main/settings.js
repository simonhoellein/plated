import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

import { normalizeCategories } from '../shared/model.js';
import { normalizeUnits } from '../shared/units.js';
import { normalizeStyle } from '../shared/style.js';
import { normalizeViewerUrl } from '../shared/share.js';
import { UI_LANGUAGES, defaultUiLanguage } from '../shared/i18n.js';
import { LIBRARY_KEYS, normalizeLibraryConfig } from '../shared/libraryConfig.js';
import { normalizeStorage } from './storage/account.js';

// Personal settings live in settings.json. Categories, units and the card style belong to the
// recipe library (plated-library.json, see storage/), so everyone sharing a library sees the same
// ones. settings.json keeps a copy of the last ones: it seeds libraries that have none yet and is
// what the command-line export uses.

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

export function defaultLibraryPath() {
  return path.join(app.getPath('documents'), 'plated');
}

const PRINT_DEFAULTS = {
  printer: '', twoUp: false, cutMarks: true, copies: 1, separate: false, openAfter: true, systemDialog: false, duplex: 'off', paperWeight: 'plain',
};
const UI_DEFAULTS = { libraryCollapsed: false, zoom: 'fit', sections: {} };

let cache = null;
let source = { get: () => null, set: () => {} };

// Where the library settings come from: get() returns them or null, set(config) stores them.
export function useLibraryConfig(next) {
  source = next;
}

function clean(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const print = { ...PRINT_DEFAULTS, ...(s.print && typeof s.print === 'object' ? s.print : {}) };
  const ui = { ...UI_DEFAULTS, ...(s.ui && typeof s.ui === 'object' ? s.ui : {}) };
  return {
    // A settings.json from before the welcome screen existed counts as set up already.
    onboarded: raw && typeof raw === 'object' ? s.onboarded !== false : false,
    uiLanguage: UI_LANGUAGES.includes(s.uiLanguage) ? s.uiLanguage : defaultUiLanguage(app.getLocale()),
    libraryPath: typeof s.libraryPath === 'string' && path.isAbsolute(s.libraryPath) ? s.libraryPath : defaultLibraryPath(),
    storage: normalizeStorage(s.storage),
    author: typeof s.author === 'string' ? s.author.slice(0, 120) : '',
    checkUpdates: s.checkUpdates !== false,
    // The plated source folder a self-built macOS app updates from, when its build did not record it.
    updateSource: typeof s.updateSource === 'string' && path.isAbsolute(s.updateSource) ? s.updateSource : '',
    // Web viewer for share links; '' means DEFAULT_VIEWER_URL.
    shareUrl: normalizeViewerUrl(s.shareUrl),
    categories: normalizeCategories(s.categories),
    units: normalizeUnits(s.units),
    style: normalizeStyle(s.style),
    print: {
      printer: typeof print.printer === 'string' ? print.printer : '',
      twoUp: Boolean(print.twoUp),
      cutMarks: Boolean(print.cutMarks),
      copies: Math.min(Math.max(Math.round(Number(print.copies) || 1), 1), 99),
      separate: Boolean(print.separate),
      openAfter: Boolean(print.openAfter),
      systemDialog: Boolean(print.systemDialog),
      duplex: ['off', 'long', 'short'].includes(print.duplex) ? print.duplex : 'off',
      paperWeight: ['plain', 'heavy', 'card'].includes(print.paperWeight) ? print.paperWeight : 'plain',
    },
    ui: {
      libraryCollapsed: Boolean(ui.libraryCollapsed),
      zoom: ['fit', '0.5', '0.75', '1', '1.5', '2'].includes(String(ui.zoom)) ? String(ui.zoom) : 'fit',
      sections: ui.sections && typeof ui.sections === 'object' ? Object.fromEntries(
        Object.entries(ui.sections).filter(([k, v]) => /^[\w-]{1,40}$/.test(k) && typeof v === 'boolean')) : {},
    },
  };
}

async function loadPersonal() {
  if (cache) return cache;
  let stored = null;
  try {
    stored = JSON.parse(await fs.readFile(settingsFile(), 'utf8'));
  } catch {
    // First start or unreadable file: defaults.
  }
  cache = clean(stored);
  return cache;
}

function withLibrary(personal) {
  const library = source.get();
  if (!library) return personal;
  return { ...personal, ...Object.fromEntries(LIBRARY_KEYS.map((k) => [k, library[k]])) };
}

export async function loadSettings() {
  return withLibrary(await loadPersonal());
}

// Writes go one after the other: several changes can arrive at once (connecting a server
// stores the account, the name from Nextcloud and the library settings), and parallel writes
// would race on the temporary file.
let writing = Promise.resolve();

async function write() {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true });
  const tmp = `${settingsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cache, null, 2));
  await fs.rename(tmp, settingsFile());
}

function persist() {
  writing = writing.then(write, write);
  return writing;
}

// While a Nextcloud library is open, the author is the full name of the Nextcloud account.
export function authorFromServer(settings) {
  const { active, remote } = settings.storage;
  return active === 'remote' && remote?.type === 'nextcloud' && Boolean(remote.displayName);
}

// The library settings to start a library with that has none.
export function librarySeed() {
  return normalizeLibraryConfig(cache || {});
}

// Keeps the copy in settings.json in step with the open library.
export async function mirrorLibraryConfig(config) {
  const current = await loadPersonal();
  const library = normalizeLibraryConfig(config);
  if (LIBRARY_KEYS.every((k) => JSON.stringify(current[k]) === JSON.stringify(library[k]))) return;
  cache = clean({ ...current, ...Object.fromEntries(LIBRARY_KEYS.map((k) => [k, library[k]])) });
  await persist();
}

// Only top-level keys the app knows are taken; nested objects replace the stored ones.
// The window may not change where the library is (storage, libraryPath) or the folder updates
// run npm in (updateSource); main does that itself with { internal: true }.
export async function updateSettings(patch = {}, { internal = false } = {}) {
  const current = await loadPersonal();
  const next = { ...current };
  for (const key of Object.keys(current)) {
    if (!(key in patch)) continue;
    if (!internal && (key === 'storage' || key === 'libraryPath' || key === 'updateSource')) continue;
    if (!internal && key === 'author' && authorFromServer(current)) continue;
    next[key] = patch[key];
  }
  cache = clean(next);
  const libraryKeys = LIBRARY_KEYS.filter((k) => k in patch);
  if (libraryKeys.length) {
    const library = source.get() || librarySeed();
    try {
      source.set({ ...library, ...Object.fromEntries(libraryKeys.map((k) => [k, cache[k]])) });
    } catch (err) {
      console.warn('Library settings not saved:', err.message);
    }
  }
  await persist();
  return withLibrary(cache);
}
