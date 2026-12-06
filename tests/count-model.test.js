'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { countModel } = require('../backend/analyzers/countModel');
const config = require('../backend/config');

const profile = (forValue, venueFor, venueN) => ({
  n: 10,
  cards: {
    n: 10,
    for: forValue,
    against: forValue,
    totals: Array.from({ length: 10 }, (_, i) => forValue + (i % 3) - 1),
  },
  venue: { cardsFor: venueFor, cardsAgainst: venueFor, statsN: venueN },
});

test('countModel ignora la muestra por sede cuando es demasiado pequeña', () => {
  const home = profile(4, 1, 1);
  const away = profile(4, 1, 2);
  const r = countModel(home, away, null, 0, [4.5], 'cards', config.model, {
    homeFor: 1, homeAgainst: 1, homeN: 1, awayFor: 1, awayAgainst: 1, awayN: 2,
  });
  assert.equal(r.available, true);
  assert.equal(r.homeN, 10); // global, no la sede con 1 partido
  assert.equal(r.awayN, 10);
  assert.equal(r.home, 4); // (4 + 4) / 2
  assert.equal(r.away, 4);
});

test('countModel usa la sede cuando ambas muestras alcanzan el mínimo', () => {
  const home = profile(4, 2, 5);
  const away = profile(4, 2, 6);
  const r = countModel(home, away, null, 0, [4.5], 'cards', config.model, {
    homeFor: 2, homeAgainst: 2, homeN: 5, awayFor: 2, awayAgainst: 2, awayN: 6,
  });
  assert.equal(r.homeN, 5);
  assert.equal(r.awayN, 6);
  assert.equal(r.home, 2);
  assert.equal(r.away, 2);
});
