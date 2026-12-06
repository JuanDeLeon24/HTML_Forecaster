'use strict';
/**
 * Auditoría de los picks principales (una selección por partido, última versión
 * anterior al inicio). A diferencia de las métricas sobre todas las filas, aquí
 * no hay selecciones complementarias: el % de acierto es el del pick que ve el
 * usuario en «Top confianza».
 */
const config = require('../config');
const { wilson } = require('./accuracyAudit');
const { grade, rankIndex } = require('../engine/confidence');

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayOf = (unix) => fmt.format(new Date(unix * 1000));

function summarize(rows) {
  const n = rows.length;
  if (!n) return { n: 0, wins: 0, losses: 0, hitRate: null, interval: null, meanProbability: null, calibrationGap: null, brier: null };
  const wins = rows.reduce((s, r) => s + (r.outcome === 1 ? 1 : 0), 0);
  const meanProbability = rows.reduce((s, r) => s + r.probability, 0) / n;
  const hitRate = wins / n;
  const brier = rows.reduce((s, r) => s + (r.probability - r.outcome) ** 2, 0) / n;
  return {
    n, wins, losses: n - wins, hitRate, interval: wilson(wins, n),
    meanProbability, calibrationGap: hitRate - meanProbability, brier,
  };
}

function group(rows, keyFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.entries()].map(([name, list]) => ({ name, ...summarize(list) }))
    .sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
}

function probabilityBucket(p) {
  // 5 puntos porcentuales; el tramo superior se etiqueta 95–100% (no 90–95%).
  const lo = p >= 0.95 ? 0.95 : Math.floor(p * 20) / 20;
  const hi = Math.min(1, lo + 0.05);
  return `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`;
}

function scoreOf(r) {
  return Number.isFinite(r.confidence_score) ? r.confidence_score : null;
}

/**
 * @param rows filas de repos.settledPredictions({ onlyPicks: true })
 * @param topN tamaño del «Top confianza» diario que se quiere auditar
 */
function auditPicks(rows, { topN = 5 } = {}) {
  const valid = rows.filter((r) => r.is_pick && (r.outcome === 0 || r.outcome === 1)
    && Number.isFinite(r.probability) && r.probability >= 0 && r.probability <= 1);
  const withScore = valid.filter((r) => scoreOf(r) !== null);

  const days = new Map();
  for (const r of valid) {
    const d = dayOf(r.start_time);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(r);
  }
  const topDaily = [...days.entries()].map(([date, list]) => {
    const sorted = list.slice().sort((a, b) => {
      const ia = rankIndex(a.probability, scoreOf(a) ?? 50);
      const ib = rankIndex(b.probability, scoreOf(b) ?? 50);
      return ib - ia;
    });
    const top = sorted.slice(0, topN);
    return { date, candidates: list.length, ...summarize(top), all: summarize(list) };
  }).sort((a, b) => (a.date < b.date ? 1 : -1));
  const topRows = topDaily.flatMap((d) => {
    const list = days.get(d.date);
    return list.slice().sort((a, b) => rankIndex(b.probability, scoreOf(b) ?? 50) - rankIndex(a.probability, scoreOf(a) ?? 50)).slice(0, topN);
  });

  return {
    ...summarize(valid),
    topN,
    topOverall: summarize(topRows),
    byConfidence: group(withScore, (r) => grade(scoreOf(r))),
    byProbability: group(valid, (r) => probabilityBucket(r.probability)),
    byMarket: group(valid, (r) => r.market),
    byDay: group(valid, (r) => dayOf(r.start_time)),
    topDaily,
    notes: [
      'Un pick por partido: la última versión del pronóstico creada antes del inicio.',
      'El IC95 es de Wilson; no corrige la dependencia entre partidos ni el sesgo de selección.',
      'La brecha de calibración es acierto observado − probabilidad media. Negativa = sobreconfianza.',
    ],
  };
}

module.exports = { auditPicks, summarize, probabilityBucket, dayOf };
