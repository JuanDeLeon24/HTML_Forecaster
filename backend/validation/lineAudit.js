'use strict';
const {binaryMetrics}=require('./metrics');
const {calibrationError}=require('../calibration');
const {valid}=require('./accuracyAudit');
function auditLines(rows){
 const groups=new Map();
 for(const r of rows){
  if(!valid(r)||r.void||r.match_id==null)continue;
  const key=[r.market,r.selection,r.line??0].join(' / ');
  if(!groups.has(key))groups.set(key,new Map());
  const g=groups.get(key),id=String(r.match_id);
  if(g.has(id))g.set(id,null);else g.set(id,r);
 }
 return [...groups].map(([key,g])=>{
  const rs=[...g.values()].filter(Boolean),m=binaryMetrics(rs);
  return {key,...m,...calibrationError(rs),gap:m.n?m.observedRate-m.meanPredicted:null,ambiguous:g.size-rs.length};
 }).sort((a,b)=>b.n-a.n||a.key.localeCompare(b.key));
}
module.exports={auditLines};
