'use strict';
// Statistical audit only. Fixed thresholds are descriptive, not wagering or model adoption rules.
const valid = r => Number.isFinite(r?.probability) && r.probability >= 0 && r.probability <= 1 && (r.outcome === 0 || r.outcome === 1);
function wilson(wins,n) {
  if (!n) return null;
  const z=1.95996398454, p=wins/n, den=1+z*z/n, mid=(p+z*z/(2*n))/den;
  const half=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den;
  return {low:Math.max(0,mid-half),high:Math.min(1,mid+half)};
}
const key=(r,i)=>String(r.match_id??r.forecast_id??('row:'+i));
function summarize(rows) {
  const n=rows.length, wins=rows.reduce((a,r)=>a+r.outcome,0);
  return {n,wins,losses:n-wins,hitRate:n?wins/n:null,interval:wilson(wins,n),
    meanProbability:n?rows.reduce((a,r)=>a+r.probability,0)/n:null,
    brier:n?rows.reduce((a,r)=>a+(r.probability-r.outcome)**2,0)/n:null};
}
function auditPicks(rows) {
  const matches=new Set(), picks=new Map(), ambiguous=new Set();
  let invalid=0;
  rows.forEach((r,i)=>{
    if(!valid(r)){invalid++;return;}
    const k=key(r,i);matches.add(k);
    if(!r.is_pick)return;
    if(picks.has(k)){ambiguous.add(k);return;}
    picks.set(k,r);
  });
  for(const k of ambiguous)picks.delete(k);
  const data=[...picks.values()], n=data.length;
  const group=fn=>{
    const g=new Map();
    for(const r of data){const k=fn(r);if(!g.has(k))g.set(k,[]);g.get(k).push(r);}
    return [...g].map(([name,rs])=>({name,...summarize(rs)})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
  };
  return {...summarize(data), evaluatedMatches:matches.size, coverage:matches.size?n/matches.size:null,
    invalidRows:invalid, ambiguousMatches:ambiguous.size,
    byMarket:group(r=>String(r.market??'Sin mercado')),
    byTournament:group(r=>String(r.tournament_name??r.tournament_id??'Sin liga')),
    bySelection:group(r=>String(r.market??'?')+' / '+String(r.selection??'?')+' / '+String(r.line??0)),
    thresholds:[0,.5,.6,.7,.8,.9].map(threshold=>{
      const sample=data.filter(r=>r.probability>=threshold);
      return {threshold,coverage:n?sample.length/n:null,...summarize(sample)};
    })};
}
// Compare 1X2 candidates against the ensemble on exactly the same matches.
function compareModels(rows) {
  const groups=new Map(), stats=new Map(), choices=['1','X','2'];
  for(const r of rows){if(r.market!=='1X2'||!valid(r)||!choices.includes(r.selection))continue;
    const k=r.forecast_id??r.match_id;if(k==null)continue;
    if(!groups.has(k))groups.set(k,new Map());
    const g=groups.get(k);if(g.has(r.selection))g.set(r.selection,null);else g.set(r.selection,r);
  }
  const prob3=p=>p.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&Math.abs(p.reduce((a,b)=>a+b,0)-1)<.005;
  const score=(p,y)=>({brier:p.reduce((a,v,i)=>a+(v-Number(i===y))**2,0),logLoss:-Math.log(Math.max(1e-12,p[y])),hit:Number(p.indexOf(Math.max(...p))===y)});
  for(const g of groups.values()){
    const rs=choices.map(k=>g.get(k));if(rs.some(r=>!r)||rs.reduce((a,r)=>a+r.outcome,0)!==1)continue;
    const p=rs.map(r=>r.probability);if(!prob3(p))continue;
    const y=rs.findIndex(r=>r.outcome===1), b=score(p,y);
    let components;try{components=rs.map(r=>JSON.parse(r.components_json||'{}'));}catch{continue;}
    if(components.some(c=>!c||typeof c!=='object'))continue;
    for(const name of Object.keys(components[0])){
      const q=components.map(c=>c[name]);if(!prob3(q))continue;
      const s=score(q,y), v=stats.get(name)||{name,n:0,baselineHits:0,hits:0,baselineBrier:0,brier:0,baselineLogLoss:0,logLoss:0};
      v.n++;v.hits+=s.hit;v.baselineHits+=b.hit;v.brier+=s.brier;v.baselineBrier+=b.brier;v.logLoss+=s.logLoss;v.baselineLogLoss+=b.logLoss;stats.set(name,v);
    }
  }
  return [...stats.values()].map(v=>({...v,hitRate:v.hits/v.n,baselineHitRate:v.baselineHits/v.n,
    brier:v.brier/v.n,baselineBrier:v.baselineBrier/v.n,logLoss:v.logLoss/v.n,baselineLogLoss:v.baselineLogLoss/v.n,
    interval:wilson(v.hits,v.n)})).sort((a,b)=>a.name.localeCompare(b.name));
}
module.exports={auditPicks,compareModels,wilson,valid};
