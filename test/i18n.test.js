import { test } from 'node:test';
import assert from 'node:assert/strict';

import { STRINGS, CARD_STRINGS, translator, formatCardDate, defaultUiLanguage } from '../src/shared/i18n.js';
import { HEAT_MODE_IDS, RACKS, formatDuration, formatTemp } from '../src/shared/baking.js';
import { normalizeStyle, DEFAULT_STYLE } from '../src/shared/style.js';

test('both interface languages have the same keys', () => {
  assert.deepEqual(Object.keys(STRINGS.de).sort(), Object.keys(STRINGS.en).sort());
});

test('every heat mode has a label in both card languages', () => {
  for (const lang of Object.keys(CARD_STRINGS)) {
    assert.deepEqual(Object.keys(CARD_STRINGS[lang].modes).sort(), [...HEAT_MODE_IDS].sort(), lang);
  }
});

test('every rack position has a label in both card languages', () => {
  for (const lang of Object.keys(CARD_STRINGS)) {
    assert.deepEqual(Object.keys(CARD_STRINGS[lang].racks).sort(), RACKS.filter(Boolean).sort(), lang);
  }
});

test('translator fills in values and falls back to the key', () => {
  const t = translator('de');
  assert.equal(t('library.count', { n: 3 }), '3 Rezepte');
  assert.equal(t('no.such.key'), 'no.such.key');
});

test('card dates are written out like in the Word template', () => {
  assert.equal(formatCardDate('2026-12-17', 'de'), '17. Dezember 2026');
  assert.equal(formatCardDate('2026-12-17', 'en'), '17 December 2026');
  assert.equal(formatCardDate('', 'de'), '');
});

test('UI language from the system locale', () => {
  assert.equal(defaultUiLanguage('de-AT'), 'de');
  assert.equal(defaultUiLanguage('en-US'), 'en');
  assert.equal(defaultUiLanguage(''), 'en');
});

test('baking values are formatted for the card', () => {
  assert.equal(formatDuration({ duration: '35-40', durationUnit: 'min' }), '35–40 min');
  assert.equal(formatDuration({ duration: '1,5', durationUnit: 'h' }), '1,5 h');
  assert.equal(formatDuration({ duration: ' ' }), '');
  assert.equal(formatTemp({ temp: '180 °C' }), '180 °C');
  assert.equal(formatTemp({ temp: '220-250' }), '220–250 °C');
});

test('the style is cleaned and clamped', () => {
  assert.deepEqual(normalizeStyle(undefined), DEFAULT_STYLE);
  const s = normalizeStyle({ colors: { accent: 'red', primary: '#ABCDEF' }, sizes: { title: 200 }, paper: 'A7', margins: { left: -3 } });
  assert.equal(s.colors.accent, DEFAULT_STYLE.colors.accent);
  assert.equal(s.colors.primary, '#abcdef');
  assert.equal(s.sizes.title, 60);
  assert.equal(s.paper, 'A5');
  assert.equal(s.margins.left, 0);
});
