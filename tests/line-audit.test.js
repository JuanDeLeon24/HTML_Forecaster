'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {auditLines}=require('../backend/validation/lineAudit');
const {auditPicks}=require('../backend/validation/pickAudit');
test('line audit separates lines and removes ambiguous duplicate observations',()=>{
 const row={match_id:'a',market:'OU',selection:'over',line:1.5,probability:.9,outcome:1};
 const a=auditLines([row,{...row,match_id:'b',outcome:0},{...row,line:2.5},{...row,match_id:'c',outcome:null}]);
 assert.equal(a[0].n,2);assert.equal(a[0].observedRate,.5);assert.equal(a[1].n,1);
 assert.equal(auditLines([row,row])[0].n,0);
});
test('pending and void top picks cannot be replaced by lower ranked settled picks',()=>{
 const t=Date.UTC(2026,11,6,18)/1000;
 const row=(id,p,outcome,extra={})=>({match_id:id,start_time:t,created_at:t-100,probability:p,confidence_score:80,is_pick:1,outcome,market:'OU',selection:'over',line:1.5,...extra});
 const a=auditPicks([row('a',.99,null),row('b',.95,0),row('c',.9,1,{void:1}),row('d',.85,1)],{topN:3});
 assert.equal(a.topOverall.selected,3);assert.equal(a.topOverall.n,1);assert.equal(a.topOverall.pending,1);assert.equal(a.topOverall.void,1);assert.equal(a.topOverall.hitRate,0);
});
