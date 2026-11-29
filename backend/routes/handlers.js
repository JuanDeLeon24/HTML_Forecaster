'use strict';
/**
 * Manejadores de la API independientes del transporte. Los usa Express (servidor)
 * y también el enrutador en memoria de la versión de archivo único (standalone),
 * de modo que ambas versiones ejecutan exactamente la misma lógica.
 */
const config = require('../config');
const services = require('../services');
const jobs = require('../lib/jobs');
const { isIsoDate, today, nowSec } = require('../lib/dates');
const { buildRankings } = require('../engine/ranking');
const { jointProbability } = require('../engine/combinations');
const { fullReport, monitoring } = require('../validation/metrics');
const { runBacktests } = require('../backtesting');
const { collect1X2, blendLoss } = require('../learning/weights');
const { detectDrift } = require('../learning/walkForward');
const { label } = require('../engine/markets');
const { getModelParams } = require('../learning/params');
const { getProvider } = require('../providers');
const { analyzeLive } = require('../live/analyzer');

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const dateOf = (q, b) => {
  const d = q.date || b?.date || today();
  if (!isIsoDate(d)) throw new ApiError(400, 'Fecha inválida, use YYYY-MM-DD');
  return d;
};
const fromOf = (d) => (d && isIsoDate(d) ? services.dayRange(d)[0] : undefined);
const toOf = (d) => (d && isIsoDate(d) ? services.dayRange(d)[1] : undefined);

const routes = [
  ['GET', '/health', () => {
    const repos = services.getRepos();
    return { ok: true, version: config.model.version, provider: config.provider, timezone: config.timezone, standalone: !!config.standalone, counts: repos.counts(), lastRuns: repos.lastRuns(5), now: nowSec() };
  }],

  ['GET', '/matches', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const forecasts = new Map(repos.forecastsBetween(from, to).map((f) => [f.matchId, f]));
    const matches = repos.matchesBetween(from, to).map((m) => {
      const f = forecasts.get(m.id);
      return {
        id: m.id, startTime: m.start_time, status: m.status, tournament: m.tournament_name, category: m.tournament_category,
        home: m.home_name, away: m.away_name, homeGoals: m.home_goals, awayGoals: m.away_goals,
        forecast: f ? {
          status: f.output.status, reason: f.output.reason ?? null, createdAt: f.createdAt,
          p1X2: f.output.probabilities?.['1X2'] ?? null, over25: f.output.probabilities?.OU.over['2.5'] ?? null,
          btts: f.output.probabilities?.BTTS.yes ?? null, pick: f.output.pick ?? null, lambdas: f.output.lambdas ?? null,
          quality: { score: f.quality.score, grade: f.quality.grade },
          confidence: f.output.confidence ? { score: f.output.confidence.score, grade: f.output.confidence.grade } : null,
        } : null,
      };
    });
    return { date, timezone: config.timezone, count: matches.length, matches };
  }],

  ['GET', '/forecasts/:matchId', ({ params }) => {
    const repos = services.getRepos();
    const match = repos.getMatch(params.matchId);
    if (!match) throw new ApiError(404, 'Partido no encontrado');
    const f = repos.latestForecast(params.matchId);
    const predictions = f ? repos.predictionsForForecast(f.id).map((p) => ({ ...p, label: label(p, { home: match.home_name, away: match.away_name }) })) : [];
    return { match, forecast: f, predictions, odds: repos.oddsFor(match.id), incidents: repos.incidentsFor(match.id), stats: repos.statsFor(match.id), modelPredictions: f && repos.modelPredictionsFor ? repos.modelPredictionsFor(f.id) : [] };
  }],

  ['GET', '/rankings', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    return { date, ...buildRankings(services.getRepos().forecastsBetween(from, to), Number(query.limit) || 10) };
  }],

  ['POST', '/combination', ({ body }) => {
    const { matchId, legs } = body || {};
    if (!matchId || !Array.isArray(legs) || !legs.length) throw new ApiError(400, 'Se requiere matchId y legs[]');
    const f = services.getRepos().latestForecast(matchId);
    if (!f || f.output.status !== 'ok') throw new ApiError(404, 'No hay pronóstico disponible para ese partido');
    return jointProbability(f.output, legs.map((l) => ({ market: l.market, selection: String(l.selection), line: Number(l.line ?? 0) })));
  }],

  ['GET', '/performance', ({ query }) => {
    const repos = services.getRepos();
    const rows = repos.settledPredictions({
      from: fromOf(query.from), to: toOf(query.to), market: query.market || undefined,
      tournamentId: query.tournament || undefined, teamId: query.team || undefined,
    });
    const params = getModelParams(repos);
    const groups = collect1X2(repos);
    const drift = detectDrift(groups.map((g) => blendLoss(g, params.ensemble)).filter((x) => x !== null));
    return {
      ...fullReport(rows), params, learnedHistory: repos.allParams(), monitoring: monitoring(rows, config.timezone),
      trainingHistory: repos.trainingHistory ? repos.trainingHistory(30) : [], calibrationResults: repos.latestCalibration ? repos.latestCalibration() : [], drift,
    };
  }],

  ['GET', '/history', ({ query }) => {
    const repos = services.getRepos();
    const items = repos.history({ from: fromOf(query.from), to: toOf(query.to), tournamentId: query.tournament || undefined, teamId: query.team || undefined });
    const picks = new Map(repos.picksForForecasts(items.map((i) => i.forecast_id)).map((p) => [p.forecast_id, p]));
    return {
      items: items.map((i) => {
        const p = picks.get(i.forecast_id);
        const post = i.post_analysis_json ? JSON.parse(i.post_analysis_json) : null;
        return {
          forecastId: i.forecast_id, matchId: i.match_id, startTime: i.start_time, status: i.status, tournament: i.tournament_name,
          match: `${i.home_name} vs ${i.away_name}`, score: i.home_goals !== null ? `${i.home_goals}-${i.away_goals}` : null,
          pick: p ? { label: label(p, { home: i.home_name, away: i.away_name }), probability: p.probability, outcome: p.outcome, void: p.void } : null,
          hitRate: i.total_hp ? i.hits_hp / i.total_hp : null, graded: i.total_hp, settled: i.settled, modelVersion: i.model_version,
          causes: post?.causes ?? [],
        };
      }),
      tournaments: repos.tournamentsList(),
    };
  }],

  ['GET', '/backtesting', () => {
    const repos = services.getRepos();
    const bt = runBacktests({ predictions: repos.settledPredictions({}), valueBets: repos.settledValueBets(), bankroll: config.model.bankroll });
    return { bankroll: config.model.bankroll, strategies: bt };
  }],

  ['GET', '/value-bets', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const rows = services.getRepos().valueBetsBetween(from, to).map((v) => ({
      ...v, match: `${v.home_name} vs ${v.away_name}`, label: label(v, { home: v.home_name, away: v.away_name }),
    }));
    return { date, bankroll: config.model.bankroll, kellyFraction: config.model.kellyFraction, accepted: rows.filter((v) => v.accepted), discarded: rows.filter((v) => !v.accepted) };
  }],

  ['GET', '/teams', ({ query }) => services.getRepos().teamsSearch(String(query.q || ''))],

  ['GET', '/model', () => {
    const repos = services.getRepos();
    return { params: getModelParams(repos), learned: repos.allParams() };
  }],


  // ---- LIVE INTELLIGENCE: datos de partidos en curso, análisis residual y seguimiento en papel
  ['GET', '/live/matches', async () => {
    const provider = getProvider();
    if (typeof provider.getLiveMatches !== 'function') return { updatedAt: nowSec(), count: 0, matches: [], warning: 'El proveedor no ofrece partidos en vivo.' };
    let live;
    try { live = await provider.getLiveMatches(); }
    catch (err) { throw new ApiError(502, 'No fue posible obtener el marcador en vivo: ' + err.message); }
    const repos = services.getRepos();
    const matches = [];
    for (const m of live || []) {
      if (m.status !== 'inprogress') continue;
      if (!repos.upsertMatch(m)) continue;
      const f = repos.latestForecast(m.id) || services.forecastLiveBaseline(m.id);
      matches.push({
        id: m.id, provider: m.provider, tournament: m.tournament?.name ?? null, category: m.tournament?.category ?? null,
        startTime: m.startTime, status: m.status, statusDescription: m.statusDescription ?? null,
        minute: m.liveMinute ?? null, minuteEstimated: !!m.minuteEstimated,
        home: m.home.name, away: m.away.name, homeGoals: m.homeGoals, awayGoals: m.awayGoals,
        baselineLambdas: f?.output?.lambdas ?? null, hasPreMatchModel: !!f?.output?.lambdas,
      });
    }
    return { updatedAt: nowSec(), count: matches.length, matches };
  }],
  ['GET', '/live/matches/:matchId', async ({ params }) => {
    const provider = getProvider();
    const repos = services.getRepos();
    let match = repos.getMatch(params.matchId);
    if (!match) throw new ApiError(404, 'Partido LIVE no encontrado. Actualiza primero la lista de partidos en vivo.');
    try {
      const fresh = await provider.getMatch(params.matchId);
      if (fresh) { repos.upsertMatch(fresh); match = repos.getMatch(params.matchId); }
      const [stats, incidents, liveOdds] = await Promise.all([
        provider.getMatchStats(params.matchId).catch(() => ({ available: false })),
        provider.getMatchIncidents(params.matchId).catch(() => []),
        provider.getOdds(params.matchId).catch(() => []),
      ]);
      repos.saveStats(params.matchId, stats, { source: provider.name });
      repos.saveIncidents(params.matchId, incidents);
      const f = repos.latestForecast(params.matchId) || services.forecastLiveBaseline(params.matchId);
      return {
        match: {
          id: match.id, status: match.status, startTime: match.start_time, minute: fresh?.liveMinute ?? null,
          minuteEstimated: !!fresh?.minuteEstimated, statusDescription: fresh?.statusDescription ?? null,
          home: match.home_name, away: match.away_name, homeGoals: match.home_goals, awayGoals: match.away_goals,
          tournament: match.tournament_name,
        },
        baselineLambdas: f?.output?.lambdas ?? null,
        baselineCounts: { corners: f?.output?.corners?.expected ?? null, cards: f?.output?.cards?.expected ?? null },
        liveOdds: (liveOdds || []).map((o) => ({ market: o.market, selection: o.selection, line: o.line ?? 0, odds: o.decimalOdds, source: o.source ?? provider.name })),
        oddsFetchedAt: nowSec(),
        preMatchForecast: f?.output ?? null,
        stats: stats || { available: false },
        incidents: incidents || [],
        odds: repos.oddsFor(params.matchId),
        fetchedAt: nowSec(),
      };
    } catch (err) {
      if (err.status) throw err;
      throw new ApiError(502, 'No fue posible actualizar estadísticas del partido: ' + err.message);
    }
  }],
  ['POST', '/live/analyze', ({ body }) => {
    const input = { ...(body || {}) };
    if (input.matchId) {
      const repos = services.getRepos();
      const match = repos.getMatch(input.matchId);
      if (!match) throw new ApiError(404, 'Partido no encontrado');
      const forecast = repos.latestForecast(input.matchId) || services.forecastLiveBaseline(input.matchId);
      if (forecast?.output?.lambdas) {
        input.baselineLambdas = forecast.output.lambdas;
        input.baselineManual = false;
      } else {
        input.baselineManual = true;
      }
      input.baselineCounts = forecast?.output?.lambdas ? {
        corners: forecast.output.corners?.expected ?? null, cards: forecast.output.cards?.expected ?? null,
      } : { corners: null, cards: null };
      if (input.minute === undefined) throw new ApiError(400, 'Indica el minuto actual del encuentro');
      if (input.homeGoals === undefined) input.homeGoals = match.home_goals;
      if (input.awayGoals === undefined) input.awayGoals = match.away_goals;
    }
    return analyzeLive(input);
  }],
  ['GET', '/live/entries', () => ({ entries: services.getRepos().liveEntries(100) })],
  ['POST', '/live/entries', async ({ body }) => {
    const b = body || {};
    const repos = services.getRepos();
    let match = repos.getMatch(b.matchId);
    if (!match) throw new ApiError(404, 'Partido no encontrado para registrar seguimiento');
    if (match.status !== 'inprogress') throw new ApiError(422, 'El partido ya no figura en juego; no se registran entradas nuevas.');
    const stakeUnits = Number(b.stakeUnits);
    if (!Number.isFinite(stakeUnits) || stakeUnits <= 0 || stakeUnits > 10) throw new ApiError(400, 'La exposición debe estar entre 0 y 10 unidades.');
    const clientInput = b.input || {};
    if (clientInput.matchId && clientInput.matchId !== b.matchId) throw new ApiError(400, 'El análisis y el partido seleccionado no coinciden.');

    // Solo se acepta la referencia histórica calculada por el servidor; nunca una lambda manual del navegador.
    const forecast = repos.latestForecast(b.matchId) || services.forecastLiveBaseline(b.matchId);
    if (!forecast?.output?.lambdas) throw new ApiError(422, 'No hay un pronóstico prepartido verificado. Carga antes el histórico de ambos equipos; no se registra una entrada con una lambda manual.');

    const provider = getProvider();
    const [freshMatch, freshStats, freshIncidents] = await Promise.all([
      provider.getMatch(b.matchId).catch(() => null),
      provider.getMatchStats(b.matchId).catch(() => null),
      provider.getMatchIncidents(b.matchId).catch(() => null),
    ]);
    if (freshMatch) {
      repos.upsertMatch(freshMatch);
      match = repos.getMatch(b.matchId);
    }
    if (match.status !== 'inprogress') throw new ApiError(422, 'El proveedor ya no reporta el encuentro como partido en curso.');
    if (freshStats?.available) repos.saveStats(b.matchId, freshStats, { source: provider.name });
    if (Array.isArray(freshIncidents)) repos.saveIncidents(b.matchId, freshIncidents);

    const storedStats = repos.statsFor(b.matchId);
    if (!storedStats?.available) throw new ApiError(422, 'No hay estadísticas LIVE utilizables para verificar esta entrada.');
    const statAge = nowSec() - storedStats.fetched_at;
    if (statAge > 120) throw new ApiError(422, 'Las estadísticas guardadas tienen más de 120 segundos. Actualiza el partido antes de registrar.');

    const stats = {
      available: true,
      homeCorners: storedStats.home_corners, awayCorners: storedStats.away_corners,
      homeYellow: storedStats.home_yellow, awayYellow: storedStats.away_yellow,
      homeRed: storedStats.home_red, awayRed: storedStats.away_red,
      homeShots: storedStats.home_shots, awayShots: storedStats.away_shots,
      homeSot: storedStats.home_sot, awaySot: storedStats.away_sot,
      homePossession: storedStats.home_possession, awayPossession: storedStats.away_possession,
      homeFouls: storedStats.home_fouls, awayFouls: storedStats.away_fouls,
      homeXg: storedStats.home_xg, awayXg: storedStats.away_xg,
    };
    const trustedInput = {
      ...clientInput,
      matchId: b.matchId,
      minute: freshMatch?.liveMinute ?? clientInput.minute,
      minuteEstimated: freshMatch?.minuteEstimated ?? true,
      homeGoals: match.home_goals, awayGoals: match.away_goals,
      baselineLambdas: forecast.output.lambdas, baselineManual: false,
      baselineCounts: {
        corners: forecast.output.corners?.expected ?? null,
        cards: forecast.output.cards?.expected ?? null,
      },
      stats, incidents: repos.incidentsFor(b.matchId), observedAt: storedStats.fetched_at,
    };
    const analysis = analyzeLive(trustedInput);
    const candidate = analysis.entries?.find((e) => e.market === b.market && e.selection === b.selection && Number(e.line) === Number(b.line || 0));
    if (!candidate || candidate.status !== 'CANDIDATE') throw new ApiError(422, 'Esta selección ya no cumple los filtros mínimos con el marcador y las estadísticas verificadas; no se registra.');
    const result = repos.createLiveEntry({
      matchId: b.matchId, minute: analysis.minute, homeGoals: analysis.score.home, awayGoals: analysis.score.away,
      market: candidate.market, selection: candidate.selection, line: candidate.line, odds: candidate.odds,
      probability: candidate.probability, edge: candidate.edge, expectedValue: candidate.expectedValue,
      qualityScore: candidate.qualityScore, stakeUnits, snapshot: analysis,
    });
    return { entry: result, note: 'Seguimiento registrado en modo papel; no se realizó ninguna apuesta.' };
  }],
  ['POST', '/live/entries/:id/settle', ({ params, body }) => {
    const outcome = body?.result;
    if (!['won', 'lost', 'void'].includes(outcome)) throw new ApiError(400, 'Resultado debe ser won, lost o void.');
    const entry = services.getRepos().settleLiveEntry(Number(params.id), outcome);
    if (!entry) throw new ApiError(404, 'Entrada no encontrada o ya liquidada');
    return { entry };
  }],

  // ---- acciones (tareas en segundo plano)
  ['POST', '/collect', ({ query, body }) => {
    const date = dateOf(query, body);
    const r = jobs.start('collect', async (progress) => {
      const collected = await services.collect(date, progress);
      const forecasted = services.forecast(date);
      return { collected, forecasted };
    });
    return { status: r.alreadyRunning ? 409 : 202, body: r };
  }],
  ['POST', '/forecast', ({ query, body }) => services.forecast(dateOf(query, body))],
  ['POST', '/settle', () => ({ status: 202, body: jobs.start('settle', async () => ({ settled: await services.settle(), learned: services.learn() })) })],
  ['POST', '/learn', () => services.learn()],
  ['GET', '/jobs', () => jobs.list()],
  ['GET', '/jobs/:id', ({ params }) => {
    const j = jobs.get(params.id);
    if (!j) throw new ApiError(404, 'Job no encontrado');
    return j;
  }],
];

/** Compila '/forecasts/:matchId' → { regex, keys } */
const compiled = routes.map(([method, path, handler]) => {
  const keys = [];
  const regex = new RegExp(`^${path.replace(/:(\w+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; })}$`);
  return { method, path, regex, keys, handler };
});

/**
 * Despacha una petición. Devuelve { status, body }. Los manejadores pueden devolver
 * directamente el cuerpo (status 200) o { status, body } explícito.
 */
async function dispatch(method, pathname, query = {}, body = null) {
  for (const r of compiled) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try {
      const out = await r.handler({ params, query, body });
      if (out && typeof out === 'object' && 'status' in out && 'body' in out && Object.keys(out).length === 2) return out;
      return { status: 200, body: out };
    } catch (err) {
      return { status: err.status || 500, body: { error: err.message || 'Error interno' }, error: err };
    }
  }
  return { status: 404, body: { error: 'Ruta no encontrada' } };
}

module.exports = { dispatch, routes, ApiError };
