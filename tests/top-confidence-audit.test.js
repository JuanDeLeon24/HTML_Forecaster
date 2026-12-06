'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {auditTopConfidence}=require('../backend/validation/topConfidenceAudit');
const t=Date.parse('2026-12-05T18:00:00Z')/1000;
const row=(id,p,outcome,extra={})=>({match_id:id,start_time:t,created_at:t-600,probability:p,confidence_score:80,outcome,void:0,market:'OU',selection:'over',line:1.5,model_version:'test',...extra});
test('rank before settlement, count pending and void in top, calculate observed hit rate separately',()=>{
 const a=auditTopConfidence([row('a',.99,null),row('b',.95,0),row('c',.9,1,{void:1}),row('d',.85,1)],{limit:3});
 assert.equal(a.selected,3);assert.equal(a.n,1);assert.equal(a.wins,0);assert.equal(a.pending,1);assert.equal(a.void,1);assert.equal(a.hitRate,0);assert.equal(a.meanProbability,.95);
});
test('reject duplicate matches and predictions at/after kickoff',()=>{
 const a=auditTopConfidence([row('a',.9,1),row('a',.8,0),row('b',.9,1,{created_at:t}),row('c',.8,1)]);
 assert.equal(a.ambiguousMatches,1);assert.equal(a.invalidRows,1);assert.equal(a.selected,1);assert.equal(a.hitRate,1);
});
test('group by Colombia date and market line; no result is not a loss',()=>{
 const a=auditTopConfidence([row('a',.9,1),row('b',.8,0,{line:2.5}),row('c',.9,null,{start_time:t+86400,created_at:t+86300})]);
 assert.equal(a.daily.length,2);assert.equal(a.bySelection.length,2);assert.equal(a.hitRate,.5);assert.equal(a.pending,1);assert.ok(Math.abs(a.gap-.35)<1e-9);
});
test('no outcomes means no observed probability or interval',()=>{
 const a=auditTopConfidence([row('a',.9,null)]);
 assert.equal(a.hitRate,null);assert.equal(a.interval,null);assert.equal(a.brier,null);
});
