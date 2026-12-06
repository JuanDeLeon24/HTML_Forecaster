'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { impliedNoVig } = require('../backend/analyzers/valuebets');

const ou = (selection, line, odds) => ({ market: 'OU', selection, line, decimal_odds: odds, source: 'book', fetched_at: 100 });

test('no-vig conserva un conjunto OU monótono', () => {
  const m = impliedNoVig([
    ou('over', 1.5, 1.8), ou('under', 1.5, 2.1),
    ou('over', 2.5, 3.2), ou('under', 2.5, 1.36),
  ]);
  assert.equal(m.get('OU|over|1.5').impliedNoVig, 1 / 1.8 / (1 / 1.8 + 1 / 2.1));
  assert.ok(m.get('OU|over|2.5').impliedNoVig < m.get('OU|over|1.5').impliedNoVig);
});

test('no-vig descarta todo el OU si la probabilidad de over sube con la línea', () => {
  const m = impliedNoVig([
    ou('over', 1.5, 2.0), ou('under', 1.5, 2.0),
    ou('over', 2.5, 1.8), ou('under', 2.5, 2.2),
  ]);
  assert.equal([...m.keys()].filter((k) => k.startsWith('OU|')).length, 0);
});

test('no-vig descarta el OU mezclado con una línea de periodo', () => {
  const m = impliedNoVig([
    ou('over', 1, 1.56), ou('under', 1, 2.4),
    ou('over', 1.25, 1.08), ou('under', 1.25, 6),
    ou('over', 1.5, 2.25), ou('under', 1.5, 1.6),
  ]);
  assert.equal([...m.keys()].filter((k) => k.startsWith('OU|')).length, 0);
});
