// A small in-memory WebDAV server that behaves like Nextcloud where plated cares: Basic auth,
// ETags with conditional requests, a folder ETag that changes with its files, and the
// Login Flow v2 / OCS endpoints. Tests change files directly to play a collaborator.

import http from 'node:http';
import crypto from 'node:crypto';

export const USER = 'alice';
export const LOGIN = 'alice@example.com';
export const PASSWORD = 'app-password-1';

const newEtag = () => `"${crypto.randomBytes(6).toString('hex')}"`;
const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const parentOf = (p) => p.replace(/[^/]+\/?$/, '');

function send(res, status, headers = {}) {
  res.writeHead(status, headers);
  res.end();
}

function json(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

export async function startFakeDav({ root = '/remote.php/dav/files/alice/', folder = 'plated/', port = 0 } = {}) {
  const state = {
    files: new Map(), // path → { text, etag }
    dirs: new Set([root]),
    folderEtags: new Map(),
    requests: [],
    intercept: null, // (req, res, body, path) => true when the test answered itself
    loginPending: true,
    revoked: 0,
    gzipEtags: false, // like Apache's mod_deflate: GET answers carry "<etag>-gzip"
  };
  const dir = `${root}${folder}`;
  const touch = (d) => state.folderEtags.set(d, newEtag());
  const auth = (user) => `Basic ${Buffer.from(`${user}:${PASSWORD}`).toString('base64')}`;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const base = `http://127.0.0.1:${server.address().port}`;
      state.requests.push({ method: req.method, path: p, headers: req.headers });
      if (state.intercept?.(req, res, body, p)) return;

      if (req.method === 'POST' && p === '/index.php/login/v2') {
        json(res, { poll: { token: 'tok0123456789abcdef', endpoint: `${base}/index.php/login/v2/poll` }, login: `${base}/index.php/login/v2/flow/abc` });
        return;
      }
      if (req.method === 'POST' && p === '/index.php/login/v2/poll') {
        if (state.loginPending || !body.includes('tok0123456789abcdef')) send(res, 404);
        else json(res, { server: base, loginName: LOGIN, appPassword: PASSWORD });
        return;
      }
      if (req.headers.authorization !== auth(USER) && req.headers.authorization !== auth(LOGIN)) {
        send(res, 401, { 'WWW-Authenticate': 'Basic realm="x"' });
        return;
      }
      if (p === '/ocs/v2.php/cloud/user') {
        json(res, { ocs: { data: { id: USER, displayname: 'Alice\u0007 Example' } } });
        return;
      }
      if (p === '/ocs/v2.php/core/apppassword' && req.method === 'DELETE') {
        state.revoked += 1;
        json(res, { ocs: { data: [] } });
        return;
      }

      if (req.method === 'PROPFIND') {
        const asDir = p.endsWith('/') ? p : `${p}/`;
        const isDir = state.dirs.has(asDir);
        if (!isDir && !state.files.has(p)) {
          send(res, 404);
          return;
        }
        const entries = [];
        if (isDir) {
          if (!state.folderEtags.has(asDir)) touch(asDir);
          entries.push({ href: asDir, etag: state.folderEtags.get(asDir), dir: true });
          if (req.headers.depth === '1') {
            for (const [fp, f] of state.files) if (parentOf(fp) === asDir) entries.push({ href: fp, etag: f.etag, size: Buffer.byteLength(f.text) });
            for (const d of state.dirs) if (d !== asDir && parentOf(d) === asDir) entries.push({ href: d, etag: newEtag(), dir: true });
          }
        } else {
          const f = state.files.get(p);
          entries.push({ href: p, etag: f.etag, size: Buffer.byteLength(f.text) });
        }
        const xml = '<?xml version="1.0"?>\n<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">'
          + entries.map((e) => `<d:response><d:href>${xmlEscape(e.href.split('/').map(encodeURIComponent).join('/'))}</d:href>`
            + `<d:propstat><d:prop><d:getetag>${xmlEscape(e.etag)}</d:getetag>`
            + (e.dir ? '<d:resourcetype><d:collection/></d:resourcetype>' : `<d:resourcetype/><d:getcontentlength>${e.size}</d:getcontentlength>`)
            + '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')
          + '</d:multistatus>';
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end(xml);
        return;
      }
      if (req.method === 'MKCOL') {
        const asDir = p.endsWith('/') ? p : `${p}/`;
        if (state.dirs.has(asDir)) send(res, 405);
        else if (!state.dirs.has(parentOf(asDir))) send(res, 409);
        else {
          state.dirs.add(asDir);
          touch(asDir);
          send(res, 201);
        }
        return;
      }
      const current = state.files.get(p);
      const ifMatch = req.headers['if-match'];
      if (ifMatch && (!current || current.etag !== ifMatch)) {
        send(res, 412);
        return;
      }
      if (req.headers['if-none-match'] === '*' && current) {
        send(res, 412);
        return;
      }
      if (req.method === 'GET') {
        if (!current) send(res, 404);
        else {
          res.writeHead(200, { ETag: state.gzipEtags ? current.etag.replace(/"$/, '-gzip"') : current.etag, 'Content-Type': 'application/json' });
          res.end(current.text);
        }
        return;
      }
      if (req.method === 'PUT') {
        if (!state.dirs.has(parentOf(p))) {
          send(res, 409);
          return;
        }
        const f = { text: body, etag: newEtag() };
        state.files.set(p, f);
        touch(parentOf(p));
        send(res, current ? 204 : 201, { ETag: f.etag });
        return;
      }
      if (req.method === 'DELETE') {
        if (!current) send(res, 404);
        else {
          state.files.delete(p);
          touch(parentOf(p));
          send(res, 204);
        }
        return;
      }
      send(res, 405);
    });
  });
  await new Promise((resolve) => {
    server.listen(port, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    state,
    base,
    root: `${base}${root}`,
    url: `${base}${dir.split('/').map(encodeURIComponent).join('/')}`,
    mkdir() {
      state.dirs.add(dir);
      touch(dir);
    },
    // A collaborator changes the folder directly on the server.
    put(name, text) {
      state.files.set(`${dir}${name}`, { text, etag: newEtag() });
      touch(dir);
    },
    remove(name) {
      state.files.delete(`${dir}${name}`);
      touch(dir);
    },
    read(name) {
      return state.files.get(`${dir}${name}`)?.text ?? null;
    },
    names() {
      return [...state.files.keys()].filter((k) => parentOf(k) === dir).map((k) => k.slice(dir.length)).sort();
    },
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    }),
  };
}
