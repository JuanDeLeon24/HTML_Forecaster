'use strict';
/**
 * Manejadores de la API independientes del transporte. Los usa Express (servidor)
 * y también el enrutador en memoria de la versión de archivo único (standalone),
 * de modo que ambas versiones ejecutan exactamente la misma lógica.
 */
const config = require('../config');
const services = require('../services');
const jobs = require('../lib/jobs');
const { getProvider } = require('../providers');
const { refreshLive } = require('../collectors/live');
const { analyzeLive } = require('../engine/live');
const { evaluateValue } = require('../engine/valueBets');
const { marginal } = require('../engine/combinations');
const { sendWhatsApp, buildTopMessage } = require('../lib/whatsapp');
const { isIsoDate, today, nowSec, localDate, shiftDate } = require('../lib/dates');
const { buildRankings } = require('../engine/ranking');
const { jointProbability } = require('../engine/combinations');
const { fullReport, monitoring } = require('../validation/metrics');
const { runBacktests } = require('../backtesting');
const { collect1X2, blendLoss } = require('../learning/weights');
const { detectDrift } = require('../learning/walkForward');
const { label } = require('../engine/markets');
const { getModelParams } = require('../learning/params');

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

/**
 * Fecha cercana (±21 días) que sí tiene partidos guardados, para no dejar la pantalla
 * vacía cuando el día elegido no tiene fútbol. En empate gana la fecha futura.
 */
function nearestDateWithMatches(repos, date) {
  const [from] = services.dayRange(shiftDate(date, -21));
  const [, to] = services.dayRange(shiftDate(date, 22));
  const counts = new Map();
  for (const t of repos.matchTimesBetween(from, to)) {
    const d = localDate(t);
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  const distance = (d) => Math.abs(Date.parse(d) - Date.parse(date));
  const candidates = [...counts.entries()]
    .filter(([d]) => d !== date)
    .map(([d, count]) => ({ date: d, count }))
    .sort((a, b) => distance(a.date) - distance(b.date) || (a.date < b.date ? 1 : -1));
  return candidates[0] ?? null;
}

const routes = [
  ['GET', '/health', () => {
    const repos = services.getRepos();
    return { ok: true, version: config.model.version, provider: config.provider, fallbackProvider: config.fallbackProvider ?? null, timezone: config.timezone, standalone: !!config.standalone, whatsapp: !!config.whatsapp?.enabled, whatsappWebTo: config.whatsapp?.webTo ?? null, counts: repos.counts(), needsBootstrap: repos.counts().finished < 500, lastRuns: repos.lastRuns(5), now: nowSec() };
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
    return { date, timezone: config.timezone, count: matches.length, matches, nearest: nearestDateWithMatches(repos, date) };
  }],

  ['GET', '/forecasts/:matchId', ({ params }) => {
    const repos = services.getRepos();
    const matchId = params.matchId;
    const match = repos.getMatch(matchId);
    if (!match) throw new ApiError(404, 'Partido no encontrado');
    const f = repos.latestForecast(matchId);
    const predictions = f ? repos.predictionsForForecast(f.id).map((p) => ({ ...p, label: label(p, { home: match.home_name, away: match.away_name }) })) : [];
    return { match, forecast: f, predictions, odds: repos.oddsFor(match.id), incidents: repos.incidentsFor(match.id), stats: repos.statsFor(match.id), modelPredictions: f && repos.modelPredictionsFor ? repos.modelPredictionsFor(f.id) : [] };
  }],

  ['GET', '/rankings', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const rk = buildRankings(repos.forecastsBetween(from, to), Number(query.limit) || 10);
    // El ranking de valor refleja la decisión final guardada (incluye el límite de exposición diaria)
    const accepted = new Set(repos.valueBetsBetween(from, to).filter((v) => v.accepted).map((v) => `${v.match_id}|${v.market}|${v.selection}|${v.line}`));
    rk.value = rk.value.filter((v) => accepted.has(`${v.matchId}|${v.market}|${v.selection}|${v.line}`));
    return { date, ...rk };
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

  /** Todas las predicciones (abiertas y cerradas) con su estado claro para trazabilidad y exportación. */
  ['GET', '/predictions', ({ query }) => {
    const repos = services.getRepos();
    const from = fromOf(query.from);
    const to = toOf(query.to);
    const market = query.market || undefined;
    const tournamentId = query.tournament || undefined;
    const teamId = query.team || undefined;

    // Predicciones liquidadas (ya tienen resultado)
    const settled = repos.settledPredictions({ from, to, market, tournamentId, teamId, onlyPicks: query.onlyPicks === '1' });
    // Partidos abiertos con predicciones pendientes
    const openMatches = repos.openPredictionMatches(to ? to : 2 ** 31);
    const openMatchIds = new Set(openMatches.map((m) => m.id));

    // Para cada partido abierto, obtener sus predicciones pendientes
    const openPredictions = [];
    for (const m of openMatches) {
      const preds = repos.openPredictionsFor(m.id);
      for (const p of preds) {
        if (query.market && p.market !== query.market) continue;
        openPredictions.push({
          forecastId: p.forecast_id,
          matchId: m.id,
          startTime: m.start_time,
          status: m.status,
          tournament: m.tournament_name,
          match: `${m.home_name} vs ${m.away_name}`,
          score: null,
          market: p.market,
          selection: p.selection,
          line: p.line,
          probability: p.probability,
          outcome: null,
          outcomeLabel: 'pendiente',
          void: p.void,
          createdAt: p.created_at,
        });
      }
    }

    // Mapear predicciones liquidadas con estado claro
    const settledList = settled.map((p) => {
      const outcomeLabel = p.outcome === 1 ? 'acertada' : p.outcome === 0 ? 'fallada' : 'anulada';
      return {
        forecastId: p.forecast_id,
        matchId: p.match_id,
        startTime: p.start_time,
        status: 'finished',
        tournament: p.tournament_name,
        match: p.match_id, // se completa abajo si hay match info
        score: null,
        market: p.market,
        selection: p.selection,
        line: p.line,
        probability: p.probability,
        outcome: p.outcome,
        outcomeLabel,
        void: p.void,
        createdAt: p.created_at,
        settledAt: p.settled_at,
      };
    });

    // Para obtener nombres de equipos y scores de los partidos liquidad
    const allMatchIds = new Set([...settled.map((s) => s.match_id), ...openPredictions.map((p) => p.matchId)]);
    const matchInfo = {};
    for (const mid of allMatchIds) {
      const m = repos.getMatch(mid);
      if (m) {
        matchInfo[mid] = {
          match: `${m.home_name} vs ${m.away_name}`,
          score: m.home_goals !== null && m.away_goals !== null ? `${m.home_goals}-${m.away_goals}` : null,
          startTime: m.start_time,
          tournament: m.tournament_name,
        };
      }
    }

    const all = [...settledList, ...openPredictions].map((p) => {
      const info = matchInfo[p.match_id || p.matchId] || {};
      return {
        forecastId: p.forecast_id,
        matchId: p.match_id || p.matchId,
        startTime: info.startTime || p.start_time || p.startTime,
        status: info.status || p.status,
        tournament: info.tournament || p.tournament,
        match: info.match || p.match,
        score: info.score || p.score,
        market: p.market,
        selection: p.selection,
        line: p.line,
        probability: p.probability,
        outcome: p.outcome,
        outcomeLabel: p.outcomeLabel || (p.outcome === 1 ? 'acertada' : p.outcome === 0 ? 'fallada' : 'pendiente'),
        void: p.void,
        createdAt: p.createdAt,
        settledAt: p.settledAt,
      };
    });

    // Ordenar por fecha de creación descendente
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const stats = {
      total: all.length,
      pendientes: all.filter((p) => p.outcome === null).length,
      acertadas: all.filter((p) => p.outcome === 1).length,
      falladas: all.filter((p) => p.outcome === 0).length,
      anuladas: all.filter((p) => p.void === 1).length,
    };
    stats.precision = stats.acertadas + stats.falladas > 0 ? (stats.acertadas / (stats.acertadas + stats.falladas)) * 100 : null;

    return { predictions: all, stats, counts: repos.counts() };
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

  ['GET', '/live', async ({ query }) => {
    const date = dateOf(query);
    const repos = services.getRepos();
    let refreshed = null;
    let refreshError = null;
    try { refreshed = (await refreshLive({ provider: getProvider(), repos, date })).summary; } catch (err) { refreshError = err.message; }
    const [from, to] = services.dayRange(date);
    const matches = repos.matchesBetween(from, to).filter((m) => m.status === 'inprogress').map((m) => {
      const forecast = repos.latestForecast(m.id);
      return { match: m, stats: repos.statsFor(m.id), live: analyzeLive(m, repos.statsFor(m.id), repos.incidentsFor(m.id), forecast?.output) };
    });
    return { date, count: matches.length, refreshed, refreshError, matches };
  }],

  /** Colocar una apuesta en vivo (live betting) durante un partido en curso. */
  ['POST', '/live-bet', async ({ query, body }) => {
    const repos = services.getRepos();
    const { matchId, market, selection, line, stake } = body || {};
    if (!matchId || !market || !selection || !stake || stake <= 0) {
      throw new ApiError(400, 'Se requieren: matchId, market, selection, stake (>0)');
    }
    const match = repos.getMatch(matchId);
    if (!match) throw new ApiError(404, 'Partido no encontrado');
    if (match.status !== 'inprogress') throw new ApiError(400, 'El partido no está en vivo');
    const forecast = repos.latestForecast(match.id);
    if (!forecast || forecast.output.status !== 'ok') {
      throw new ApiError(400, 'No hay pronóstico disponible para este partido');
    }
    const stats = repos.statsFor(match.id);
    const incidents = repos.incidentsFor(match.id);
    const now = Math.floor(Date.now() / 1000);
    const live = analyzeLive(match, stats, incidents, forecast.output, now);
    if (!live.probabilities) throw new ApiError(400, 'No se pudieron calcular probabilidades en vivo');

    // Calcular probabilidad del modelo para la selección elegida
    const leg = { market, selection, line: Number(line ?? 0) };
    const p = marginal(live.probabilities, leg);
    if (!Number.isFinite(p) || p <= 0 || p >= 1) {
      throw new ApiError(400, 'Selección no válida para este mercado en vivo');
    }

    // Buscar cuota del mercado si existe (odds guardadas)
    const oddsRows = repos.oddsFor(match.id);
    const oddRow = oddsRows.find((o) => o.market === market && o.selection === selection && (o.line ?? 0) === (Number(line ?? 0)));
    const decimalOdds = oddRow?.decimal_odds ?? null;
    if (!decimalOdds || decimalOdds <= 1) {
      // Si no hay cuota guardada, calcular cuota justa desde probabilidad del modelo con un margen asumido
      const fairOdds = 1 / p;
      const assumedOverround = 0.05; // 5% margen de la casa
      const decimalOddsCalc = fairOdds / (1 - assumedOverround / 2);
      // Usar la cuota justa como referencia pero marcar como estimada
    }
    const oddsToUse = decimalOdds ?? (1 / p) / (1 - 0.025);

    const impliedProb = 1 / oddsToUse;
    const edge = p - impliedProb;
    const ev = p * oddsToUse - 1;
    const b = oddsToUse - 1;
    const kelly = b > 0 ? Math.max(0, (b * p - (1 - p)) / b) : 0;
    const kellyFractional = kelly * config.model.kellyFraction;
    const suggestedStake = Math.min(config.model.bankroll * kellyFractional, config.model.bankroll * config.model.maxStakePct);

    // Validar que el stake solicitado no exceda el bankroll disponible
    const openBets = repos.openLiveBetsAll();
    const openStake = openBets.reduce((s, b) => s + (b.stake ?? 0), 0);
    const remainingBankroll = config.model.bankroll - openStake;
    if (stake > remainingBankroll) {
      throw new ApiError(400, `Stake excede el bankroll disponible en vivo (${remainingBankroll.toFixed(2)} u)`);
    }

    const betId = repos.saveLiveBet({
      matchId, market, selection, line: Number(line ?? 0), odds: oddsToUse,
      liveOdds: decimalOdds ?? null, modelProbability: p, impliedProbability: impliedProb,
      edgePercent: edge, expectedValue: ev, kellyFraction: kellyFractional,
      stake, confidenceScore: Math.round(p * 100), minute: live.minute ?? 0,
      homeGoalsAtBet: match.home_goals ?? null, awayGoalsAtBet: match.away_goals ?? null,
    });

    return {
      status: 201,
      body: {
        betId: Number(betId.lastInsertRowid),
        matchId, market, selection, line: Number(line ?? 0),
        odds: oddsToUse, probability: p, impliedProbability: impliedProb,
        edgePercent: edge, expectedValue: ev, kellyFraction: kellyFractional,
        stake, confidenceScore: Math.round(p * 100), minute: live.minute ?? 0,
        liveAnalysis: { minute: live.minute, score: live.score, probabilities: live.probabilities },
        message: 'Apuesta en vivo registrada',
      },
    };
  }],

  /** Listar apuestas en vivo abiertas (opcionalmente filtrar por partido). */
  ['GET', '/live-bets', ({ query }) => {
    const repos = services.getRepos();
    if (query.matchId) {
      return { matchId: query.matchId, bets: repos.liveBetsForMatch(query.matchId) };
    }
    return { bets: repos.openLiveBetsAll() };
  }],

  /** Liquidar una apuesta en vivo manualmente. */
  ['POST', '/live-bet/:id/settle', async ({ params, body }) => {
    const repos = services.getRepos();
    const { outcome, profit } = body || {};
    if (outcome === undefined || outcome === null) throw new ApiError(400, 'Se requiere outcome (1 o 0)');
    repos.settleLiveBet(Number(params.id), outcome, profit ?? 0);
    return { ok: true, betId: Number(params.id), outcome, profit: profit ?? 0 };
  }],

  /** Texto del resumen para enviarlo desde WhatsApp Web (tu cuenta) sin APIs de pago. */
  ['GET', '/notify/preview', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const rk = buildRankings(repos.forecastsBetween(from, to), 10);
    const accepted = new Set(repos.valueBetsBetween(from, to).filter((v) => v.accepted).map((v) => `${v.match_id}|${v.market}|${v.selection}|${v.line}`));
    rk.value = rk.value.filter((v) => accepted.has(`${v.matchId}|${v.market}|${v.selection}|${v.line}`));
    return { date, text: buildTopMessage(rk, date), to: config.whatsapp?.webTo ?? null };
  }],

  ['POST', '/notify', async ({ query, body }) => {
    const date = dateOf(query, body);
    const [from, to] = services.dayRange(date);
    const rankings = buildRankings(services.getRepos().forecastsBetween(from, to), 10);
    const text = buildTopMessage(rankings, date);
    const result = await sendWhatsApp(text);
    return { sent: true, text, result };
  }],

  ['GET', '/export', ({ query }) => {
    const repos = services.getRepos();
    const esc = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const line = (arr) => arr.map(esc).join(',');
    let rows;
    if (query.type === 'value') {
      rows = [line(['fecha', 'partido', 'mercado', 'seleccion', 'linea', 'cuota', 'prob_modelo', 'prob_implicita', 'edge', 'ev', 'stake', 'confianza', 'aceptada', 'motivo', 'resultado', 'beneficio'])];
      for (const v of repos.valueBetsBetween(0, 2 ** 31)) rows.push(line([new Date(v.start_time * 1000).toISOString(), `${v.home_name} vs ${v.away_name}`, v.market, v.selection, v.line, v.odds, v.model_probability, v.bookmaker_probability, v.edge_percent, v.expected_value, v.stake, v.confidence_score, v.accepted, v.discard_reason, v.outcome, v.profit]));
    } else {
      // TODAS las predicciones: abiertas + liquidadas, con estado claro
      const from = fromOf(query.from);
      const to = toOf(query.to);
      const market = query.market || undefined;
      const tournamentId = query.tournament || undefined;
      const teamId = query.team || undefined;

      const settled = repos.settledPredictions({ from, to, market, tournamentId, teamId });
      const openMatches = repos.openPredictionMatches(to ? to : 2 ** 31);
      const openPreds = [];
      for (const m of openMatches) {
        const preds = repos.openPredictionsFor(m.id);
        for (const p of preds) {
          if (market && p.market !== market) continue;
          openPreds.push({ ...p, matchId: m.id, startTime: m.start_time, home_name: m.home_name, away_name: m.away_name, tournament_name: m.tournament_name });
        }
      }

      const allMatchIds = new Set([...settled.map((s) => s.match_id || s.match_id), ...openPreds.map((p) => p.matchId)]);
      const matchInfo = {};
      for (const mid of allMatchIds) {
        if (!mid) continue;
        const m = repos.getMatch(mid);
        if (m) matchInfo[mid] = { match: `${m.home_name} vs ${m.away_name}`, score: m.home_goals !== null && m.away_goals !== null ? `${m.home_goals}-${m.away_goals}` : null, tournament: m.tournament_name };
      }

      const all = [...settled, ...openPreds].map((p) => {
        const mid = p.match_id || p.matchId;
        const startTime = p.start_time || p.startTime;
        const info = matchInfo[mid] || {};
        const outcomeLabel = p.outcome === 1 ? 'ACERTADA' : p.outcome === 0 ? 'FALLADA' : p.void === 1 ? 'ANULADA' : 'PENDIENTE';
        return [
          new Date(startTime * 1000).toISOString(),
          info.match || `${p.home_name || ''} vs ${p.away_name || ''}`,
          p.tournament_name || info.tournament || '',
          p.market,
          p.selection,
          p.line,
          p.probability,
          p.raw_probability || p.probability,
          p.confidence_score,
          p.odds,
          p.is_pick ? 'SI' : 'NO',
          outcomeLabel,
          p.outcome === null ? '' : (p.outcome === 1 ? 'ACIERTO' : p.outcome === 0 ? 'FALLO' : 'ANULADA'),
        ];
      }).sort((a, b) => new Date(b[0]) - new Date(a[0]));

      rows = [line(['fecha', 'partido', 'torneo', 'mercado', 'seleccion', 'linea', 'probabilidad', 'prob_cruda', 'confianza', 'cuota', 'pick', 'estado', 'resultado'])];
      for (const r of all) rows.push(line(r));
    }
    return { type: query.type || 'predictions', filename: `html_forecaster_${query.type || 'predicciones'}.csv`, csv: rows.join('\n') };
  }],

  ['GET', '/teams', ({ query }) => services.getRepos().teamsSearch(String(query.q || ''))],

  ['GET', '/model', () => {
    const repos = services.getRepos();
    return { params: getModelParams(repos), learned: repos.allParams() };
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
  ['POST', '/bootstrap', () => {
    const r = jobs.start('bootstrap', (progress) => services.bootstrap(progress));
    return { status: r.alreadyRunning ? 409 : 202, body: r };
  }],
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
