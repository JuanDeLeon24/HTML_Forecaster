'use strict';
// Shadow calibration only. Evaluation is chronological, with no future result access.
// Each match contributes at most one capture per phase band and model.
const temperatures=[.75,1,1.25,1.5,2];
function scale(p,t){const a=p.map(x=>Math.max(1e-12,x)**(1/t)),sum=a.reduce((x,y)=>x+y,0);return a.map(x=>x/sum);}
const loss=(p,y)=>-Math.log(Math.max(1e-12,p[y]));
const brier=(p,y)=>p.reduce((s,x,i)=>s+(x-Number(i===y))**2,0);
function evaluate(rows,{minTrain=100,minTest=30,folds=3}={}){
 const groups=new Map(),seen=new Set();
 for(const r of [...rows].sort((a,b)=>a.captured_at-b.captured_at||a.id-b.id)){
  const x=r.payload,l=x?.live,p=l?.probabilities?.['1X2'];
  if(!p||l.minuteEstimated||x.match?.status!=='inprogress'||!Number.isFinite(l.minute)||l.minute<0||l.minute>=90||!Number.isFinite(r.final_observed_at)||r.final_observed_at<=r.captured_at||!Number.isInteger(r.final_home)||!Number.isInteger(r.final_away)||!Number.isInteger(x.match.home_goals)||!Number.isInteger(x.match.away_goals)||r.final_home<x.match.home_goals||r.final_away<x.match.away_goals)continue;
  const v=[p['1'],p.X,p['2']];if(!v.every(z=>Number.isFinite(z)&&z>=0&&z<=1)||Math.abs(v.reduce((s,z)=>s+z,0)-1)>1e-6)continue;
  const band=Math.floor(l.minute/15)*15,key=(l.modelVersion||'unknown')+'|'+band,unique=r.match_id+'|'+key;
  if(seen.has(unique))continue;seen.add(unique);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({t:r.captured_at,available:r.final_observed_at,p:v,y:r.final_home>r.final_away?0:r.final_home===r.final_away?1:2});
 }
 const results=[];
 for(const [key,data] of groups){
  const [model,band]=key.split('|');const n=data.length, start=Math.floor(n*.6), size=Math.ceil((n-start)/folds);
  let raw=0,cal=0,br=0,bc=0,nt=0;const details=[];
  if(n>=minTrain+minTest&&size>0)for(let i=start;i<n;i+=size){
   const test=data.slice(i,i+size),cutoff=test[0].t,train=data.slice(0,i).filter(x=>x.available<cutoff);
   if(train.length<minTrain)continue;
   const t=temperatures.reduce((best,v)=>train.reduce((s,x)=>s+loss(scale(x.p,v),x.y),0)<train.reduce((s,x)=>s+loss(scale(x.p,best),x.y),0)?v:best,1);
   for(const x of test){const q=scale(x.p,t);raw+=loss(x.p,x.y);cal+=loss(q,x.y);br+=brier(x.p,x.y);bc+=brier(q,x.y);nt++;}
   details.push({cutoff,train:train.length,test:test.length,temperature:t,maxLabelTime:Math.max(...train.map(x=>x.available))});
  }
  results.push({model,fromMinute:Number(band),n,testN:nt,folds:details,status:nt>=minTest?'shadow_evaluated':'insufficient',rawLogLoss:nt?raw/nt:null,calibratedLogLoss:nt?cal/nt:null,rawBrier:nt?br/nt:null,calibratedBrier:nt?bc/nt:null,promoted:false});
 }
 return {mode:'shadow',calibratedLive:false,rowsScanned:rows.length,results,notes:['Finales observados antes del corte de entrenamiento; sin promoción automática.','Las capturas no tienen timestamps de origen verificados.']};
}
module.exports={evaluate,scale};
