// A small WebDAV client for one collection (folder) on a server. It has no Electron imports:
// main passes Electron's net.fetch, the tests pass Node's fetch.
//
// Everything the server sends is treated as untrusted: responses are size-limited, XML with
// a DOCTYPE or entity declarations is rejected, and file names from the listing must be plain
// names directly inside the collection.

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_LISTING_BYTES = 5 * 1024 * 1024;
export const MAX_ENTRIES = 5000;
const TIMEOUT_MS = 20000;

export class DavError extends Error {
  constructor(message, { status = 0, code = 'EDAV' } = {}) {
    super(message);
    this.name = 'DavError';
    this.status = status;
    this.code = code;
  }
}

const isLoopback = (host) => host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);

// Accepts "cloud.example.com", "https://cloud.example.com/nextcloud" and full WebDAV URLs.
// Only https is allowed, except for the local machine, and the URL may not carry credentials.
export function parseServerUrl(input) {
  let text = String(input ?? '').trim();
  if (!text) throw new DavError('Enter the server address', { code: 'EURL' });
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new DavError(`Not a valid address: ${text}`, { code: 'EURL' });
  }
  if (url.username || url.password) throw new DavError('The address must not contain a user name or password', { code: 'EURL' });
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new DavError('The server must use https', { code: 'EINSECURE' });
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new DavError(`Unsupported address: ${url.protocol}`, { code: 'EURL' });
  url.hash = '';
  url.search = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

export function basicAuth(user, password) {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

const where = (target) => {
  const url = new URL(target);
  return `${url.origin}${url.pathname}`;
};

async function readLimited(res, max) {
  const length = Number(res.headers.get('content-length'));
  if (Number.isFinite(length) && length > max) {
    await res.body?.cancel().catch(() => {});
    throw new DavError('The server response is too large', { code: 'ETOOLARGE' });
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new DavError('The server response is too large', { code: 'ETOOLARGE' });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function statusError(status, target) {
  const at = where(target);
  if (status === 401) return new DavError('The server did not accept the login', { status, code: 'EAUTH' });
  if (status === 403) return new DavError(`No permission for ${at}`, { status, code: 'EFORBIDDEN' });
  if (status === 404) return new DavError(`Not found: ${at}`, { status, code: 'ENOTFOUND' });
  if (status === 405) return new DavError(`Not allowed: ${at}`, { status, code: 'ENOTALLOWED' });
  if (status === 409) return new DavError(`The folder is missing on the server: ${at}`, { status, code: 'ECONFLICT' });
  if (status === 412) return new DavError(`Changed on the server meanwhile: ${at}`, { status, code: 'EPRECONDITION' });
  if (status === 423) return new DavError(`Locked on the server: ${at}`, { status, code: 'ELOCKED' });
  if (status === 507) return new DavError('The server storage is full', { status, code: 'EQUOTA' });
  if (status >= 500) return new DavError(`Server error ${status}`, { status, code: 'ESERVER' });
  return new DavError(`Unexpected answer ${status} from ${at}`, { status, code: 'EPROTOCOL' });
}

// One HTTP request without cookies, caches or redirects. Credentials are never sent on to
// another address: a redirect is an error that tells the user which address to enter.
export async function httpRequest(fetchImpl, method, target, {
  headers = {}, body, maxBytes = MAX_FILE_BYTES, signal, timeoutMs = TIMEOUT_MS, ok = [200],
} = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res;
  try {
    res = await fetchImpl(target, {
      method,
      headers,
      body,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw new DavError('Cancelled', { code: 'EABORT' });
    if (timeout.aborted || err?.name === 'TimeoutError') throw new DavError(`No answer from ${new URL(target).host}`, { code: 'ETIMEOUT' });
    if (/redirect/i.test(String(err?.message))) throw new DavError(`${where(target)} redirects elsewhere. Enter the final address.`, { code: 'EREDIRECT' });
    throw new DavError(`Cannot reach ${new URL(target).host}`, { code: 'EOFFLINE' });
  }
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    await res.body?.cancel().catch(() => {});
    let hint = '';
    try {
      const next = new URL(res.headers.get('location') || '', target);
      if (next.origin === new URL(target).origin) hint = ` (${next.pathname})`;
    } catch {
      // No usable location.
    }
    throw new DavError(`${where(target)} redirects elsewhere${hint}. Enter the final address.`, { status: res.status, code: 'EREDIRECT' });
  }
  if (!ok.includes(res.status)) {
    await res.body?.cancel().catch(() => {});
    throw statusError(res.status, target);
  }
  const text = method === 'HEAD' ? '' : await readLimited(res, maxBytes);
  return { status: res.status, headers: res.headers, text };
}

// A compressing proxy changes the ETag of what it compressed: Apache's mod_deflate and
// mod_brotli add "-gzip" or "-br", nginx makes it weak. The listing and If-Match use the
// file's own ETag, so a GET answer stored as is would make every later write fail with 412.
export function normalizeEtag(value) {
  if (!value) return null;
  const tag = String(value).trim().replace(/^W\//, '').replace(/-(?:gzip|br|zstd|deflate)("?)$/, '$1');
  return tag || null;
}

// ---- XML ----

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const TOKEN = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;

// Just enough XML for a WebDAV multistatus: elements by local name (namespace prefixes are
// dropped), their text and children. No DTDs, no custom entities.
export function parseXml(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DavError('The server sent XML with a document type', { code: 'EPROTOCOL' });
  const root = { name: '#root', children: [], text: '' };
  const stack = [root];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < xml.length) {
    const start = TOKEN.lastIndex;
    const m = TOKEN.exec(xml);
    if (!m || TOKEN.lastIndex === start) throw new DavError('The server sent malformed XML', { code: 'EPROTOCOL' });
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += decodeEntities(m[6]);
    else if (m[3] !== undefined) {
      if (m[2]) {
        if (stack.length < 2 || top.name !== m[3]) throw new DavError('The server sent malformed XML', { code: 'EPROTOCOL' });
        stack.pop();
      } else {
        const node = { name: m[3], children: [], text: '' };
        top.children.push(node);
        if (!m[5]) stack.push(node);
        if (stack.length > 64) throw new DavError('The server sent malformed XML', { code: 'EPROTOCOL' });
      }
    }
  }
  if (stack.length !== 1) throw new DavError('The server sent malformed XML', { code: 'EPROTOCOL' });
  return root;
}

const child = (node, name) => node?.children.find((c) => c.name === name) || null;
const children = (node, name) => node?.children.filter((c) => c.name === name) || [];

// [{ href, etag, size, isDir }] for the properties the server answered with 200.
export function parseMultistatus(xml) {
  const multistatus = child(parseXml(xml), 'multistatus');
  if (!multistatus) throw new DavError('The server did not answer like a WebDAV server', { code: 'EPROTOCOL' });
  const responses = children(multistatus, 'response');
  if (responses.length > MAX_ENTRIES + 1) throw new DavError('The folder has too many files', { code: 'ETOOLARGE' });
  return responses.map((response) => {
    const out = { href: child(response, 'href')?.text.trim() || '', etag: null, size: null, isDir: false };
    for (const propstat of children(response, 'propstat')) {
      if (!/\s2\d\d(\s|$)/.test(child(propstat, 'status')?.text || '')) continue;
      const prop = child(propstat, 'prop');
      const etag = child(prop, 'getetag');
      if (etag) out.etag = normalizeEtag(etag.text);
      const size = child(prop, 'getcontentlength');
      if (size && /^\d+$/.test(size.text.trim())) out.size = Number(size.text.trim());
      if (child(child(prop, 'resourcetype'), 'collection')) out.isDir = true;
    }
    return out;
  });
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

// The plain file name of an href directly inside the collection, '' for the collection itself
// and null for anything else (other servers, other folders, "..", nested paths).
export function nameInCollection(href, collection) {
  let url;
  try {
    url = new URL(href, collection);
  } catch {
    return null;
  }
  if (url.origin !== collection.origin) return null;
  const path = safeDecode(url.pathname);
  const base = safeDecode(collection.pathname);
  if (path === null || base === null) return null;
  if (path === base || `${path}/` === base) return '';
  if (!path.startsWith(base)) return null;
  let rest = path.slice(base.length);
  if (rest.endsWith('/')) rest = rest.slice(0, -1);
  if (!rest || rest === '.' || rest === '..' || /[/\\\0]/.test(rest)) return null;
  return rest;
}

const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?>\n'
  + '<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>';

// url: the collection; user/password: the login (for Nextcloud an app password).
export function createDavClient({ url, user, password, fetch: fetchImpl, timeoutMs = TIMEOUT_MS }) {
  const collection = parseServerUrl(url);
  const auth = basicAuth(user, password);
  const fileUrl = (name) => new URL(encodeURIComponent(name), collection).href;
  const send = (method, target, options = {}) => httpRequest(fetchImpl, method, target, {
    timeoutMs,
    ...options,
    headers: { Authorization: auth, ...(options.headers || {}) },
  });

  async function propfind(depth) {
    const res = await send('PROPFIND', collection.href, {
      headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
      maxBytes: MAX_LISTING_BYTES,
      ok: [207],
    });
    return parseMultistatus(res.text);
  }

  return {
    url: collection.href,

    // The collection's own ETag. Nextcloud changes it whenever a file inside changes.
    async stat() {
      const self = (await propfind(0)).find((e) => nameInCollection(e.href, collection) === '');
      return { etag: self?.etag || null };
    },

    // { etag, entries: [{ name, etag, size, isDir }] }; entries that are not plain names in
    // the collection are left out.
    async list() {
      const out = { etag: null, entries: [] };
      for (const entry of await propfind(1)) {
        const name = nameInCollection(entry.href, collection);
        if (name === '') out.etag = entry.etag;
        else if (name) out.entries.push({ name, etag: entry.etag, size: entry.size, isDir: entry.isDir });
      }
      return out;
    },

    async get(name) {
      const res = await send('GET', fileUrl(name), { maxBytes: MAX_FILE_BYTES });
      return { text: res.text, etag: normalizeEtag(res.headers.get('oc-etag') || res.headers.get('etag')) };
    },

    // ifMatch: only replace this version. ifNoneMatch: true to only create a new file.
    async put(name, text, { ifMatch, ifNoneMatch } = {}) {
      const headers = { 'Content-Type': 'application/json; charset=utf-8' };
      if (ifMatch) headers['If-Match'] = ifMatch;
      if (ifNoneMatch) headers['If-None-Match'] = '*';
      const res = await send('PUT', fileUrl(name), { headers, body: text, ok: [200, 201, 204], maxBytes: 64 * 1024 });
      return { etag: normalizeEtag(res.headers.get('oc-etag') || res.headers.get('etag')) };
    },

    async remove(name, { ifMatch } = {}) {
      try {
        await send('DELETE', fileUrl(name), { headers: ifMatch ? { 'If-Match': ifMatch } : {}, ok: [200, 204], maxBytes: 64 * 1024 });
      } catch (err) {
        if (err.code !== 'ENOTFOUND') throw err;
      }
    },

    // Creates the collection and missing parent folders below `root` (which must exist).
    async ensure(root) {
      try {
        await propfind(0);
        return false;
      } catch (err) {
        if (err.code !== 'ENOTFOUND') throw err;
      }
      const base = new URL(root);
      if (!collection.href.startsWith(base.href)) throw new DavError('The folder is outside the server root', { code: 'EURL' });
      const parts = collection.pathname.slice(base.pathname.length).split('/').filter(Boolean);
      let current = base;
      for (const part of parts) {
        current = new URL(`${part}/`, current);
        try {
          await send('MKCOL', current.href, { ok: [201], maxBytes: 64 * 1024 });
        } catch (err) {
          if (err.code !== 'ENOTALLOWED') throw err; // 405: exists already
        }
      }
      return true;
    },
  };
}
