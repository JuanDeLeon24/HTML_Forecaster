'use strict';
/** Actualiza el resultado real de un partido (marcador, estadísticas, incidencias). */
async function refreshMatchResult(matchId, { provider, repos }) {
  const m = await provider.getMatch(matchId);
  if (!m || m.id!==matchId) return null;
  if (!repos.upsertMatch(m)) return null;
  if (m.status === 'finished') {
    if(repos.latestLiveSnapshot?.(m.id))repos.observeLiveFinal(m);
    const stats=await provider.getMatchStats(m.id).catch(()=>null);
    if(stats?.available)repos.saveStats(m.id,stats);
    const events=await provider.getMatchIncidents(m.id,m).catch(()=>null);
    if(Array.isArray(events))repos.saveIncidents(m.id,events);
  }
  return m;
}

module.exports = { refreshMatchResult };
