'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { auditPicks, summarize, probabilityBucket } = require('../backend/validation/pickAudit');

const at = (day, hour = 12) => Date.UTC(2026, 11, day, hour) / 1000;
const pick = (day, i, probability, confidence, outcome) => ({
  match_id: `m-${day}-${i}`, start_time: at(day), market: 'OU', selection: 'over', line: 1.5,
  probability, confidence_score: confidence, outcome, is_pick: 1,
});

test('pick audit: solo picks, un pick por partido y Top 5 diario reconstruido', () => {
  const rows = [
    pick(1, 1, 0.90, 85, 1), pick(1, 2, 0.88, 82, 1), pick(1, 3, 0.86, 80, 1),
    pick(1, 4, 0.84, 78, 1), pick(1, 5, 0.82, 76, 1), pick(1, 6, 0.80, 70, 0),
    pick(2, 1, 0.78, 68, 0), pick(2, 2, 0.76, 66, 1), pick(2, 3, 0.74, 64, 1),
    { ...pick(2, 4, 0.99, 99, 1), is_pick: 0 },
    { ...pick(2, 5, 0.95, 90, 1), outcome: null },
  ];
  const a = auditPicks(rows, { topN: 5 });
  assert.equal(a.n, 9);
  assert.equal(a.wins, 7);
  assert.equal(a.topOverall.n, 8); // 5 del día 1 + 3 del día 2
  assert.equal(a.topOverall.wins, 7); // el 6.º del día 1 pierde y queda fuera del Top 5
  assert.equal(a.topDaily.length, 2);
  const day1 = a.topDaily.find((d) => d.date === '2026-12-01');
  assert.equal(day1.candidates, 6);
  assert.equal(a.topOverall.selected,9);assert.equal(a.topOverall.pending,1);
  assert.equal(day1.n, 5);
  assert.equal(day1.wins, 5);
  assert.equal(day1.all.n, 6);
  assert.equal(day1.all.wins, 5);
  assert.ok(day1.interval.low < day1.hitRate && day1.hitRate <= day1.interval.high);
});

test('pick audit: tramos de probabilidad y confianza sin extremos mal etiquetados', () => {
  assert.equal(probabilityBucket(0.96), '95–100%');
  assert.equal(probabilityBucket(0.90), '90–95%');
  assert.equal(probabilityBucket(0.849), '80–85%');
  const a = auditPicks([
    pick(1, 1, 0.91, 92, 0), pick(1, 2, 0.87, 85, 1), pick(1, 3, 0.79, 74, 1),
    pick(1, 4, 0.71, 65, 0), pick(1, 5, 0.60, 55, 1),
  ], { topN: 2 });
  const buckets = Object.fromEntries(a.byProbability.map((x) => [x.name, x]));
  assert.equal(buckets['90–95%'].n, 1);
  assert.equal(buckets['90–95%'].wins, 0);
  assert.equal(buckets['85–90%'].n, 1);
  const grades = Object.fromEntries(a.byConfidence.map((x) => [x.name, x]));
  assert.equal(grades['A+'].n, 1); // 92
  assert.equal(grades.A.n, 1); // 85
  assert.equal(grades.B.n, 1); // 74
  assert.equal(grades.C.n, 1); // 65
  assert.equal(grades.D.n, 1); // 55
});

test('summarize: muestra vacía no inventa métricas', () => {
  assert.deepEqual(summarize([]), {
    n: 0, wins: 0, losses: 0, hitRate: null, interval: null,
    meanProbability: null, calibrationGap: null, brier: null,
  });
});
