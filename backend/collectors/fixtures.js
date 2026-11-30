'use strict';
/** Descarga los partidos programados de una fecha y los guarda. */
const config = require('../config');
const { localDate, dayRange } = require('../lib/dates');
const { createLogger } = require('../lib/logger');

const log = createLogger('collector:fixtures');

/**
 * @param {string} date YYYY-MM-DD (zona horaria config.timezone)
 * @returns {Promise<{matches: object[], existingCount: number, mixedSources: boolean}>}
 *   partidos canónicos de esa fecha tras aplicar filtros. Si la fecha ya tiene partidos
 *   de OTRO proveedor, no se añaden los nuevos (evita duplicados y equipos mezclados).
 */
/** Competiciones permitidas para un partido según SU proveedor (cada fuente usa sus propios IDs). */
function allowedFor(providerName, tournaments) {
  if (tournaments) return tournaments;
  if (providerName === 'football-data') return config.footballData.competitions;
  if (providerName === 'api-football') return config.apiFootball.leagues;
  return config.collection.tournaments;
}

async function collectFixtures(date, { provider, repos, tournaments = null, coverageMode = config.collection.coverageMode || 'all', maxMatches = config.collection.maxMatches }) {
  const all = await provider.getScheduledMatches(date);
  if(!Array.isArray(all))throw new Error('La fuente no devolvió una jornada válida');
  const day = [...new Map(all.filter(m=>m&&typeof m.id==='string'&&Number.isFinite(m.startTime)&&localDate(m.startTime)===date).map(m=>[m.id,m])).values()].sort((a,b)=>a.startTime-b.startTime);
  const [from,to]=dayRange(date),existing=repos.matchesBetween(from,to);
  const incomingProvider=day[0]?.provider;
  const coverage={mode:coverageMode,received:day.length,stored:0,rejected:0,selected:0,eligible:0,limited:0,excludedByCompetition:0,competitions:0};
  // Retain the one-source-per-day policy until reliable cross-provider identity mapping exists.
  if(existing.length&&incomingProvider&&(!existing.some(m=>m.provider===incomingProvider)||day.some(m=>m.provider!==incomingProvider))){
    return {matches:[],existingCount:existing.length,mixedSources:true,coverage:{...coverage,stored:existing.length,blockedBySource:true}};
  }
  const catalog=day.filter(m=>repos.upsertMatch(m));
  coverage.stored=catalog.length;coverage.rejected=day.length-catalog.length;
  coverage.competitions=new Set(catalog.map(m=>m.tournament?.id).filter(Boolean)).size;
  const scoped=catalog.filter(m=>{
    const list=tournaments??(coverageMode==='selected'?allowedFor(m.provider,null):[]);
    return !list.length||!!m.tournament&&list.map(String).includes(String(m.tournament.id).split(':').pop());
  });
  coverage.excludedByCompetition=catalog.length-scoped.length;
  const now=Math.floor(Date.now()/1000);
  const eligible=scoped.filter(m=>m.status==='notstarted'&&m.startTime>now);
  coverage.eligible=eligible.length;
  // Rotate the limited enrichment batch toward fixtures that still lack enough team history.
  const minSample=config.model.minTeamSample;
  const readiness=new Map();const ready=id=>{if(!readiness.has(id))readiness.set(id,repos.teamHistory(id,now,minSample).length>=minSample);return readiness.get(id);};
  const needs=m=>[m.home.id,m.away.id].filter(id=>!ready(id)).length;
  const ordered=eligible.map(m=>({m,needs:needs(m)})).sort((a,b)=>Number(b.needs>0)-Number(a.needs>0)||a.needs-b.needs||a.m.startTime-b.m.startTime).map(x=>x.m);
  const matches=maxMatches>0?ordered.slice(0,maxMatches):ordered;
  coverage.selected=matches.length;coverage.limited=eligible.length-matches.length;
  log.info('Cobertura de jornada '+date,coverage);
  return {matches,existingCount:existing.length,mixedSources:false,coverage};
}

module.exports = { collectFixtures, allowedFor };
