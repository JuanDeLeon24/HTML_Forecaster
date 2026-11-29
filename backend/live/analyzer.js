'use strict';

/**
 * Motor LIVE: distribuciones condicionadas al marcador y tiempo restante.
 * Modelo heurístico Poisson residual; todavía no calibrado con backtests live.
 * No convierte datos ausentes en estadísticas supuestas.
 */
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const finite = (x) => x === null || x === undefined || x === '' ? null : (Number.isFinite(Number(x)) ? Number(x) : null);

function poisson(lambda, max = 12) {
  const p = Array(max + 1).fill(0);
  p[0] = Math.exp(-lambda);
  for (let k = 1; k <= max; k++) p[k] = p[k - 1] * lambda / k;
  p[max] += Math.max(0, 1 - p.reduce((a, b) => a + b, 0));
  return p;
}
function sum(p, from = 0) { return p.slice(from).reduce((a, b) => a + b, 0); }
function grade(score) { return score >= 85 ? 'A' : score >= 75 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'E'; }

function normalizeStats(raw = {}) {
  const out = {};
  for (const k of ['homeXg','awayXg','homeShots','awayShots','homeSot','awaySot','homeCorners','awayCorners','homePossession','awayPossession','homeRed','awayRed','homeYellow','awayYellow']) {
    out[k] = finite(raw[k]);
  }
  out.available = raw.available === true || Object.values(out).some((v) => v !== null);
  return out;
}

function convolve(a, b) {
  const out = Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  return out;
}
function getProbability(probabilities, market, selection, line = 0) {
  if (market === '1X2') return probabilities['1X2']?.[selection] ?? null;
  if (market === 'OU') return probabilities.OU?.[String(line)]?.[selection] ?? null;
  if (market === 'BTTS') return probabilities.BTTS?.[selection] ?? null;
  if (market === 'NEXT_GOAL') return probabilities.NEXT_GOAL?.[selection] ?? null;
  if (market === 'DC') return probabilities.DC?.[selection] ?? null;
  if (market === 'TEAM_OU') {
    const match = String(selection).match(/^(home|away)(?:_(over|under))?$/);
    if (!match) return null;
    return probabilities.TEAM_OU?.[match[1]]?.[String(line)]?.[match[2] || 'over'] ?? null;
  }
  if (market === 'CORNERS') return probabilities.CORNERS?.[String(line)]?.[selection] ?? null;
  if (market === 'CARDS') return probabilities.CARDS?.[String(line)]?.[selection] ?? null;
  return null;
}

function analyzeLive(input = {}) {
  const minute = finite(input.minute);
  const homeGoals = finite(input.homeGoals);
  const awayGoals = finite(input.awayGoals);
  const baseHome = finite(input.baselineLambdas?.home);
  const baseAway = finite(input.baselineLambdas?.away);
  const errors = [];
  if (minute === null || minute < 0 || minute > 120) errors.push('Minuto inválido (0–120).');
  if (homeGoals === null || awayGoals === null || homeGoals < 0 || awayGoals < 0 || !Number.isInteger(homeGoals) || !Number.isInteger(awayGoals)) errors.push('Marcador inválido.');
  if (baseHome === null || baseAway === null || baseHome <= 0 || baseAway <= 0 || baseHome > 5 || baseAway > 5) errors.push('Se necesitan lambdas prepartido válidas para ambos equipos (0–5).');
  if (errors.length) return { status: 'insufficient', errors, entries: [], probabilities: null };

  const stats = normalizeStats(input.stats);
  const incidents = Array.isArray(input.incidents) ? input.incidents : [];
  const isHalfTime = input.period === 'halftime' || input.period === 'HT';
  const remainingFraction = isHalfTime ? 0.5 : clamp((90 - minute) / 90, 0, 1);
  if (remainingFraction <= 0) {
    return { status: 'insufficient', errors: ['El tiempo reglamentario terminó. No se extrapola tiempo extra ni tanda de penales.'], entries: [], probabilities: null };
  }

  const baselineTotal = baseHome + baseAway;
  const baselineHomeShare = baseHome / baselineTotal;
  let homeShare = baselineHomeShare;
  let totalPace = 1;
  const factors = [];

  if (stats.homeXg !== null && stats.awayXg !== null) {
    const xgTotal = stats.homeXg + stats.awayXg;
    if (xgTotal > 0.05) {
      const xgShare = stats.homeXg / xgTotal;
      homeShare = 0.65 * homeShare + 0.35 * xgShare;
      if (minute >= 15) {
        const expectedXgToNow = baselineTotal * (minute / 90) * 0.92;
        const observedPace = clamp(xgTotal / Math.max(0.15, expectedXgToNow), 0.65, 1.45);
        totalPace = 0.65 + 0.35 * observedPace;
        factors.push({ key: 'xg_pace', label: 'Ritmo de xG', impact: observedPace - 1, evidence: 'xG ' + stats.homeXg.toFixed(2) + '–' + stats.awayXg.toFixed(2) });
      }
      factors.push({ key: 'xg_share', label: 'Distribución de xG', impact: xgShare - baselineHomeShare, evidence: Math.round(xgShare * 100) + '% del xG para local' });
    }
  }

  if (stats.homeSot !== null && stats.awaySot !== null && stats.homeSot + stats.awaySot > 0) {
    const share = stats.homeSot / (stats.homeSot + stats.awaySot);
    homeShare = 0.82 * homeShare + 0.18 * share;
    factors.push({ key: 'shots_on_target', label: 'Tiros a puerta', impact: share - baselineHomeShare, evidence: stats.homeSot + '–' + stats.awaySot });
  } else if (stats.homeShots !== null && stats.awayShots !== null && stats.homeShots + stats.awayShots > 0) {
    const share = stats.homeShots / (stats.homeShots + stats.awayShots);
    homeShare = 0.9 * homeShare + 0.1 * share;
    factors.push({ key: 'shots', label: 'Remates', impact: share - baselineHomeShare, evidence: stats.homeShots + '–' + stats.awayShots });
  }
  if (stats.homePossession !== null && stats.awayPossession !== null) {
    const total = stats.homePossession + stats.awayPossession;
    if (total > 0) homeShare = 0.94 * homeShare + 0.06 * (stats.homePossession / total);
  }

  const redHome = stats.homeRed ?? incidents.filter((i) => i.type === 'red_card' && i.side === 'home').length;
  const redAway = stats.awayRed ?? incidents.filter((i) => i.type === 'red_card' && i.side === 'away').length;
  if (redHome > 0) { homeShare *= 0.78 ** redHome; factors.push({ key: 'red_home', label: 'Expulsión local', impact: -0.12, evidence: redHome + ' roja(s)' }); }
  if (redAway > 0) { homeShare /= 0.78 ** redAway; factors.push({ key: 'red_away', label: 'Expulsión visitante', impact: 0.12, evidence: redAway + ' roja(s)' }); }
  homeShare = clamp(homeShare, 0.12, 0.88);

  const lateGameDampening = minute >= 80 ? 0.92 : 1;
  const remainingTotal = baselineTotal * remainingFraction * totalPace * lateGameDampening;
  const lambdaHome = clamp(remainingTotal * homeShare, 0.005, 3.5);
  const lambdaAway = clamp(remainingTotal * (1 - homeShare), 0.005, 3.5);
  const ph = poisson(lambdaHome), pa = poisson(lambdaAway);
  let pHome = 0, pDraw = 0, pAway = 0;
  for (let h = 0; h < ph.length; h++) for (let a = 0; a < pa.length; a++) {
    const diff = homeGoals + h - awayGoals - a;
    const p = ph[h] * pa[a];
    if (diff > 0) pHome += p; else if (diff === 0) pDraw += p; else pAway += p;
  }
  const probabilities = {
    '1X2': { '1': pHome, X: pDraw, '2': pAway },
    OU: {},
    BTTS: {
      yes: (homeGoals > 0 ? 1 : 1 - ph[0]) * (awayGoals > 0 ? 1 : 1 - pa[0]),
      no: 1 - (homeGoals > 0 ? 1 : 1 - ph[0]) * (awayGoals > 0 ? 1 : 1 - pa[0]),
    },
    NEXT_GOAL: {
      '1': lambdaHome + lambdaAway > 0 ? (1 - Math.exp(-(lambdaHome + lambdaAway))) * lambdaHome / (lambdaHome + lambdaAway) : 0,
      X: Math.exp(-(lambdaHome + lambdaAway)),
      '2': lambdaHome + lambdaAway > 0 ? (1 - Math.exp(-(lambdaHome + lambdaAway))) * lambdaAway / (lambdaHome + lambdaAway) : 0,
    },
  };
  probabilities.DC = { '1X': pHome + pDraw, X2: pDraw + pAway, '12': pHome + pAway };
  probabilities.TEAM_OU = { home: {}, away: {} };
  for (const line of [0.5, 1.5, 2.5, 3.5]) {
    const needHome = Math.floor(line - homeGoals) + 1;
    const needAway = Math.floor(line - awayGoals) + 1;
    probabilities.TEAM_OU.home[String(line)] = { over: needHome <= 0 ? 1 : sum(ph, needHome), under: needHome <= 0 ? 0 : 1 - sum(ph, needHome) };
    probabilities.TEAM_OU.away[String(line)] = { over: needAway <= 0 ? 1 : sum(pa, needAway), under: needAway <= 0 ? 0 : 1 - sum(pa, needAway) };
  }
  const totalGoalsDist = convolve(ph, pa);
  for (const line of [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]) {
    const target = Math.floor(line - homeGoals - awayGoals) + 1;
    const over = target <= 0 ? 1 : sum(totalGoalsDist, target);
    probabilities.OU[String(line)] = { over, under: 1 - over };
  }

  // Conteos LIVE: Poisson residual condicionado al total esperado prepartido y al ritmo observado.
  function countProjection(baselineExpected, observed, minuteNow, lines) {
    if (!Number.isFinite(baselineExpected) || baselineExpected <= 0 || !Number.isFinite(observed) || observed < 0) return null;
    const elapsed = clamp(minuteNow, 0, 90) / 90;
    const expectedSoFar = Math.max(0.25, baselineExpected * elapsed);
    const observedPace = observed / expectedSoFar;
    const paceWeight = 0.35 * clamp(minuteNow / 30, 0, 1);
    const shrinkPace = clamp(1 + paceWeight * (observedPace - 1), 0.70, 1.35);
    const remainingMean = Math.max(0.01, baselineExpected * remainingFraction * shrinkPace);
    const distribution = poisson(remainingMean, 30);
    const result = {};
    for (const line of lines) {
      const need = Math.floor(line - observed) + 1;
      const over = need <= 0 ? 1 : sum(distribution, need);
      result[String(line)] = { over, under: 1 - over };
    }
    return { observed, baselineExpected, remainingMean, projectedFinal: observed + remainingMean, paceFactor: shrinkPace, over: result };
  }
  const cornerObserved = stats.homeCorners !== null && stats.awayCorners !== null ? stats.homeCorners + stats.awayCorners : null;
  const cardObserved = stats.homeYellow !== null && stats.awayYellow !== null && stats.homeRed !== null && stats.awayRed !== null
    ? stats.homeYellow + stats.awayYellow + stats.homeRed + stats.awayRed : null;
  const cornerProjection = countProjection(finite(input.baselineCounts?.corners), cornerObserved, minute, [6.5,7.5,8.5,9.5,10.5,11.5,12.5]);
  const cardProjection = countProjection(finite(input.baselineCounts?.cards), cardObserved, minute, [2.5,3.5,4.5,5.5,6.5,7.5]);
  probabilities.CORNERS = cornerProjection ? cornerProjection.over : null;
  probabilities.CARDS = cardProjection ? cardProjection.over : null;
  const finalScores = [];
  for (let h = 0; h < ph.length; h++) for (let a = 0; a < pa.length; a++) finalScores.push({ home: homeGoals + h, away: awayGoals + a, probability: ph[h] * pa[a] });
  const topScorelines = finalScores.sort((a, b) => b.probability - a.probability).slice(0, 8);

  const now = Math.floor(Date.now() / 1000);
  const observedAt = finite(input.observedAt) ?? now;
  const age = Math.max(0, now - observedAt);
  const timestampInvalid = observedAt > now + 5;
  const statCount = ['homeXg','awayXg','homeShots','awayShots','homeSot','awaySot','homeCorners','awayCorners','homePossession','awayPossession'].filter((k) => stats[k] !== null).length;
  let qualityScore = 20;
  if (timestampInvalid) qualityScore = 0;
  if (age <= 45) qualityScore += 25; else if (age <= 90) qualityScore += 18; else if (age <= 180) qualityScore += 10; else if (age <= 300) qualityScore += 4;
  qualityScore += Math.round(Math.min(25, statCount * 2.5));
  if (stats.homeXg !== null && stats.awayXg !== null) qualityScore += 10;
  if (input.minuteEstimated !== true) qualityScore += 10;
  if (Array.isArray(input.incidents)) qualityScore += 5;
  qualityScore = timestampInvalid ? 0 : clamp(qualityScore, 0, 100);

  const oddsRows = Array.isArray(input.odds) ? input.odds : [];
  const noVig = new Map();
  const outcomeSets = {
    '1X2': ['1','X','2'], DC: ['1X','X2','12'], NEXT_GOAL: ['1','X','2'], BTTS: ['yes','no'],
    OU: ['over','under'], CORNERS: ['over','under'], CARDS: ['over','under'],
  };
  const priceGroups = new Map();
  for (const o of oddsRows) {
    const market = String(o.market), selection = String(o.selection), line = finite(o.line) ?? 0;
    const odds = finite(o.odds);
    const quoteAt = finite(o.observedAt);
    if (odds === null || odds <= 1 || quoteAt === null || quoteAt > now + 5 || now - quoteAt > 120) continue;
    let groupKey = market + '|' + line, normalizedSelection = selection, required = outcomeSets[market];
    if (market === 'TEAM_OU') {
      const teamSide = selection.match(/^(home|away)(?:_(over|under))?$/);
      if (!teamSide) continue;
      groupKey = market + '|' + teamSide[1] + '|' + line;
      normalizedSelection = teamSide[2] || 'over';
      required = ['over','under'];
    }
    if (!required || !required.includes(normalizedSelection)) continue;
    if (!priceGroups.has(groupKey)) priceGroups.set(groupKey, { required, rows: [] });
    priceGroups.get(groupKey).rows.push({ selection: normalizedSelection, odds });
  }
  for (const [key, group] of priceGroups) {
    const bySelection = new Map(group.rows.map((r) => [r.selection, r.odds]));
    if (!group.required.every((s) => bySelection.has(s))) continue;
    const overround = group.required.reduce((total, s) => total + 1 / bySelection.get(s), 0);
    for (const selection of group.required) noVig.set(key + '|' + selection, (1 / bySelection.get(selection)) / overround);
  }
  const entries = oddsRows.map((o) => {
    const odds = finite(o.odds);
    const line = finite(o.line) ?? 0;
    const p = getProbability(probabilities, String(o.market), String(o.selection), line);
    if (!Number.isFinite(odds) || odds <= 1 || p === null || p <= 0 || p >= 1) return null;
    const rawImplied = 1 / odds;
    const quoteObservedAt = finite(o.observedAt);
    const quoteAge = quoteObservedAt === null ? Infinity : Math.max(0, now - quoteObservedAt);
    const noVigKey = o.market === 'TEAM_OU' ? String(o.market) + '|' + String(o.selection).split('_')[0] + '|' + line + '|' + (String(o.selection).split('_')[1] || 'over') : String(o.market) + '|' + line + '|' + String(o.selection);
    const hasComparableMarketPrices = noVig.has(noVigKey);
    const implied = noVig.get(noVigKey) ?? rawImplied;
    const edge = p - implied;
    const ev = p * odds - 1;
    const kelly = clamp((p * odds - 1) / (odds - 1), 0, 1);
    const reasons = [];
    if (input.baselineManual === true) reasons.push('No existe un pronóstico prepartido verificado para este encuentro.');
    if (qualityScore < 65) reasons.push('Calidad de datos inferior a 65/100.');
    if (timestampInvalid) reasons.push('La marca de tiempo de los datos está en el futuro.');
    if (!hasComparableMarketPrices) reasons.push('Faltan todas las selecciones de este mercado para retirar el margen de la casa.');
    if (quoteObservedAt === null) reasons.push('La cuota no tiene marca de tiempo verificable.');
    else if (quoteObservedAt > now + 5) reasons.push('La marca de tiempo de la cuota está en el futuro.');
    else if (quoteAge > 120) reasons.push('La cuota tiene más de 120 segundos.');
    if (age > 120) reasons.push('Datos en vivo desactualizados (más de 120 segundos).');
    if (minute >= 85) reasons.push('Ventana de tiempo restante demasiado corta.');
    if (edge < 0.04) reasons.push('Ventaja estimada inferior a 4 puntos porcentuales.');
    if (ev < 0.03) reasons.push('Valor esperado inferior al 3%.');
    if (statCount < 4) reasons.push('Estadísticas en vivo insuficientes.');
    return { market: o.market, selection: o.selection, line, odds, probability: p, impliedProbability: implied, edge, expectedValue: ev,
      quarterKelly: kelly * 0.25, status: reasons.length ? 'NO_ENTRY' : 'CANDIDATE', reasons, qualityScore };
  }).filter(Boolean).sort((a, b) => b.expectedValue - a.expectedValue);

  const noEntryReasons = [];
  if (input.baselineManual === true) noEntryReasons.push('Sin modelo prepartido verificado: no se habilitan candidatas.');
  if (qualityScore < 65) noEntryReasons.push('Calidad de datos insuficiente.');
  if (timestampInvalid) noEntryReasons.push('La marca de tiempo de los datos está en el futuro.');
  if (oddsRows.some((o) => { const t = finite(o.observedAt); return t === null || t > now + 5 || now - t > 120; })) noEntryReasons.push('Una o más cuotas no tienen marca de tiempo válida o superan 120 segundos.');
  if (age > 120) noEntryReasons.push('Datos en vivo desactualizados (más de 120 segundos).');
  if (minute >= 85) noEntryReasons.push('Minuto demasiado avanzado para emitir una señal.');
  if (!oddsRows.length) noEntryReasons.push('Añade cuotas actuales verificadas para calcular valor esperado.');
  if (statCount < 4) noEntryReasons.push('Faltan estadísticas en vivo; no se habilitan candidatos.');
  const incidentsSummary = incidents.slice(-8).map((i) => ({ type: i.type, minute: i.minute ?? null, side: i.side ?? null, player: i.player ?? null, detail: i.detail ?? null }));
  return {
    status: 'ok', model: 'LIVE_POISSON_RESIDUAL_v1', calibratedLive: false, minute, period: input.period || 'unknown',
    score: { home: homeGoals, away: awayGoals }, baselineLambdas: { home: baseHome, away: baseAway },
    remainingLambdas: { home: lambdaHome, away: lambdaAway }, remainingFraction, probabilities,
    countProjections: { corners: cornerProjection, cards: cardProjection }, topScorelines,
    quality: { score: qualityScore, grade: grade(qualityScore), ageSeconds: age, statCount },
    factors, incidents: incidentsSummary, entries, noEntryReasons,
    disclaimer: 'Estimación heurística no calibrada con históricos live. No es una instrucción para apostar; no se ejecutan apuestas.',
  };
}

module.exports = { analyzeLive, poisson, normalizeStats, getProbability };
