import { app, net } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';

import {
  LATEST_RELEASE_API, RELEASES_URL, downloadUrl, isNewer, parseVersion,
} from '../shared/release.js';

// Asks GitHub for the latest published release (drafts and pre-releases do not count) and
// finds out how plated was installed, so the window can tell how to update.

const CHECK_TIMEOUT = 15000;
const CHECK_INTERVAL = 24 * 60 * 60 * 1000;

let status = { state: 'idle', current: app.getVersion(), latest: null, newer: false, url: RELEASES_URL, checkedAt: null, error: null };
let running = null;
let timer = null;
let kind = null;

function rpmOwns(file) {
  return new Promise((resolve) => {
    execFile('rpm', ['-qf', '--qf', '%{NAME}', file], { timeout: 5000 }, (err, stdout) => resolve(!err && stdout.trim() === 'plated'));
  });
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function isSuse() {
  try {
    const release = await fs.readFile('/etc/os-release', 'utf8');
    return /^(ID|ID_LIKE)=.*suse/im.test(release);
  } catch {
    return false;
  }
}

async function detectLinuxPackage() {
  try {
    if ((await fs.readdir('/var/lib/pacman/local')).some((d) => /^plated-\d/.test(d))) return 'pacman';
  } catch {
    // No pacman here.
  }
  if (await exists('/var/lib/dpkg/info/plated.list')) return 'deb';
  if (await rpmOwns(process.execPath)) return (await isSuse()) ? 'suse' : 'rpm';
  return 'linux';
}

export async function installKind() {
  if (kind) return kind;
  if (!app.isPackaged) kind = 'source';
  else if (process.platform === 'darwin') kind = 'mac';
  else if (process.env.APPIMAGE) kind = 'appimage';
  else if (process.platform === 'linux') kind = await detectLinuxPackage();
  else kind = 'source';
  return kind;
}

export async function installInfo() {
  const k = await installKind();
  return { kind: k, appImage: k === 'appimage' ? process.env.APPIMAGE : null };
}

export function updateStatus() {
  return status;
}

async function fetchLatest() {
  const res = await net.fetch(LATEST_RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `plated/${app.getVersion()}` },
    signal: AbortSignal.timeout(CHECK_TIMEOUT),
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const body = await res.json();
  const version = String(body?.tag_name || '').replace(/^v/, '');
  if (!parseVersion(version)) throw new Error('The latest release has no version number');
  const url = typeof body.html_url === 'string' && body.html_url.startsWith(`${RELEASES_URL}/`) ? body.html_url : RELEASES_URL;
  return { version, url };
}

// Resolves to the new status; onChange gets it as well. Errors end up in status.error.
export function checkForUpdates(onChange) {
  if (running) return running;
  status = { ...status, state: 'checking', error: null };
  onChange?.(status);
  running = fetchLatest().then((latest) => {
    status = {
      ...status,
      state: 'done',
      latest: latest?.version || null,
      newer: Boolean(latest && isNewer(latest.version, status.current)),
      url: latest?.url || RELEASES_URL,
      checkedAt: new Date().toISOString(),
    };
  }, (err) => {
    status = { ...status, state: 'error', error: err.message || String(err), checkedAt: new Date().toISOString() };
  }).then(() => {
    running = null;
    onChange?.(status);
    return status;
  });
  return running;
}

// A check shortly after the start and then once a day while plated runs.
export function scheduleChecks(enabled, onChange) {
  clearTimeout(timer);
  timer = null;
  if (!enabled) return;
  const next = (delay) => {
    timer = setTimeout(() => {
      checkForUpdates(onChange).finally(() => next(CHECK_INTERVAL));
    }, delay);
    timer.unref?.();
  };
  next(status.checkedAt ? CHECK_INTERVAL : 5000);
}

// Only links built here from the release data are opened, never URLs from the window.
export async function updateLink(target) {
  if (target === 'download') return downloadUrl(await installKind(), status.latest) || status.url;
  if (target === 'release') return status.url;
  return RELEASES_URL;
}
