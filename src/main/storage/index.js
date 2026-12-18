import { app, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

import { FolderLibrary } from './folder.js';
import { SyncEngine } from './sync.js';
import { DavError, createDavClient, parseServerUrl } from './webdav.js';
import * as nextcloud from './nextcloud.js';
import { copyCandidates, copyRecipes } from './migrate.js';
import { addMissing, missingFrom } from '../../shared/libraryConfig.js';
import {
  accountKey, accountLabel, collectionUrl, normalizeAccount, normalizeStorage,
} from './account.js';
import {
  deleteCredentials, initCredentials, loadCredentials, saveCredentials, secureStorageAvailable,
} from './credentials.js';

// The recipe library plated currently works on: the local folder (the default) or a folder on a
// Nextcloud or WebDAV server. The network backend works on a local cache folder that a
// SyncEngine keeps in step with the server, so the app stays usable offline.
//
// A configured server stays configured when the user switches to the local folder: its login
// and cache are kept, and syncing pauses until the switch goes back to the server.

let active = null; // { account, library, engine, seeded }
let configured = null; // the server account, or null
let localPath = '';
let login = null; // AbortController of a running Nextcloud login
let hooks = {
  onLibrary() {}, // recipes changed outside the window
  onConfig() {}, // plated-library.json changed outside the window
  onStatus() {}, // storageStatus() changed
  onDisplayName() {}, // the full name from Nextcloud, for the author setting
  seedConfig: () => null, // library settings for a library that has none yet
  copyTitle: (title) => title,
  saveStorage: async () => {}, // stores settings.storage
};

export function initStorage(h) {
  hooks = { ...hooks, ...h };
}

// Requests to the server go through Chromium's network stack (system proxy and certificates)
// in a separate in-memory session without cookies or cache.
const netFetch = (url, options) => session.fromPartition('plated-remote', { cache: false }).fetch(url, options);
const platformName = () => ({ darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[process.platform] || process.platform);
const userAgent = () => `plated/${app.getVersion()} (${platformName()})`;
const ncOptions = () => ({ fetch: netFetch, userAgent: userAgent() });
const cacheRoot = () => path.join(app.getPath('userData'), 'remote');
const cacheDir = (account) => path.join(cacheRoot(), accountKey(account).slice(0, 24));
const isActiveRemote = () => Boolean(active?.engine);

function makeDav(account, creds) {
  return createDavClient({ url: collectionUrl(account), user: creds.user, password: creds.password, fetch: netFetch });
}

const notify = () => hooks.onStatus(storageStatus());

function saveStorage() {
  return hooks.saveStorage({ active: isActiveRemote() ? 'remote' : 'local', remote: configured });
}

async function openLocal(dir) {
  const library = await new FolderLibrary(dir, { trash: (file) => shell.trashItem(file) }).open();
  if (!library.readConfig()) {
    const seed = hooks.seedConfig();
    if (seed) library.writeConfig(seed);
  }
  library.watch(() => hooks.onLibrary(), () => hooks.onConfig());
  return { account: { type: 'local' }, library, engine: null, seeded: false };
}

// The full name in Nextcloud may have changed since the last login.
async function refreshDisplayName(account, creds) {
  try {
    const { displayName } = await nextcloud.fetchUser({ server: account.server, loginName: creds.user, appPassword: creds.password }, ncOptions());
    if (!displayName || !configured || accountKey(configured) !== accountKey(account) || displayName === configured.displayName) return;
    configured = { ...configured, displayName };
    await saveStorage();
    hooks.onDisplayName(displayName);
    notify();
  } catch {
    // Offline or not allowed: the stored name stays.
  }
}

async function openRemote(account) {
  fs.mkdirSync(cacheRoot(), { recursive: true, mode: 0o700 });
  fs.chmodSync(cacheRoot(), 0o700);
  const root = cacheDir(account);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let engine = null;
  const opened = { account, library: null, engine: null, seeded: false };
  const library = await new FolderLibrary(path.join(root, 'files'), {
    fileMode: 0o600,
    onWrite: () => engine?.noteLocalChange(),
  }).open({ dirMode: 0o700 });
  const creds = await loadCredentials(accountKey(account));
  engine = new SyncEngine({
    library,
    stateDir: path.join(root, 'state'),
    dav: creds ? makeDav(account, creds) : null,
    fastPath: account.type === 'nextcloud',
    copyTitle: (title) => hooks.copyTitle(title),
    onChange: () => hooks.onLibrary(),
    onConfig: () => hooks.onConfig(),
    onStatus: notify,
    // A shared folder without library settings gets this person's, after the first sync showed
    // the server has none.
    onSynced: () => {
      if (library.readConfig()) return;
      const seed = hooks.seedConfig();
      if (!seed) return;
      library.writeConfig(seed);
      opened.seeded = true;
      hooks.onConfig();
    },
  });
  Object.assign(opened, { library, engine });
  if (account.type === 'nextcloud') {
    if (account.displayName) hooks.onDisplayName(account.displayName);
    if (creds) refreshDisplayName(account, creds);
  }
  return opened;
}

function close() {
  active?.library.stopWatching();
  active?.engine?.stop();
  active = null;
}

// Opens the library from the settings: { storage, libraryPath }.
export async function openStorage({ storage, libraryPath }) {
  await initCredentials();
  close();
  const { active: which, remote } = normalizeStorage(storage);
  configured = remote;
  localPath = libraryPath;
  active = which === 'remote' && configured ? await openRemote(configured) : await openLocal(libraryPath);
  active.engine?.start();
  notify();
  return active;
}

export function library() {
  if (!active) throw new Error('No recipe library is open');
  return active.library;
}

export function libraryLabel() {
  if (!active) return '';
  return active.engine ? accountLabel(active.account) : active.library.dir;
}

export function libraryConfig() {
  return active?.library.readConfig() || null;
}

export function writeLibraryConfig(config) {
  return library().writeConfig(config);
}

function serverSummary(account) {
  if (!account) return null;
  const out = { type: account.type, label: accountLabel(account) };
  if (account.type === 'nextcloud') Object.assign(out, { server: account.server, user: account.loginName, folder: account.folder, displayName: account.displayName });
  if (account.type === 'webdav') Object.assign(out, { url: account.url, user: account.user });
  return out;
}

export function storageStatus() {
  const remote = isActiveRemote();
  return {
    active: remote ? 'remote' : 'local',
    label: libraryLabel(),
    localPath,
    server: serverSummary(configured),
    secureStorage: secureStorageAvailable(),
    login: login ? 'pending' : 'idle',
    reveal: !remote ? 'folder' : configured?.type === 'nextcloud' ? 'web' : null,
    sync: remote ? active.engine.getStatus() : null,
  };
}

// The local folder changed in the settings.
export async function openLocalFolder(dir) {
  if (isActiveRemote()) throw new Error('Switch to the local folder first');
  close();
  active = await openLocal(dir);
  localPath = active.library.dir;
  notify();
  return active.library.dir;
}

// The settings switch between the local folder and the configured server.
export async function switchTo(which) {
  if (which !== 'local' && which !== 'remote') throw new Error('Invalid input');
  if (which === 'remote' && !configured) throw new Error('No server is set up');
  if ((which === 'remote') === isActiveRemote()) return storageStatus();
  if (isActiveRemote()) await active.engine.flush(3000).catch(() => {});
  close();
  if (which === 'remote') {
    active = await openRemote(configured);
    active.engine.start();
  } else {
    active = await openLocal(localPath);
  }
  await saveStorage();
  notify();
  return storageStatus();
}

// Called after a successful login. The same account again (a new login after the password was
// revoked or not stored) keeps its cache with all changes not sent yet.
async function activate(account, creds, dav) {
  const key = accountKey(account);
  if (configured && accountKey(configured) !== key) throw new Error('Remove the current server first');
  await saveCredentials(key, creds);
  configured = account;
  if (isActiveRemote()) {
    active.engine.setDav(dav);
  } else {
    close();
    active = await openRemote(account);
    await active.engine.sync();
    active.engine.start();
  }
  await saveStorage();
  notify();
  return { status: storageStatus(), shared: active.seeded ? 'yours' : 'server' };
}

// Nextcloud Login Flow v2: the login page opens in the browser, plated waits for the result.
export async function connectNextcloud({ server, folder }) {
  if (login) throw new DavError('A login is already waiting in the browser', { code: 'EBUSY' });
  const folderName = nextcloud.normalizeFolder(folder);
  login = new AbortController();
  const { signal } = login;
  notify();
  try {
    const options = { ...ncOptions(), signal };
    const flow = await nextcloud.startLogin(server, options);
    // startLogin only accepts a login page on the server that was entered.
    await shell.openExternal(flow.login);
    const result = await nextcloud.pollLogin(flow, options);
    try {
      const user = await nextcloud.fetchUser(result, options);
      const account = normalizeAccount({
        type: 'nextcloud', server: result.server, user: user.id, loginName: result.loginName, folder: folderName, displayName: user.displayName,
      });
      if (!account) throw new DavError('Nextcloud sent an invalid login', { code: 'EPROTOCOL' });
      const creds = { user: result.loginName, password: result.appPassword };
      const dav = makeDav(account, creds);
      await dav.ensure(nextcloud.filesRoot(account.server, user.id));
      if (account.displayName) hooks.onDisplayName(account.displayName);
      return { ...(await activate(account, creds, dav)), displayName: account.displayName };
    } catch (err) {
      await nextcloud.revokeAppPassword(result, ncOptions()).catch(() => {});
      throw err;
    }
  } finally {
    login = null;
    notify();
  }
}

export function cancelLogin() {
  login?.abort();
}

export async function connectWebdav({ url, user, password }) {
  if (typeof user !== 'string' || !user.trim() || user.length > 256) throw new DavError('Enter the user name', { code: 'EINPUT' });
  if (typeof password !== 'string' || !password || password.length > 1024) throw new DavError('Enter the password', { code: 'EINPUT' });
  const account = normalizeAccount({ type: 'webdav', url: parseServerUrl(url).href, user: user.trim() });
  if (!account) throw new DavError('Not a valid address', { code: 'EURL' });
  const creds = { user: account.user, password };
  const dav = makeDav(account, creds);
  try {
    await dav.list();
  } catch (err) {
    if (err.code === 'ENOTFOUND') throw new DavError('This folder does not exist on the server', { code: 'ENOTFOUND' });
    throw err;
  }
  return { ...(await activate(account, creds, dav)), displayName: '' };
}

// Removes the server: plated goes back to the local folder, the app password is revoked on
// the server, the stored password and the cache are removed. The recipes on the server stay.
// importAll: first copy every recipe from the server folder into the local folder, with the
// categories and units the local folder lacks.
export async function disconnect({ importAll = false } = {}) {
  if (!configured) return { status: storageStatus(), imported: 0 };
  const account = configured;
  const creds = await loadCredentials(accountKey(account));
  let imported = 0;
  if (importAll) {
    if (isActiveRemote()) await active.engine.sync().catch(() => {});
    const cache = isActiveRemote() ? active.library : new FolderLibrary(path.join(cacheDir(account), 'files'));
    const local = new FolderLibrary(localPath);
    await local.open();
    const all = (await cache.list()).recipes.map((r) => r.file);
    imported = (await copyRecipes(cache, local, all)).copied.length;
    const remoteConfig = cache.readConfig();
    if (remoteConfig) local.writeConfig(addMissing(local.readConfig() || remoteConfig, remoteConfig));
  }
  if (isActiveRemote()) {
    close();
    active = await openLocal(localPath);
  }
  configured = null;
  if (account.type === 'nextcloud' && creds) {
    await nextcloud.revokeAppPassword({ server: account.server, loginName: creds.user, appPassword: creds.password }, ncOptions())
      .catch((err) => console.warn('Could not revoke the app password:', err.message));
  }
  deleteCredentials();
  fs.rmSync(cacheDir(account), { recursive: true, force: true });
  await saveStorage();
  notify();
  return { status: storageStatus(), imported };
}

export async function syncNow() {
  if (!isActiveRemote()) return storageStatus();
  await active.engine.sync();
  return storageStatus();
}

export async function resolveConflict(id, action) {
  if (!isActiveRemote()) throw new Error('No server is connected');
  await active.engine.resolve(id, action);
  return storageStatus();
}

// The recipes in the local folder, for the question whether to copy them to the server.
export async function localRecipes() {
  if (!isActiveRemote()) return [];
  return copyCandidates(new FolderLibrary(localPath), active.library);
}

// Copies the chosen local recipes to the server. The local files stay.
export async function copyLocalRecipes(files, owner) {
  if (!isActiveRemote()) throw new Error('No server is connected');
  const result = await copyRecipes(new FolderLibrary(localPath), active.library, files, { owner });
  hooks.onLibrary();
  hooks.onConfig();
  return result;
}

// Categories and units that only the local folder or only the server folder has.
export function librarySettingsDiff() {
  if (!isActiveRemote()) return null;
  const local = new FolderLibrary(localPath).readConfig();
  const remote = active.library.readConfig();
  if (!local || !remote) return null;
  const names = ({ categories, units }) => ({ categories: categories.map((c) => c.name), units });
  return { toServer: names(missingFrom(remote, local)), toLocal: names(missingFrom(local, remote)) };
}

// Adds the categories and units one side lacks: 'toServer', 'toLocal' or 'both'.
export function syncLibrarySettings(direction) {
  if (!['toServer', 'toLocal', 'both'].includes(direction)) throw new Error('Invalid input');
  if (!isActiveRemote()) throw new Error('No server is connected');
  const localLibrary = new FolderLibrary(localPath);
  const local = localLibrary.readConfig();
  const remote = active.library.readConfig();
  if (!local || !remote) throw new Error('The library settings are not there yet. Sync first.');
  if (direction !== 'toLocal') active.library.writeConfig(addMissing(remote, local));
  if (direction !== 'toServer') localLibrary.writeConfig(addMissing(local, remote));
  hooks.onConfig();
  return librarySettingsDiff();
}

export function setFocused(focused) {
  active?.engine?.setFocused(focused);
}

// "Show in file manager": the local folder, or the folder in the Nextcloud web interface.
export async function reveal(name) {
  if (!active) throw new Error('No recipe library is open');
  if (!isActiveRemote()) {
    if (name) {
      shell.showItemInFolder(active.library.resolve(name));
      return true;
    }
    const error = await shell.openPath(active.library.dir);
    if (error) throw new Error(error);
    return true;
  }
  const { account } = active;
  if (account.type === 'nextcloud') {
    await shell.openExternal(nextcloud.webUrl(account.server, account.folder));
    return true;
  }
  throw new Error('This server has no web interface to open');
}

// Before quitting: send what is not on the server yet. Without a keyring the app password
// would be lost anyway, so it is revoked rather than left behind on the server.
export async function shutdown() {
  if (isActiveRemote()) await active.engine.flush(3000).catch(() => {});
  close();
  if (configured?.type === 'nextcloud' && !secureStorageAvailable()) {
    const creds = await loadCredentials(accountKey(configured));
    if (creds) {
      await nextcloud.revokeAppPassword({ server: configured.server, loginName: creds.user, appPassword: creds.password }, ncOptions())
        .catch(() => {});
    }
  }
}
