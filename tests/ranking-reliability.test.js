'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRankings } = require('../backend/engine/ranking');

const forecast = ({ pick, probabilities, quality = 80, corners = null, cards = null, lambdas = { home: 1.5, away: 1.2 } }) => ({
  output: {
    status: 'ok',
    match: { id: 'm1', home: 'Local', away: 'Visitante', tournament: 'Liga', startTime: 1796600000 },
    pick, probabilities, value: [], combinations: [],
  },
  quality: { score: quality, grade: quality >= 80 ? 'A' : quality >= 60 ? 'B' : 'D', oddsAvailable: false },
  inputs: {
    lambdasBase: lambdas,
    profiles: {
      home: { n: 10, xg: { n: 5 }, matches: [], corners: corners || { n: 0 }, cards: cards || { n: 0 } },
      away: { n: 10, xg: { n: 5 }, matches: [], corners: corners || { n: 0 }, cards: cards || { n: 0 } },
    },
  },
});

test('fiabilidad: línea de córners pegada al promedio y muestra corta excluyen del Top', () => {
  const f = forecast({
    pick: { market: 'CORNERS', selection: 'under', line: 10.5 },
    probabilities: { CORNERS: { over: { '10.5': 0.1378 } } },
    corners: { n: 4, for: 5.5 },
    quality: 86,
  });
  const r = buildRankings([f], 10).confidence[0];
  assert.equal(r.reliable, false);
  assert.ok(r.riskFlags.some((x) => /promedio/.test(x)));
  assert.ok(r.riskFlags.some((x) => /Solo 4 partidos/.test(x)));
});

test('fiabilidad: tarjetas sin árbitro y probabilidad ≥90% son señales de riesgo', () => {
  const cards = forecast({
    pick: { market: 'CARDS', selection: 'under', line: 4.5 },
    probabilities: { CARDS: { over: { '4.5': 0.1467 } } },
    cards: { n: 6, for: 1.7 },
  });
  const high = forecast({
    pick: { market: 'OU', selection: 'over', line: 1.5 },
    probabilities: { OU: { over: { '1.5': 0.96 } } },
  });
  const rk = buildRankings([cards, high], 10);
  for (const r of rk.confidence) {
    assert.equal(r.reliable, false);
    assert.ok(r.riskFlags.length > 0);
  }
  assert.ok(rk.confidence.find((r) => r.market === 'CARDS').riskFlags.some((x) => /árbitro/.test(x)));
  assert.ok(rk.confidence.find((r) => r.market === 'OU').riskFlags.some((x) => /≥90%/.test(x)));
});

test('fiabilidad: un pick limpio con datos suficientes sigue siendo fiable', () => {
  const f = forecast({
    pick: { market: 'OU', selection: 'over', line: 1.5 },
    probabilities: { OU: { over: { '1.5': 0.85 } } },
  });
  const r = buildRankings([f], 10).confidence[0];
  assert.equal(r.reliable, true);
  assert.deepEqual(r.riskFlags, []);
});
