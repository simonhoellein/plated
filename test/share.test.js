import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeShare, decodeShare, shareLink, normalizeViewerUrl, DEFAULT_VIEWER_URL, SHARE_PREFIX } from '../src/shared/share.js';
import { SAMPLE_RECIPE } from '../src/shared/sample.js';

const base64url = (bytes) => Buffer.from(bytes).toString('base64url');

async function deflate(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

test('a share link round-trips the recipe and its category', async () => {
  const link = await shareLink('https://viewer.test/app/', SAMPLE_RECIPE, { name: 'Desserts', color: '#b94d7e' });
  assert.ok(link.startsWith(`https://viewer.test/app/#${SHARE_PREFIX}`));
  const { recipe, category } = await decodeShare(new URL(link).hash);
  assert.deepEqual(recipe, SAMPLE_RECIPE);
  assert.deepEqual(category, { name: 'Desserts', color: '#b94d7e' });
});

test('shareLink falls back to the default viewer and drops invalid category colours', async () => {
  const link = await shareLink('javascript:alert(1)', SAMPLE_RECIPE, { name: 'X', color: 'red' });
  assert.ok(link.startsWith(`${DEFAULT_VIEWER_URL}/#`));
  assert.deepEqual((await decodeShare(link.split('#')[1])).category, { name: 'X', color: '' });
  assert.equal((await decodeShare(await encodeShare(SAMPLE_RECIPE))).category, null);
});

test('normalizeViewerUrl accepts only http(s) and strips the fragment', () => {
  assert.equal(normalizeViewerUrl(' https://a.test/x#old '), 'https://a.test/x');
  assert.equal(normalizeViewerUrl('http://localhost:8080'), 'http://localhost:8080/');
  assert.equal(normalizeViewerUrl('ftp://a.test'), '');
  assert.equal(normalizeViewerUrl('not a url'), '');
  assert.equal(normalizeViewerUrl(42), '');
});

test('decodeShare rejects broken and foreign links', async () => {
  await assert.rejects(decodeShare(''), /format/);
  await assert.rejects(decodeShare('#v9.abc'), /format/);
  await assert.rejects(decodeShare('#v1.'), /Invalid/);
  await assert.rejects(decodeShare('#v1.not+base64!'), /Invalid/);
  await assert.rejects(decodeShare(`#v1.${base64url(await deflate('"just a string"'))}`), /Invalid/);
  await assert.rejects(decodeShare(`#v1.${base64url(await deflate('{"r":null}'))}`), /Invalid/);
});

test('decodeShare stops at the size limit instead of inflating a bomb', async () => {
  const bomb = `{"r":{"notes":"${'a'.repeat(2_000_000)}"}}`;
  await assert.rejects(decodeShare(`v1.${base64url(await deflate(bomb))}`), /too large/);
});

test('decodeShare normalizes hostile recipe content', async () => {
  const hash = `v1.${base64url(await deflate(JSON.stringify({ r: { title: 'x'.repeat(1000), type: 'evil' }, c: { name: ' ', color: '#fff' } })))}`;
  const { recipe, category } = await decodeShare(hash);
  assert.equal(recipe.title.length, 300);
  assert.equal(recipe.type, 'cooking');
  assert.equal(category, null);
});
