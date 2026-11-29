'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeLive } = require('../backend/live/analyzer');
const { mapEvent } = require('../backend/providers/sofascore/mapper');
const { Database } = require('../backend/database/db');
const { createRepositories } = require('../backend/database/repositories');
const { validateMatch } = require('../backend/validators');
const services = require('../backend/services');
const { setProvider } = require('../backend/providers');
const { dispatch } = require('../backend/routes/handlers');
const { FakeProvider } = require('./helpers/fakeProvider');
const { shiftDate, today } = require('../backend/lib/dates');

function healthyInput(overrides = {}) {
  return {
    minute: 62, homeGoals: 1, awayGoals: 0,
    baselineLambdas: { home: 1.55, away: 1.10 },
    stats: {
      available: true, homeXg: 1.25, awayXg: 0.30, homeSot: 5, awaySot: 2,
      homeShots: 12, awayShots: 6, homeCorners: 6, awayCorners: 2,
      homePossession: 61, awayPossession: 39, homeYellow: 1, awayYellow: 2, homeRed: 0, awayRed: 0,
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


test('LIVE API: creates a pre-match baseline from prior games only when a fixture is already in play', async () => {
  const date = shiftDate(today(), 1);
  const provider = new FakeProvider({ scheduledDate: date, seed: 81 });
  const repos = createRepositories(new Database(':memory:'));
  services.setRepos(repos);
  setProvider(provider);
  await services.collect(date, () => {}, { tournaments: [], maxMatches: 0 });

  const scheduled = provider.matches.find((m) => m.status === 'notstarted');
  assert.ok(scheduled, 'fake provider prepared a scheduled fixture');
  const live = { ...scheduled, status: 'inprogress', homeGoals: 0, awayGoals: 0, liveMinute: 28, minuteEstimated: false };
  provider.getLiveMatches = async () => [live];
  provider.getMatch = async () => live;
  provider.getMatchStats = async () => ({
    available: true, homeCorners: 4, awayCorners: 2, homeYellow: 1, awayYellow: 1, homeRed: 0, awayRed: 0,
    homeShots: 8, awayShots: 5, homeSot: 3, awaySot: 2, homePossession: 55, awayPossession: 45,
    homeFouls: 5, awayFouls: 6, homeXg: 0.75, awayXg: 0.42,
  });
  provider.getMatchIncidents = async () => [];
  provider.getOdds = async () => [];

  const list = await dispatch('GET', '/live/matches');
  assert.equal(list.status, 200);
  assert.equal(list.body.count, 1);
  assert.equal(list.body.matches[0].hasPreMatchModel, true);

  const matchId = list.body.matches[0].id;
  const detail = await dispatch('GET', '/live/matches/' + encodeURIComponent(matchId));
  assert.equal(detail.status, 200);
  assert.ok(detail.body.baselineLambdas.home > 0);
  assert.ok(detail.body.baselineLambdas.away > 0);
  assert.ok(repos.latestLiveBaseline(matchId), 'live reference is stored in its own table');
  assert.equal(repos.latestForecast(matchId), null, 'live reference must not become a regular forecast or training sample');
  assert.equal(detail.body.match.homeGoals, 0);
  assert.equal(detail.body.stats.homeXg, 0.75);

  const analysis = await dispatch('POST', '/live/analyze', {}, {
    matchId, minute: 28, homeGoals: 0, awayGoals: 0, observedAt: detail.body.fetchedAt,
    stats: detail.body.stats, incidents: detail.body.incidents,
    baselineLambdas: { home: 99, away: 99 },
    baselineCounts: { corners: 99, cards: 99 },
    odds: [],
  });
  assert.equal(analysis.status, 200);
  assert.equal(analysis.body.status, 'ok');
  assert.notEqual(analysis.body.baselineLambdas.home, 99, 'server replaces client-supplied lambdas with verified historical baseline');
  assert.ok(analysis.body.countProjections.corners, 'historical corner baseline feeds live projections');
  assert.ok(analysis.body.probabilities.DC['1X'] >= analysis.body.probabilities['1X2']['1']);

  const paperQuoteTime = Math.floor(Date.now() / 1000);
  const liveInput = {
    matchId, minute: 28, homeGoals: 0, awayGoals: 0,
    stats: detail.body.stats, incidents: detail.body.incidents, observedAt: detail.body.fetchedAt,
    minuteEstimated: false,
    odds: ['1','X','2'].map((selection) => ({ market: '1X2', selection, odds: 100, observedAt: paperQuoteTime })),
  };
  const liveAnalysis = await dispatch('POST', '/live/analyze', {}, liveInput);
  const selected = Object.entries(liveAnalysis.body.probabilities['1X2']).sort((x,y) => y[1]-x[1])[0][0];
  liveInput.odds = ['1','X','2'].map((selection) => ({
    market: '1X2', selection, odds: selection === selected ? 100 : 1.01, observedAt: paperQuoteTime,
  }));
  const paperEntry = await dispatch('POST', '/live/entries', {}, {
    matchId, stakeUnits: 0.25, market: '1X2', selection: selected, line: 0, input: liveInput,
  });
  assert.equal(paperEntry.status, 200, paperEntry.body.error);
  assert.equal(paperEntry.body.entry.market, '1X2');
  assert.match(paperEntry.body.note, /modo papel/i);
});

test('LIVE: team goals, double chance, corners and card distributions are internally consistent', () => {
  const r = analyzeLive(healthyInput({
    baselineCounts: { corners: 10.2, cards: 4.3 },
  }));
  assert.equal(r.status, 'ok');
  assert.ok(Math.abs(r.probabilities.DC['1X'] - (r.probabilities['1X2']['1'] + r.probabilities['1X2'].X)) < 1e-9);
  assert.ok(Math.abs(r.probabilities.TEAM_OU.home['0.5'].over + r.probabilities.TEAM_OU.home['0.5'].under - 1) < 1e-9);
  assert.ok(r.probabilities.CORNERS['8.5'].over > 0 && r.probabilities.CORNERS['8.5'].over < 1);
  assert.ok(r.probabilities.CARDS['3.5'].over > 0 && r.probabilities.CARDS['3.5'].over < 1);
  assert.ok(r.countProjections.corners.projectedFinal >= r.countProjections.corners.observed);
  assert.ok(r.countProjections.cards.projectedFinal >= r.countProjections.cards.observed);
});

test('LIVE: a manual goal baseline can inform a forecast but cannot create a bet candidate', () => {
  const r = analyzeLive(healthyInput({
    baselineManual: true,
    odds: [{ market: '1X2', selection: '1', odds: 10 }],
  }));
  assert.ok(r.entries.every((e) => e.status === 'NO_ENTRY'));
  assert.ok(r.noEntryReasons.some((x) => /Sin modelo prepartido/i.test(x)));
});


test('LIVE: complete 1X2 and over-under prices are normalized without bookmaker margin', () => {
  const quoteTime = Math.floor(Date.now() / 1000);
  const r = analyzeLive(healthyInput({
    odds: [
      { market: '1X2', selection: '1', odds: 2.0, observedAt: quoteTime },
      { market: '1X2', selection: 'X', odds: 4.0, observedAt: quoteTime },
      { market: '1X2', selection: '2', odds: 4.0, observedAt: quoteTime },
      { market: 'OU', selection: 'over', line: 2.5, odds: 1.8, observedAt: quoteTime },
      { market: 'OU', selection: 'under', line: 2.5, odds: 2.1, observedAt: quoteTime },
    ],
  }));
  const oneXTwo = r.entries.filter((x) => x.market === '1X2');
  const ou = r.entries.filter((x) => x.market === 'OU' && x.line === 2.5);
  assert.equal(oneXTwo.length, 3);
  assert.ok(Math.abs(oneXTwo.reduce((s, x) => s + x.impliedProbability, 0) - 1) < 1e-9);
  assert.equal(ou.length, 2);
  assert.ok(Math.abs(ou.reduce((s, x) => s + x.impliedProbability, 0) - 1) < 1e-9);
});


test('LIVE: team-goal odds resolve to numeric over/under probabilities and can be de-vigged', () => {
  const quoteTime = Math.floor(Date.now() / 1000);
  const r = analyzeLive(healthyInput({
    odds: [
      { market: 'TEAM_OU', selection: 'home', line: 1.5, odds: 2.0, observedAt: quoteTime },
      { market: 'TEAM_OU', selection: 'home_under', line: 1.5, odds: 1.8, observedAt: quoteTime },
    ],
  }));
  const entries = r.entries.filter((x) => x.market === 'TEAM_OU');
  assert.equal(entries.length, 2);
  assert.ok(entries.every((x) => Number.isFinite(x.probability)));
  assert.ok(Math.abs(entries.reduce((s, x) => s + x.impliedProbability, 0) - 1) < 1e-9);
});


test('LIVE: missing or stale quote timestamps block entry candidates', () => {
  const now = Math.floor(Date.now() / 1000);
  const missingTimestamp = analyzeLive(healthyInput({ odds: [{ market: '1X2', selection: '1', odds: 20 }] }));
  assert.ok(missingTimestamp.entries.every((e) => e.status === 'NO_ENTRY'));
  const staleTimestamp = analyzeLive(healthyInput({ odds: [{ market: '1X2', selection: '1', odds: 20, observedAt: now - 300 }] }));
  assert.ok(staleTimestamp.entries.every((e) => e.status === 'NO_ENTRY'));
  assert.ok(staleTimestamp.noEntryReasons.some((x) => /cuotas.*120 segundos/i.test(x)));
});
