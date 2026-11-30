'use strict';
process.env.NODE_ENV='test';
const test=require('node:test'),assert=require('node:assert/strict');
const {Database}=require('../backend/database/db'),{createRepositories}=require('../backend/database/repositories');
const {dispatch}=require('../backend/routes/handlers'),{setProvider}=require('../backend/providers'),services=require('../backend/services');
const {settleDate}=require('../backend/collectors/settleDate');
const {today,shiftDate,dayRange}=require('../backend/lib/dates');
const date=shiftDate(today(),-1),[from]=dayRange(date);
const fixture=i=>({id:'fake:event:'+i,provider:'fake',startTime:from+i*600,status:'notstarted',home:{id:'fake:team:h'+i,name:'H'+i},away:{id:'fake:team:a'+i,name:'A'+i},tournament:{id:'fake:ut:1',name:'Liga'}});
const legs=[{market:'OU',selection:'over',line:1.5,probability:.8,isPick:true},{market:'CORNERS',selection:'over',line:8.5,probability:.7},{market:'CARDS',selection:'over',line:3.5,probability:.65},{market:'TEAM_OU',selection:'home',line:1.5,probability:.6}];
function forecast(repos,m){repos.upsertMatch(m);repos.saveForecast({matchId:m.id,modelVersion:'test',params:{},inputs:{},quality:{score:80,grade:'A'},output:{status:'ok',match:{id:m.id,home:m.home.name,away:m.away.name},probabilities:{'1X2':{1:.5,X:.25,2:.25},OU:{over:{1.5:.8}},CORNERS:{over:{8.5:.7}},CARDS:{over:{3.5:.65}},TEAM_OU:{home:{1.5:.6}},BTTS:{yes:.5,no:.5}},pick:{...legs[0],label:'Más de 1.5'}}},legs);}
test('date refresh updates stale schedules and live scores, grades each final selection, isolates provider errors, preserves forecast',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db);services.setRepos(repos);
 const ms=[1,2,3,4,5].map(fixture);ms.forEach(m=>forecast(repos,m));
 const id=repos.latestForecast(ms[0].id).id;let calls=0;
 const provider={name:'fake',get requestCount(){return calls;},async getMatch(id){calls++;const m=ms.find(m=>m.id===id);if(m===ms[4])throw Error('HTTP 403');if(m===ms[1])return {...m,status:'inprogress',homeGoals:0,awayGoals:0};if(m===ms[3])return {...m,status:'canceled'};return {...m,status:'finished',homeGoals:2,awayGoals:0,regulationOnly:true};},async getMatchStats(id){calls++;return id===ms[2].id?{available:false}:{available:true,homeCorners:5,awayCorners:4,homeYellow:1,awayYellow:2,homeRed:0,awayRed:0};},async getMatchIncidents(){calls++;return [];}};
 setProvider(provider);
 try{
 const r=await dispatch('POST','/settle-date',{}, {date});
 assert.equal(r.status,200);assert.equal(r.body.matchesChecked,5);assert.equal(r.body.matchesUpdated,4);assert.equal(r.body.predictionsSettled,6);assert.equal(r.body.predictionsVoided,4);assert.equal(r.body.errors,1);
 assert.equal(repos.latestForecast(ms[0].id).id,id);
 const v=await dispatch('GET','/matches',{date});assert.equal(v.status,200);
 const final=v.body.matches.find(m=>m.id===ms[0].id),live=v.body.matches.find(m=>m.id===ms[1].id),missing=v.body.matches.find(m=>m.id===ms[2].id);
 assert.equal(final.forecast.pickResult,'won');assert.equal(final.forecast.opportunities.find(o=>o.market==='CORNERS'&&o.selection==='over').result,'won');assert.equal(final.forecast.opportunities.find(o=>o.market==='CARDS'&&o.selection==='over').result,'lost');assert.equal(final.forecast.opportunities.find(o=>o.market==='TEAM_OU').result,'won');
 assert.equal(live.homeGoals,0);assert.equal(live.forecast.pickResult,'pending');assert.equal(missing.forecast.opportunities.find(o=>o.market==='CORNERS'&&o.selection==='over').result,'pending');
 assert.equal((await dispatch('POST','/settle-date',{}, {date})).body.predictionsSettled,0);
 assert.equal((await dispatch('POST','/settle-date',{}, {date:'2026-02-30'})).status,400);
 }finally{setProvider(null);db.close();}
});
test('future matches and exhausted quota are skipped; wrong identity is not saved',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db),m=fixture(1),n=fixture(2);repos.upsertMatch(m);repos.upsertMatch(n);
 let count=0;const provider={get requestCount(){return count;},async getMatch(){count++;return {...n,status:'finished',homeGoals:3,awayGoals:1};}};
 let r=await settleDate(date,{provider,repos,now:from,maxRequests:1});assert.equal(r.matchesChecked,0);
 r=await settleDate(date,{provider,repos,now:from+5000,maxRequests:1});assert.equal(r.errors,1);assert.equal(r.deferred,1);assert.equal(repos.getMatch(m.id).status,'notstarted');db.close();
});
