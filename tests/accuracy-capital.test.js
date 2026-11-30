'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {auditPicks,compareModels}=require('../backend/validation/accuracyAudit');
const {temporalHoldout,temporalFolds}=require('../backend/learning/walkForward');
const C=require('../frontend/assets/capital-core');
const at='2026-11-30T10:00:00Z';
test('hit rate uses actual positive outcomes, not binary accuracy or presence of odds',()=>{
 const a=auditPicks([{match_id:'a',is_pick:1,probability:.3,outcome:0},{match_id:'b',is_pick:1,probability:.8,outcome:1},{match_id:'c',is_pick:0,probability:.5,outcome:1}]);
 assert.equal(a.hitRate,.5);assert.equal(a.coverage,2/3);assert.equal(a.thresholds.find(x=>x.threshold===.8).hitRate,1);
});
test('ambiguous duplicate picks and invalid probabilities are excluded',()=>{
 const a=auditPicks([{match_id:'a',is_pick:1,probability:.8,outcome:1},{match_id:'a',is_pick:1,probability:.7,outcome:1},{match_id:'b',is_pick:1,probability:NaN,outcome:1}]);
 assert.equal(a.n,0);assert.equal(a.ambiguousMatches,1);assert.equal(a.invalidRows,1);
});
test('paired model comparison uses common match sample',()=>{
 const rows=['1','X','2'].map((selection,i)=>({forecast_id:1,market:'1X2',selection,probability:[.6,.2,.2][i],outcome:[0,1,0][i],components_json:JSON.stringify({candidate:[.2,.6,.2][i]})}));
 const r=compareModels(rows)[0];assert.equal(r.n,1);assert.equal(r.hitRate,1);assert.equal(r.baselineHitRate,0);assert.ok(r.brier<r.baselineBrier);
});
test('holdout excludes same kickoff and outcomes not yet known',()=>{
 const rows=[{t:1,knownAt:2},{t:2,knownAt:8},{t:3,knownAt:null},{t:4,knownAt:5},{t:4,knownAt:6},{t:5,knownAt:6}];
 const s=temporalHoldout(rows,.3);assert.equal(s.cutoff,4);assert.deepEqual(s.train,[rows[0]]);assert.equal(s.test.length,3);
 for(const f of temporalFolds(rows,{minTrain:2,folds:2}))assert.ok(f.train.every(x=>x.t<f.cutoff&&x.knownAt<f.cutoff));
});
test('COP scenarios and immutable settlement',()=>{
 const initial=C.create(10000);
 assert.deepEqual(C.scenario(10000,1000,1.8),{gross:1800,profit:800,win:10800,loss:9000,void:10000,breakEven:1/1.8});
 const placed=C.append(initial,{type:'bet',id:'a',stake:1000,odds:1.8,note:'test',at});
 assert.equal(C.replay(placed).cash,9000);assert.equal(C.replay(placed).pending,1000);
 for(const [result,balance] of [['win',10800],['loss',9000],['void',10000]]){
 const next=C.append(placed,{type:'settle',id:'a',result,at});assert.equal(C.replay(next).cash,balance);assert.equal(C.replay(next).pending,0);assert.throws(()=>C.append(next,{type:'settle',id:'a',result,at}));
 }
 assert.equal(C.replay(initial).cash,10000);
 assert.throws(()=>C.append(placed,{type:'bet',id:'b',stake:10000,odds:2,note:'',at}));
});
test('capital transfers do not become winnings; reserve and loss alerts',()=>{
 let b=C.configure(C.create(10000),9500,1000);
 b=C.append(b,{type:'deposit',amount:500,at});assert.equal(C.replay(b).pnl,0);
 b=C.append(b,{type:'bet',id:'a',stake:1500,odds:2,note:'',at});
 assert.equal(C.replay(b).reserveBreached,true);
 b=C.append(b,{type:'settle',id:'a',result:'loss',at});
 assert.equal(C.replay(b).limitReached,true);assert.equal(C.replay(b).pnl,-1500);assert.equal(C.replay(b).drawdown,1500);
 assert.throws(()=>C.append(b,{type:'withdraw',amount:100000,at}));
});
