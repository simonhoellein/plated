import { test } from 'node:test';
import assert from 'node:assert/strict';

import { paginate } from '../src/shared/layout.js';
import { pageSize, sheetSize, slotOffsets, layoutSheets, paperCount, mediaName, pickMediaType } from '../src/shared/paper.js';

const b = (height, extra = {}) => ({ height, spaceBefore: 0, keepWithNext: false, breakBefore: false, ...extra });

test('blocks flow onto the next page when the page is full', () => {
  const { pages, overflow } = paginate([b(40), b(40), b(40)], { first: 100, rest: 100 });
  assert.deepEqual(pages, [[0, 1], [2]]);
  assert.deepEqual(overflow, []);
});

test('the following pages can have less room than the first', () => {
  const { pages } = paginate([b(50), b(50), b(50), b(50)], { first: 100, rest: 60 });
  assert.deepEqual(pages, [[0, 1], [2], [3]]);
});

test('a heading moves to the next page with its first row', () => {
  const blocks = [b(60), b(20, { keepWithNext: true }), b(30)];
  assert.deepEqual(paginate(blocks, { first: 100, rest: 100 }).pages, [[0], [1, 2]]);
});

test('the title, meta line and a heading chain together but still fill a page', () => {
  const blocks = [b(30, { keepWithNext: true }), b(10, { keepWithNext: true }), b(15, { keepWithNext: true }), b(20), b(20)];
  assert.deepEqual(paginate(blocks, { first: 100, rest: 100 }).pages, [[0, 1, 2, 3, 4]]);
});

test('a chain taller than a page does not move forever', () => {
  const blocks = [b(20), b(50, { keepWithNext: true }), b(70)];
  const { pages } = paginate(blocks, { first: 100, rest: 100 });
  assert.deepEqual(pages, [[0, 1], [2]]);
});

test('manual breaks start a new page, but not an empty one', () => {
  const blocks = [b(10, { breakBefore: true }), b(10), b(10, { breakBefore: true })];
  assert.deepEqual(paginate(blocks, { first: 100, rest: 100 }).pages, [[0, 1], [2]]);
});

test('the space above a block is dropped at the top of a page', () => {
  // 3 × 40 does not fit on 100, but the third block costs only 30 at the top of page 2.
  const blocks = [b(40), b(40), b(40, { spaceBefore: 10 }), b(70)];
  assert.deepEqual(paginate(blocks, { first: 100, rest: 100 }).pages, [[0, 1], [2, 3]]);
});

test('a block taller than a page gets its own page and is reported', () => {
  const { pages, overflow } = paginate([b(30), b(150), b(30)], { first: 100, rest: 100 });
  assert.deepEqual(pages, [[0], [1], [2]]);
  assert.deepEqual(overflow, [1]);
});

test('paper sizes and custom sizes', () => {
  assert.deepEqual(pageSize({ paper: 'A5' }), { w: 148, h: 210 });
  assert.deepEqual(pageSize({ paper: 'nope' }), { w: 148, h: 210 });
  assert.deepEqual(pageSize({ paper: 'custom', customPaper: { w: 100, h: 1000 } }), { w: 100, h: 500 });
});

test('two A5 cards go on A4 landscape, centred', () => {
  const page = pageSize({ paper: 'A5' });
  assert.deepEqual(sheetSize(page, true), { w: 297, h: 210 });
  assert.deepEqual(slotOffsets(page, true), [{ x: 0.5, y: 0 }, { x: 148.5, y: 0 }]);
  assert.deepEqual(sheetSize(pageSize({ paper: 'A6' }), true), { w: 210, h: 148 });
  assert.deepEqual(sheetSize({ w: 100, h: 120 }, true), { w: 200, h: 120 });
  assert.deepEqual(sheetSize(page, false), page);
});

test('one-sided: pages fill the sheets in order', () => {
  assert.deepEqual(layoutSheets([['a1', 'a2'], ['b1']], { twoUp: true }), [['a1', 'a2'], ['b1', null]]);
  assert.deepEqual(layoutSheets([['a1', 'a2']], {}), [['a1'], ['a2']]);
});

test('duplex: page 2 goes on the back of the same card, recipes start on a front', () => {
  const sides = layoutSheets([['a1', 'a2', 'a3'], ['b1']], { duplex: 'long' });
  assert.deepEqual(sides, [['a1'], ['a2'], ['a3'], [null], ['b1'], [null]]);
  assert.equal(paperCount(sides.length, 'long'), 3);
});

test('duplex with two cards per sheet mirrors the back when flipped on the short edge', () => {
  const recipes = [['a1', 'a2'], ['b1', 'b2'], ['c1']];
  assert.deepEqual(layoutSheets(recipes, { twoUp: true, duplex: 'short' }), [['a1', 'b1'], ['b2', 'a2'], ['c1', null], [null, null]]);
  assert.deepEqual(layoutSheets(recipes, { twoUp: true, duplex: 'long' }), [['a1', 'b1'], ['a2', 'b2'], ['c1', null], [null, null]]);
  assert.equal(paperCount(4, 'off'), 4);
});

test('paper thickness picks the printer driver\'s media type', () => {
  const ppd = ['Plain', 'Thick', 'ExtraThick', 'Envelope'];
  assert.equal(pickMediaType(ppd, 'plain'), 'Plain');
  assert.equal(pickMediaType(ppd, 'heavy'), 'Thick');
  assert.equal(pickMediaType(ppd, 'card'), 'ExtraThick');
  const ipp = ['Stationery', 'StationeryHeavyweight', 'StationeryExtraHeavyweight', 'Cardstock'];
  assert.equal(pickMediaType(ipp, 'heavy'), 'StationeryHeavyweight');
  assert.equal(pickMediaType(ipp, 'card'), 'Cardstock');
  assert.equal(pickMediaType(['Transparency'], 'card'), null);
});

test('CUPS media names', () => {
  assert.equal(mediaName({ w: 148, h: 210 }), 'A5');
  assert.equal(mediaName({ w: 297, h: 210 }), 'A4');
  assert.equal(mediaName({ w: 139.7, h: 215.9 }), 'Custom.140x216mm');
});
