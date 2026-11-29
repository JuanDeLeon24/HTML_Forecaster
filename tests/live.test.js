'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeLive } = require('../backend/live/analyzer');
const { mapEvent } = require('../backend/providers/sofascore/mapper');
const { Database } = require('../backend/database/db');
const { createRepositories } = require('../backend/database/repositories');
const { validateMatch } = require('../backend/validators');

function healthyInput(overrides = {}) {
  return {
    minute: 62, homeGoals: 1, awayGoals: 0,
    baselineLambdas: { home: 1.55, away: 1.10 },
    stats: {
      available: true, homeXg: 1.25, awayXg: 0.30, homeSot: 5, awaySot: 2,
      homeShots: 12, awayShots: 6, homeCorners: 6, awayCorners: 2,
      homePossession: 61, awayPossession: 39, homeRed: 0, awayRed: 0,
    },
    incidents: [{ type: 'goal', minute: 38, side: 'home', player: 'Forward' }],
    observedAt: Math.floor(Date.now() / 1000),
    minuteEstimated: false,
    odds: [],
    ...overrides,
  };
}

test('LIVE: probabilities sum to one and condition on current score and remaining time', () => {
  const r = analyzeLive(healthyInput());
  assert.equal(r.status, 'ok');
  const p = r.probabilities['1X2'];
  assert.ok(Math.abs(p['1'] + p.X + p['2'] - 1) < 1e-9);
  assert.ok(r.remainingLambdas.home < r.baselineLambdas.home);
  assert.ok(r.remainingLambdas.away < r.baselineLambdas.away);
  assert.ok(r.score.home === 1 && r.score.away === 0);
  assert.ok(r.quality.score >= 65);
});

test('LIVE: missing baseline or invalid score returns insufficient instead of inventing data', () => {
  const noBaseline = analyzeLive({ minute: 35, homeGoals: 0, awayGoals: 0, stats: {} });
  assert.equal(noBaseline.status, 'insufficient');
  assert.ok(noBaseline.errors.some((x) => x.includes('lambdas')));
  const invalidScore = analyzeLive(healthyInput({ homeGoals: -1 }));
  assert.equal(invalidScore.status, 'insufficient');
});

test('LIVE: stale or incomplete statistics never produce an entry candidate', () => {
  const stale = analyzeLive(healthyInput({ observedAt: Math.floor(Date.now() / 1000) - 600, odds: [{ market: '1X2', selection: '1', odds: 5 }] }));
  assert.equal(stale.status, 'ok');
  assert.ok(stale.entries.every((e) => e.status === 'NO_ENTRY'));
  const sparse = analyzeLive(healthyInput({ stats: {}, incidents: [], odds: [{ market: '1X2', selection: '1', odds: 5 }] }));
  assert.ok(sparse.entries.every((e) => e.status === 'NO_ENTRY'));
});

test('LIVE: no regulation-time estimate after minute 90', () => {
  const r = analyzeLive(healthyInput({ minute: 93 }));
  assert.equal(r.status, 'insufficient');
  assert.match(r.errors[0], /tiempo reglamentario/i);
});

test('Sofascore mapper preserves in-progress score and elapsed minute', () => {
  const event = mapEvent({
    id: 123, startTimestamp: Math.floor(Date.now() / 1000) - 3600,
    status: { type: 'inprogress', description: '2nd half', elapsed: 67 },
    homeScore: { current: 2, period1: 1 }, awayScore: { current: 1, period1: 0 },
    homeTeam: { id: 1, name: 'Home FC' }, awayTeam: { id: 2, name: 'Away FC' },
    tournament: { name: 'League' },
  });
  assert.equal(event.status, 'inprogress');
  assert.equal(event.homeGoals, 2);
  assert.equal(event.awayGoals, 1);
  assert.equal(event.liveMinute, 67);
});


test('LIVE: future-dated snapshots cannot pass the entry filter', () => {
  const future = analyzeLive(healthyInput({ observedAt: Math.floor(Date.now() / 1000) + 300, odds: [{ market: '1X2', selection: '1', odds: 5 }] }));
  assert.equal(future.quality.score, 0);
  assert.ok(future.entries.every((e) => e.status === 'NO_ENTRY'));
  assert.ok(future.noEntryReasons.some((x) => /futuro/i.test(x)));
});

test('LIVE paper log: saves an entry and settles its virtual P&L', () => {
  const repos = createRepositories(new Database(':memory:'));
  const matchId = 'test:event:live-1';
  const saved = repos.upsertMatch({
    id: matchId, provider: 'test', tournament: null, startTime: Math.floor(Date.now() / 1000),
    status: 'inprogress', home: { id: 'test:team:1', name: 'Home' }, away: { id: 'test:team:2', name: 'Away' },
    homeGoals: 1, awayGoals: 0,
  });
  assert.equal(saved, true);
  const entry = repos.createLiveEntry({
    matchId, minute: 62, homeGoals: 1, awayGoals: 0, market: '1X2', selection: '1', line: 0,
    odds: 2.2, probability: 0.55, edge: 0.08, expectedValue: 0.21, qualityScore: 85,
    stakeUnits: 0.25, snapshot: { model: 'test-live' },
  });
  assert.ok(entry.id > 0);
  assert.equal(repos.liveEntries(10).length, 1);
  const settled = repos.settleLiveEntry(entry.id, 'won');
  assert.equal(settled.state, 'won');
  assert.ok(Math.abs(settled.profit_units - 0.3) < 1e-9);
  assert.equal(repos.settleLiveEntry(entry.id, 'lost'), null);
});


test('LIVE: validator accepts in-progress scoreboard but rejects invalid values', () => {
  const match = {
    id: 'sofascore:event:123', provider: 'sofascore', startTime: Math.floor(Date.now() / 1000),
    status: 'inprogress', tournament: null,
    home: { id: 'sofascore:team:1', name: 'Home FC' },
    away: { id: 'sofascore:team:2', name: 'Away FC' },
    homeGoals: 2, awayGoals: 1,
  };
  assert.deepEqual(validateMatch(match), []);
  assert.ok(validateMatch({ ...match, homeGoals: -1 }).length > 0);
  assert.ok(validateMatch({ ...match, status: 'notstarted', homeGoals: 2 }).length > 0);
});
