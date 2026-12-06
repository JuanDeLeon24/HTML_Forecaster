'use strict';
const {binaryMetrics}=require('./metrics');
const {calibrationError,chooseCalibration}=require('../calibration');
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
  const temporal=rs.filter(r=>Number.isFinite(r.start_time)&&Number.isFinite(r.settled_at)&&r.settled_at>=r.start_time).map(r=>({p:r.raw_probability??r.probability,o:r.outcome,t:r.start_time,knownAt:r.settled_at}));
  const candidate=chooseCalibration(temporal,{minSample:300});
  return {key,...m,...calibrationError(rs),gap:m.n?m.observedRate-m.meanPredicted:null,ambiguous:g.size-rs.length,candidate:{n:candidate.n,method:candidate.method,passed:candidate.adopted,reason:candidate.reason,holdout:candidate.holdout??null}};
 }).sort((a,b)=>b.n-a.n||a.key.localeCompare(b.key));
}
module.exports={auditLines};
