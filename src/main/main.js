import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, powerMonitor, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadSettings, updateSettings, useLibraryConfig, librarySeed, mirrorLibraryConfig,
} from './settings.js';
import * as storage from './storage/index.js';
import { runPrintJob } from './printing.js';
import { ensureDesktopIntegration } from './desktop.js';
import { RECIPE_EXT, exportRecipeJson, normalizeRecipe, recipeTitle, safeFileName } from '../shared/model.js';
import { normalizeStyle } from '../shared/style.js';
import { CARD_PAPERS, DUPLEX_MODES, PAPER_WEIGHTS } from '../shared/paper.js';
import { translator } from '../shared/i18n.js';
import { LIBRARY_KEYS } from '../shared/libraryConfig.js';
import { REPO_URL, RELEASES_URL } from '../shared/release.js';
import {
  checkForUpdates, installInfo, restartForUpdate, scheduleChecks, startUpdate, updateLink, updateStatus,
} from './updates.js';
import { checkSourceDir, cleanupUpdates } from './installer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD = path.join(here, '..', 'preload.cjs');
const RENDERER = path.join(here, '..', 'renderer');
const INDEX_PAGE = path.join(RENDERER, 'index.html');
const PRINT_PAGE = path.join(RENDERER, 'print.html');
const ICON = path.join(here, '..', 'assets', 'icon.png');
const FILTERS = [{ name: 'plated', extensions: ['json'] }];

let mainWindow = null;
let cliMode = false;
let quitting = false;

// A separate settings folder, for example to try things out without touching your recipes.
if (process.env.PLATED_USER_DATA) app.setPath('userData', path.resolve(process.env.PLATED_USER_DATA));

// Chromium only uses the system keyring on desktops it recognises (GNOME, KDE, …). Elsewhere,
// for example on Hyprland or Sway, it would store passwords in plain text, so plated would not
// store the server password at all. Ask for the Secret Service there; without one, plated still
// falls back to asking at every start. --password-store=… on the command line wins.
const KNOWN_DESKTOPS = /gnome|kde|unity|xfce|cinnamon|pantheon|deepin|ukui|budgie|lxqt|mate/i;
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store') && !KNOWN_DESKTOPS.test(process.env.XDG_CURRENT_DESKTOP || '')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}

// Every handler answers { ok, data } or { ok: false, error } so the renderer gets clean messages.
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      return { ok: true, data: await fn(payload, event) };
    } catch (err) {
      return { ok: false, error: err.message || String(err), code: err.code || null };
    }
  });
}

function notifyLibrary() {
  mainWindow?.webContents.send('library:changed');
}

// plated-library.json changed (another person, a sync tool, a merge): the window takes the new
// categories, units and style, and settings.json keeps its copy.
function notifyLibraryConfig() {
  const config = storage.libraryConfig();
  if (!config) return;
  mirrorLibraryConfig(config).catch((err) => console.warn('Could not store the library settings:', err.message));
  mainWindow?.webContents.send('settings:library', Object.fromEntries(LIBRARY_KEYS.map((k) => [k, config[k]])));
}

let uiLanguage = 'en';
storage.initStorage({
  onLibrary: notifyLibrary,
  onConfig: notifyLibraryConfig,
  onStatus: (status) => mainWindow?.webContents.send('storage:status', status),
  seedConfig: () => librarySeed(),
  copyTitle: (title) => translator(uiLanguage)('sync.copyTitle', { title: title || translator(uiLanguage)('state.untitled') }),
  saveStorage: (value) => updateSettings({ storage: value }, { internal: true }),
  onDisplayName: (name) => setAuthor(name),
});

// With Nextcloud, the author name is the full name of the Nextcloud account.
async function setAuthor(name) {
  if (!name || (await loadSettings()).author === name) return;
  await updateSettings({ author: name }, { internal: true });
  mainWindow?.webContents.send('settings:library', { author: name });
}
useLibraryConfig({ get: () => storage.libraryConfig(), set: (config) => storage.writeLibraryConfig(config) });

// The library switched (other folder, connected or disconnected): the window reloads it.
function librarySwitched() {
  const config = storage.libraryConfig();
  if (config) mirrorLibraryConfig(config).catch(() => {});
  mainWindow?.webContents.send('storage:switched');
}

const text = (value, max = 2048) => {
  if (typeof value !== 'string' || value.length > max) throw new Error('Invalid input');
  return value;
};

handle('settings:get', () => loadSettings());
handle('settings:set', async (patch) => {
  const next = await updateSettings(patch && typeof patch === 'object' ? patch : {});
  uiLanguage = next.uiLanguage;
  if (patch && 'checkUpdates' in patch) scheduleChecks(autoCheck(next), sendUpdateStatus);
  return next;
});
handle('clipboard:write', (value) => {
  clipboard.writeText(text(value, 300_000));
  return true;
});
handle('app:info', async () => ({ version: app.getVersion(), platform: process.platform, install: await installInfo() }));

// PLATED_NO_UPDATE_CHECK=1 switches the automatic check off, e.g. for distribution packages.
const autoCheck = (settings) => settings.checkUpdates && !process.env.PLATED_NO_UPDATE_CHECK;

function sendUpdateStatus(status) {
  mainWindow?.webContents.send('updates:status', status);
}

handle('updates:status', () => updateStatus());
handle('updates:check', () => checkForUpdates(sendUpdateStatus));
handle('updates:open', async (target) => {
  await shell.openExternal(await updateLink(text(String(target ?? ''), 20)));
  return true;
});
handle('updates:install', () => startUpdate(sendUpdateStatus));
handle('updates:restart', () => restartForUpdate());
// A self-built macOS app that does not know its source folder asks for it once.
handle('updates:chooseSource', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  const dir = await checkSourceDir(res.filePaths[0]);
  await updateSettings({ updateSource: dir }, { internal: true });
  return dir;
});

handle('library:list', async () => ({ ...(await storage.library().list()), dir: storage.libraryLabel() }));
handle('library:save', (payload) => storage.library().save(payload));
ipcMain.on('library:saveSync', (event, payload) => {
  try {
    event.returnValue = { ok: true, data: storage.library().saveSync(payload) };
  } catch (err) {
    console.error('Saving on close failed', err);
    event.returnValue = { ok: false, error: err.message };
  }
});
handle('library:delete', (file) => storage.library().delete(file));
handle('library:import', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'], filters: FILTERS });
  if (res.canceled || !res.filePaths.length) return [];
  const { imported, categories, added } = await storage.library().importFiles(res.filePaths, (await loadSettings()).categories);
  if (added) {
    await updateSettings({ categories }, { internal: true });
    mainWindow?.webContents.send('settings:library', { categories });
  }
  notifyLibrary();
  return imported;
});
handle('library:exportFile', async (payload) => {
  const recipe = normalizeRecipe(payload?.recipe);
  const category = payload?.category && typeof payload.category === 'object' ? payload.category : null;
  const t = translator((await loadSettings()).uiLanguage);
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `${safeFileName(recipeTitle(recipe, t('state.untitled')))}${RECIPE_EXT}`,
    filters: FILTERS,
  });
  if (res.canceled || !res.filePath) return null;
  await fs.writeFile(res.filePath, exportRecipeJson(recipe, category));
  return { path: res.filePath };
});
handle('library:choose', async () => {
  const settings = await loadSettings();
  if (settings.storage.active !== 'local') throw new Error('Switch to the local folder first');
  const res = await dialog.showOpenDialog(mainWindow, {
    defaultPath: settings.libraryPath,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const dir = await storage.openLocalFolder(res.filePaths[0]);
  await updateSettings({ libraryPath: dir }, { internal: true });
  librarySwitched();
  return loadSettings();
});
// The library only accepts a recipe file name inside the recipe folder.
handle('library:revealFile', (name) => storage.reveal(text(name, 300)));
handle('library:reveal', () => storage.reveal());

handle('storage:status', () => storage.storageStatus());
handle('storage:nextcloud', async (payload) => {
  const status = await storage.connectNextcloud({ server: text(payload?.server), folder: text(payload?.folder ?? '', 300) });
  librarySwitched();
  return status;
});
handle('storage:webdav', async (payload) => {
  const status = await storage.connectWebdav({ url: text(payload?.url), user: text(payload?.user, 256), password: text(payload?.password, 1024) });
  librarySwitched();
  return status;
});
handle('storage:cancelLogin', () => {
  storage.cancelLogin();
  return true;
});
handle('storage:disconnect', async (payload) => {
  const result = await storage.disconnect({ importAll: payload?.importAll === true });
  librarySwitched();
  return result;
});
handle('storage:settingsDiff', () => storage.librarySettingsDiff());
handle('storage:syncSettings', (direction) => storage.syncLibrarySettings(text(direction, 10)));
handle('storage:switch', async (which) => {
  const status = await storage.switchTo(text(which, 10));
  librarySwitched();
  return status;
});
handle('storage:localRecipes', () => storage.localRecipes());
handle('storage:copyLocal', async (files) => {
  if (!Array.isArray(files) || files.length > 10000) throw new Error('Invalid input');
  return storage.copyLocalRecipes(files.map((f) => text(f, 300)), (await loadSettings()).author);
});
handle('storage:sync', () => storage.syncNow());
handle('storage:resolve', (payload) => storage.resolveConflict(text(payload?.id, 100), text(payload?.action, 20)));

// What the print page needs: the recipes, each repeated for its copies, and the style.
async function jobData(recipes, options = {}) {
  const list = (Array.isArray(recipes) ? recipes : []).map((r) => normalizeRecipe(r));
  if (!list.length) throw new Error('The print job is empty');
  const settings = await loadSettings();
  const copies = Math.min(Math.max(Math.round(Number(options.copies) || 1), 1), 99);
  const style = normalizeStyle({ ...settings.style, ...(options.paper ? { paper: options.paper } : {}) });
  return {
    recipes: list.flatMap((recipe) => Array.from({ length: copies }, () => recipe)),
    options: {
      style,
      categories: settings.categories,
      author: settings.author,
      twoUp: Boolean(options.twoUp),
      cutMarks: Boolean(options.cutMarks),
      duplex: DUPLEX_MODES.includes(options.duplex) ? options.duplex : 'off',
    },
  };
}

function job(data, output) {
  return runPrintJob({ data, output, preload: PRELOAD, printPage: PRINT_PAGE });
}

handle('pdf:export', async ({ recipes, options = {} }) => {
  const t = translator((await loadSettings()).uiLanguage);
  const list = (Array.isArray(recipes) ? recipes : []).map((r) => normalizeRecipe(r));
  const exportOptions = { ...options, copies: 1 };
  const name = (recipe) => safeFileName(recipeTitle(recipe, t('state.untitled')));
  if (options.separate && list.length > 1) {
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || !res.filePaths.length) return null;
    const paths = [];
    for (const recipe of list) {
      const file = path.join(res.filePaths[0], `${name(recipe)}.pdf`);
      await job(await jobData([recipe], exportOptions), { type: 'pdf', path: file });
      paths.push(file);
    }
    if (options.openAfter) shell.openPath(res.filePaths[0]);
    return { paths };
  }
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `${list.length === 1 ? name(list[0]) : t('app.recipes')}.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) return null;
  const result = await job(await jobData(list, exportOptions), { type: 'pdf', path: res.filePath });
  if (options.openAfter) shell.openPath(result.path);
  return { ...result, paths: [result.path] };
});

handle('print:printers', async () => {
  const printers = await mainWindow.webContents.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }));
});

handle('print:run', async ({ recipes, options = {} }) => {
  // The name ends up on the lp command line, so only accept printers the system knows.
  if (options.printer) {
    const known = await mainWindow.webContents.getPrintersAsync();
    if (!known.some((p) => p.name === options.printer)) throw new Error(`Unknown printer: ${options.printer}`);
  }
  const data = await jobData(recipes, options);
  return job(data, {
    type: 'print',
    printer: options.printer || null,
    systemDialog: Boolean(options.systemDialog),
    duplex: data.options.duplex,
    paperWeight: PAPER_WEIGHTS.includes(options.paperWeight) ? options.paperWeight : 'plain',
  });
});

function sendMenu(action) {
  mainWindow?.webContents.send('menu', action);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Recipe', accelerator: 'CmdOrCtrl+N', click: () => sendMenu('new') },
        { label: 'Duplicate Recipe', accelerator: 'CmdOrCtrl+D', click: () => sendMenu('duplicate') },
        { label: 'Import Recipe Files…', click: () => sendMenu('import') },
        { label: 'Export Recipe File…', click: () => sendMenu('exportFile') },
        { type: 'separator' },
        { label: 'Export PDF…', accelerator: 'CmdOrCtrl+E', click: () => sendMenu('export') },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => sendMenu('print') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => sendMenu('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendMenu('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find Recipe', accelerator: 'CmdOrCtrl+F', click: () => sendMenu('find') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Recipes', accelerator: 'CmdOrCtrl+1', click: () => sendMenu('panel:recipes') },
        { label: 'Style', accelerator: 'CmdOrCtrl+2', click: () => sendMenu('panel:style') },
        { label: 'Print', accelerator: 'CmdOrCtrl+3', click: () => sendMenu('panel:print') },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => sendMenu('panel:settings') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      role: 'help',
      label: 'Help',
      submenu: [
        { label: 'Update plated…', click: () => sendMenu('help:update') },
        { label: 'Check for Updates…', click: () => sendMenu('help:check') },
        { type: 'separator' },
        { label: 'Release Notes', click: () => shell.openExternal(RELEASES_URL) },
        { label: 'User Guide', click: () => shell.openExternal(`${REPO_URL}/blob/main/docs/usage.md`) },
        { label: 'Report a Problem', click: () => shell.openExternal(`${REPO_URL}/issues`) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 960,
    minWidth: 1180,
    minHeight: 680,
    backgroundColor: '#131317',
    title: 'plated',
    icon: ICON,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.on('focus', () => storage.setFocused(true));
  mainWindow.on('blur', () => storage.setFocused(false));
  mainWindow.loadFile(INDEX_PAGE);
}

function cliArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function cliArgs(name) {
  return process.argv.flatMap((arg, i) => (arg === name && process.argv[i + 1] ? [process.argv[i + 1]] : []));
}

// plated --export a.plated.json [--export b.plated.json] [--out cards.pdf] [--paper A5] [--two-up]
//   [--duplex long|short]
// Uses the style from the settings, so the PDF matches the app.
async function runCliExport(files) {
  const recipes = [];
  for (const file of files) recipes.push(normalizeRecipe(JSON.parse(await fs.readFile(file, 'utf8'))));
  const out = path.resolve(cliArg('--out') || files[0].replace(new RegExp(`(${RECIPE_EXT.replace('.', '\\.')}|\\.json)$`, 'i'), '') + '.pdf');
  const paper = cliArg('--paper');
  if (paper && !CARD_PAPERS.includes(paper)) throw new Error(`Unknown paper size: ${paper}`);
  const duplex = cliArg('--duplex') || 'off';
  if (!DUPLEX_MODES.includes(duplex)) throw new Error(`Unknown duplex mode: ${duplex}`);
  const data = await jobData(recipes, { paper, twoUp: process.argv.includes('--two-up'), cutMarks: true, duplex });
  const result = await job(data, { type: 'pdf', path: out });
  console.log(`Wrote ${result.path} (${result.pages} page${result.pages === 1 ? '' : 's'} on ${result.sheets} side${result.sheets === 1 ? '' : 's'}, ${result.papers} sheet${result.papers === 1 ? '' : 's'} of ${result.sheet.w} × ${result.sheet.h} mm)`);
  const t = translator((await loadSettings()).uiLanguage);
  for (const w of result.warnings) console.warn(`Warning: ${t(w)}`);
}

// Every window, including the hidden print windows, stays on the page it was loaded with.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.whenReady().then(async () => {
  const exportPaths = cliArgs('--export');
  if (exportPaths.length) {
    cliMode = true;
    try {
      await runCliExport(exportPaths.map((p) => path.resolve(p)));
      app.exit(0);
    } catch (err) {
      console.error(err.message || err);
      app.exit(1);
    }
    return;
  }
  const settings = await loadSettings();
  uiLanguage = settings.uiLanguage;
  cleanupUpdates().catch((err) => console.warn('Could not clean up after the last update:', err.message));
  try {
    await storage.openStorage(settings);
    const config = storage.libraryConfig();
    if (config) await mirrorLibraryConfig(config);
  } catch (err) {
    console.error('Cannot open the recipe library', err);
  }
  powerMonitor.on('resume', () => storage.syncNow().catch(() => {}));
  if (process.platform === 'darwin' && !app.isPackaged) app.dock.setIcon(ICON);
  ensureDesktopIntegration(ICON).catch((err) => console.warn('Could not install the desktop entry:', err.message));
  buildMenu();
  createWindow();
  scheduleChecks(autoCheck(settings), sendUpdateStatus);
  app.on('activate', () => {
    if (!quitting && BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!cliMode && process.platform !== 'darwin') app.quit();
});

// After the windows have closed (and saved): send what the server does not have yet.
app.on('will-quit', (event) => {
  if (cliMode || quitting) return;
  quitting = true;
  event.preventDefault();
  // app.quit() after a cancelled will-quit does not end the process on macOS; exit directly.
  storage.shutdown().catch((err) => console.warn(err)).finally(() => app.exit(0));
});
