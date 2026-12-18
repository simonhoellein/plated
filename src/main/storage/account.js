// The `storage` entry in settings.json: which library plated works on. Only the address and
// user name are stored there; the password lives in the system keyring (credentials.js).
//   { type: 'local' }                                         the folder in libraryPath
//   { type: 'nextcloud', server, user, loginName, folder }    user is the Nextcloud user id
//   { type: 'webdav', url, user }                             url is the WebDAV folder

import crypto from 'node:crypto';

import { parseServerUrl } from './webdav.js';
import { davUrl, normalizeFolder } from './nextcloud.js';

const LOCAL = Object.freeze({ type: 'local' });
const plain = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\0-\x1f\x7f]/.test(v);

export function normalizeStorage(raw) {
  try {
    if (raw?.type === 'nextcloud' && plain(raw.user, 256) && plain(raw.loginName, 256)) {
      return {
        type: 'nextcloud',
        server: parseServerUrl(raw.server).href,
        user: raw.user,
        loginName: raw.loginName,
        folder: normalizeFolder(raw.folder),
      };
    }
    if (raw?.type === 'webdav' && plain(raw.user, 256)) {
      return { type: 'webdav', url: parseServerUrl(raw.url).href, user: raw.user };
    }
  } catch {
    // An address that is no longer accepted (for example plain http) falls back to local.
  }
  return { ...LOCAL };
}

export const isRemote = (account) => account?.type === 'nextcloud' || account?.type === 'webdav';

export function collectionUrl(account) {
  return account.type === 'nextcloud' ? davUrl(account.server, account.user, account.folder) : account.url;
}

export function loginUser(account) {
  return account.type === 'nextcloud' ? account.loginName : account.user;
}

// Identifies one library on one server for one user: the name of its cache folder and the
// owner of the stored password.
export function accountKey(account) {
  return crypto.createHash('sha256').update(`${account.type}\n${collectionUrl(account)}\n${loginUser(account)}`).digest('hex');
}

export function accountLabel(account) {
  if (account.type === 'nextcloud') return `${new URL(account.server).host}${new URL(account.server).pathname.replace(/\/$/, '')} · /${account.folder}`;
  if (account.type === 'webdav') {
    const url = new URL(account.url);
    return `${url.host}${decodeURIComponent(url.pathname)}`;
  }
  return '';
}
