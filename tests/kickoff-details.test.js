'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {kickoffLabel}=require('../backend/lib/dates');
const {buildTopMessage}=require('../backend/lib/whatsapp');
const config=require('../backend/config');
const ctx=vm.createContext({window:{},document:{documentElement:{classList:{add(){}}}},localStorage:{getItem:()=>null},matchMedia:()=>({matches:false})});
vm.runInContext(fs.readFileSync('frontend/assets/common.js','utf8'),ctx);
const HF=ctx.window.HF;
test('kickoff uses configured time zone including midnight boundary',()=>{
 HF.tz='America/Bogota';
 const t=Date.parse('2026-12-01T02:30:00Z')/1000;
 assert.match(HF.dateTime(t),/30\/11\/2026.*21:30/);
 assert.equal(HF.dateTime(t),kickoffLabel(t,'America/Bogota'));
 assert.equal(HF.dateTime(null),'—');
 const report=HF.forecastReport([{startTime:t,home:'A',away:'B',tournament:'Liga',status:'finished',forecast:{opportunities:[{label:'Más de 1.5 goles',probability:.8,result:'won'},{label:'Menos de 1.5',probability:.2,result:'lost'}]}}],.65);
 assert.match(report,/America\/Bogota/);assert.match(report,/30\/11\/2026.*21:30/);assert.match(report,/Acertado/);assert.doesNotMatch(report,/Menos de 1.5/);
 const msg=buildTopMessage({confidence:[{match:'A vs B',label:'Mercado',probability:.8,quality:'A',startTime:t}]},'2026-11-30');
 assert.ok(msg.includes(kickoffLabel(t,config.timezone)));assert.ok(msg.includes(config.timezone));
});
