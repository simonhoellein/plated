import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// The password (for Nextcloud the app password) of the connected server. It is encrypted with
// the system keyring through Electron's safeStorage and never leaves the main process. Where
// there is no keyring (Linux without Secret Service or KWallet), safeStorage would only
// obfuscate it, so it is kept in memory for this session instead and asked for at the next start.

const file = () => path.join(app.getPath('userData'), 'credentials.bin');
const memory = new Map();
let available = false;

// Call once after the app is ready.
export async function initCredentials() {
  try {
    available = await safeStorage.isAsyncEncryptionAvailable();
    if (available && process.platform === 'linux') {
      const backend = safeStorage.getSelectedStorageBackend();
      available = backend !== 'basic_text' && backend !== 'unknown';
    }
  } catch {
    available = false;
  }
  return available;
}

export function secureStorageAvailable() {
  return available;
}

function removeFile() {
  fs.rmSync(file(), { force: true });
}

// Resolves to true when the password is stored for later starts.
export async function saveCredentials(key, { user, password }) {
  memory.clear();
  memory.set(key, { user, password });
  if (!available) {
    removeFile();
    return false;
  }
  const data = await safeStorage.encryptStringAsync(JSON.stringify({ key, user, password }));
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file());
  return true;
}

export async function loadCredentials(key) {
  if (memory.has(key)) return memory.get(key);
  if (!available) return null;
  try {
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(file()));
    const raw = JSON.parse(result);
    if (raw?.key !== key || typeof raw.user !== 'string' || typeof raw.password !== 'string') return null;
    const creds = { user: raw.user, password: raw.password };
    memory.set(key, creds);
    return creds;
  } catch {
    return null;
  }
}

export function deleteCredentials() {
  memory.clear();
  removeFile();
}
