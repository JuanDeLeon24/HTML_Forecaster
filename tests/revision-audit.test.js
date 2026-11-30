'use strict';
process.env.NODE_ENV='test';
const test=require('node:test'),assert=require('node:assert/strict');
const {Database}=require('../backend/database/db');
const {createRepositories}=require('../backend/database/repositories');
const {jointProbability}=require('../backend/engine/combinations');
const {validateForecastOutput,validateOdds}=require('../backend/validators');
const {FailoverProvider}=require('../backend/providers/fallback');
const {settleMatch}=require('../backend/validation/settle');
const {dispatch}=require('../backend/routes/handlers');
const services=require('../backend/services');
const now=Math.floor(Date.now()/1000);
function fixture(id,start=now+86400){return {id:'fake:event:'+id,provider:'fake',startTime:start,status:'notstarted',home:{id:'fake:team:1',name:'=TEST'},away:{id:'fake:team:2',name:'B'},tournament:{id:'fake:comp:1',name:'League'}};}
test('history and CSV share filters, preserve void and IDs, and escape spreadsheet formulas',async()=>{
 const db=new Database(':memory:'),repos=createRepositories(db);services.setRepos(repos);
 const m=fixture('1'),other=fixture('2',now+2*86400);for(const x of [m,other]){repos.upsertMatch(x);repos.saveForecast({matchId:x.id,modelVersion:'test',params:{},inputs:{},output:{status:'insufficient'},quality:{}},[{market:'1X2',selection:'1',probability:.6,isPick:true},{market:'1X2',selection:'2',probability:.4}]);}
 const p=repos.openPredictionsFor(m.id)[0];repos.settlePrediction(p.id,null);
 const r=await dispatch('GET','/predictions',{onlyPicks:'1',limit:'1'});
 assert.equal(r.status,200);assert.equal(r.body.stats.total,2);assert.equal(r.body.stats.anuladas,1);assert.equal(r.body.stats.pendientes,1);assert.equal(r.body.predictions.length,1);assert.ok(r.body.predictions[0].forecastId);
 const second=await dispatch('GET','/predictions',{onlyPicks:'1',limit:'1',offset:'1'});assert.notEqual(second.body.predictions[0].matchId,r.body.predictions[0].matchId);
 assert.equal((await dispatch('GET','/predictions',{team:'fake:team:99'})).body.stats.total,0);
 assert.equal((await dispatch('GET','/predictions',{from:'invalid'})).status,400);
 const csv=await dispatch('GET','/export',{type:'predictions',onlyPicks:'1'});assert.equal(csv.body.csv.split('\n').length,3);assert.match(csv.body.csv,/'=TEST vs B/);assert.match(csv.body.csv,/ANULADA/);
 assert.equal((await dispatch('POST','/combination',{}, {matchId:m.id,legs:[null]})).status,400);
 db.close();
});
test('combination of nested counts and mutually exclusive outcomes',()=>{
 const o={probabilities:{CORNERS:{over:{8.5:.7,10.5:.4}},'1X2':{1:.6,X:.2,2:.2}},scoreMatrix:[[.2,.2],[.6,0]]};
 const leg=(selection,line)=>({market:'CORNERS',selection,line});
 assert.equal(jointProbability(o,[leg('over',8.5),leg('under',8.5)]).joint,0);
 assert.equal(jointProbability(o,[leg('over',8.5),leg('over',10.5)]).joint,.4);
 assert.ok(Math.abs(jointProbability(o,[leg('over',8.5),leg('under',10.5)]).joint-.3)<1e-10);
 assert.equal(jointProbability(o,[leg('over',8.5),leg('over',8.5)]).joint,.7);
 assert.equal(jointProbability(o,[leg('over',99.5)]).available,false);
 assert.equal(jointProbability(o,[{market:'1X2',selection:'invalid'}]).available,false);
});
test('terminal status does not regress; unavailable stats and malformed incidents preserve previous data',()=>{
 const db=new Database(':memory:'),repos=createRepositories(db),m=fixture('3',now-10000);
 assert.ok(repos.upsertMatch({...m,status:'finished',homeGoals:1,awayGoals:0}));
 assert.equal(repos.upsertMatch(m),false);
 repos.saveStats(m.id,{available:true,homeCorners:3,awayCorners:4});repos.saveStats(m.id,{available:false});assert.equal(repos.statsFor(m.id).home_corners,3);
 repos.saveIncidents(m.id,[{type:'goal',minute:10}]);assert.equal(repos.saveIncidents(m.id,[null]),false);assert.equal(repos.incidentsFor(m.id).length,1);db.close();
});
test('missing statistics keep predictions pending until final evidence arrives',()=>{
 const db=new Database(':memory:'),repos=createRepositories(db),m=fixture('4',now+1000);repos.upsertMatch(m);
 repos.saveForecast({matchId:m.id,modelVersion:'test',params:{},inputs:{},output:{status:'insufficient'},quality:{}},[{market:'CORNERS',selection:'over',line:8.5,probability:.5}]);
 repos.upsertMatch({...m,status:'finished',homeGoals:1,awayGoals:0});
 assert.equal(settleMatch(repos,m.id),0);assert.equal(repos.openPredictionsFor(m.id).length,1);
 repos.saveStats(m.id,{available:true,homeCorners:5,awayCorners:5});assert.equal(settleMatch(repos,m.id),1);assert.equal(repos.openPredictionsFor(m.id).length,0);db.close();
});
test('failover never routes unknown namespaced IDs; malformed probability rejected',async()=>{
 let n=0;const f=new FailoverProvider([{name:'fake',getMatch:async()=>{n++;return {};}}]);
 await assert.rejects(()=>f.getMatch('unknown:event:1'));assert.equal(n,0);
 assert.ok(validateOdds(null).length);assert.ok(validateForecastOutput({probabilities:{'1X2':{1:'0.5',X:.2,2:.3}},lambdas:{home:1,away:1}}).length);
});
