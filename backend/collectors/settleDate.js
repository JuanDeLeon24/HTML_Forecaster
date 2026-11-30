'use strict';
const {createLogger}=require('../lib/logger');
const {dayRange,nowSec}=require('../lib/dates');
const {validateMatch,sanitizeStats}=require('../validators');
const {settleMatch}=require('../validation/settle');
const {settleFinished}=require('./live');
const log=createLogger('settle-date');
const locks=new WeakSet();

// Refresh only the requested local date; never generate new predictions.
async function settleDate(date,{provider,repos,now=nowSec(),maxRequests=85}){
  if(locks.has(repos))throw Object.assign(new Error('Ya se están actualizando resultados'),{status:429});
  locks.add(repos);
  try{
    const [from,to]=dayRange(date),matches=repos.matchesBetween(from,to);
    const started=provider.requestCount||0;
    const out={date,totalMatches:matches.length,matchesChecked:0,matchesUpdated:0,matchesSettled:0,predictionsSettled:0,predictionsVoided:0,liveSettled:0,errors:0,issues:[],deferred:0,alreadyFinal:0,scheduled:0,inprogress:0,finished:0,postponed:0,canceled:0,unknown:0,requests:0};
    const issue=(m,error)=>{out.errors++;if(out.issues.length<25)out.issues.push({matchId:m.id,match:m.home_name+' vs '+m.away_name,error:String(error).slice(0,250)});log.warn('Resultado no actualizado',{matchId:m.id,error:String(error)});};
    const budget=()=>maxRequests>0&&(provider.requestCount||0)-started>=maxRequests;
    for(const old of matches){
      if(old.status==='notstarted'&&old.start_time>now){continue;}
      const pending=repos.openPredictionsFor(old.id),values=repos.openValueBets(old.id),live=repos.openLiveBets(old.id).filter(b=>repos.isObservedLiveBet(b.id));
      // Already settled final scores need no repeated requests. Corrections to final
      // scores require explicit reconciliation, not automatic rewriting of outcomes.
      if(old.status==='finished'&&!pending.length&&!values.length&&!live.length){out.alreadyFinal++;continue;}
      if(budget()){out.deferred++;continue;}
      out.matchesChecked++;
      try{
        const m=await provider.getMatch(old.id);
        if(!m||m.id!==old.id||m.provider!==old.provider||validateMatch(m).length)throw Error('La fuente no confirmó la identidad y el estado del partido');
        if(old.status==='finished'&&(m.status!=='finished'||old.home_goals!==m.homeGoals||old.away_goals!==m.awayGoals))throw Error('Resultado final discrepante: requiere reconciliación manual');
        if(m.status==='finished'&&m.startTime>now)throw Error('Resultado final anterior a la hora de inicio');
        if(!repos.upsertMatch(m))throw Error('Actualización rechazada por integridad de datos');
        out.matchesUpdated++;
        let stats=null;
        if(m.status==='finished'){
          if(repos.latestLiveSnapshot(m.id))repos.observeLiveFinal(m);
          // Only use stats actually returned by this update and belonging to regulation time.
          if(m.regulationOnly!==false&&!budget()){
            try{const raw=await provider.getMatchStats(m.id);const s=sanitizeStats(raw);if(s.available){repos.saveStats(m.id,s);stats=repos.statsFor(m.id);}}catch(e){issue(old,'Estadísticas finales: '+e.message);}
          }
          if(!budget())try{const events=await provider.getMatchIncidents(m.id,m);if(Array.isArray(events))repos.saveIncidents(m.id,events);}catch(e){issue(old,'Incidencias: '+e.message);}
        }
        if(['finished','postponed','canceled'].includes(m.status)){
          const n=repos.tx(()=>settleMatch(repos,m.id,{allowCountMarkets:!!stats}));
          const voided=['postponed','canceled'].includes(m.status)?pending.length:0;
          const l=m.status==='finished'?settleFinished(repos,m,stats):0;
          if(n||voided||l)out.matchesSettled++;
          out.predictionsSettled+=n;out.predictionsVoided+=voided;out.liveSettled+=l;
        }
      }catch(e){issue(old,e.message);}
    }
    for(const m of repos.matchesBetween(from,to)){
      const k=m.status==='notstarted'?'scheduled':m.status;
      if(['scheduled','inprogress','finished','postponed','canceled','unknown'].includes(k))out[k]++;else out.unknown++;
    }
    out.requests=(provider.requestCount||0)-started;
    out.message='Jornada: '+out.totalMatches+' partidos · '+out.finished+' terminados · '+out.inprogress+' en vivo · '+out.scheduled+' programados. '+out.predictionsSettled+' predicciones liquidadas · '+out.predictionsVoided+' anuladas.'+(out.deferred?' '+out.deferred+' pendientes de consulta por presupuesto.':'')+(out.errors?' '+out.errors+' avisos de fuente.':'');
    return out;
  }finally{locks.delete(repos);}
}
module.exports={settleDate};
