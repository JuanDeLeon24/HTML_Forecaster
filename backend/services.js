'use strict';
/**
 * Casos de uso de la aplicación (capa de aplicación de Clean Architecture).
 * API HTTP, CLI y planificador usan estas funciones; no contienen lógica de dominio propia.
 */
const config = require('./config');
const { getDb } = require('./database/db');
const { createRepositories } = require('./database/repositories');
const { getProvider } = require('./providers');
const { runDailyCollection } = require('./collectors');
const { runForecasts, forecastMatch, marketHealth } = require('./engine/forecast');
const { computeRatings } = require('./models/elo');
const { getModelParams } = require('./learning/params');
const { settlePending } = require('./validation/settle');
const { learnAll } = require('./learning/weights');
const { dayRange } = require('./lib/dates');

let repos = null;
function getRepos() {
  if (!repos) repos = createRepositories(getDb());
  return repos;
}
function setRepos(r) { repos = r; }

async function collect(date, onProgress, options = {}) {
  return runDailyCollection(date, { provider: getProvider(), repos: getRepos(), onProgress, options });
}

function forecast(date, opts = {}) {
  const [from, to] = dayRange(date);
  return runForecasts(from, to, { repos: getRepos(), ...opts });
}

/** Obtiene una referencia de modelo para LIVE sin insertar pronósticos retroactivos
 * en forecasts/predictions. Solo reutiliza un pronóstico regular creado antes del kickoff;
 * de lo contrario genera uno con datos históricos cortados en la hora de inicio. */
function forecastLiveBaseline(matchId) {
  const repos = getRepos();
  const match = repos.getMatch(matchId);
  if (!match) return null;

  const regular = repos.latestForecast(matchId);
  if (regular && regular.createdAt <= match.start_time) return regular;

  const existing = repos.latestLiveBaseline(matchId);
  if (existing) return existing;

  const params = getModelParams(repos);
  const ratings = computeRatings(repos.allFinishedMatches(match.start_time));
  const health = marketHealth(repos);
  const result = forecastMatch(match, { repos, ratings, params, health });
  if (result.status !== 'ok' || !result.output?.lambdas) return null;

  return repos.saveLiveBaseline({
    matchId,
    kickoffTime: match.start_time,
    modelVersion: config.model.version,
    params: {
      ensemble: result.output.models?.ensembleWeights ?? params.ensemble,
      rho: params.dixonColesRho,
      weightedFactors: params.weightedFactors,
      learned: params.learned,
      calibration: Object.keys(params.calibration || {}),
    },
    inputs: result.inputs,
    output: result.output,
    quality: result.quality,
  });
}

async function settle() { return settlePending({ provider: getProvider(), repos: getRepos() }); }

function learn() { return learnAll(getRepos()); }

/** Ciclo diario completo: liquidar → aprender → recolectar → pronosticar. */
async function daily(date, onProgress) {
  const settled = await settle();
  const learned = learn();
  const collected = await collect(date, onProgress);
  const forecasted = forecast(date);
  return { settled, learned, collected, forecasted };
}

module.exports = { getRepos, setRepos, dayRange, collect, forecast, forecastLiveBaseline, settle, learn, daily };
