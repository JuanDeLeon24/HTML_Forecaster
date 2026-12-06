'use strict';
const { summarize }=require('./pickAudit');
const {valid}=require('./accuracyAudit');
const key=(id,m,s,l)=>JSON.stringify([String(id),m,s,Number(l??0)]);
function auditSnapshots(snapshots,settled){
 const outcomes=new Map();
 for(const r of settled){
   if(!valid(r)||r.void||r.match_id==null)continue;
   const k=key(r.match_id,r.market,r.selection,r.line);
   if(outcomes.has(k))outcomes.set(k,null);else outcomes.set(k,r.outcome);
 }
 const modes=new Map(),seen=new Set();
 for(const s of snapshots.slice().sort((a,b)=>a.captured_at-b.captured_at||a.id-b.id)){
   if(!['filtered','unfiltered'].includes(s.mode)||!Number.isFinite(s.captured_at))continue;
   const k=s.day+'|'+s.mode;if(seen.has(k))continue;seen.add(k);
   if(!modes.has(s.mode))modes.set(s.mode,{days:0,rows:[]});
   const mode=modes.get(s.mode);mode.days++;
   const matches=new Set();
   for(const r of s.rows||[]){
     if(!r||r.matchId==null||matches.has(String(r.matchId))||!Number.isFinite(r.issuedAt)||r.issuedAt>s.captured_at||!Number.isFinite(r.startTime)||r.startTime<=s.captured_at||!Number.isFinite(r.probability)||r.probability<0||r.probability>1)continue;
     matches.add(String(r.matchId));
     mode.rows.push({probability:r.probability,outcome:outcomes.get(key(r.matchId,r.market,r.selection,r.line))??null});
   }
 }
 return [...modes].map(([mode,{days,rows}])=>{const m=summarize(rows);return {mode,days,selected:rows.length,pending:rows.length-m.n,...m};});
}
module.exports={auditSnapshots};
