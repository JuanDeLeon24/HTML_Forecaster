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

/** Crea una línea base PREPARTIDO para un encuentro que ya está en curso.
 * El perfil se corta en la hora de inicio; nunca usa estadísticas del encuentro actual. */
function forecastLiveBaseline(matchId) {
  const repos = getRepos();
  const existing = repos.latestForecast(matchId);
  if (existing) return existing;
  const match = repos.getMatch(matchId);
  if (!match) return null;
  const params = getModelParams(repos);
  const ratings = computeRatings(repos.allFinishedMatches(match.start_time));
  const health = marketHealth(repos);
  const result = forecastMatch(match, { repos, ratings, params, health });
  if (result.status === 'invalid') return null;
  repos.saveForecast({
    matchId, modelVersion: config.model.version,
    params: { ensemble: result.output.models?.ensembleWeights ?? params.ensemble, rho: params.dixonColesRho,
      weightedFactors: params.weightedFactors, learned: params.learned, calibration: Object.keys(params.calibration || {}) },
    inputs: result.inputs, output: result.output, quality: result.quality,
    modelPredictions: result.modelPredictions, valueBets: result.valueBets,
  }, result.predictions || []);
  return repos.latestForecast(matchId);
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
