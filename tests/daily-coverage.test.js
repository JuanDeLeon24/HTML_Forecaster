'use strict';
process.env.NODE_ENV='test';
const test=require('node:test'),assert=require('node:assert/strict');
const {Database}=require('../backend/database/db');
const {createRepositories}=require('../backend/database/repositories');
const {collectFixtures}=require('../backend/collectors/fixtures');
const {runDailyCollection}=require('../backend/collectors');
const {opportunitiesFor}=require('../backend/engine/ranking');
const {dayRange,shiftDate,today}=require('../backend/lib/dates');
const {dispatch}=require('../backend/routes/handlers');
const services=require('../backend/services');
const date=shiftDate(today(),2),[from,to]=dayRange(date);
const fixture=(i)=>({id:'fake:event:'+i,provider:'fake',startTime:from+3600+i*60,status:'notstarted',home:{id:'fake:team:h'+i,name:'H'+i},away:{id:'fake:team:a'+i,name:'A'+i},tournament:{id:'fake:ut:'+i,name:'Liga '+i}});
test('all day catalog is persisted even when enrichment is capped or competitions selected',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db);
 const matches=Array.from({length:12},(_,i)=>fixture(i+1));
 const provider={name:'fake',getScheduledMatches:async()=>[...matches,matches[0]]};
 let res=await collectFixtures(date,{provider,repos,coverageMode:'all',maxMatches:3});
 assert.equal(res.coverage.received,12);assert.equal(res.coverage.stored,12);assert.equal(res.coverage.limited,9);assert.equal(res.matches.length,3);
 assert.equal(repos.matchesBetween(from,to).length,12);
 res=await collectFixtures(date,{provider,repos,coverageMode:'selected',tournaments:[1,2],maxMatches:0});
 assert.equal(res.matches.length,2);assert.equal(res.coverage.excludedByCompetition,10);assert.equal(repos.matchesBetween(from,to).length,12);
 db.close();
});
test('basic histories requested before statistics; full catalog survives exhausted budget',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db),calls=[];
 const matches=Array.from({length:4},(_,i)=>fixture(i+1));
 let req=0;const provider={name:'fake',get requestCount(){return req;},async getScheduledMatches(){req++;return matches;},async getTeamRecentMatches(id){req++;calls.push('history');return [];},async getMatchStats(){req++;calls.push('stats');return {available:false};}};
 const s=await runDailyCollection(date,{provider,repos,options:{coverageMode:'all',maxRequests:3,maxStats:0}});
 assert.equal(s.coverage.stored,4);assert.equal(s.historyAttempts,2);assert.equal(s.historyDeferred,6);assert.ok(s.budgetReached);assert.deepEqual(calls,['history','history']);
 db.close();
});
test('all valid market lines are exposed, including more than two options and missing odds',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db);services.setRepos(repos);const m=fixture(1);repos.upsertMatch(m);
 const output={status:'ok',match:{id:m.id,home:'H',away:'A',startTime:m.startTime},probabilities:{'1X2':{1:.6,X:.2,2:.2},DC:{'1X':.8,X2:.4,12:.8},OU:{over:{1.5:.8,2.5:.55}},BTTS:{yes:.55,no:.45},CORNERS:{over:{8.5:.75}},CARDS:null,TEAM_OU:{home:{.5:.85},away:{.5:.6}}},pick:{market:'OU',selection:'over',line:1.5},legConfidence:{'OU|over|1.5':80},value:[]};
 const list=opportunitiesFor({output});assert.ok(list.length>10);assert.ok(list.some(o=>o.market==='CORNERS'&&o.probability===.75));assert.ok(!list.some(o=>o.market==='CARDS'));assert.ok(list.find(o=>o.isMain));assert.ok(list.every(o=>o.odds===null));
 repos.saveForecast({matchId:m.id,modelVersion:'test',params:{},inputs:{},output,quality:{score:70,grade:'B'}},[]);
 const res=await dispatch('GET','/matches',{date});assert.equal(res.status,200);assert.equal(res.body.matches[0].forecast.opportunities.length,list.length);db.close();
});
