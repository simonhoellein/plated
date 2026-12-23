// Releases on GitHub and how each kind of installation gets the next one.

export const REPO_URL = 'https://github.com/simonhoellein/plated';
export const RELEASES_URL = `${REPO_URL}/releases`;
export const LATEST_RELEASE_API = 'https://api.github.com/repos/simonhoellein/plated/releases/latest';

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

// '1.2.3', 'v1.2.3-beta.1' → { core: [1, 2, 3], pre: ['beta', 1] }, anything else → null.
export function parseVersion(value) {
  const m = VERSION.exec(String(value ?? '').trim());
  if (!m) return null;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [],
  };
}

// Semantic versioning order: negative when a < b, 0 when equal, positive when a > b.
// A pre-release comes before its release (1.0.0-beta < 1.0.0).
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`Not a version: ${x ? b : a}`);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p - q;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export function isNewer(latest, current) {
  try {
    return compareVersions(latest, current) > 0;
  } catch {
    return false;
  }
}

// The file names of a release, as written by electron-builder (artifactName in package.json).
export function releaseFile(kind, version) {
  const v = version || '<version>';
  return {
    pacman: `plated-${v}-x64.pacman`,
    deb: `plated-${v}-amd64.deb`,
    rpm: `plated-${v}-x86_64.rpm`,
    suse: `plated-${v}-x86_64.rpm`,
    appimage: `plated-${v}-x86_64.AppImage`,
  }[kind] || null;
}

export function downloadUrl(kind, version) {
  const file = releaseFile(kind, version);
  return file && parseVersion(version) ? `${RELEASES_URL}/download/v${version.replace(/^v/, '')}/${file}` : null;
}

export function checksumsUrl(version) {
  return parseVersion(version) ? `${RELEASES_URL}/download/v${version.replace(/^v/, '')}/SHA256SUMS.txt` : null;
}

// SHA256SUMS.txt as written by sha256sum: '<64 hex>  <file>' per line ('*' marks binary mode).
export function parseChecksums(text) {
  const sums = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}

// The kinds plated can update by itself. The rest gets the manual steps.
export const SELF_UPDATE_KINDS = ['pacman', 'deb', 'rpm', 'suse', 'appimage', 'mac', 'source'];

// The package manager call pkexec runs for an installed package: the first program of
// `programs` that exists, with `args`. file is the absolute path of the downloaded package.
export function packageInstall(kind, file) {
  switch (kind) {
    case 'pacman': return { programs: ['/usr/bin/pacman'], args: ['-U', '--noconfirm', file] };
    case 'deb': return { programs: ['/usr/bin/apt-get'], args: ['install', '-y', file] };
    case 'rpm': return { programs: ['/usr/bin/dnf', '/usr/bin/dnf5', '/usr/bin/yum'], args: ['install', '-y', file] };
    case 'suse': return { programs: ['/usr/bin/zypper'], args: ['--non-interactive', 'install', '--allow-unsigned-rpm', file] };
    default: return null;
  }
}

// After an AppImage update, the new AppImage deletes the old one. Only a plated AppImage
// that is not the running file qualifies, so a bad PLATED_REPLACES cannot remove anything else.
export function isReplacedAppImage(oldPath, running) {
  if (typeof oldPath !== 'string' || !oldPath.startsWith('/') || oldPath === running) return false;
  if (oldPath.split('/').includes('..')) return false;
  return /^plated-[^/]*\.AppImage$/i.test(oldPath.slice(oldPath.lastIndexOf('/') + 1));
}

// Where electron-builder --mac --dir puts the app for the Mac's architecture.
export function macBuildDir(arch) {
  return arch === 'arm64' ? 'dist/mac-arm64' : 'dist/mac';
}

export function releaseTag(version) {
  return parseVersion(version) ? `v${version.replace(/^v/, '')}` : null;
}

// The source checkout of the release: its tag, then exactly the dependencies in package-lock.json.
// npm ci never rewrites the lock file, so the next checkout is not blocked by local changes.
function checkout(version) {
  const tag = parseVersion(version) ? `v${version.replace(/^v/, '')}` : 'v<version>';
  return `git fetch --tags && git checkout ${tag} && npm ci`;
}

// The shell command that installs the update. For packages it runs in the folder the file was
// downloaded to, for mac and source in the plated source folder. kind is how plated was
// installed: pacman, deb, rpm, suse (rpm on openSUSE), appimage, mac or source ('linux' is a
// package whose format could not be found out).
export function updateCommand(kind, version) {
  const file = releaseFile(kind, version);
  switch (kind) {
    case 'pacman': return `sudo pacman -U ${file}`;
    case 'deb': return `sudo apt install ./${file}`;
    case 'rpm': return `sudo dnf install ./${file}`;
    // The release packages are not signed with a key zypper knows.
    case 'suse': return `sudo zypper install --allow-unsigned-rpm ./${file}`;
    case 'appimage': return `chmod +x ${file}`;
    case 'mac': return `${checkout(version)} && npm run dist:mac:app`;
    case 'source': return checkout(version);
    default: return null;
  }
}
