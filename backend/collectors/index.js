'use strict';
/**
 * Orquestador de recolección diaria:
 *   partidos del día → histórico de cada equipo → estadísticas → H2H → clasificaciones → cuotas
 *
 * El plan gratuito de API-Football permite 100 peticiones/día. Por eso el ciclo tiene un
 * presupuesto (`MAX_REQUESTS_PER_RUN`) y no repite datos que ya están en la base:
 *   - si el equipo tiene un partido reciente guardado, no se vuelve a pedir su histórico;
 *   - si ya hay H2H en la base, no se pide de nuevo;
 *   - las estadísticas tienen su propio tope (`MAX_STATS_PER_RUN`).
 * Al agotarse el presupuesto el ciclo termina con lo que tenga, en vez de fallar a medias.
 */
const config = require('../config');
const { createLogger } = require('../lib/logger');
const { collectFixtures } = require('./fixtures');
const { collectTeamHistory, collectStats, collectH2H, collectStandings } = require('./historical');

const log = createLogger('collector');

async function runDailyCollection(date, { provider, repos, onProgress = () => {}, options = {} }) {
  const runId = repos.startRun('collect', date);
  const startReq = provider.requestCount;
  const budget = options.maxRequests ?? config.collection.maxRequestsPerRun;
  const statsBudget = options.maxStats ?? config.collection.maxStatsPerRun;
  const maxAge = (options.teamHistoryMaxAgeDays ?? config.collection.teamHistoryMaxAgeDays) * 86400;
  const now = Math.floor(Date.now() / 1000);
  const spent = () => provider.requestCount - startReq;
  const canSpend = (n = 1) => !budget || spent() + n <= budget;
  const summary = { date, provider: provider.name, matches: 0, teams: 0, statsFetched: 0, h2h: 0, standings: 0, odds: 0, errors: [], budgetReached: false, mixedSources: false };
  let statsLeft = statsBudget;

  try {
    const collected = await collectFixtures(date, { provider, repos, ...options });
    const matches = collected.matches;
    summary.matches = collected.coverage?.stored ?? (matches.length || collected.existingCount || 0);
    summary.coverage=collected.coverage;
    summary.historyAttempts=0;summary.historyDeferred=0;summary.historyReady=0;
    const minSample=config.model.minTeamSample;
    summary.mixedSources = !!collected.mixedSources;
    const teamIds = [...new Set(matches.flatMap((m) => [m.home.id, m.away.id]))];
    const total = teamIds.length + matches.length;
    let done = 0;
    const tick = (label) => onProgress({ done: ++done, total, label });

    const histories=new Map(),cold=new Set(teamIds.filter(id=>repos.teamHistory(id,now,minSample).length<minSample));
    // First obtain goal history for both sides before optional expensive stats.
    for (const teamId of teamIds) {
      try {
        const cached = repos.teamHistory(teamId, now, options.historyDepth ?? config.collection.historyDepth);
        const last=cached[0];
        const fresh = cached.length>=minSample && last && now - last.start_time <= maxAge;
        // A sufficiently populated history is preferable to consuming all quota on refreshing existing teams.
        const adequate=cached.length>=minSample;
        let finished;
        if (fresh || adequate && cold.size>0 || !canSpend()) {
          // Ya hay resultados recientes en la base: no gastamos cupo en repetirlos.
          finished = cached;
          if(!fresh)summary.historyDeferred++;
        } else {
          summary.historyAttempts++;
          finished = await collectTeamHistory(teamId, { provider, repos, depth: options.historyDepth });
        }
        histories.set(teamId,finished);
        if(repos.teamHistory(teamId,now,minSample).length>=minSample)summary.historyReady++;
        summary.teams += 1;
      } catch (err) {
        summary.errors.push({ teamId, error: err.message });
        log.warn('Fallo histórico de equipo', { teamId, err: err.message });
      }
      cold.delete(teamId);
      tick(`equipo ${teamId}`);
    }

    // Prioritize match coverage; allocate optional stats only after basic histories.
    for(const finished of histories.values()){
      if(statsLeft<=0||!canSpend())break;
      const perTeam=Math.min(options.statsDepth??config.collection.statsDepth,statsLeft);
      const fetched=await collectStats(finished.slice(0,perTeam),{provider,repos,canSpend});
      statsLeft-=fetched;summary.statsFetched+=fetched;
    }
    const seenStandings = new Set();
    for (const m of matches) {
      try {
        const knownH2H = repos.h2hHistory(m.home.id, m.away.id, now, 5);
        if (knownH2H.length >= 3 || !canSpend()) {
          summary.h2h += knownH2H.length;
        } else {
          summary.h2h += await collectH2H(m, { provider, repos, canSpend });
        }
        const key = `${m.tournament?.id}|${m.seasonId}`;
        if (m.tournament?.id && m.seasonId && !seenStandings.has(key) && canSpend()) {
          seenStandings.add(key);
          summary.standings += await collectStandings(m.tournament.id, m.seasonId, { provider, repos });
        }
        if (canSpend()) {
          const odds = await provider.getOdds(m.id);
          if (odds.length) { repos.saveOdds(m.id, odds, m.startTime); summary.odds += 1; }
        }
      } catch (err) {
        summary.errors.push({ matchId: m.id, error: err.message });
        log.warn('Fallo H2H/clasificación/cuotas', { matchId: m.id, err: err.message });
      }
      tick(`partido ${m.home.name} vs ${m.away.name}`);
    }
    summary.budgetReached = !canSpend();
    if (summary.budgetReached) log.warn('Presupuesto de peticiones agotado; el ciclo termina con los datos disponibles', { budget, requests: spent() });
    const requests = provider.requestCount - startReq;
    repos.finishRun(runId, 'ok', { requests, summary });
    log.info('Recolección completada', { ...summary, errors: summary.errors.length, requests });
    return summary;
  } catch (err) {
    repos.finishRun(runId, 'error', { requests: provider.requestCount - startReq, summary, error: err.message });
    throw err;
  }
}

module.exports = { runDailyCollection };
