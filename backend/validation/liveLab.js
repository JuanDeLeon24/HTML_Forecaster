'use strict';
// Evaluation only: no training, no profit claims, no use of manually observed odds.
function report(rows) {
  const buckets=new Map(), seen=new Set();
  // Earliest available capture per match and 15-minute band, regardless of recorded observations.
  const ordered=[...rows].sort((a,b)=>a.captured_at-b.captured_at||a.id-b.id);
  for(const row of ordered){
    const x=row.payload, l=x?.live, p=l?.probabilities?.['1X2'];
    if(!p||l.minuteEstimated||!Number.isFinite(l.minute)||l.minute<0||l.minute>=90||x.match?.status!=='inprogress'||!Number.isInteger(row.final_home)||!Number.isInteger(row.final_away)||!Number.isInteger(x.match.home_goals)||!Number.isInteger(x.match.away_goals)||row.final_home<x.match.home_goals||row.final_away<x.match.away_goals)continue;
    const v=[p['1'],p.X,p['2']];
    if(!v.every(z=>Number.isFinite(z)&&z>=0&&z<=1)||Math.abs(v.reduce((a,b)=>a+b,0)-1)>1e-6)continue;
    const band=Math.floor(l.minute/15)*15, model=l.modelVersion||'unknown', key=model+'|'+band, matchKey=row.match_id+'|'+key;
    if(seen.has(matchKey))continue;seen.add(matchKey);
    const actual=row.final_home>row.final_away?0:row.final_home===row.final_away?1:2;
    if(!buckets.has(key))buckets.set(key,{model,fromMinute:band,toMinute:band+14,n:0,brier:0,logLoss:0,correct:0,calibration:Array.from({length:10},()=>({n:0,p:0,y:0}))});
    const b=buckets.get(key);b.n++;
    b.brier+=v.reduce((s,z,i)=>s+(z-Number(i===actual))**2,0);
    b.logLoss-=Math.log(Math.max(1e-12,v[actual]));
    const predicted=v.indexOf(Math.max(...v));b.correct+=Number(predicted===actual);
    for(let i=0;i<3;i++){const bin=b.calibration[Math.min(9,Math.floor(v[i]*10))];bin.n++;bin.p+=v[i];bin.y+=Number(i===actual);}
  }
  const results=[...buckets.values()].map(b=>({...b,brier:b.brier/b.n,logLoss:b.logLoss/b.n,accuracy:b.correct/b.n,calibration:b.calibration.map((z,i)=>({from:i/10,to:(i+1)/10,n:z.n,meanProbability:z.n?z.p/z.n:null,frequency:z.n?z.y/z.n:null}))})).sort((a,b)=>a.fromMinute-b.fromMinute);
  return {status:results.length?'provisional':'insufficient',calibratedLive:false,rowsScanned:rows.length,results,notes:['Primera captura disponible por partido y franja; no es un backtest walk-forward.','Hora de publicación de proveedor no verificada; calidad provisional.','No se ajustan ni adoptan parámetros automáticamente.']};
}
module.exports={report};
