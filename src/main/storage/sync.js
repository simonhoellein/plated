// Keeps a local cache folder and a WebDAV collection in step. No Electron imports, so the
// tests can drive it against a fake server.
//
// It compares three states per file: the index (what both sides had after the last sync),
// the cache folder and the server listing. Local edits made offline, after a crash or while
// the window closed are therefore simply differences to the index; there is no queue to replay.
// Writes to the server are conditional (If-Match / If-None-Match), so a change somebody else
// made in between is never overwritten silently: it becomes a conflict the user resolves.

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';

import { FolderLibrary, MAX_RECIPE_BYTES, isLibraryFile } from './folder.js';
import { LIBRARY_CONFIG_FILE, libraryConfigJson, mergeLibraryConfig } from '../../shared/libraryConfig.js';
import { RECIPE_EXT, normalizeRecipe, recipeTitle, uid } from '../../shared/model.js';

const POLL_FOCUSED_MS = 30000;
const POLL_BACKGROUND_MS = 120000;
const PUSH_DELAY_MS = 1500;
const BACKOFF_MS = [5000, 15000, 30000, 60000, 120000];
const OFFLINE_CODES = new Set(['EOFFLINE', 'ETIMEOUT', 'ESERVER']);
const MAX_ROUNDS = 3;

// Which resolutions make sense for which conflict.
//   edit:           both sides changed the recipe
//   deleted-remote: I changed it, somebody deleted it on the server
//   deleted-local:  I deleted it, somebody changed it on the server
//   forbidden:      the server refused my change (read-only share)
export const CONFLICT_ACTIONS = {
  edit: ['theirs', 'mine', 'copy'],
  'deleted-remote': ['theirs', 'mine'],
  'deleted-local': ['theirs', 'mine'],
  forbidden: ['theirs', 'copy'],
};

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

function idOf(text) {
  try {
    const id = JSON.parse(text)?.id;
    return typeof id === 'string' && id.length <= 100 ? id : null;
  } catch {
    return null;
  }
}

function titleOf(text) {
  try {
    return recipeTitle(normalizeRecipe(JSON.parse(text))).slice(0, 200);
  } catch {
    return '';
  }
}

export class SyncEngine {
  constructor({
    library, stateDir, dav = null, fastPath = false, fileMode = 0o600,
    copyTitle = (title) => `${title} (2)`,
    onChange = () => {}, onConfig = () => {}, onStatus = () => {}, onSynced = () => {},
  }) {
    if (!(library instanceof FolderLibrary)) throw new Error('SyncEngine needs a FolderLibrary');
    this.library = library;
    this.dir = library.dir;
    this.stateDir = stateDir;
    this.stateFile = path.join(stateDir, 'state.json');
    this.baseFile = path.join(stateDir, 'base-library.json');
    this.dav = dav;
    this.fastPath = fastPath;
    this.fileMode = fileMode;
    this.copyTitle = copyTitle;
    this.onChange = onChange;
    this.onConfig = onConfig;
    this.onStatus = onStatus;
    this.onSynced = onSynced;
    this.state = { index: {}, conflicts: [], folderEtag: null, lastSync: null };
    this.status = { state: dav ? 'idle' : 'auth', error: '', code: '' };
    this.lock = Promise.resolve();
    this.queued = null;
    this.timer = null;
    this.stopped = true;
    this.focused = true;
    this.failures = 0;
    this.retries = 0;
    fsSync.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    this.load();
  }

  // ---- Persistence ----

  load() {
    try {
      const raw = JSON.parse(fsSync.readFileSync(this.stateFile, 'utf8'));
      const index = raw?.index && typeof raw.index === 'object' ? raw.index : {};
      this.state = {
        index: Object.fromEntries(Object.entries(index).filter(([name, v]) => isLibraryFile(name) && v && typeof v.hash === 'string')),
        conflicts: Array.isArray(raw?.conflicts) ? raw.conflicts.filter((c) => c && CONFLICT_ACTIONS[c.kind]) : [],
        folderEtag: null,
        lastSync: typeof raw?.lastSync === 'string' ? raw.lastSync : null,
      };
    } catch {
      // First start of this account.
    }
  }

  persist() {
    const tmp = `${this.stateFile}.${process.pid}.tmp`;
    fsSync.writeFileSync(tmp, JSON.stringify(this.state), { mode: this.fileMode });
    fsSync.renameSync(tmp, this.stateFile);
  }

  readBase() {
    try {
      return JSON.parse(fsSync.readFileSync(this.baseFile, 'utf8'));
    } catch {
      return null;
    }
  }

  writeBase(text) {
    const tmp = `${this.baseFile}.${process.pid}.tmp`;
    fsSync.writeFileSync(tmp, text, { mode: this.fileMode });
    fsSync.renameSync(tmp, this.baseFile);
  }

  // ---- The cache folder ----

  readLocal(name) {
    try {
      const file = path.join(this.dir, name);
      const stat = fsSync.statSync(file);
      if (!stat.isFile() || stat.size > MAX_RECIPE_BYTES) return null;
      return fsSync.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  }

  localHash(name) {
    const text = this.readLocal(name);
    return text === null ? null : sha(text);
  }

  scanLocal() {
    const out = new Map();
    let names = [];
    try {
      names = fsSync.readdirSync(this.dir);
    } catch {
      return out;
    }
    for (const name of names) {
      if (!isLibraryFile(name)) continue;
      const text = this.readLocal(name);
      if (text !== null) out.set(name, { hash: sha(text) });
    }
    return out;
  }

  writeLocal(name, text) {
    if (!isLibraryFile(name)) throw new Error(`Not a library file: ${name}`);
    this.library.writeAtomic(name, text);
  }

  removeLocalFile(name) {
    if (!isLibraryFile(name)) return;
    this.library.markOwn(name);
    fsSync.rmSync(path.join(this.dir, name), { force: true });
  }

  blockedNames() {
    return new Set(this.state.conflicts.flatMap((c) => [c.name, c.remoteName]).filter(Boolean));
  }

  // Names of local changes the server does not have yet.
  pendingNames(local = this.scanLocal()) {
    const blocked = this.blockedNames();
    const names = new Set([...Object.keys(this.state.index), ...local.keys()]);
    return [...names].filter((name) => !blocked.has(name) && local.get(name)?.hash !== this.state.index[name]?.hash);
  }

  pending(local) {
    return this.pendingNames(local).length;
  }

  // ---- Status and scheduling ----

  getStatus() {
    const names = this.pendingNames();
    const status = {
      state: this.status.state,
      error: this.status.error,
      code: this.status.code,
      pending: 0,
      pendingFiles: [],
      lastSync: this.state.lastSync,
      conflicts: this.state.conflicts.map((c) => ({
        id: c.id, kind: c.kind, name: c.name, remoteName: c.remoteName, recipeId: c.recipeId, title: c.title, actions: CONFLICT_ACTIONS[c.kind],
      })),
    };
    status.pending = names.length;
    status.pendingFiles = names.slice(0, 1000);
    return status;
  }

  setStatus(state, err = null) {
    this.status = { state, error: err ? err.message : '', code: err?.code || '' };
    this.onStatus(this.getStatus());
  }

  start() {
    this.stopped = false;
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  schedule(ms) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.sync().catch(() => {});
    }, ms);
  }

  setFocused(focused) {
    this.focused = focused;
    const recent = Date.now() - (Date.parse(this.state.lastSync) || 0) < 10000;
    if (focused && this.status.state !== 'auth' && !recent) this.schedule(0);
  }

  // New credentials, after a login or when they were missing at start.
  setDav(dav) {
    this.dav = dav;
    this.failures = 0;
    this.setStatus(dav ? 'idle' : 'auth');
    if (dav) this.schedule(0);
  }

  // Called by the cache library after every own save or delete.
  noteLocalChange() {
    this.onStatus(this.getStatus());
    if (this.status.state === 'idle' || this.status.state === 'syncing') this.schedule(PUSH_DELAY_MS);
  }

  exclusive(fn) {
    const run = this.lock.then(fn);
    this.lock = run.catch(() => {});
    return run;
  }

  // Runs a sync now, or joins the one already waiting.
  sync() {
    if (!this.dav) {
      this.setStatus('auth');
      return Promise.resolve(this.getStatus());
    }
    if (this.queued) return this.queued;
    this.queued = this.exclusive(async () => {
      this.queued = null;
      clearTimeout(this.timer);
      this.setStatus('syncing');
      try {
        let rounds = 0;
        do {
          this.retry = false;
          await this.cycle();
          rounds += 1;
        } while (this.retry && rounds < MAX_ROUNDS);
        this.failures = 0;
        this.state.lastSync = new Date().toISOString();
        this.persist();
        this.setStatus('idle');
        this.onSynced();
        // Changes that keep failing their precondition are retried soon once, then ever slower.
        if (this.retry) {
          this.schedule(this.retries ? BACKOFF_MS[Math.min(this.retries - 1, BACKOFF_MS.length - 1)] : PUSH_DELAY_MS);
          this.retries += 1;
        } else {
          this.retries = 0;
          this.schedule(this.focused ? POLL_FOCUSED_MS : POLL_BACKGROUND_MS);
        }
      } catch (err) {
        this.persist();
        if (err.code === 'EAUTH') {
          this.setStatus('auth', err);
        } else {
          this.setStatus(OFFLINE_CODES.has(err.code) ? 'offline' : 'error', err);
          this.schedule(BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]);
          this.failures += 1;
        }
      }
      return this.getStatus();
    });
    return this.queued;
  }

  // Tries to send local changes before the app quits.
  async flush(timeoutMs = 3000) {
    if (!this.dav || !this.pending() || this.status.state === 'auth') return;
    let timer;
    await Promise.race([
      this.sync(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
  }

  // ---- One pass ----

  async cycle() {
    const local = this.scanLocal();
    if (this.fastPath && this.state.folderEtag && !this.pending(local)) {
      const { etag } = await this.dav.stat();
      if (etag && etag === this.state.folderEtag) return;
    }
    const listing = await this.dav.list();
    const remote = new Map();
    for (const entry of listing.entries) {
      if (!entry.isDir && isLibraryFile(entry.name)) remote.set(entry.name, entry.etag || '');
    }
    this.changed = false;
    this.configChanged = false;
    const blocked = this.blockedNames();
    const { index } = this.state;

    // A renamed recipe is a deleted old file and a new file with the same recipe id. If somebody
    // changed the old file meanwhile, both sides edited the same recipe.
    const added = [...local.keys()].filter((n) => !index[n] && !blocked.has(n) && n !== LIBRARY_CONFIG_FILE);
    for (const old of Object.keys(index)) {
      if (local.has(old) || blocked.has(old) || !index[old].id) continue;
      const theirs = remote.get(old);
      if (theirs === undefined || theirs === index[old].etag) continue;
      const renamed = added.find((n) => !blocked.has(n) && idOf(this.readLocal(n)) === index[old].id);
      if (!renamed) continue;
      const text = await this.fetch(old);
      if (!text) continue;
      this.addConflict({ kind: 'edit', name: renamed, remoteName: old, theirs: text.text });
      blocked.add(old);
      blocked.add(renamed);
    }

    const names = [...new Set([...Object.keys(index), ...local.keys(), ...remote.keys()])]
      .filter((n) => !blocked.has(n))
      .sort((a, b) => (a === LIBRARY_CONFIG_FILE ? -1 : b === LIBRARY_CONFIG_FILE ? 1 : a.localeCompare(b)));
    for (const name of names) {
      try {
        await this.reconcile(name, local.get(name), remote.has(name) ? remote.get(name) : undefined, remote);
      } catch (err) {
        if (err.code === 'EPRECONDITION') this.retry = true;
        else if (err.code === 'EFORBIDDEN') this.addConflict({ kind: 'forbidden', name: local.has(name) ? name : null, remoteName: remote.has(name) ? name : null });
        else if (err.code === 'ETOOLARGE' || err.code === 'EPROTOCOL' || err.code === 'ELOCKED') console.warn(`Sync skipped ${name}: ${err.message}`);
        else throw err;
      }
    }
    this.state.folderEtag = this.changed || this.retry ? null : listing.etag;
    this.persist();
    if (this.changed) this.onChange();
    if (this.configChanged) this.onConfig();
  }

  async reconcile(name, L, R, remote) {
    const I = this.state.index[name];
    let ls;
    if (!I) ls = L ? 'added' : 'none';
    else if (!L) ls = 'deleted';
    else ls = L.hash === I.hash ? 'clean' : 'modified';
    let rs;
    if (!I) rs = R !== undefined ? 'added' : 'none';
    else if (R === undefined) rs = 'deleted';
    else rs = R === I.etag ? 'clean' : 'modified';
    const config = name === LIBRARY_CONFIG_FILE;

    if ((ls === 'clean' && rs === 'clean') || (ls === 'none' && rs === 'none')) return;
    // plated never deletes the library settings; a missing local copy is fetched again.
    if (config && ls === 'deleted' && R !== undefined) return this.pull(name, null, R);
    if (ls === 'clean' && rs === 'modified') return this.pull(name, I.hash, R);
    if (ls === 'none' && rs === 'added') return this.pull(name, null, R);
    if (ls === 'clean' && rs === 'deleted') return this.removeLocal(name, I.hash);
    if (ls === 'deleted' && rs === 'deleted') {
      delete this.state.index[name];
      return;
    }
    if (ls === 'modified' && rs === 'clean') return this.push(name, { ifMatch: I.etag || undefined });
    if (ls === 'added' && rs === 'none') return this.push(name, { ifNoneMatch: true });
    if (ls === 'deleted' && rs === 'clean') return this.pushDelete(name, I.etag);
    if (config) return this.mergeConfig(L, R);

    if ((ls === 'modified' && rs === 'modified') || (ls === 'added' && rs === 'added')) {
      const theirs = await this.fetch(name);
      if (!theirs) return;
      if (sha(theirs.text) === L.hash) {
        this.state.index[name] = { etag: theirs.etag || R, hash: L.hash, id: idOf(theirs.text) };
        return;
      }
      // Two different recipes that happen to get the same file name: mine moves aside.
      if (ls === 'added' && idOf(this.readLocal(name)) !== idOf(theirs.text)) {
        const moved = this.moveAside(name, remote);
        if (!moved) return;
        await this.push(moved, { ifNoneMatch: true });
        await this.pull(name, null, R);
        return;
      }
      this.addConflict({ kind: 'edit', name, remoteName: name, theirs: theirs.text });
      return;
    }
    if (ls === 'modified' && rs === 'deleted') {
      this.addConflict({ kind: 'deleted-remote', name, remoteName: name });
      return;
    }
    if (ls === 'deleted' && rs === 'modified') {
      const theirs = await this.fetch(name);
      if (theirs) this.addConflict({ kind: 'deleted-local', name: null, remoteName: name, theirs: theirs.text });
    }
  }

  async fetch(name) {
    try {
      return await this.dav.get(name);
    } catch (err) {
      if (err.code === 'ENOTFOUND') {
        this.retry = true;
        return null;
      }
      throw err;
    }
  }

  // Writes the server copy into the cache, unless the local file changed since the scan
  // (then the next round sees both changes). No await between the check and the write, so
  // no save from the window can slip in.
  async pull(name, expectedHash, listedEtag) {
    const theirs = await this.fetch(name);
    if (!theirs) return;
    if (this.localHash(name) !== expectedHash) {
      this.retry = true;
      return;
    }
    this.writeLocal(name, theirs.text);
    this.state.index[name] = { etag: theirs.etag || listedEtag, hash: sha(theirs.text), id: idOf(theirs.text) };
    this.changed = true;
    if (name === LIBRARY_CONFIG_FILE) {
      this.writeBase(theirs.text);
      this.configChanged = true;
    }
  }

  removeLocal(name, expectedHash) {
    if (this.localHash(name) !== expectedHash) {
      this.retry = true;
      return;
    }
    this.removeLocalFile(name);
    delete this.state.index[name];
    this.changed = true;
    if (name === LIBRARY_CONFIG_FILE) this.configChanged = true;
  }

  async push(name, conditions) {
    const text = this.readLocal(name);
    if (text === null) return;
    const { etag } = await this.dav.put(name, text, conditions);
    this.state.index[name] = { etag, hash: sha(text), id: idOf(text) };
    if (name === LIBRARY_CONFIG_FILE) this.writeBase(text);
  }

  async pushDelete(name, etag) {
    await this.dav.remove(name, { ifMatch: etag || undefined });
    delete this.state.index[name];
  }

  // plated-library.json never becomes a conflict: both versions are merged.
  async mergeConfig(L, R) {
    const name = LIBRARY_CONFIG_FILE;
    const theirs = R !== undefined ? await this.fetch(name) : null;
    if (R !== undefined && !theirs) return;
    const mineText = L ? this.readLocal(name) : null;
    const parse = (text) => {
      try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    };
    // An unreadable copy on either side counts as missing, never as "all defaults".
    const mine = mineText === null ? null : parse(mineText);
    const other = theirs ? parse(theirs.text) : null;
    let merged;
    if (mine && other) merged = mergeLibraryConfig(this.readBase(), mine, other);
    else merged = mine || other;
    if (!merged) return;
    const text = libraryConfigJson(merged);
    if (this.localHash(name) !== (L?.hash ?? null)) {
      this.retry = true;
      return;
    }
    if (mineText !== text) {
      this.writeLocal(name, text);
      this.changed = true;
      this.configChanged = true;
    }
    let etag = theirs?.etag || R || null;
    if (!theirs || theirs.text !== text) {
      etag = (await this.dav.put(name, text, theirs ? { ifMatch: theirs.etag || R || undefined } : { ifNoneMatch: true })).etag;
    }
    this.state.index[name] = { etag, hash: sha(text), id: null };
    this.writeBase(text);
  }

  // Renames a new local recipe whose file name is taken on the server: "Rezept 2.plated.json".
  moveAside(name, remote) {
    const stem = name.slice(0, -RECIPE_EXT.length).replace(/ \d+$/, '');
    const local = new Set(fsSync.readdirSync(this.dir));
    for (let n = 2; n < 1000; n += 1) {
      const next = `${stem} ${n}${RECIPE_EXT}`;
      if (local.has(next) || remote.has(next) || this.state.index[next]) continue;
      this.library.markOwn(name);
      this.library.markOwn(next);
      fsSync.renameSync(path.join(this.dir, name), path.join(this.dir, next));
      this.changed = true;
      return next;
    }
    return null;
  }

  addConflict({ kind, name, remoteName, theirs = null }) {
    const mine = name ? this.readLocal(name) : null;
    const title = (mine && titleOf(mine)) || (theirs && titleOf(theirs)) || (name || remoteName || '').replace(RECIPE_EXT, '');
    this.state.conflicts.push({
      id: uid(),
      kind,
      name,
      remoteName,
      recipeId: (mine && idOf(mine)) || (theirs && idOf(theirs)) || null,
      title,
      at: new Date().toISOString(),
    });
  }

  // ---- Conflicts ----

  resolve(id, action) {
    return this.exclusive(async () => {
      const c = this.state.conflicts.find((x) => x.id === id);
      if (!c) throw new Error('This conflict is already resolved');
      if (!CONFLICT_ACTIONS[c.kind].includes(action)) throw new Error(`Cannot resolve this conflict with "${action}"`);
      if (!this.dav) throw Object.assign(new Error('Log in to the server first'), { code: 'EAUTH' });
      const { index } = this.state;

      // Everything that needs the network for reading comes first, so a failure leaves the
      // cache as it was.
      const theirs = c.remoteName && action !== 'mine' ? await this.getOrNull(c.remoteName) : null;

      if (action === 'mine') {
        if (c.name) {
          const text = this.readLocal(c.name);
          if (text === null) throw new Error('The local copy is gone');
          let target = c.name;
          if (c.name !== c.remoteName) {
            try {
              index[target] = { etag: (await this.dav.put(target, text, { ifNoneMatch: true })).etag, hash: sha(text), id: idOf(text) };
            } catch (err) {
              if (err.code !== 'EPRECONDITION') throw err;
              const listing = await this.dav.list();
              target = this.moveAside(c.name, new Map(listing.entries.map((e) => [e.name, e.etag])));
              if (!target) throw err;
              index[target] = { etag: (await this.dav.put(target, text, { ifNoneMatch: true })).etag, hash: sha(text), id: idOf(text) };
            }
          } else {
            index[target] = { etag: (await this.dav.put(target, text)).etag, hash: sha(text), id: idOf(text) };
          }
        }
        if (c.remoteName && c.remoteName !== c.name) {
          await this.dav.remove(c.remoteName);
          delete index[c.remoteName];
        }
      } else {
        if (action === 'copy' && c.name) {
          const text = this.readLocal(c.name);
          if (text !== null) {
            const recipe = normalizeRecipe(JSON.parse(text));
            recipe.id = uid();
            recipe.title = this.copyTitle(recipeTitle(recipe));
            this.removeLocalFile(c.name);
            this.library.saveSync({ recipe, file: null });
          }
        } else if (c.name && c.name !== c.remoteName) {
          this.removeLocalFile(c.name);
        }
        if (c.remoteName) {
          if (theirs) {
            this.writeLocal(c.remoteName, theirs.text);
            index[c.remoteName] = { etag: theirs.etag, hash: sha(theirs.text), id: idOf(theirs.text) };
          } else {
            this.removeLocalFile(c.remoteName);
            delete index[c.remoteName];
          }
        }
      }
      this.state.conflicts = this.state.conflicts.filter((x) => x !== c);
      this.state.folderEtag = null;
      this.persist();
      this.onChange();
      this.onStatus(this.getStatus());
      this.schedule(0);
      return true;
    });
  }

  async getOrNull(name) {
    try {
      return await this.dav.get(name);
    } catch (err) {
      if (err.code === 'ENOTFOUND') return null;
      throw err;
    }
  }
}
