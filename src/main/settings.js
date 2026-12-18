import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

import { normalizeCategories } from '../shared/model.js';
import { normalizeUnits } from '../shared/units.js';
import { normalizeStyle } from '../shared/style.js';
import { UI_LANGUAGES, defaultUiLanguage } from '../shared/i18n.js';

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

export function defaultLibraryPath() {
  return path.join(app.getPath('documents'), 'plated');
}

const PRINT_DEFAULTS = {
  printer: '', twoUp: false, cutMarks: true, copies: 1, separate: false, openAfter: true, systemDialog: false, duplex: 'off', paperWeight: 'plain',
};
const UI_DEFAULTS = { libraryCollapsed: false, zoom: 'fit', sections: {} };

let cache = null;

function clean(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const print = { ...PRINT_DEFAULTS, ...(s.print && typeof s.print === 'object' ? s.print : {}) };
  const ui = { ...UI_DEFAULTS, ...(s.ui && typeof s.ui === 'object' ? s.ui : {}) };
  return {
    uiLanguage: UI_LANGUAGES.includes(s.uiLanguage) ? s.uiLanguage : defaultUiLanguage(app.getLocale()),
    libraryPath: typeof s.libraryPath === 'string' && path.isAbsolute(s.libraryPath) ? s.libraryPath : defaultLibraryPath(),
    author: typeof s.author === 'string' ? s.author.slice(0, 120) : '',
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

export async function loadSettings() {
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

async function persist() {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true });
  const tmp = `${settingsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cache, null, 2));
  await fs.rename(tmp, settingsFile());
}

// Only top-level keys the app knows are taken; nested objects replace the stored ones.
export async function updateSettings(patch = {}) {
  const current = await loadSettings();
  const next = { ...current };
  for (const key of Object.keys(current)) {
    if (key in patch) next[key] = patch[key];
  }
  cache = clean(next);
  await persist();
  return cache;
}
