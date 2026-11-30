'use strict';
const { dayRange,nowSec } = require('../lib/dates');
const { analyzeLive, validLeg } = require('../engine/live');
const { settle } = require('../engine/markets');
const { sanitizeStats, validateMatch } = require('../validators');
const locks=new WeakMap();
const pending=new WeakMap();
function sameState(a,b) {
  return a && b && a.id===b.id && a.status===b.status && a.homeGoals===b.homeGoals && a.awayGoals===b.awayGoals && a.livePeriod===b.livePeriod && a.minuteEstimated===b.minuteEstimated && a.provider===b.provider &&
    (a.liveMinute===b.liveMinute || (Number.isFinite(a.liveMinute)&&Number.isFinite(b.liveMinute)&&Math.abs(a.liveMinute-b.liveMinute)<=1));
}
function toStats(raw) {
  const s=sanitizeStats(raw); const o={available:s.available?1:0};
  for(const k of ['Corners','Yellow','Red','Shots','Sot','Possession','Fouls','Xg'])for(const side of ['home','away'])o[side+'_'+k.toLowerCase()]=s[side+k]??null;
  return o;
}
function settleFinished(repos,m,stats) {
  if(m.status!=='finished'||!Number.isInteger(m.homeGoals)||!Number.isInteger(m.awayGoals))return 0;
  let n=0;
  for(const b of repos.openLiveBets(m.id)){
    if(!repos.isObservedLiveBet(b.id))continue; // legacy synthetic/unverified entries are quarantined
    const leg={market:b.market,selection:b.selection,line:b.line};
    if(!validLeg(leg))continue;
    // Totals from ALL may include extra time, and card rules differ by bookmaker.
    // Do not infer settlement for these markets without regulation-only contract data.
    if(['CORNERS','CARDS'].includes(leg.market)&&m.regulationOnly!==true)continue;
    const corners=stats&&Number.isInteger(stats.home_corners)&&Number.isInteger(stats.away_corners)?stats.home_corners+stats.away_corners:null;
    // Card bookmaker scoring rules differ; keep this market pending, not guessed.
    if(leg.market==='CARDS')continue;
    const outcome=settle(leg,{homeGoals:m.homeGoals,awayGoals:m.awayGoals,corners});
    if([0,1].includes(outcome)&&repos.settleLiveBet(b.id,outcome))n++;
  }
  return n;
}
async function finalStats(provider,m){
  if(m.regulationOnly!==true)return null;
  try{return toStats(await provider.getMatchStats(m.id));}catch{return null;}
}
function momentum(repos,match,stats,now){
  const prior=repos.latestLiveSnapshot(match.id)?.payload;
  if(!prior||prior.match.livePeriod!==match.livePeriod||!Number.isFinite(match.liveMinute)||!Number.isFinite(prior.match.liveMinute))return null;
  const elapsed=match.liveMinute-prior.match.liveMinute;
  if(elapsed<1||elapsed>15||now-prior.capturedAt>900)return null;
  const delta={};
  for(const k of ['home_xg','away_xg','home_sot','away_sot','home_shots','away_shots','home_corners','away_corners']){
    if(Number.isFinite(stats[k])&&Number.isFinite(prior.stats[k])&&stats[k]>=prior.stats[k])delta[k]=stats[k]-prior.stats[k];
  }
  return Object.keys(delta).length?{elapsedMinutes:elapsed,delta}:null;
}
async function captureOne({provider,repos,matchId}){
  let map=locks.get(repos);if(!map){map=new Map();locks.set(repos,map);}
  if(map.has(matchId))return map.get(matchId);
  const task=(async()=>{
    const began=nowSec(), first=await provider.getMatch(matchId);
    if(!first||first.id!==matchId||validateMatch(first).length)throw new Error('Partido no confirmado por su fuente');
    if(first.status!=='inprogress'){
      if(!repos.upsertMatch(first))throw new Error('Partido inválido');
      if(first.status==='finished'){repos.observeLiveFinal(first);settleFinished(repos,first,await finalStats(provider,first));}
      return null;
    }
    const [raw,events]=await Promise.all([
      provider.getMatchStats(matchId).catch(()=>null),
      provider.getMatchIncidents(matchId,first).catch(()=>null)
    ]);
    const last=await provider.getMatch(matchId);
    if(!last||last.id!==matchId||validateMatch(last).length||!sameState(first,last)||nowSec()-began>45)throw new Error('Estado cambió o captura LIVE tardía; vuelve a consultar');
    if(!repos.upsertMatch(last))throw new Error('Partido inválido');
    const stats=toStats(raw), incidents=Array.isArray(events)?events:null;
    // Partial live data belongs only to the immutable snapshot, not final-match statistics.
    const match={...repos.getMatch(matchId),liveMinute:last.liveMinute,livePeriod:last.livePeriod,minuteEstimated:last.minuteEstimated};
    const forecast=repos.preKickoffForecast(matchId,match.start_time);
    const capturedAt=nowSec(), live=analyzeLive(match,stats,incidents,forecast?.output,capturedAt);
    const payload={match,stats,incidents,live,capturedAt,momentum:momentum(repos,match,stats,capturedAt),provider:last.provider,forecastId:forecast?.id??null,clockSource:last.minuteEstimated?'estimated':'reported',providerTimestampVerified:false};
    const snapshotId=repos.saveLiveSnapshot(matchId,capturedAt,forecast?.id,payload);
    return {...payload,snapshotId};
  })();
  map.set(matchId,task);
  try{return await task;}finally{map.delete(matchId);}
}
async function refreshLive({provider,repos,date}){
  let map=pending.get(repos);if(!map){map=new Map();pending.set(repos,map);}
  const existing=map.get(date);
  if(existing?.task)return existing.task;
  if(existing?.value&&nowSec()-existing.at<20)return existing.value;
  const task=(async()=>{
    const [from,to]=dayRange(date), now=nowSec(), all=repos.matchesBetween(from,to);
    const matches=all.filter(m=>m.status==='inprogress'||m.status==='notstarted'&&m.start_time<=now+300&&m.start_time>=now-10800);
    const summary={total:all.length,refreshed:0,inProgress:0,errors:0};
    const live=[];
    for(const m of matches){
      try{const snapshot=await captureOne({provider,repos,matchId:m.id});summary.refreshed++;if(snapshot)live.push(snapshot);}
      catch(e){summary.errors++;}
    }
    summary.inProgress=live.length;
    return {summary,live};
  })();
  map.set(date,{task});
  try{const value=await task;map.set(date,{value,at:nowSec()});return value;}catch(e){map.delete(date);throw e;}
}
async function settlePendingLive({provider,repos}){
  const ids=[...new Set(repos.observedOpenLiveBets().map(b=>b.match_id))];
  let settled=0,errors=0;
  for(const id of ids){
    try{const m=await provider.getMatch(id);if(m&&m.id===id&&!validateMatch(m).length&&repos.upsertMatch(m)){if(m.status==='finished')repos.observeLiveFinal(m);settled+=settleFinished(repos,m,await finalStats(provider,m));}}
    catch(e){errors++;}
  }
  return {settled,errors};
}
module.exports={refreshLive,captureOne,sameState,settleFinished,settlePendingLive,finalStats};
