import { app, net } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  checksumsUrl, compareVersions, downloadUrl, isReplacedAppImage, macBuildDir, packageInstall,
  parseChecksums, parseVersion, releaseFile, releaseTag, SELF_UPDATE_KINDS,
} from '../shared/release.js';
import { loadSettings } from './settings.js';

// Installs a release without a terminal. Packages are downloaded, checked against the release's
// SHA256SUMS.txt and installed through pkexec, which asks for the password in a window. An
// AppImage is put next to the old one, and source folders and self-built macOS apps check out the
// release tag and run npm ci (and the macOS build). installUpdate() resolves to the function that
// restarts into the new version.

const MAX_DOWNLOAD = 600 * 1024 * 1024;
const MAX_SUMS = 64 * 1024;
const IDLE_TIMEOUT = 60_000;
const PKEXEC = '/usr/bin/pkexec';
const PACKAGES = ['pacman', 'deb', 'rpm', 'suse'];

const updatesDir = () => path.join(app.getPath('userData'), 'updates');

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function writable(dir) {
  try {
    await fs.access(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Whether plated can update itself here; otherwise the window shows the manual steps.
// The release packages and the AppImage are built for x64 only.
export async function canSelfUpdate(kind) {
  if (!SELF_UPDATE_KINDS.includes(kind)) return false;
  if (PACKAGES.includes(kind)) return process.arch === 'x64' && exists(PKEXEC);
  if (kind === 'appimage') return process.arch === 'x64';
  return true;
}

// The environment without what the AppImage runtime and npm set for this process, so the
// programs started from here behave as if started from the desktop. Every path inside the
// AppImage's mount (PATH, LD_LIBRARY_PATH, XDG_DATA_DIRS, GSETTINGS_SCHEMA_DIR, …) goes, because
// the mount disappears when this version quits.
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  const appDir = env.APPDIR;
  for (const key of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'ELECTRON_RUN_AS_NODE', 'PLATED_REPLACES']) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith('npm_')) delete env[key];
  if (appDir) {
    for (const [key, value] of Object.entries(env)) {
      if (!value.includes(appDir)) continue;
      const kept = value.split(':').filter((p) => p && !p.startsWith(appDir)).join(':');
      if (kept) env[key] = kept;
      else delete env[key];
    }
  }
  return { ...env, ...extra };
}

// Apps started from the menu or the Finder get a short PATH, without Homebrew or nvm.
async function toolEnv() {
  const env = cleanEnv();
  const home = os.homedir();
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', path.join(home, '.volta', 'bin')];
  try {
    const nvm = path.join(home, '.nvm', 'versions', 'node');
    const versions = (await fs.readdir(nvm)).filter((v) => parseVersion(v)).sort((a, b) => compareVersions(b, a));
    if (versions.length) extra.unshift(path.join(nvm, versions[0], 'bin'));
  } catch {
    // No nvm.
  }
  env.PATH = [...new Set([...(env.PATH || '').split(':'), ...extra].filter(Boolean))].join(':');
  return env;
}

// Runs a program without a shell and resolves to its output; onOutput gets it as it comes.
function run(program, args, { cwd, env, onOutput } = {}) {
  return new Promise((resolve, reject) => {
    let output = '';
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const take = (data) => {
      const text = data.toString();
      output += text;
      onOutput?.(text);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (err) => reject(err.code === 'ENOENT' ? fail('missingTool', `${program} was not found`) : err));
    child.on('close', (code, signal) => {
      if (code === 0) resolve(output);
      else reject(Object.assign(fail('failed', `${path.basename(program)} ${args[0] || ''} ended with ${code ?? signal}`), { exitCode: code }));
    });
  });
}

async function fetchRelease(url) {
  const controller = new AbortController();
  let idle = setTimeout(() => controller.abort(), IDLE_TIMEOUT);
  const res = await net.fetch(url, {
    headers: { 'User-Agent': `plated/${app.getVersion()}` },
    signal: controller.signal,
    cache: 'no-store',
  }).catch((err) => {
    clearTimeout(idle);
    throw fail('network', err.message || String(err));
  });
  if (!res.ok) {
    clearTimeout(idle);
    throw fail('network', `GitHub answered ${res.status} for ${path.basename(new URL(url).pathname)}`);
  }
  const keepAlive = () => {
    clearTimeout(idle);
    idle = setTimeout(() => controller.abort(), IDLE_TIMEOUT);
  };
  return { res, keepAlive, done: () => clearTimeout(idle) };
}

async function fetchChecksums(version) {
  const { res, done } = await fetchRelease(checksumsUrl(version));
  try {
    const text = await res.text();
    if (text.length > MAX_SUMS) throw fail('checksum', 'SHA256SUMS.txt is too large');
    return parseChecksums(text);
  } finally {
    done();
  }
}

// Streams the file to dest and resolves to its SHA256.
async function download(url, dest, onProgress) {
  const { res, keepAlive, done } = await fetchRelease(url);
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > MAX_DOWNLOAD) throw fail('network', 'The download is too large');
  const hash = crypto.createHash('sha256');
  const file = await fs.open(dest, 'w', 0o644);
  let received = 0;
  try {
    for await (const chunk of res.body) {
      keepAlive();
      received += chunk.length;
      if (received > MAX_DOWNLOAD) throw fail('network', 'The download is too large');
      hash.update(chunk);
      await file.write(chunk);
      onProgress(received, total);
    }
  } catch (err) {
    throw err.code ? err : fail('network', err.message || String(err));
  } finally {
    done();
    await file.close();
  }
  return hash.digest('hex');
}

// Downloads the release file for this installation to dest and checks it against SHA256SUMS.txt.
async function downloadVerified(kind, version, dest, report) {
  const name = releaseFile(kind, version);
  report({ state: 'downloading', received: 0, total: 0 });
  const expected = (await fetchChecksums(version)).get(name);
  if (!expected) throw fail('checksum', `SHA256SUMS.txt does not list ${name}`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    const actual = await download(downloadUrl(kind, version), dest, (received, total) => report({ received, total }));
    report({ state: 'verifying' });
    if (actual !== expected) throw fail('checksum', `${name} does not match SHA256SUMS.txt`);
  } catch (err) {
    await fs.rm(dest, { force: true });
    throw err;
  }
  return expected;
}

function relaunch() {
  app.relaunch();
  app.quit();
}

// Runs script once this process has ended. The shell first closes the files it inherited from
// Electron: an AppImage keeps its mount (and its runtime) alive while any of them is open.
// app.relaunch() is no option there, because its helper runs from that mount and dies with it.
function startAfterExit(script, args, env) {
  // dash, /bin/sh on Debian and Ubuntu, only takes file descriptors 0-9 in a redirection.
  const shell = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  const close = 'for f in /proc/$$/fd/*; do n=${f##*/}; case $n in *[!0-9]*|0|1|2) continue ;; esac; '
    + 'if [ -n "$BASH_VERSION" ] || [ "$n" -lt 10 ]; then eval "exec $n>&-"; fi; done; ';
  const wait = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; shift; ';
  spawn(shell, ['-c', close + wait + script, 'sh', String(process.pid), ...args], { detached: true, stdio: 'ignore', env }).unref();
}

// Runs as root through pkexec. The download sits in a folder the user can write to, so root
// copies it into a folder of its own and checks it again before the package manager reads it.
const ROOT_INSTALL = 'src=$1 sum=$2 name=$3; shift 3; '
  + 'dir=$(mktemp -d) || exit 1; trap \'rm -rf "$dir"\' EXIT; '
  + 'cp -- "$src" "$dir/$name" || exit 1; '
  + 'echo "$sum  $dir/$name" | sha256sum -c --status - || exit 90; '
  + '"$@" "$dir/$name"';
const CHECKSUM_EXIT = 90;

async function installPackage(kind, version, report) {
  const name = releaseFile(kind, version);
  const file = path.join(updatesDir(), name);
  const sum = await downloadVerified(kind, version, file, report);
  const call = packageInstall(kind, file);
  let program = null;
  for (const p of call.programs) {
    if (await exists(p)) {
      program = p;
      break;
    }
  }
  try {
    if (!(await exists(PKEXEC))) throw fail('noPkexec', 'pkexec is not installed');
    if (!program) throw fail('missingTool', `${call.programs[0]} was not found`);
    report({ state: 'installing', output: `$ pkexec ${program} ${call.args.join(' ')}\n` });
    const args = call.args.slice(0, -1);
    await run(PKEXEC, ['/bin/sh', '-c', ROOT_INSTALL, 'sh', file, sum, name, program, ...args], {
      env: cleanEnv(),
      onOutput: (output) => report({ output }),
    }).catch((err) => {
      // pkexec: 126 when the password dialog was dismissed, 127 when nobody could ask for it.
      if (err.exitCode === 126 || err.exitCode === 127) throw fail('auth', 'The installation was not authorised');
      if (err.exitCode === CHECKSUM_EXIT) throw fail('checksum', `${name} changed after the download`);
      throw err;
    });
  } finally {
    await fs.rm(file, { force: true });
  }
  return relaunch;
}

async function installAppImage(version, report) {
  const current = process.env.APPIMAGE;
  const dir = path.dirname(current);
  if (!(await writable(dir))) throw fail('notWritable', `Cannot write to ${dir}`);
  const target = path.join(dir, releaseFile('appimage', version));
  const part = `${target}.part`;
  await downloadVerified('appimage', version, part, report);
  await fs.chmod(part, 0o755);
  await fs.rename(part, target);
  return () => {
    // The new AppImage deletes this one once it runs (cleanupUpdates).
    const env = cleanEnv(target === current ? {} : { PLATED_REPLACES: current });
    startAfterExit('exec "$@"', [target, ...process.argv.slice(1)], env);
    app.quit();
  };
}

async function isSourceDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
    return pkg.name === 'plated' && (await exists(path.join(dir, '.git')));
  } catch {
    return false;
  }
}

// A source run updates its own folder. A self-built macOS app finds its folder in package.json
// (npm run dist:mac:app records it as platedSource) or in the settings.
async function sourceDir(kind) {
  if (kind === 'source') return app.getAppPath();
  const candidates = [];
  try {
    candidates.push(JSON.parse(await fs.readFile(path.join(app.getAppPath(), 'package.json'), 'utf8')).platedSource);
  } catch {
    // No package.json to read.
  }
  candidates.push((await loadSettings()).updateSource);
  for (const dir of candidates) if (await isSourceDir(dir)) return dir;
  throw fail('noSource', 'The plated source folder was not found');
}

export async function checkSourceDir(dir) {
  if (!(await isSourceDir(dir))) throw fail('notSource', `${dir} is not a plated source folder`);
  return dir;
}

// The .app this process runs from: …/plated.app/Contents/MacOS/plated.
function runningBundle() {
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  return bundle.endsWith('.app') ? bundle : null;
}

async function installFromSource(kind, version, report) {
  const dir = await sourceDir(kind);
  const env = await toolEnv();
  const bundle = kind === 'mac' ? runningBundle() : null;
  if (kind === 'mac') {
    if (!bundle) throw fail('failed', 'plated does not run from an app bundle');
    if (!(await writable(path.dirname(bundle)))) throw fail('notWritable', `Cannot write to ${path.dirname(bundle)}`);
  }
  const onOutput = (output) => report({ output });
  const step = (program, args) => {
    report({ output: `$ ${program} ${args.join(' ')}\n` });
    return run(program, args, { cwd: dir, env, onOutput });
  };
  report({ state: 'installing', output: `${dir}\n` });
  const changes = await run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: dir, env });
  if (changes.trim()) throw fail('localChanges', `${dir} has changes that are not committed`);
  await step('git', ['fetch', '--tags']);
  await step('git', ['-c', 'advice.detachedHead=false', 'checkout', releaseTag(version)]);
  await step('npm', ['ci']);
  if (kind !== 'mac') return relaunch;

  await step('npm', ['run', 'dist:mac:app']);
  const built = path.join(dir, macBuildDir(process.arch), 'plated.app');
  if (!(await exists(built))) throw fail('failed', `The build did not create ${built}`);
  if (built === bundle) return relaunch;
  // Swaps the app once plated has quit and opens it; on a failure the old app opens again.
  const swap = 'rm -rf "$2.new" "$2.old"; '
    + 'if /usr/bin/ditto "$1" "$2.new" && mv "$2" "$2.old"; then '
    + 'if mv "$2.new" "$2"; then rm -rf "$2.old"; else mv "$2.old" "$2"; fi; fi; '
    + 'rm -rf "$2.new"; exec /usr/bin/open "$2"';
  return () => {
    startAfterExit(swap, [built, bundle], cleanEnv());
    app.quit();
  };
}

// report(patch) gets { state: 'downloading' | 'verifying' | 'installing' }, the download
// progress { received, total } and command output { output }.
export function installUpdate({ kind, version, report }) {
  if (!releaseTag(version)) return Promise.reject(fail('failed', 'No version to install'));
  if (PACKAGES.includes(kind)) return installPackage(kind, version, report);
  if (kind === 'appimage') return installAppImage(version, report);
  if (kind === 'source' || kind === 'mac') return installFromSource(kind, version, report);
  return Promise.reject(fail('unsupported', 'plated cannot update this installation by itself'));
}

// At the start: what an earlier update left behind, and the AppImage this one replaced.
export async function cleanupUpdates() {
  await fs.rm(updatesDir(), { recursive: true, force: true });
  const current = process.env.APPIMAGE;
  if (!current) return;
  const dir = path.dirname(current);
  try {
    for (const name of await fs.readdir(dir)) {
      if (/^plated-[^/]*\.AppImage\.part$/i.test(name)) await fs.rm(path.join(dir, name), { force: true });
    }
  } catch {
    // The folder cannot be read; nothing to clean.
  }
  const replaced = process.env.PLATED_REPLACES;
  delete process.env.PLATED_REPLACES;
  if (isReplacedAppImage(replaced, current)) await fs.rm(replaced, { force: true });
}
