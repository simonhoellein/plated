// Share links carry a whole recipe in the URL fragment, so the web viewer needs no server
// storage and the server never sees the recipe:
//
//   <viewer>/#v1.<base64url(deflate-raw(JSON))>    JSON = { r: recipe, c?: { name, color } }
//
// The category travels as name and colour because the viewer has no library to look it up in.
// The web viewer (plated-web) uses this module unchanged.

import { normalizeRecipe } from './model.js';

export const DEFAULT_VIEWER_URL = 'https://plated.example.com';
export const SHARE_PREFIX = 'v1.';
// Links above this length get cut off by some chat apps and mail clients.
export const LONG_LINK = 8000;
// Far above any real recipe; keeps a hostile link from making the viewer slow.
const MAX_ENCODED = 200_000;
const MAX_JSON = 1_000_000;

const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

// An http(s) address without fragment, or '' when the value is not one.
export function normalizeViewerUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 500) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('Invalid share link');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deflate(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Reads at most `limit` bytes, so a small link cannot inflate into gigabytes.
async function inflate(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Share link too large');
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
}

export async function encodeShare(recipe, category = null) {
  const payload = { r: normalizeRecipe(recipe) };
  if (category?.name) payload.c = { name: String(category.name), color: isColor(category.color) ? category.color : '' };
  return SHARE_PREFIX + toBase64Url(await deflate(JSON.stringify(payload)));
}

export async function shareLink(baseUrl, recipe, category) {
  const base = normalizeViewerUrl(baseUrl) || normalizeViewerUrl(DEFAULT_VIEWER_URL);
  return `${base}#${await encodeShare(recipe, category)}`;
}

// Takes a fragment (with or without '#') and returns { recipe, category } or throws.
export async function decodeShare(hash) {
  const value = String(hash ?? '').replace(/^#/, '');
  if (!value.startsWith(SHARE_PREFIX)) throw new Error('Unknown share link format');
  const data = value.slice(SHARE_PREFIX.length);
  if (!data || data.length > MAX_ENCODED) throw new Error('Invalid share link');
  let payload;
  try {
    payload = JSON.parse(await inflate(fromBase64Url(data), MAX_JSON));
  } catch (err) {
    throw new Error(err.message === 'Share link too large' ? err.message : 'Invalid share link');
  }
  if (!payload || typeof payload !== 'object' || !payload.r || typeof payload.r !== 'object') throw new Error('Invalid share link');
  const c = payload.c && typeof payload.c === 'object' ? payload.c : null;
  const name = c ? String(c.name ?? '').slice(0, 80).trim() : '';
  return {
    recipe: normalizeRecipe(payload.r),
    category: name ? { name, color: isColor(c.color) ? c.color : '' } : null,
  };
}
