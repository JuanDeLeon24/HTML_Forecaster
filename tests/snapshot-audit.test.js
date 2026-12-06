'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {auditSnapshots}=require('../backend/validation/snapshotAudit');
test('use first capture per day/mode, exclude started rows, require exact settlement',()=>{
 const row=(id,extra={})=>({matchId:id,issuedAt:1,startTime:100,market:'OU',selection:'over',line:1.5,probability:.8,...extra});
 const base={day:'2026-12-06',mode:'filtered',captured_at:10,id:1,rows:[row('a'),row('b'),row('c',{startTime:10})]};
 const data=[{match_id:'a',market:'OU',selection:'over',line:1.5,probability:.7,outcome:1},{match_id:'b',market:'OU',selection:'over',line:2.5,probability:.7,outcome:0}];
 const a=auditSnapshots([{...base,id:2,captured_at:20,rows:[row('a')]},base],data)[0];
 assert.equal(a.days,1);assert.equal(a.selected,2);assert.equal(a.n,1);assert.equal(a.pending,1);assert.equal(a.hitRate,1);
 assert.equal(auditSnapshots([base],[data[0],data[0]])[0].n,0);
});
