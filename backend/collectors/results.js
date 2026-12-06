'use strict';
/** Actualiza el resultado real de un partido (marcador, estadísticas, incidencias). */
const { sanitizeStats } = require('../validators');
async function refreshMatchResult(matchId, { provider, repos }) {
  const m = await provider.getMatch(matchId);
  const previous = repos.getMatch(matchId);
  if (!previous || !m || m.id !== matchId || m.provider !== previous.provider) return null;
  if (previous.status === 'finished' && (m.status !== 'finished' ||
      previous.home_goals !== m.homeGoals || previous.away_goals !== m.awayGoals)) return null;
  let hasFinalStats = false;
  if (!repos.upsertMatch(m)) return null;
  if (m.status === 'finished') {
    if(repos.latestLiveSnapshot?.(m.id))repos.observeLiveFinal(m);
    const stats = m.regulationOnly === false ? null : await provider.getMatchStats(m.id).catch(() => null);
    if (stats && sanitizeStats(stats).available) {
      repos.saveStats(m.id, stats);
      hasFinalStats = true;
    }
    const events=await provider.getMatchIncidents(m.id,m).catch(()=>null);
    if(Array.isArray(events))repos.saveIncidents(m.id,events);
  }
  return { match: m, hasFinalStats };
}

module.exports = { refreshMatchResult };
