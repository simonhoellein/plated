// Nextcloud specifics on top of WebDAV: Login Flow v2, the user id and the folder URLs.
//
// Login Flow v2 opens the Nextcloud login page in the system browser. Whatever Nextcloud uses
// to log in (its own form, two-factor, or an OpenID Connect provider such as authentik through
// the user_oidc app) happens there; plated never sees the password. Nextcloud then hands out an
// app password for plated, which shows up under Settings → Security → Devices & sessions.

import { DavError, basicAuth, httpRequest, parseServerUrl } from './webdav.js';
import { ownerName } from '../../shared/model.js';

const LOGIN_TIMEOUT_MS = 20 * 60 * 1000; // Nextcloud keeps a login flow token for 20 minutes.
const POLL_MS = 2000;
const JSON_LIMIT = 64 * 1024;

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new DavError('The server did not answer like Nextcloud', { code: 'EPROTOCOL' });
  }
}

// An address the server sent us must stay on the server the user entered.
function sameServer(value, server) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new DavError('Nextcloud sent an invalid address', { code: 'EPROTOCOL' });
  }
  if (url.origin !== server.origin || url.username || url.password) {
    throw new DavError(`Nextcloud sent an address on another server (${url.origin}). Check the server address and its overwrite settings.`, { code: 'EORIGIN' });
  }
  return url;
}

// "plated", "/Shared/Rezepte/" → "Shared/Rezepte". Empty means the default "plated".
export function normalizeFolder(input) {
  const text = String(input ?? '').trim();
  if (text.length > 200) throw new DavError('The folder name is too long', { code: 'EURL' });
  const parts = text.split('/').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part === '.' || part === '..' || /[\\\0-\x1f\x7f]/.test(part)) throw new DavError(`Not a valid folder name: ${part}`, { code: 'EURL' });
  }
  return parts.length ? parts.join('/') : 'plated';
}

const encodePath = (folder) => folder.split('/').map(encodeURIComponent).join('/');

export function filesRoot(server, userId) {
  return new URL(`remote.php/dav/files/${encodeURIComponent(userId)}/`, parseServerUrl(server)).href;
}

export function davUrl(server, userId, folder) {
  return new URL(`${encodePath(normalizeFolder(folder))}/`, filesRoot(server, userId)).href;
}

export function webUrl(server, folder) {
  const url = new URL('index.php/apps/files/', parseServerUrl(server));
  url.searchParams.set('dir', `/${normalizeFolder(folder)}`);
  return url.href;
}

// Step 1: { server, login, poll: { endpoint, token } }. `login` is the page to open in the browser.
export async function startLogin(serverInput, { fetch: fetchImpl, userAgent, signal }) {
  const server = parseServerUrl(serverInput);
  const res = await httpRequest(fetchImpl, 'POST', new URL('index.php/login/v2', server).href, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    maxBytes: JSON_LIMIT,
    signal,
  }).catch((err) => {
    if (err.code === 'ENOTFOUND') throw new DavError('No Nextcloud found at this address', { code: 'ENOTNEXTCLOUD' });
    throw err;
  });
  const data = json(res.text);
  const login = sameServer(data?.login, server);
  const endpoint = sameServer(data?.poll?.endpoint, server);
  const token = String(data?.poll?.token ?? '');
  if (!/^[A-Za-z0-9]{16,512}$/.test(token)) throw new DavError('Nextcloud sent an invalid login token', { code: 'EPROTOCOL' });
  return { server: server.href, login: login.href, poll: { endpoint: endpoint.href, token } };
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    reject(new DavError('Cancelled', { code: 'EABORT' }));
  }, { once: true });
});

// Step 2: waits until the user has logged in in the browser. { server, loginName, appPassword }.
export async function pollLogin(flow, { fetch: fetchImpl, userAgent, signal, intervalMs = POLL_MS, timeoutMs = LOGIN_TIMEOUT_MS }) {
  const server = parseServerUrl(flow.server);
  const endpoint = sameServer(flow.poll.endpoint, server);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DavError('Cancelled', { code: 'EABORT' });
    let res = null;
    try {
      res = await httpRequest(fetchImpl, 'POST', endpoint.href, {
        headers: { 'User-Agent': userAgent, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: `token=${encodeURIComponent(flow.poll.token)}`,
        maxBytes: JSON_LIMIT,
        signal,
      });
    } catch (err) {
      if (err.code !== 'ENOTFOUND' && err.code !== 'EOFFLINE' && err.code !== 'ETIMEOUT') throw err;
    }
    if (res) {
      const data = json(res.text);
      sameServer(data?.server, server);
      const loginName = String(data?.loginName ?? '');
      const appPassword = String(data?.appPassword ?? '');
      if (!loginName || loginName.length > 256 || !appPassword || appPassword.length > 512) {
        throw new DavError('Nextcloud sent an invalid login', { code: 'EPROTOCOL' });
      }
      return { server: server.href, loginName, appPassword };
    }
    await wait(intervalMs, signal);
  }
  throw new DavError('The login was not finished in time', { code: 'ETIMEOUT' });
}

const ocsHeaders = (loginName, appPassword, userAgent) => ({
  Authorization: basicAuth(loginName, appPassword),
  'OCS-APIRequest': 'true',
  Accept: 'application/json',
  'User-Agent': userAgent,
});

// The user id for the WebDAV path and the full name. With OpenID Connect the id often differs
// from the login name, and the full name comes from the provider's name claim.
export async function fetchUser({ server, loginName, appPassword }, { fetch: fetchImpl, userAgent }) {
  const url = new URL('ocs/v2.php/cloud/user?format=json', parseServerUrl(server));
  const res = await httpRequest(fetchImpl, 'GET', url.href, { headers: ocsHeaders(loginName, appPassword, userAgent), maxBytes: JSON_LIMIT });
  const data = json(res.text)?.ocs?.data;
  const id = data?.id;
  if (typeof id !== 'string' || !id || id.length > 256 || /[/\\\0]/.test(id)) {
    throw new DavError('Nextcloud did not tell the user id', { code: 'EPROTOCOL' });
  }
  const name = data.displayname ?? data['display-name'];
  return { id, displayName: ownerName(typeof name === 'string' ? name : '') };
}

// Removes the app password on the server, so the login is gone from Devices & sessions.
export async function revokeAppPassword({ server, loginName, appPassword }, { fetch: fetchImpl, userAgent }) {
  const url = new URL('ocs/v2.php/core/apppassword', parseServerUrl(server));
  await httpRequest(fetchImpl, 'DELETE', url.href, {
    headers: ocsHeaders(loginName, appPassword, userAgent), maxBytes: JSON_LIMIT, timeoutMs: 8000,
  });
}
