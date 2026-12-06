'use strict';
// No-vig is only defined for complete mutually exclusive outcomes from one batch/source.
// DC probabilities are derived from the corresponding complete 1X2, never divided by 3-outcome sum.
const expected={'1X2':['1','X','2'],OU:['over','under'],BTTS:['yes','no'],DC:['1X','X2','12']};
const valid=x=>Number.isFinite(x)&&x>1&&x<=1000;
function impliedNoVig(oddsRows){
  const groups=new Map(), out=new Map();
  for(const o of oddsRows||[]){
    if(!expected[o.market]?.includes(o.selection)||!valid(o.decimal_odds))continue;
    const k=o.market+'|'+(o.line??0);
    if(!groups.has(k))groups.set(k,[]);groups.get(k).push(o);
  }
  function normalize(rows, field, time){
    if(!rows?.length)return null;
    const exp=expected[rows[0].market];
    if(rows[0].market==='DC'||rows.length!==exp.length||new Set(rows.map(r=>r.selection)).size!==exp.length||
      !exp.every(k=>rows.some(r=>r.selection===k))||!rows.every(r=>valid(r[field]))||
      new Set(rows.map(r=>r.source??null)).size!==1||new Set(rows.map(r=>r[time]??null)).size!==1)return null;
    const sum=rows.reduce((a,r)=>a+1/r[field],0);
    if(sum<1-1e-8||sum>1.5)return null;
    return {p:Object.fromEntries(rows.map(r=>[r.selection,1/r[field]/sum])),overround:sum-1};
  }
  const baseRows=groups.get('1X2|0'),base=normalize(baseRows,'decimal_odds','fetched_at');
  for(const rows of groups.values()){
    const current=normalize(rows,'decimal_odds','fetched_at');
    for(const r of rows){
      let nv=current?.p[r.selection]??null;
      if(r.market==='DC'&&base&&baseRows.every(x=>(x.source??null)===(r.source??null)&&(x.fetched_at??null)===(r.fetched_at??null))){
        const p=base.p;nv=r.selection==='1X'?p['1']+p.X:r.selection==='X2'?p.X+p['2']:p['1']+p['2'];
      }
      // Pre-match observation is not verified official opening or closing. No retrospective CLV.
      out.set(r.market+'|'+r.selection+'|'+(r.line??0),{
        odds:r.decimal_odds,openingOdds:r.opening_odds??null,closingOdds:null,
        implied:1/r.decimal_odds,impliedNoVig:nv,openingImplied:valid(r.opening_odds)?1/r.opening_odds:null,
        closingImplied:null,openingImpliedNoVig:null,closingImpliedNoVig:null,clv:null,
        overround:current?.overround??(nv!==null&&r.market==='DC'?base?.overround??null:null)
      });
    }
  }
  // Un conjunto OU válido debe tener probabilidad de "over" decreciente al
  // subir la línea. Una mezcla de totales de partido completo con primera o
  // segunda parte (o con líneas de otro mercado) rompe esa monotonía. Si se
  // detecta, se descarta todo el OU del partido: es preferible no recomendar
  // nada a recomendar con una cuota que no corresponde al mercado.
  const overs=[...out.entries()]
    .filter(([k,v])=>k.startsWith('OU|')&&k.split('|')[1]==='over'&&Number.isFinite(v.impliedNoVig))
    .map(([k,v])=>({line:Number(k.split('|')[2]),p:v.impliedNoVig}))
    .sort((a,b)=>a.line-b.line);
  const nonMonotonic=overs.some((o,i)=>i>0&&o.p>overs[i-1].p+1e-9);
  if(nonMonotonic)for(const k of [...out.keys()])if(k.startsWith('OU|'))out.delete(k);
  return out;
}
function valueOf(probability,odds){
  if(!Number.isFinite(probability)||probability<0||probability>1||!valid(odds))return {ev:null,kellyQuarter:null};
  const ev=probability*odds-1,b=odds-1;
  return {ev,kellyQuarter:Math.max(0,(b*probability-(1-probability))/b)/4};
}
module.exports={impliedNoVig,valueOf};
