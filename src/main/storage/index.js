import { app, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

import { FolderLibrary } from './folder.js';
import { SyncEngine } from './sync.js';
import { DavError, createDavClient, parseServerUrl } from './webdav.js';
import * as nextcloud from './nextcloud.js';
import {
  accountKey, accountLabel, collectionUrl, isRemote, normalizeStorage,
} from './account.js';
import {
  deleteCredentials, initCredentials, loadCredentials, saveCredentials, secureStorageAvailable,
} from './credentials.js';

// The recipe library plated currently works on: the local folder (the default) or a folder on a
// Nextcloud or WebDAV server. The network backend works on a local cache folder that a
// SyncEngine keeps in step with the server, so the app stays usable offline.

let active = null; // { account, library, engine }
let login = null; // AbortController of a running Nextcloud login
let hooks = {
  onLibrary() {}, // recipes changed outside the window
  onConfig() {}, // plated-library.json changed outside the window
  onStatus() {}, // storageStatus() changed
  seedConfig: () => null, // library settings for a library that has none yet
  copyTitle: (title) => title,
  saveAccount: async () => {}, // stores settings.storage
};

export function initStorage(h) {
  hooks = { ...hooks, ...h };
}

// Requests to the server go through Chromium's network stack (system proxy and certificates)
// in a separate in-memory session without cookies or cache.
const netFetch = (url, options) => session.fromPartition('plated-remote', { cache: false }).fetch(url, options);
const platformName = () => ({ darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[process.platform] || process.platform);
const userAgent = () => `plated/${app.getVersion()} (${platformName()})`;
const cacheRoot = () => path.join(app.getPath('userData'), 'remote');
const cacheDir = (account) => path.join(cacheRoot(), accountKey(account).slice(0, 24));

function makeDav(account, creds) {
  return createDavClient({ url: collectionUrl(account), user: creds.user, password: creds.password, fetch: netFetch });
}

const notify = () => hooks.onStatus(storageStatus());

async function openLocal(dir) {
  const library = await new FolderLibrary(dir, { trash: (file) => shell.trashItem(file) }).open();
  if (!library.readConfig()) {
    const seed = hooks.seedConfig();
    if (seed) library.writeConfig(seed);
  }
  library.watch(() => hooks.onLibrary(), () => hooks.onConfig());
  return { account: { type: 'local' }, library, engine: null };
}

async function openRemote(account) {
  fs.mkdirSync(cacheRoot(), { recursive: true, mode: 0o700 });
  fs.chmodSync(cacheRoot(), 0o700);
  const root = cacheDir(account);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let engine = null;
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
      hooks.onConfig();
    },
  });
  return { account, library, engine };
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
  const account = normalizeStorage(storage);
  active = isRemote(account) ? await openRemote(account) : await openLocal(libraryPath);
  active.engine?.start();
  notify();
  return active;
}

export function library() {
  if (!active) throw new Error('No recipe library is open');
  return active.library;
}

export function libraryDir() {
  return active && !active.engine ? active.library.dir : null;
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

export function storageStatus() {
  const account = active?.account || { type: 'local' };
  const out = {
    type: account.type,
    label: libraryLabel(),
    secureStorage: secureStorageAvailable(),
    login: login ? 'pending' : 'idle',
    reveal: account.type === 'webdav' ? null : account.type === 'nextcloud' ? 'web' : 'folder',
    sync: active?.engine ? active.engine.getStatus() : null,
  };
  if (account.type === 'nextcloud') Object.assign(out, { server: account.server, user: account.loginName, folder: account.folder });
  if (account.type === 'webdav') Object.assign(out, { url: account.url, user: account.user });
  return out;
}

// The local folder changed in the settings.
export async function openLocalFolder(dir) {
  if (active?.engine) throw new Error('Disconnect from the server first');
  close();
  active = await openLocal(dir);
  notify();
  return active.library.dir;
}

// Called after a successful login. The same account again (a new login after the password was
// revoked or not stored) keeps its cache with all changes not sent yet.
async function activate(account, creds, dav) {
  const key = accountKey(account);
  if (active?.engine && accountKey(active.account) === key) {
    await saveCredentials(key, creds);
    active.engine.setDav(dav);
    notify();
    return storageStatus();
  }
  if (active?.engine) throw new Error('Disconnect from the current server first');
  await saveCredentials(key, creds);
  await hooks.saveAccount(account);
  close();
  active = await openRemote(account);
  await active.engine.sync();
  active.engine.start();
  notify();
  return storageStatus();
}

// Nextcloud Login Flow v2: the login page opens in the browser, plated waits for the result.
export async function connectNextcloud({ server, folder }) {
  if (login) throw new DavError('A login is already waiting in the browser', { code: 'EBUSY' });
  const folderName = nextcloud.normalizeFolder(folder);
  login = new AbortController();
  const { signal } = login;
  notify();
  try {
    const options = { fetch: netFetch, userAgent: userAgent(), signal };
    const flow = await nextcloud.startLogin(server, options);
    // startLogin only accepts a login page on the server that was entered.
    await shell.openExternal(flow.login);
    const result = await nextcloud.pollLogin(flow, options);
    const userId = await nextcloud.fetchUserId(result, options);
    const account = normalizeStorage({ type: 'nextcloud', server: result.server, user: userId, loginName: result.loginName, folder: folderName });
    if (account.type !== 'nextcloud') throw new DavError('Nextcloud sent an invalid login', { code: 'EPROTOCOL' });
    const creds = { user: result.loginName, password: result.appPassword };
    const dav = makeDav(account, creds);
    try {
      await dav.ensure(nextcloud.filesRoot(account.server, userId));
      return await activate(account, creds, dav);
    } catch (err) {
      await nextcloud.revokeAppPassword(result, options).catch(() => {});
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
  const account = normalizeStorage({ type: 'webdav', url: parseServerUrl(url).href, user: user.trim() });
  if (account.type !== 'webdav') throw new DavError('Not a valid address', { code: 'EURL' });
  const creds = { user: account.user, password };
  const dav = makeDav(account, creds);
  try {
    await dav.list();
  } catch (err) {
    if (err.code === 'ENOTFOUND') throw new DavError('This folder does not exist on the server', { code: 'ENOTFOUND' });
    throw err;
  }
  return activate(account, creds, dav);
}

// Back to the local folder. The app password is revoked on the server, the stored password and
// the cache are removed.
export async function disconnect({ libraryPath }) {
  if (!active?.engine) return storageStatus();
  const { account } = active;
  const creds = await loadCredentials(accountKey(account));
  close();
  if (account.type === 'nextcloud' && creds) {
    await nextcloud.revokeAppPassword({ server: account.server, loginName: creds.user, appPassword: creds.password }, { fetch: netFetch, userAgent: userAgent() })
      .catch((err) => console.warn('Could not revoke the app password:', err.message));
  }
  deleteCredentials();
  fs.rmSync(cacheDir(account), { recursive: true, force: true });
  await hooks.saveAccount({ type: 'local' });
  active = await openLocal(libraryPath);
  notify();
  return storageStatus();
}

export async function syncNow() {
  if (!active?.engine) return storageStatus();
  await active.engine.sync();
  return storageStatus();
}

export async function resolveConflict(id, action) {
  if (!active?.engine) throw new Error('No server is connected');
  await active.engine.resolve(id, action);
  return storageStatus();
}

export function setFocused(focused) {
  active?.engine?.setFocused(focused);
}

// "Show in file manager": the local folder, or the folder in the Nextcloud web interface.
export async function reveal(name) {
  if (!active) throw new Error('No recipe library is open');
  const { account } = active;
  if (account.type === 'local') {
    if (name) {
      shell.showItemInFolder(active.library.resolve(name));
      return true;
    }
    const error = await shell.openPath(active.library.dir);
    if (error) throw new Error(error);
    return true;
  }
  if (account.type === 'nextcloud') {
    await shell.openExternal(nextcloud.webUrl(account.server, account.folder));
    return true;
  }
  throw new Error('This server has no web interface to open');
}

// Before quitting: send what is not on the server yet. Without a keyring the app password
// would be lost anyway, so it is revoked rather than left behind on the server.
export async function shutdown() {
  if (!active?.engine) {
    close();
    return;
  }
  const { account, engine } = active;
  await engine.flush(3000).catch(() => {});
  const creds = await loadCredentials(accountKey(account));
  if (account.type === 'nextcloud' && creds && !secureStorageAvailable()) {
    await nextcloud.revokeAppPassword({ server: account.server, loginName: creds.user, appPassword: creds.password }, { fetch: netFetch, userAgent: userAgent() })
      .catch(() => {});
  }
  close();
}
