'use strict';
process.env.NODE_ENV='test';
const test=require('node:test'),assert=require('node:assert/strict');
const {FootballDataCoUkProvider,parseCsv}=require('../backend/providers/footballDataCoUk/client');
const {validateMatch}=require('../backend/validators');
const {Database}=require('../backend/database/db');
const {createRepositories}=require('../backend/database/repositories');
const {runBootstrap}=require('../backend/collectors/bootstrap');
const {impliedNoVig}=require('../backend/analyzers/valuebets');
const {ci95}=require('../backend/engine/forecast');
const {getModelParams}=require('../backend/learning/params');
const {collect1X2}=require('../backend/learning/weights');
const {buildTeamProfile}=require('../backend/analyzers/teamForm');
const config=require('../backend/config');
const row=(selection,odds,extra={})=>({market:'1X2',selection,line:0,decimal_odds:odds,source:'book',fetched_at:100,...extra});
test('historical CSV preserves zero goals, quotes and canonical identifiers',async()=>{
 const csv='Date,HomeTeam,AwayTeam,FTHG,FTAG,HTHG,HTAG,B365H,B365CH,B365D,B365CD,B365A,B365CA\r\n01/10/26,"Club, A",Club B,0,0,0,0,2.5,2.3,3.1,3.2,3.0,3.3';
 const provider=new FootballDataCoUkProvider({http:{getText:async()=>csv}});
 const matches=await provider.getSeasonMatches('football-data-co-uk:comp:E0','2627');
 const m=matches[0];assert.equal(m.home.name,'Club, A');assert.equal(m.homeGoals,0);assert.equal(m.awayGoalsHt,0);assert.equal(m.status,'finished');assert.deepEqual(validateMatch(m),[]);
 assert.equal(m.odds.length,6);assert.equal(provider.requestCount,1);
 const db=new Database(':memory:'),repos=createRepositories(db);
 const result=await runBootstrap({provider,repos,competitions:['football-data-co-uk:comp:E0'],seasons:1});
 assert.equal(result.saved,1);assert.equal(repos.historicalOddsFor(m.id).length,6);assert.equal(repos.oddsFor(m.id).length,0);
 assert.throws(()=>parseCsv('<html>blocked</html>'));
 db.close();
});
test('no-vig rejects missing, duplicated, asynchronous and mixed outcomes',()=>{
 const incomplete=impliedNoVig([row('1',2)]);
 assert.equal(incomplete.get('1X2|1|0').impliedNoVig,null);
 for(const rows of [[row('1',2),row('X',3),row('X',4)],[row('1',2),row('X',3),row('2',4,{source:'other'})],[row('1',2),row('X',3),row('2',4,{fetched_at:101})]])assert.equal(impliedNoVig(rows).get('1X2|1|0').impliedNoVig,null);
 const complete=impliedNoVig([row('1',2),row('X',3),row('2',4)]);
 assert.ok(Math.abs([...complete.values()].reduce((s,x)=>s+x.impliedNoVig,0)-1)<1e-10);
 assert.equal(complete.get('1X2|1|0').clv,null);
});
test('prematch quote repository does not accept a post-kickoff capture',()=>{
 const db=new Database(':memory:'),repos=createRepositories(db),now=Math.floor(Date.now()/1000);
 const m={id:'fake:event:99',provider:'fake',startTime:now+3600,status:'notstarted',home:{id:'fake:team:1',name:'A'},away:{id:'fake:team:2',name:'B'}};
 repos.upsertMatch(m);repos.saveOdds(m.id,[{market:'1X2',selection:'1',decimalOdds:2,source:'book'}]);
 assert.equal(repos.oddsFor(m.id)[0].decimal_odds,2);
 repos.upsertMatch({...m,startTime:now-20,status:'inprogress',homeGoals:0,awayGoals:0});
 repos.saveOdds(m.id,[{market:'1X2',selection:'1',decimalOdds:5,source:'book'}]);
 assert.equal(repos.oddsFor(m.id)[0].decimal_odds,2);assert.equal(repos.oddsFor(m.id)[0].closing_odds,null);
 db.close();
});
test('model dispersion cannot masquerade as CI95 or certainty with one model',()=>{
 assert.deepEqual(ci95([.6]).ci95,[null,null]);
 const result=ci95([.4,.6,.8]);assert.equal(result.kind,'model_dispersion_not_ci');assert.equal(result.bootstrapError,null);
});
test('team profile rejects future data, non-team records and incomplete counts',()=>{
 const base={id:'a',start_time:100,home_team_id:'h',away_team_id:'a',home_goals:0,away_goals:0,stats_available:1,home_corners:5,away_corners:null,home_yellow:2,away_yellow:1,home_red:null,away_red:0};
 const p=buildTeamProfile('h',[base,{...base,id:'future',start_time:300},{...base,id:'other',home_team_id:'z'}],'home',{home:1.5,away:1.2},200,config.model);
 assert.equal(p.n,1);assert.equal(p.corners.n,0);assert.equal(p.cards.n,0);assert.equal(p.last5.draws,1);
});
test('league-specific learning rows and parameters use the correct tournament',()=>{
 const r={settledPredictions:()=>['1','X','2'].map(selection=>({forecast_id:1,tournament_id:'league-a',start_time:10,selection,outcome:selection==='1'?1:0,components_json:JSON.stringify({poisson:.33})})),getParam:key=>key==='ensemble_weights:league-a'?{value:{poisson:1},sampleSize:50}:null};
 assert.equal(collect1X2(r,'league-a').length,1);assert.equal(collect1X2(r,'league-b').length,0);
 assert.equal(getModelParams(r,'league-a').ensemble.poisson,1);
});
