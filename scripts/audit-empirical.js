'use strict';
// Replay of the current fixed model on historical matches. NOT archived predictions.
process.env.NODE_ENV='test';
const fs=require('node:fs'),crypto=require('node:crypto');
const {Database}=require('../backend/database/db');
const {createRepositories}=require('../backend/database/repositories');
const {FootballDataCoUkProvider,parseCsv}=require('../backend/providers/footballDataCoUk/client');
const {forecastMatch}=require('../backend/engine/forecast');
const {computeRatings}=require('../backend/models/elo');
const {getModelParams}=require('../backend/learning/params');
const {settle}=require('../backend/engine/markets');
const {jointProbability}=require('../backend/engine/combinations');
const FROM='2026-10-01',TO='2026-11-29',seasons=['2526','2627'],leagues=['E0','SP1','D1','I1','F1'];
const day=m=>new Date(m.startTime*1000).toISOString().slice(0,10);
const num=x=>typeof x==='string'&&/^\d+$/.test(x.trim())?Number(x):null;
const stats=r=>({available:true,homeCorners:num(r.HC),awayCorners:num(r.AC),homeYellow:num(r.HY),awayYellow:num(r.AY),homeRed:num(r.HR),awayRed:num(r.AR),homeShots:num(r.HS),awayShots:num(r.AS),homeSot:num(r.HST),awaySot:num(r.AST),homeFouls:num(r.HF),awayFouls:num(r.AF)});
const keys=['1','X','2'],actual=m=>m.homeGoals>m.awayGoals?0:m.homeGoals===m.awayGoals?1:2;
const vec=o=>{const a=keys.map(k=>o?.[k]);const sum=a.reduce((s,x)=>s+x,0);return a.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&Math.abs(sum-1)<.002?a.map(x=>x/sum):null;};
const bins={}, rows=[], sources=[], errors=[];
const metrics=new Map();
function multi(key,p,y){if(!p)return;let z=metrics.get(key)||{n:0,hits:0,brier:0,logLoss:0};z.n++;z.hits+=Number(p.indexOf(Math.max(...p))===y);z.brier+=p.reduce((s,x,i)=>s+(x-Number(i===y))**2,0);z.logLoss-=Math.log(Math.max(1e-12,p[y]));metrics.set(key,z);}
function binary(key,p,y){if(!Number.isFinite(p)||p<0||p>1||![0,1].includes(y))return;let z=metrics.get(key)||{n:0,hits:0,brier:0,logLoss:0,meanP:0,actual:0};z.n++;z.hits+=Number((p>=.5)===Boolean(y));z.brier+=(p-y)**2;z.logLoss-=Math.log(Math.max(1e-12,y?p:1-p));z.meanP+=p;z.actual+=y;metrics.set(key,z);}
function pick(key,p,y){if(!Number.isFinite(p)||p<0||p>1||![0,1].includes(y))return;let z=metrics.get(key)||{n:0,hits:0,brier:0,logLoss:0,meanP:0,actual:0};z.n++;z.hits+=y;z.brier+=(p-y)**2;z.logLoss-=Math.log(Math.max(1e-12,y?p:1-p));z.meanP+=p;z.actual+=y;metrics.set(key,z);}
const result=m=>({homeGoals:m.homeGoals,awayGoals:m.awayGoals,corners:null,cards:null});
async function main(){
 const db=new Database(':memory:'),repos=createRepositories(db),provider=new FootballDataCoUkProvider();
 const all=new Map();
 for(const season of seasons)for(const code of leagues){
  const url='https://www.football-data.co.uk/mmz4281/'+season+'/'+code+'.csv';
  try{
   const res=await fetch(url,{signal:AbortSignal.timeout(25000)});if(!res.ok)throw Error('HTTP '+res.status);const body=await res.text(),data=parseCsv(body);
   let count=0;
   for(const raw of data){const m=provider._mapRow(raw,code,season);if(!m||m.status!=='finished'||day(m)>TO)continue;all.set(m.id,{m,raw});count++;}
   sources.push({url,rows:count,sha256:crypto.createHash('sha256').update(body).digest('hex')});
  }catch(e){errors.push({url,error:e.message});}
 }
 if(sources.length<2)throw Error('No historical feed: '+JSON.stringify(errors));
 const dates=new Map();
 for(const x of [...all.values()].sort((a,b)=>a.m.startTime-b.m.startTime)){const d=day(x.m);if(!dates.has(d))dates.set(d,[]);dates.get(d).push(x);}
 let total=0,forecasted=0,insufficient=0,invalid=0;
 for(const [d,list] of dates){
  // All matches on date D are predicted before ANY result from D is made available.
  if(d>=FROM&&d<=TO){
   const t=list[0].m.startTime,ratings=computeRatings(repos.allFinishedMatches(t));
   for(const {m,raw} of list){total++;const league=m.tournament.name;
    const scheduled={id:m.id,status:'notstarted',start_time:m.startTime,tournament_id:m.tournament.id,tournament_name:league,season_id:m.seasonId,home_name:m.home.name,away_name:m.away.name,home_team_id:m.home.id,away_team_id:m.away.id};
    try{
     const f=forecastMatch(scheduled,{repos,ratings,params:getModelParams(repos,m.tournament.id),health:{}});
     if(f.status!=='ok'){if(f.status==='insufficient')insufficient++;else invalid++;continue;}
     const o=f.output,p=vec(o.probabilities['1X2']),y=actual(m);if(!p){invalid++;continue;}forecasted++;
     multi('ensemble',p,y);multi('league:'+league,p,y);multi('uniform',[1/3,1/3,1/3],y);
     for(const model of o.modelComparison||[])multi('model:'+model.key,vec(model),y);
     const history=repos.allFinishedMatches(t).filter(x=>x.tournament_id===m.tournament.id);
     if(history.length){const counts=[0,0,0];for(const x of history)counts[x.home_goals>x.away_goals?0:x.home_goals===x.away_goals?1:2]++;multi('historical_league',counts.map(x=>(x+1)/(history.length+3)),y);}
     const opening=['B365H','B365D','B365A'].map(k=>Number(raw[k]));
     if(opening.every(x=>Number.isFinite(x)&&x>1&&x<=1000)){
      const q=opening.map(x=>1/x),sum=q.reduce((a,b)=>a+b,0);multi('opening_b365',q.map(x=>x/sum),y);multi('ensemble_paired_opening',p,y);
     }
     const s=stats(raw),res={...result(m),corners:[s.homeCorners,s.awayCorners].every(Number.isInteger)?s.homeCorners+s.awayCorners:null,cards:[s.homeYellow,s.awayYellow,s.homeRed,s.awayRed].every(Number.isInteger)?s.homeYellow+s.awayYellow+s.homeRed+s.awayRed:null};
     for(const [name,prob,outcome] of [['over25',o.probabilities.OU.over[2.5],Number(m.homeGoals+m.awayGoals>2.5)],['btts',o.probabilities.BTTS.yes,Number(m.homeGoals>0&&m.awayGoals>0)],['corners85',o.probabilities.CORNERS?.over?.[8.5],res.corners===null?null:Number(res.corners>8.5)],['cards35',o.probabilities.CARDS?.over?.[3.5],res.cards===null?null:Number(res.cards>3.5)]])binary(name,prob,outcome);
     const pk=o.pick,hit=pk?settle(pk,res):null;if(pk){pick('pick',pk.probability,hit);pick('pick:'+pk.market,pk.probability,hit);pick('pick_day:'+d,pk.probability,hit);const b=Math.min(9,Math.floor(pk.probability*10));pick('pick_bin:'+b,pk.probability,hit);}
     const combination=o.combinations?.[0];if(combination){const outcomes=combination.legs.map(l=>settle(l,res));if(outcomes.every(v=>v===0||v===1))pick('combo_top',combination.joint,Number(outcomes.every(v=>v===1)));}
     rows.push({date:d,league,home:m.home.name,away:m.away.name,score:m.homeGoals+'-'+m.awayGoals,p1:p[0],px:p[1],p2:p[2],actual:keys[y],predicted:keys[p.indexOf(Math.max(...p))],pick:pk?.label,pickMarket:pk?.market,pickP:pk?.probability,pickHit:hit,quality:f.quality.score,over25:o.probabilities.OU.over[2.5],btts:o.probabilities.BTTS.yes});
    }catch(e){invalid++;if(errors.length<40)errors.push({match:m.id,error:e.message});}
   }
  }
  // Only now expose the completed fixtures and stats for future dates.
  for(const {m,raw} of list){if(repos.upsertMatch(m))repos.saveStats(m.id,stats(raw));}
 }
 const summary=Object.fromEntries([...metrics].map(([k,z])=>[k,{n:z.n,hitRate:z.hits/z.n,brier:z.brier/z.n,logLoss:z.logLoss/z.n,...(z.meanP===undefined?{}:{meanP:z.meanP/z.n,observed:z.actual/z.n})}]));
 const report={mode:'retrospective_fixed_model',from:FROM,to:TO,sourceCount:sources.length,sources,errors,total,forecasted,insufficient,invalid,summary,examples:rows.slice(-12)};
 fs.mkdirSync('audit-output',{recursive:true});fs.writeFileSync('audit-output/report.json',JSON.stringify(report,null,2));fs.writeFileSync('audit-output/matches.json',JSON.stringify(rows,null,2));
 console.log('EMPIRICAL_REPORT '+JSON.stringify({...report,summary:Object.fromEntries(Object.entries(summary).filter(([k])=>!k.startsWith('pick_day:')))}));db.close();
 if(!forecasted)throw Error('No forecasts generated');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
