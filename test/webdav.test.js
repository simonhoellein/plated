import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  createDavClient, parseServerUrl, parseMultistatus, parseXml, nameInCollection, normalizeEtag, DavError, MAX_FILE_BYTES,
} from '../src/main/storage/webdav.js';
import {
  startLogin, pollLogin, fetchUser, revokeAppPassword, davUrl, webUrl, normalizeFolder,
} from '../src/main/storage/nextcloud.js';
import { startFakeDav, USER, PASSWORD } from './helpers/fakeDav.js';

let dav;
before(async () => {
  dav = await startFakeDav();
});
after(() => dav.close());

const client = (password = PASSWORD) => createDavClient({ url: dav.url, user: USER, password, fetch });

test('server addresses must use https, except on this machine', () => {
  assert.equal(parseServerUrl('cloud.example.com').href, 'https://cloud.example.com/');
  assert.equal(parseServerUrl('https://example.com/nextcloud').href, 'https://example.com/nextcloud/');
  assert.equal(parseServerUrl('http://127.0.0.1:8080/dav?x=1#y').href, 'http://127.0.0.1:8080/dav/');
  assert.throws(() => parseServerUrl('http://cloud.example.com'), { code: 'EINSECURE' });
  assert.throws(() => parseServerUrl('https://bob:pw@cloud.example.com'), { code: 'EURL' });
  assert.throws(() => parseServerUrl('ftp://cloud.example.com'), { code: 'EURL' });
  assert.throws(() => parseServerUrl(''), { code: 'EURL' });
});

test('file names from a listing must be plain names inside the collection', () => {
  const base = new URL('https://cloud.example.com/remote.php/dav/files/alice/plated/');
  assert.equal(nameInCollection('/remote.php/dav/files/alice/plated/', base), '');
  assert.equal(nameInCollection('/remote.php/dav/files/alice/plated/Kuchen%20gro%C3%9F.plated.json', base), 'Kuchen groß.plated.json');
  assert.equal(nameInCollection('https://cloud.example.com/remote.php/dav/files/alice/plated/sub/', base), 'sub');
  assert.equal(nameInCollection('/remote.php/dav/files/alice/plated/..%2Fsecret.plated.json', base), null);
  assert.equal(nameInCollection('/remote.php/dav/files/alice/plated/a/b.plated.json', base), null);
  assert.equal(nameInCollection('/remote.php/dav/files/alice/other.plated.json', base), null);
  assert.equal(nameInCollection('https://evil.example/remote.php/dav/files/alice/plated/x.plated.json', base), null);
  assert.equal(nameInCollection('/remote.php/dav/files/alice/plated/%E0%A4%A', base), null);
});

test('the XML reader decodes entities, drops namespace prefixes and refuses DTDs', () => {
  const list = parseMultistatus('<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/a/x.plated.json</D:href>'
    + '<D:propstat><D:prop><D:getetag>&quot;abc&quot;</D:getetag><D:getcontentlength>12</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>'
    + '<D:propstat><D:prop><D:quota/></D:prop><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat></D:response></D:multistatus>');
  assert.deepEqual(list, [{ href: '/a/x.plated.json', etag: '"abc"', size: 12, isDir: false }]);
  assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), { code: 'EPROTOCOL' });
  assert.throws(() => parseXml('<a><b></a>'), { code: 'EPROTOCOL' });
  assert.throws(() => parseMultistatus('<html></html>'), { code: 'EPROTOCOL' });
});

test('ETags from compressing proxies are mapped back to the file ETag', () => {
  assert.equal(normalizeEtag('"abc-gzip"'), '"abc"');
  assert.equal(normalizeEtag('"abc-br"'), '"abc"');
  assert.equal(normalizeEtag('W/"abc"'), '"abc"');
  assert.equal(normalizeEtag(' "abc" '), '"abc"');
  assert.equal(normalizeEtag(''), null);
});

test('the client creates the folder, writes, lists, reads and deletes', async () => {
  const c = client();
  assert.equal(await c.ensure(dav.root), true);
  assert.equal(await c.ensure(dav.root), false);
  const { etag } = await c.put('Suppe.plated.json', '{"id":"1"}', { ifNoneMatch: true });
  assert.ok(etag);
  const listing = await c.list();
  assert.ok(listing.etag);
  assert.deepEqual(listing.entries.map((e) => [e.name, e.etag]), [['Suppe.plated.json', etag]]);
  assert.deepEqual(await c.get('Suppe.plated.json'), { text: '{"id":"1"}', etag });
  await c.remove('Suppe.plated.json', { ifMatch: etag });
  assert.deepEqual(dav.names(), []);
});

test('conditional writes fail when the file changed on the server', async () => {
  const c = client();
  await c.ensure(dav.root);
  const { etag } = await c.put('Brot.plated.json', 'v1');
  dav.put('Brot.plated.json', 'v2 from bob');
  await assert.rejects(c.put('Brot.plated.json', 'v3', { ifMatch: etag }), { code: 'EPRECONDITION' });
  await assert.rejects(c.put('Brot.plated.json', 'v3', { ifNoneMatch: true }), { code: 'EPRECONDITION' });
  await assert.rejects(c.remove('Brot.plated.json', { ifMatch: etag }), { code: 'EPRECONDITION' });
  assert.equal(dav.read('Brot.plated.json'), 'v2 from bob');
  dav.remove('Brot.plated.json');
});

test('a wrong password is an auth error', async () => {
  await assert.rejects(client('wrong').list(), { code: 'EAUTH' });
});

test('redirects are not followed, so credentials never go elsewhere', async () => {
  dav.state.intercept = (req, res) => {
    res.writeHead(302, { Location: 'https://evil.example/steal' });
    res.end();
    return true;
  };
  try {
    await assert.rejects(client().list(), { code: 'EREDIRECT' });
    assert.ok(!dav.state.requests.some((r) => r.path === '/steal'));
  } finally {
    dav.state.intercept = null;
  }
});

test('oversized answers are cut off', async () => {
  dav.state.intercept = (req, res, body, p) => {
    if (req.method !== 'GET') return false;
    res.writeHead(200);
    res.end('x'.repeat(MAX_FILE_BYTES + 10));
    return true;
  };
  try {
    await assert.rejects(client().get('Big.plated.json'), { code: 'ETOOLARGE' });
  } finally {
    dav.state.intercept = null;
  }
});

test('listing entries outside the folder are ignored', async () => {
  dav.state.intercept = (req, res) => {
    if (req.method !== 'PROPFIND') return false;
    res.writeHead(207);
    res.end('<d:multistatus xmlns:d="DAV:">'
      + ['/remote.php/dav/files/alice/plated/', '/remote.php/dav/files/alice/secret.plated.json', '/remote.php/dav/files/alice/plated/..%2F..%2Fx.plated.json', '/remote.php/dav/files/alice/plated/ok.plated.json']
        .map((href) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"e"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')
      + '</d:multistatus>');
    return true;
  };
  try {
    const listing = await client().list();
    assert.deepEqual(listing.entries.map((e) => e.name), ['ok.plated.json']);
  } finally {
    dav.state.intercept = null;
  }
});

test('Nextcloud folder names and URLs', () => {
  assert.equal(normalizeFolder(''), 'plated');
  assert.equal(normalizeFolder(' /Shared/Rezepte/ '), 'Shared/Rezepte');
  assert.throws(() => normalizeFolder('a/../b'), { code: 'EURL' });
  assert.equal(davUrl('https://c.example/nc', 'a b', 'Shared/Rezepte & Co'), 'https://c.example/nc/remote.php/dav/files/a%20b/Shared/Rezepte%20%26%20Co/');
  assert.equal(webUrl('https://c.example', 'plated'), 'https://c.example/index.php/apps/files/?dir=%2Fplated');
});

test('Login Flow v2 waits for the browser login and returns an app password', async () => {
  dav.state.loginPending = true;
  const flow = await startLogin(dav.base, { fetch, userAgent: 'plated-test' });
  assert.ok(flow.login.startsWith(dav.base));
  const controller = new AbortController();
  const polled = pollLogin(flow, { fetch, userAgent: 'plated-test', intervalMs: 20, signal: controller.signal });
  setTimeout(() => {
    dav.state.loginPending = false;
  }, 80);
  const result = await polled;
  assert.equal(result.loginName, 'alice@example.com');
  assert.equal(result.appPassword, PASSWORD);
  assert.deepEqual(await fetchUser(result, { fetch, userAgent: 'plated-test' }), { id: USER, displayName: 'Alice Example' });
  await revokeAppPassword(result, { fetch, userAgent: 'plated-test' });
  assert.equal(dav.state.revoked, 1);
});

test('the login can be cancelled', async () => {
  dav.state.loginPending = true;
  const flow = await startLogin(dav.base, { fetch, userAgent: 'plated-test' });
  const controller = new AbortController();
  const polled = pollLogin(flow, { fetch, userAgent: 'plated-test', intervalMs: 20, signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(polled, { code: 'EABORT' });
});

test('login addresses on another server are refused', async () => {
  dav.state.intercept = (req, res, body, p) => {
    if (p !== '/index.php/login/v2') return false;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ poll: { token: 'tok0123456789abcdef', endpoint: `${dav.base}/index.php/login/v2/poll` }, login: 'https://phish.example/login' }));
    return true;
  };
  try {
    await assert.rejects(startLogin(dav.base, { fetch, userAgent: 'plated-test' }), (err) => err instanceof DavError && err.code === 'EORIGIN');
  } finally {
    dav.state.intercept = null;
  }
});
