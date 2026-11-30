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

function entry(f, leg, extra = {}) {
  const o = f.output;
  const p = marginal(o, leg);
  const score = legScore(f, leg);
  return {
    matchId: o.match.id, match: `${o.match.home} vs ${o.match.away}`, tournament: o.match.tournament, startTime: o.match.startTime,
    market: leg.market, selection: leg.selection, line: leg.line ?? 0, label: label(leg, { home: o.match.home, away: o.match.away }),
    probability: round(p), confidence: round(rankIndex(p, score)), confidenceScore: score, confidenceGrade: grade(score), quality: f.quality.grade, qualityScore: f.quality.score,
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
  const confidence = forecasts
    .filter((f) => f.output.pick)
    .map((f) => entry(f, f.output.pick))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, n);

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
