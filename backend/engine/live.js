'use strict';
// Experimental LIVE estimates. Not calibrated; no automatic real-money signals.
const finite = Number.isFinite;
const count = v => Number.isInteger(v) && v >= 0;
const clamp = (x,l,h) => Math.max(l,Math.min(h,x));
function estimateMinute(match) {
  const m = match.liveMinute;
  const p = match.livePeriod;
  if (match.status !== 'inprogress' || !['1H','HT','2H'].includes(p)) return null;
  if (p === 'HT') return m === 45 ? 45 : null;
  if (!finite(m) || m < 0 || m >= 90 || (p === '1H' && m > 45) || (p === '2H' && m < 45)) return null;
  return m;
}
function distribution(lambda) {
  if (!finite(lambda) || lambda < 0 || lambda > 100) throw new RangeError('Lambda inválida');
  let p = Math.exp(-lambda), sum = p;
  const out = [p];
  for (let k=1; k<300 && (k <= lambda || 1-sum > 1e-12); k++) {
    p *= lambda/k; out.push(p); sum += p;
  }
  return out.map(p=>p/sum);
}
function overProb(current, lambdaRest, line) {
  if (!count(current) || !finite(line) || line < 0 || line % 1 !== 0.5) return null;
  const need = Math.floor(line-current)+1;
  if (need<=0) return 1;
  return clamp(distribution(lambdaRest).slice(need).reduce((a,b)=>a+b,0),0,1);
}
const pair = (s,k) => finite(s?.['home_'+k]) && finite(s?.['away_'+k]) ? [s['home_'+k],s['away_'+k]] : null;
const totalCount = (s,k) => {const p=pair(s,k);return p && p.every(count) ? p[0]+p[1] : null;};
const lines = (min,max)=>Array.from({length:max-min+1},(_,i)=>min+i+0.5);
function analyzeLive(match, stats, incidents, forecastOutput = null, now = Math.floor(Date.now()/1000)) {
  const minute = estimateMinute(match), hg=match.home_goals, ag=match.away_goals;
  const corners=totalCount(stats,'corners'), yellows=totalCount(stats,'yellow'), reds=totalCount(stats,'red');
  const cards=yellows===null || reds===null ? null : yellows+reds;
  const out={minute,score: count(hg)&&count(ag)?hg+'-'+ag:'—',corners,cards,probabilities:null,signals:[],basis:null,calibratedLive:false,modelVersion:'LIVE-v2-experimental',minuteEstimated:match.minuteEstimated!==false};
  if (minute===null || !count(hg)||!count(ag)||hg>30||ag>30||forecastOutput?.status!=='ok' ||
      !finite(forecastOutput.lambdas?.home)||!finite(forecastOutput.lambdas?.away)||
      forecastOutput.lambdas.home<=0||forecastOutput.lambdas.away<=0||
      forecastOutput.lambdas.home>10||forecastOutput.lambdas.away>10) {
    out.basis='Sin reloj reglamentario, marcador o pronóstico genuino previo al inicio. No se calculan probabilidades.'; return out;
  }
  const frac=(90-minute)/90, base=forecastOutput.lambdas;
  let h=base.home, a=base.away;
  const factors=[];
  // Symmetric score-state adjustment; intentionally conservative and experimental.
  const urgency=clamp(minute/90,0,1)*0.18*Math.sign(hg-ag);
  h*=Math.exp(-urgency); a*=Math.exp(urgency);
  if(urgency) factors.push('Ajuste experimental por estado del marcador');
  const rp=pair(stats,'red');
  const redHome=rp&&rp.every(count)?rp[0]:null, redAway=rp&&rp.every(count)?rp[1]:null;
  if(redHome!==null && redAway!==null){
    h*=Math.exp(-0.25*redHome+0.13*redAway); a*=Math.exp(-0.25*redAway+0.13*redHome);
    if(redHome||redAway)factors.push('Superioridad numérica');
  }
  const xg=pair(stats,'xg'), sot=pair(stats,'sot');
  if(minute>=10 && xg && xg.every(v=>v>=0)){
    const w=clamp(minute/90,0,0.35);
    h*=1+w*(clamp(xg[0]/Math.max(.1,base.home*minute/90),.5,1.5)-1);
    a*=1+w*(clamp(xg[1]/Math.max(.1,base.away*minute/90),.5,1.5)-1);
    factors.push('xG acumulado');
  } else if(minute>=10 && sot && sot.every(count) && sot[0]+sot[1]>0){
    const share=sot[0]/(sot[0]+sot[1]), prior=h/(h+a), next=.9*prior+.1*share, sum=h+a;
    h=sum*next;a=sum*(1-next);factors.push('Tiros a puerta acumulados');
  }
  h*=frac;a*=frac;
  const ph=distribution(h),pa=distribution(a);
  let p1=0,px=0,p2=0;
  for(let i=0;i<ph.length;i++)for(let j=0;j<pa.length;j++){
    const p=ph[i]*pa[j], d=hg+i-ag-j;if(d>0)p1+=p;else if(d===0)px+=p;else p2+=p;
  }
  const norm=p1+px+p2;p1/=norm;px/=norm;p2/=norm;
  const both=clamp((hg>0?1:1-ph[0])*(ag>0?1:1-pa[0]),0,1);
  const team=(g,l)=>Object.fromEntries(lines(0,Math.max(5,g+2)).map(x=>[x,overProb(g,l,x)]));
  const over=Object.fromEntries(lines(0,Math.max(5,hg+ag+2)).map(x=>[x,overProb(hg+ag,h+a,x)]));
  const nextNone=Math.exp(-(h+a)), nextGoal={'1':(1-nextNone)*h/(h+a),X:nextNone,'2':(1-nextNone)*a/(h+a)};
  const probs={NEXT_GOAL:nextGoal,'1X2':{1:p1,X:px,2:p2},DC:{'1X':p1+px,X2:px+p2,12:p1+p2},OU:{over},BTTS:{yes:both,no:1-both},TEAM_OU:{home:team(hg,h),away:team(ag,a)},over,btts:both};
  const counts=(actual,expected,lo,hi)=>{
    if(actual===null||!finite(expected)||expected<=0||expected>50)return null;
    const w=.3*clamp(minute/30,0,1), pace=clamp(1+w*(actual/Math.max(.25,expected*minute/90)-1),.7,1.3);
    return Object.fromEntries(lines(lo,Math.max(hi,actual+2)).map(x=>[x,overProb(actual,expected*frac*pace,x)]));
  };
  probs.cornersOver=counts(corners,forecastOutput.corners?.available?forecastOutput.corners.expected:null,6,12);
  probs.cardsOver=counts(cards,forecastOutput.cards?.available?forecastOutput.cards.expected:null,2,7);
  probs.CORNERS=probs.cornersOver?{over:probs.cornersOver}:null;
  probs.CARDS=probs.cardsOver?{over:probs.cardsOver}:null;
  out.probabilities=probs;out.remainingLambdas={home:h,away:a};out.factors=factors;
  out.quality={statsAvailable:stats?.available===1,statPairs:['xg','sot','shots','corners','yellow','red'].filter(k=>pair(stats,k)).length,clockEstimated:out.minuteEstimated,confidence:null};
  out.basis='Poisson residual experimental; ajustes heurísticos no calibrados. No incluye adición desconocida, prórroga ni penales.';
  return out;
}
const selections={'1X2':['1','X','2'],DC:['1X','X2','12'],OU:['over','under'],BTTS:['yes','no'],TEAM_OU:['home','away'],CORNERS:['over','under'],CARDS:['over','under']};
function validLeg(l) {
  return !!l && Object.hasOwn(selections,l.market) && selections[l.market].includes(l.selection) && finite(l.line) &&
    (['1X2','DC','BTTS'].includes(l.market)?l.line===0:l.line>=.5&&l.line<=80.5&&l.line%1===.5);
}
function liveProbability(live,leg){
  if(!validLeg(leg)||!live?.probabilities)return null;
  const p=live.probabilities;
  if(leg.market==='1X2'||leg.market==='DC'||leg.market==='BTTS')return p[leg.market]?.[leg.selection]??null;
  if(leg.market==='TEAM_OU')return p.TEAM_OU?.[leg.selection]?.[leg.line]??null;
  const q=p[leg.market]?.over?.[leg.line];return finite(q)?leg.selection==='over'?q:1-q:null;
}
module.exports={analyzeLive,estimateMinute,overProb,distribution,validLeg,liveProbability};
