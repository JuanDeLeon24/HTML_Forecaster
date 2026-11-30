'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const ctx=vm.createContext({window:{},document:{documentElement:{classList:{add(){}}}},localStorage:{getItem:()=>null},matchMedia:()=>({matches:false})});
vm.runInContext(fs.readFileSync('frontend/assets/common.js','utf8'),ctx);
const HF=ctx.window.HF,date='2026-11-30',body={date,matchesChecked:3,predictionsSettled:7,message:'Jornada actualizada'};
test('result response accepts direct and wrapped bodies; missing message receives a fallback',()=>{
 assert.equal(HF.resultsSummary(body,date).message,body.message);
 assert.equal(HF.resultsSummary({status:200,body},date).message,body.message);
 assert.match(HF.resultsSummary({...body,message:null},date).message,/7 predicciones/);
 for(const bad of [undefined,null,{},[],{body:undefined},{...body,date:'2026-11-29'}])assert.throws(()=>HF.resultsSummary(bad,date),/resumen|incompatible/);
});
test('API handles absent transport response and error body without TypeError',async()=>{
 HF.transport=async()=>undefined;await assert.rejects(()=>HF.api('/settle-date'),/motor local inválida/);
 HF.transport=async()=>({status:500});await assert.rejects(()=>HF.api('/settle-date'),/HTTP 500/);
 HF.transport=async()=>({status:200,body:undefined});await assert.rejects(()=>HF.api('/settle-date'),/JSON vacía/);
 HF.transport=async()=>({status:200,body});assert.equal((await HF.api('/settle-date')).message,body.message);
});
