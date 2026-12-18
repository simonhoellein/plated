import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseIngredientLine, parseIngredientText, formatAmount, normalizeUnits, customUnits, DEFAULT_UNITS } from '../src/shared/units.js';
import { normalizeRecipe } from '../src/shared/model.js';

const parse = (line) => parseIngredientLine(line, DEFAULT_UNITS);

test('splits amount, unit and name', () => {
  assert.deepEqual(parse('250 g Butter'), { amount: '250', unit: 'g', name: 'Butter' });
  assert.deepEqual(parse('500g Pilze'), { amount: '500', unit: 'g', name: 'Pilze' });
  assert.deepEqual(parse('1 Prise Salz'), { amount: '1', unit: 'Prise', name: 'Salz' });
  assert.deepEqual(parse('0,5 l Rotwein'), { amount: '0,5', unit: 'l', name: 'Rotwein' });
  assert.deepEqual(parse('6 Eier (getrennt)'), { amount: '6', unit: '', name: 'Eier (getrennt)' });
  assert.deepEqual(parse('Kuvertüre'), { amount: '', unit: '', name: 'Kuvertüre' });
});

test('known units come back in their configured spelling', () => {
  assert.deepEqual(parse('1 Tl Koriandersaat'), { amount: '1', unit: 'TL', name: 'Koriandersaat' });
  assert.deepEqual(parse('2 el Sojasauce'), { amount: '2', unit: 'EL', name: 'Sojasauce' });
});

test('a unit must be a whole word', () => {
  assert.deepEqual(parse('4 Lorbeerblätter'), { amount: '4', unit: '', name: 'Lorbeerblätter' });
  assert.deepEqual(parse('3 Eier'), { amount: '3', unit: '', name: 'Eier' });
  assert.deepEqual(parse('2 Gläser Wasser'), { amount: '2', unit: '', name: 'Gläser Wasser' });
});

test('free units, ranges, fractions and bullets', () => {
  assert.deepEqual(parse('4 Stangen Staudensellerie'), { amount: '4', unit: 'Stangen', name: 'Staudensellerie' });
  assert.deepEqual(parse('2-3 Zehen Knoblauch'), { amount: '2–3', unit: 'Zehen', name: 'Knoblauch' });
  assert.deepEqual(parse('½ TL Salz'), { amount: '½', unit: 'TL', name: 'Salz' });
  assert.deepEqual(parse('• Zutat ohne Menge'), { amount: '', unit: '', name: 'Zutat ohne Menge' });
  assert.deepEqual(parse('- 1 Nelke'), { amount: '1', unit: '', name: 'Nelke' });
});

test('pasted text becomes groups at lines ending in a colon', () => {
  const groups = parseIngredientText('Teig:\n250 g Mehl\n\n1 Pck Hefe\nFüllung:\n200 g Quark\n', DEFAULT_UNITS);
  assert.deepEqual(groups, [
    { title: 'Teig', items: [{ amount: '250', unit: 'g', name: 'Mehl' }, { amount: '1', unit: 'Pck', name: 'Hefe' }] },
    { title: 'Füllung', items: [{ amount: '200', unit: 'g', name: 'Quark' }] },
  ]);
  assert.deepEqual(parseIngredientText('2 Karotten', DEFAULT_UNITS), [{ title: '', items: [{ amount: '2', unit: '', name: 'Karotten' }] }]);
});

test('formatAmount joins only what is there', () => {
  assert.equal(formatAmount({ amount: '250', unit: 'g' }), '250 g');
  assert.equal(formatAmount({ amount: '2', unit: '' }), '2');
  assert.equal(formatAmount({ amount: '', unit: 'Prise' }), 'Prise');
  assert.equal(formatAmount({ amount: '', unit: '' }), '');
});

test('units are cleaned and custom units are collected from recipes', () => {
  assert.deepEqual(normalizeUnits(['g', ' G ', '', 'Zweige']), ['g', 'Zweige']);
  assert.deepEqual(normalizeUnits(null), DEFAULT_UNITS);
  const recipes = [normalizeRecipe({ ingredients: { groups: [{ items: [{ unit: 'Stangen' }, { unit: 'g' }, { unit: 'stangen' }, { unit: 'Zweige' }] }] } })];
  assert.deepEqual(customUnits(recipes, DEFAULT_UNITS), ['Stangen', 'Zweige']);
});
