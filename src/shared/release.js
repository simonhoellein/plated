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
