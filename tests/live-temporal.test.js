'use strict';
process.env.NODE_ENV='test';
const test=require('node:test'),assert=require('node:assert/strict');
const {evaluate,scale}=require('../backend/learning/liveTemporal');
const {createMonitor}=require('../backend/collectors/liveMonitor');
test('temporal shadow calibration never trains on labels unavailable at cutoff',()=>{
 const rows=Array.from({length:300},(_,i)=>({id:i,match_id:'m'+i,captured_at:100*i,final_observed_at:100*i+1000,final_home:i%2,final_away:1-i%2,payload:{match:{status:'inprogress',home_goals:0,away_goals:0},live:{minute:50,minuteEstimated:false,modelVersion:'test',probabilities:{'1X2':{1:.7,X:.1,2:.2}}}}}));
 const result=evaluate(rows),r=result.results[0];
 assert.equal(r.status,'shadow_evaluated');assert.ok(r.testN>=30);
 for(const f of r.folds)assert.ok(f.maxLabelTime<f.cutoff);
 assert.equal(r.promoted,false);assert.equal(result.calibratedLive,false);
 assert.ok(Math.abs(scale([.5,.2,.3],2).reduce((a,b)=>a+b,0)-1)<1e-10);
 assert.equal(evaluate(rows.slice(0,20)).results[0].status,'insufficient');
});
test('monitor caps attempts including provider failure and resets on next date',async()=>{
 let calls=0,day='2026-11-28';
 const repos={matchesBetween:()=>[{id:'x:event:1',status:'inprogress'}]};
 const provider={getMatch:async()=>{calls++;throw Error('offline');}};
 const tick=createMonitor({repos,provider,maxCapturesPerDay:2,maxPerTick:1,day:()=>day});
 assert.equal((await tick()).errors,1);await tick();assert.equal((await tick()).status,'budget');assert.equal(calls,2);
 day='2026-11-29';await tick();assert.equal(calls,3);
});
test('HTTP API rejects cross-site origin and non-JSON actions',async()=>{
 const {createApp}=require('../backend/server');
 const server=createApp().listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 try{
  const bad=await fetch(url+'/api/live',{headers:{Origin:'https://example.invalid','Sec-Fetch-Site':'cross-site'}});
  assert.equal(bad.status,403);
  const noJson=await fetch(url+'/api/live-bet',{method:'POST',body:'x'});
  assert.equal(noJson.status,415);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
