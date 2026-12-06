'use strict';
/**
 * Rankings del día a partir de los pronósticos guardados (solo status 'ok').
 * Cada entrada incluye probabilidad, índice de confianza y calidad del dato.
 */
const { round } = require('../lib/math');
const { label } = require('./markets');
const { marginal,jointProbability } = require('./combinations');
const { rankIndex, grade } = require('./confidence');
const { legKey } = require('./markets');

/** Confianza 0–100 de una selección: la calculada en el pronóstico o, en pronósticos antiguos, la calidad del dato. */
function legScore(f, leg) {
  return f.output.legConfidence?.[legKey({ ...leg, line: leg.line ?? 0 })] ?? f.quality.score;
}

/** Total esperado del modelo para córners/tarjetas y tamaño de muestra usado. */
function expectedTotal(f, market) {
  const label = market === 'CORNERS' ? 'córners' : 'tarjetas';
  const model = market === 'CORNERS' ? f.output?.corners : f.output?.cards;
  if (model?.available && Number.isFinite(model.expected)) {
    return { total: model.expected, n: Math.min(model.homeN ?? 0, model.awayN ?? 0), label };
  }
  const h = f.inputs?.profiles?.home, a = f.inputs?.profiles?.away;
  const key = market === 'CORNERS' ? 'corners' : 'cards';
  if (Number.isFinite(h?.[key]?.for) && Number.isFinite(a?.[key]?.for)) {
    return { total: h[key].for + a[key].for, n: Math.min(h[key].n ?? 0, a[key].n ?? 0), label };
  }
  return null;
}

/**
 * Señales de fiabilidad que no están en la probabilidad: resultados extremos
 * recientes, λ total muy alto, ausencia de xG con muestra corta, probabilidad
 * en el tramo >90% (históricamente el peor calibrado) y líneas de córners/tarjetas
 * pegadas al promedio. No altera la probabilidad; solo etiqueta el pick para que
 * «Top confianza» pueda excluirlo.
 */
function reliabilityFor(f, leg, p, score) {
  const flags = [];
  const quality = f.quality?.score ?? 0;
  if (quality < 60) flags.push({ code: 'datos_insuficientes', level: 'high', text: `Calidad de datos ${quality}/100` });
  if (Number.isFinite(score) && score < 60) flags.push({ code: 'confianza_baja', level: 'high', text: `Confianza ${score}/100` });
  const lambdas = f.inputs?.lambdasBase;
  const total = lambdas && Number.isFinite(lambdas.home) && Number.isFinite(lambdas.away) ? lambdas.home + lambdas.away : null;
  if (total !== null && total > 4.5) flags.push({ code: 'lambda_extrema', level: 'medium', text: `λ total ${total.toFixed(2)} (>4,5)` });
  const profiles = [f.inputs?.profiles?.home, f.inputs?.profiles?.away].filter(Boolean);
  const extremes = [];
  for (const side of ['home', 'away']) {
    for (const m of (f.inputs?.profiles?.[side]?.matches || []).slice(0, 5)) {
      if (!Number.isFinite(m.gf) || !Number.isFinite(m.ga) || Math.abs(m.gf - m.ga) < 4) continue;
      const opponent = m.opponentName || 'rival sin registrar';
      const date = Number.isFinite(m.startTime) ? require('../lib/dates').localDate(m.startTime) : 'fecha sin registrar';
      const alt = marginal({ probabilities: f.output.outlierScenarios?.[m.matchId] }, leg);
      const delta = (alt - p) * 100;
      const effect = Number.isFinite(alt) ? `Peso temporal al 50% en ataque, defensa y xG: ${(p*100).toFixed(2)}% → ${(alt*100).toFixed(2)}% (${delta >= 0 ? '+' : ''}${delta.toFixed(2)} pp).` : 'Sensibilidad sin registrar en esta versión.';
      extremes.push(`${f.output.match?.[side] || side} ${m.gf}–${m.ga} contra ${opponent} (${date}). ${effect}`);
    }
  }
  if (extremes.length) flags.push({ code: 'resultado_extremo', level: 'medium', text: extremes.join(' ') });
  if (profiles.some((x) => (x.xg?.n ?? 0) === 0 && (x.n ?? 0) < 20)) {
    flags.push({ code: 'sin_xg', level: 'low', text: 'Sin xG y muestra corta' });
  }
  // El tramo >90% fue el peor calibrado de la muestra (2/4). No se presenta como fiable.
  if (p >= 0.90) flags.push({ code: 'probabilidad_extrema', level: 'high', text: 'Probabilidad ≥90%: alerta exploratoria, muestra histórica limitada' });
  // Líneas de córners/tarjetas: si la línea está pegada al promedio reciente, el mercado
  // es mucho más sensible a la muestra y al árbitro que a la probabilidad del modelo.
  if (leg.market === 'CORNERS' || leg.market === 'CARDS') {
    if (leg.market === 'CARDS') {
      flags.push({ code: 'arbitro_no_modelado', level: 'medium', text: 'El modelo no incorpora el árbitro; el total de tarjetas depende de su criterio' });
    }
    const expected = expectedTotal(f, leg.market);
    if (expected && Number.isFinite(Number(leg.line))) {
      const distance = Math.abs(Number(leg.line) - expected.total);
      if (distance <= 1.5) {
        flags.push({ code: 'linea_cerca_promedio', level: 'high', text: `Línea ${leg.line} cerca del promedio ${expected.total.toFixed(1)} de ${expected.label}` });
      } else if (distance <= 2.5) {
        flags.push({ code: 'linea_cerca_promedio', level: 'medium', text: `Línea ${leg.line} a ${distance.toFixed(1)} del promedio ${expected.total.toFixed(1)} de ${expected.label}` });
      }
      if (expected.n < 5) {
        flags.push({ code: 'muestra_mercado_corta', level: 'high', text: `Solo ${expected.n} partido${expected.n === 1 ? '' : 's'} con datos de ${expected.label}: promedio poco fiable` });
      } else if (expected.n < 10) {
        flags.push({ code: 'muestra_mercado_corta', level: 'medium', text: `${expected.n} partidos con datos de ${expected.label}` });
      }
    }
  }
  const penalty = flags.reduce((s, x) => s + (x.level === 'high' ? 25 : x.level === 'medium' ? 15 : 10), 0);
  return { flags, score: Math.max(0, 100 - penalty), reliable: !flags.some((x) => x.level === 'high') && penalty < 30 };
}

function entry(f, leg, extra = {}) {
  const o = f.output;
  const p = marginal(o, leg);
  const score = legScore(f, leg);
  const reliability = reliabilityFor(f, leg, p, score);
  const raw = o.rawProbabilities;
  const independent = ['CORNERS', 'CARDS'].includes(leg.market);
  const applied = o.calibratedMarkets?.includes(independent ? leg.market : '1X2');
  let original;
  if (applied && raw) {
    const g = raw['1X2'];
    const originalMarkets = { ...raw, DC: g && { '1X': g[1]+g.X, X2: g.X+g[2], 12: g[1]+g[2] },
      BTTS: Number.isFinite(raw.BTTS?.yes) ? { yes: raw.BTTS.yes, no: 1-raw.BTTS.yes } : null,
      CORNERS: { over: raw.CORNERS }, CARDS: { over: raw.CARDS } };
    original = marginal({ probabilities: originalMarkets }, leg);
  }
  return {
    matchId: o.match.id, forecastId:f.id??null, modelVersion:f.modelVersion??null, issuedAt:f.createdAt??null, match: `${o.match.home} vs ${o.match.away}`, tournament: o.match.tournament, startTime: o.match.startTime,
    market: leg.market, selection: leg.selection, line: leg.line ?? 0, label: label(leg, { home: o.match.home, away: o.match.away }),
    probability: round(p), confidence: round(rankIndex(p, score)), confidenceScore: score, confidenceGrade: grade(score), quality: f.quality.grade, qualityScore: f.quality.score,
    originalProbability: original, marketRecord: f.marketRecord?.[leg.market],
    reliability, reliable: reliability.reliable, riskFlags: reliability.flags.map((x) => x.text),
    ...extra,
  };
}

function topBy(forecasts, leg, n = 10) {
  return forecasts
    .filter((f) => marginal(f.output, leg) != null)
    .map((f) => entry(f, leg))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, n);
}

function buildRankings(allForecasts, n = 10) {
  const forecasts = allForecasts.filter((f) => f.output?.status === 'ok');
  const confidenceAll = forecasts
    .filter((f) => f.output.pick)
    .map((f) => entry(f, f.output.pick))
    .sort((a, b) => b.confidence - a.confidence);
  const confidence = confidenceAll.slice(0, n);
  const confidenceReliable = confidenceAll.filter((x) => x.reliable).slice(0, n);
  const confidenceExcluded = confidenceAll.filter((x) => !x.reliable).slice(0, n);

  const value = forecasts
    .flatMap((f) => (f.output.value || []).filter((v) => (v.accepted ?? v.ev > 0) && v.ev > 0).map((v) => entry(f, v, { odds: v.odds, ev: v.ev, edge: v.edge ?? null, stake: v.stake ?? null, kellyQuarter: v.kellyFractional ?? v.kellyQuarter })))
    .sort((a, b) => b.ev - a.ev)
    .slice(0, n);

  const combinations = forecasts
    .flatMap((f) => (f.output.combinations || []).slice(0, 1).map(c=>({...c,...jointProbability(f.output,c.legs||c.individual||[])})).filter(c=>c.available).map((c) => ({
      matchId: f.output.match.id, match: `${f.output.match.home} vs ${f.output.match.away}`, tournament: f.output.match.tournament,
      startTime: f.output.match.startTime, label: c.label, legs: c.individual, probability: round(c.joint), risk: c.risk,
      fairOdds: round(c.fairOdds, 2), confidence: round(rankIndex(c.joint, f.output.confidence?.score ?? f.quality.score)), confidenceScore: f.output.confidence?.score ?? f.quality.score, quality: f.quality.grade, assumptions: c.assumptions, dependency:c.dependency, bounds:c.bounds, probabilityKind:c.probabilityKind,
    })))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, n);

  return {
    confidence,
    confidenceReliable,
    confidenceExcluded,
    value,
    combinations,
    btts: topBy(forecasts, { market: 'BTTS', selection: 'yes', line: 0 }, n),
    over: topBy(forecasts, { market: 'OU', selection: 'over', line: 2.5 }, n),
    under: topBy(forecasts, { market: 'OU', selection: 'under', line: 2.5 }, n),
    corners: topBy(forecasts, { market: 'CORNERS', selection: 'over', line: 8.5 }, n),
    cards: topBy(forecasts, { market: 'CARDS', selection: 'over', line: 3.5 }, n),
    meta: { forecasts: forecasts.length, withOdds: forecasts.filter((f) => f.quality.oddsAvailable).length },
  };
}

// All computable selections, not only the main pick or a fixed top N.
// The score is metadata, not a calibrated probability or an instruction to place a bet.
function opportunitiesFor(f){
  const o=f?.output,p=o?.probabilities;
  if(o?.status!=='ok'||!p)return [];
  const legs=[];
  const add=(market,selection,line=0)=>legs.push({market,selection,line});
  for(const [market,choices] of [['1X2',['1','X','2']],['DC',['1X','X2','12']],['BTTS',['yes','no']]])for(const selection of choices)add(market,selection);
  for(const market of ['OU','CORNERS','CARDS'])for(const line of Object.keys(p[market]?.over||{})){add(market,'over',Number(line));add(market,'under',Number(line));}
  for(const side of ['home','away'])for(const line of Object.keys(p.TEAM_OU?.[side]||{}))add('TEAM_OU',side,Number(line));
  const values=new Map((o.value||[]).map(v=>[legKey(v),v]));
  return legs.map(leg=>{
    const probability=marginal(o,leg);
    if(!Number.isFinite(probability)||probability<0||probability>1)return null;
    const v=values.get(legKey(leg)),score=o.legConfidence?.[legKey(leg)];
    return {...leg,label:label(leg,{home:o.match.home,away:o.match.away}),probability,confidenceScore:Number.isFinite(score)?score:null,isMain:!!o.pick&&legKey(o.pick)===legKey(leg),odds:Number.isFinite(v?.odds)?v.odds:null,ev:Number.isFinite(v?.ev)?v.ev:null,discardReason:v?.discardReason??null};
  }).filter(Boolean).sort((a,b)=>b.probability-a.probability||a.market.localeCompare(b.market)||a.line-b.line);
}
module.exports = { buildRankings, opportunitiesFor };
