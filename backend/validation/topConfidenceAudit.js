'use strict';
// Reconstruct the original ranking from the last pre-kickoff pick of each match.
// This is not a recording of the screen at any common time. Never use outcomes to select rows.
function auditTopConfidence(rows, {timezone='America/Bogota', limit=10}={}) {
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
  const date=t=>fmt.format(new Date(t*1000));
  const byMatch=new Map(), ambiguous=new Set();
  let invalidRows=0;
  for(const r of rows){
    if(r.match_id==null || !Number.isFinite(r.start_time) || !Number.isFinite(r.created_at) || r.created_at>=r.start_time || !Number.isFinite(r.probability) || r.probability<0 || r.probability>1 || !Number.isFinite(r.confidence_score) || r.confidence_score<0 || r.confidence_score>100){invalidRows++;continue;}
    const key=String(r.match_id);
    if(byMatch.has(key)){ambiguous.add(key);continue;}
    byMatch.set(key,r);
  }
  for(const k of ambiguous)byMatch.delete(k);
  const groups=new Map();
  for(const r of byMatch.values()){
    const day=date(r.start_time);
    if(!groups.has(day))groups.set(day,[]);
    groups.get(day).push({...r,rankScore:Math.round(r.probability*(0.5+0.5*r.confidence_score/100)*10000)/10000});
  }
  const selected=[];
  const daily=[];
  function metrics(rs){
    const graded=rs.filter(r=>!r.void&&(r.outcome===0||r.outcome===1));
    const n=graded.length, wins=graded.reduce((a,r)=>a+r.outcome,0);
    const mean=n?graded.reduce((a,r)=>a+r.probability,0)/n:null;
    const hit=n?wins/n:null;
    const z=1.95996398454, den=n?1+z*z/n:1, mid=n?(hit+z*z/(2*n))/den:0;
    const half=n?z*Math.sqrt(hit*(1-hit)/n+z*z/(4*n*n))/den:0;
    return {selected:rs.length,n,wins,losses:n-wins,void:rs.filter(r=>!!r.void).length,
      pending:rs.length-n-rs.filter(r=>!!r.void).length,coverage:rs.length?n/rs.length:null,
      hitRate:hit,meanProbability:mean,gap:n?mean-hit:null,
      interval:n?{low:Math.max(0,mid-half),high:Math.min(1,mid+half)}:null,
      brier:n?graded.reduce((a,r)=>a+(r.probability-r.outcome)**2,0)/n:null,
      logLoss:n?-graded.reduce((a,r)=>{const p=Math.max(1e-12,Math.min(1-1e-12,r.probability));return a+r.outcome*Math.log(p)+(1-r.outcome)*Math.log(1-p)},0)/n:null};
  }
  for(const [day,rs] of groups){
    const top=rs.sort((a,b)=>b.rankScore-a.rankScore||a.start_time-b.start_time||String(a.match_id).localeCompare(String(b.match_id))).slice(0,limit);
    selected.push(...top);
    daily.push({day,eligible:rs.length,...metrics(top)});
  }
  const group=fn=>{
    const g=new Map();
    for(const r of selected){const k=fn(r);if(!g.has(k))g.set(k,[]);g.get(k).push(r);}
    return [...g].map(([key,rs])=>({key,...metrics(rs)})).sort((a,b)=>b.selected-a.selected||a.key.localeCompare(b.key));
  };
  return {method:'retrospective_last_pre_kickoff_not_screen_snapshot',timezone,limit,invalidRows,ambiguousMatches:ambiguous.size,
    eligible:byMatch.size,...metrics(selected),daily:daily.sort((a,b)=>b.day.localeCompare(a.day)),
    bySelection:group(r=>[r.market,r.selection,r.line??0].join(' / ')),
    byVersion:group(r=>String(r.model_version??'desconocida')),
    byProbability:group(r=>String(Math.min(9,Math.floor(r.probability*10))*10)+'–'+String((Math.min(9,Math.floor(r.probability*10))+1)*10)+'%')};
}
module.exports={auditTopConfidence};
