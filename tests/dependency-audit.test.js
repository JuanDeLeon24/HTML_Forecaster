'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pairRelation,jointProbability}=require('../backend/engine/combinations');
const leg=(market,selection,line=0)=>({market,selection,line});
test('logical dependency: nested, duplicate, equivalent, contradiction and unknown dependence',()=>{
 assert.equal(pairRelation(leg('OU','over',1.5),leg('OU','over',2.5)),'nested');
 assert.equal(pairRelation(leg('BTTS','yes'),leg('OU','over',1.5)),'nested');
 assert.equal(pairRelation(leg('1X2','1'),leg('DC','1X')),'nested');
 assert.equal(pairRelation(leg('BTTS','yes'),leg('BTTS','no')),'exclusive');
 assert.equal(pairRelation(leg('1X2','1'),leg('1X2','1')),'duplicate');
 assert.equal(pairRelation(leg('OU','over',2.5),leg('OU','under',2.5)),'exclusive');
 assert.equal(pairRelation(leg('CORNERS','over',8.5),leg('CORNERS','under',10.5)),'overlap');
 assert.equal(pairRelation(leg('OU','over',1.5),leg('CORNERS','over',8.5)),'unknown_dependence');
});
test('cross-family estimate explicitly unknown and bounded, not externally verified',()=>{
 const o={probabilities:{'1X2':{1:.6,X:.4,2:0},CORNERS:{over:{8.5:.7}}},scoreMatrix:[[.4,0],[.6,0]]};
 const r=jointProbability(o,[leg('1X2','1'),leg('CORNERS','over',8.5)]);
 assert.equal(r.available,true);assert.equal(r.probabilityKind,'independence_scenario');assert.equal(r.dependency.externalCompatibility,'not_verified');assert.equal(r.dependency.hasUnknown,true);
 assert.ok(Math.abs(r.bounds.lower-.3)<1e-9);assert.equal(r.bounds.upper,.6);assert.ok(Math.abs(r.joint-.42)<1e-9);
 assert.equal(jointProbability({...o,scoreMatrix:[[.4,0],[.7,0]]},[leg('1X2','1')]).available,false);
});
test('duplicate is flagged before deduplication and a contradiction remains zero',()=>{
 const o={probabilities:{CORNERS:{over:{8.5:.7}}}};
 const a=leg('CORNERS','over',8.5),b=leg('CORNERS','under',8.5);
 const r=jointProbability(o,[a,a,b]);assert.equal(r.joint,0);assert.equal(r.dependency.hasExclusive,true);assert.equal(r.dependency.hasRedundancy,true);
});
