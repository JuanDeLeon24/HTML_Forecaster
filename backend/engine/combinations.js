'use strict';
/**
 * Combinador de eventos.
 * - Legs de goles (1X2, DC, OU, BTTS, TEAM_OU): probabilidad conjunta EXACTA sumando
 *   las celdas de la matriz de marcadores que cumplen todos los predicados
 *   (captura la correlación real, p. ej. "gana local" y "over 2.5").
 * - Corners / tarjetas: se multiplican asumiendo independencia respecto a los goles
 *   y entre sí (supuesto declarado explícitamente en la salida).
 */
const { FAMILY, label, scorePredicate, legKey } = require('./markets');

function marginal(output, leg) {
  const p = output?.probabilities;
  if(!p||!leg||!Object.hasOwn(FAMILY,leg.market))return undefined;
  const allowed={'1X2':['1','X','2'],DC:['1X','X2','12'],OU:['over','under'],BTTS:['yes','no'],TEAM_OU:['home','away'],CORNERS:['over','under'],CARDS:['over','under']};
  if(!allowed[leg.market].includes(leg.selection))return undefined;
  if(['1X2','DC','BTTS'].includes(leg.market)?(leg.line??0)!==0:!Number.isFinite(leg.line)||leg.line<0||leg.line%1!==.5)return undefined;
  switch (leg.market) {
    case '1X2': return p['1X2']?.[leg.selection];
    case 'DC': return p.DC?.[leg.selection];
    case 'OU': {
      // Una cuota puede traer una línea que el modelo no calcula (p. ej. 2.25): sin
      // probabilidad no hay apuesta de valor, y `1 - undefined` daría NaN.
      const over = p.OU?.over?.[leg.line];
      if (over === undefined || over === null) return undefined;
      return leg.selection === 'over' ? over : 1 - over;
    }
    case 'BTTS': return p.BTTS?.[leg.selection];
    case 'TEAM_OU': return p.TEAM_OU?.[leg.selection]?.[leg.line];
    case 'CORNERS': case 'CARDS': {const over=p[leg.market]?.over?.[leg.line];return Number.isFinite(over)?leg.selection==='over'?over:1-over:undefined;}
    default: return undefined;
  }
}

// Classify logical relationships, independently of estimated probabilities.
// A finite witness grid is sufficient for these integer-score predicates with
// nonnegative half-integer thresholds: beyond the largest threshold, only the
// relative ordering of the two scores matters.
function pairRelation(a,b){
  if(legKey(a)===legKey(b))return 'duplicate';
  const pa=scorePredicate(a),pb=scorePredicate(b);
  if(!pa||!pb){
    if(a.market!==b.market)return 'unknown_dependence';
    if(pa||pb)return 'unknown_dependence';
    if(a.selection!==b.selection){
      const over=a.selection==='over'?a:b,under=a.selection==='under'?a:b;
      return over.line>=under.line?'exclusive':'overlap';
    }
    return 'nested';
  }
  const limit=Math.max(2,Math.ceil(a.line||0),Math.ceil(b.line||0))+2;
  if(limit>100)return 'unknown_dependence';
  let both=false,onlyA=false,onlyB=false;
  for(let h=0;h<=limit;h++)for(let v=0;v<=limit;v++){
    const x=pa(h,v),y=pb(h,v);
    both||=x&&y;onlyA||=x&&!y;onlyB||=!x&&y;
  }
  return !both?'exclusive':!onlyA&&!onlyB?'equivalent':!onlyA||!onlyB?'nested':'overlap';
}
function dependencyAudit(legs){
  const pairs=[];
  for(let i=0;i<legs.length;i++)for(let j=i+1;j<legs.length;j++)pairs.push({first:legKey(legs[i]),second:legKey(legs[j]),relation:pairRelation(legs[i],legs[j])});
  return {scope:'same_match',externalCompatibility:'not_verified',sameMatch:legs.length>1,pairs,hasExclusive:pairs.some(p=>p.relation==='exclusive'),hasRedundancy:pairs.some(p=>['duplicate','nested','equivalent'].includes(p.relation)),hasUnknown:pairs.some(p=>p.relation==='unknown_dependence')};
}
function jointProbability(output, legs) {
  if(!Array.isArray(legs)||!legs.length||legs.some(l=>!l||typeof l!=='object'))return {available:false,reason:'Selecciones inválidas'};
  const matrix = output?.scoreMatrix;
  // Reject unsupported legs before classifying them; the predicate assumes valid input.
  if(legs.some(l=>{const p=marginal(output,l);return !Number.isFinite(p)||p<0||p>1;}))return {available:false,reason:'Mercado sin pronóstico disponible'};
  const dependency=dependencyAudit(legs);
  const goalPreds = [];
  const others = [];
  const countGroups=new Map(),seen=new Set();
  const individual = [];
  for (const leg of legs) {
    const key=legKey(leg);if(seen.has(key))continue;seen.add(key);
    const m = marginal(output, leg);
    if (!Number.isFinite(m)||m<0||m>1) return { available: false, reason: `Mercado sin pronóstico disponible: ${legKey(leg)}` };
    individual.push({ ...leg, probability: m });
    const pred = scorePredicate(leg);
    if (pred) goalPreds.push(pred); else {
      if(!countGroups.has(leg.market))countGroups.set(leg.market,[]);
      countGroups.get(leg.market).push(leg);
    }
  }
  for(const group of countGroups.values()){
    const lower=group.filter(l=>l.selection==='over').sort((a,b)=>b.line-a.line)[0];
    const upper=group.filter(l=>l.selection==='under').sort((a,b)=>a.line-b.line)[0];
    if(lower&&upper)others.push(lower.line>=upper.line?0:Math.max(0,marginal(output,lower)+marginal(output,upper)-1));
    else others.push(marginal(output,lower||upper));
  }
  let pGoals = 1;
  if (goalPreds.length) {
    if(!Array.isArray(matrix)||!matrix.length||matrix.some(row=>!Array.isArray(row)||row.some(p=>!Number.isFinite(p)||p<0||p>1)))return {available:false,reason:'Matriz inválida'};
    const sum=matrix.reduce((s,row)=>s+row.reduce((a,b)=>a+b,0),0);
    if(Math.abs(sum-1)>0.001)return {available:false,reason:'Matriz de marcadores no normalizada',dependency};
    pGoals = 0;
    for (let h = 0; h < matrix.length; h++) for (let a = 0; a < matrix[h].length; a++) {
      if (goalPreds.every((f) => f(h, a))) pGoals += matrix[h][a];
    }
  }
  const familyProbs=[...(goalPreds.length?[pGoals]:[]),...others];
  const lowerBound=Math.max(0,familyProbs.reduce((a,b)=>a+b,0)-Math.max(0,familyProbs.length-1));
  const upperBound=Math.min(1,...familyProbs);
  const joint = Math.max(0,Math.min(1,others.reduce((x, y) => x * y, pGoals)));
  const naive = individual.reduce((x, l) => x * l.probability, 1);
  return {
    available: true,
    dependency,
    probabilityKind:familyProbs.length>1?'independence_scenario':'single_family_model',
    bounds:{lower:lowerBound,upper:upperBound},
    individual,
    joint,
    naiveProduct: naive,
    correlationLift: naive > 0 ? joint / naive : null,
    risk: joint >= 0.7 ? 'bajo' : joint >= 0.5 ? 'medio' : 'alto',
    fairOdds: joint > 0 ? 1 / joint : null,
    assumptions: familyProbs.length>1 ? ['Escenario teórico de independencia entre familias. Dependencia real no estimada; el intervalo muestra límites matemáticos, no un intervalo de confianza.'] : [],
  };
}

const CANDIDATE_LEGS = [
  { market: '1X2', selection: '1' }, { market: '1X2', selection: '2' },
  { market: 'DC', selection: '1X' }, { market: 'DC', selection: 'X2' },
  { market: 'OU', selection: 'over', line: 1.5 }, { market: 'OU', selection: 'over', line: 2.5 },
  { market: 'OU', selection: 'under', line: 3.5 }, { market: 'OU', selection: 'under', line: 2.5 },
  { market: 'BTTS', selection: 'yes' }, { market: 'BTTS', selection: 'no' },
  { market: 'CORNERS', selection: 'over', line: 8.5 }, { market: 'CORNERS', selection: 'under', line: 10.5 },
  { market: 'CARDS', selection: 'over', line: 3.5 }, { market: 'CARDS', selection: 'under', line: 4.5 },
];

/** Genera combinaciones de 2 y 3 legs de familias distintas, ordenadas por probabilidad conjunta. */
function suggestCombinations(output, { minJoint = 0.45, maxLegP = 0.95, top = 5 } = {}) {
  const legs = CANDIDATE_LEGS.map((l) => ({ ...l, line: l.line ?? 0 }))
    .map((l) => ({ leg: l, p: marginal(output, l) }))
    .filter((x) => x.p !== undefined && x.p !== null && x.p >= 0.5 && x.p <= maxLegP)
    .map((x) => x.leg);
  const combos = [];
  const fam = (l) => FAMILY[l.market];
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      if (fam(legs[i]) === fam(legs[j])) continue;
      combos.push([legs[i], legs[j]]);
      for (let k = j + 1; k < legs.length; k++) {
        if (fam(legs[k]) === fam(legs[i]) || fam(legs[k]) === fam(legs[j])) continue;
        combos.push([legs[i], legs[j], legs[k]]);
      }
    }
  }
  const names = { home: output.match.home, away: output.match.away };
  return combos
    .map((legsC) => ({ legs: legsC, ...jointProbability(output, legsC) }))
    .filter((c) => c.available && c.joint >= minJoint)
    // Se prefieren combinaciones con más legs a igualdad aproximada de probabilidad
    .sort((a, b) => b.joint * (1 + 0.04 * b.legs.length) - a.joint * (1 + 0.04 * a.legs.length))
    .slice(0, top)
    .map((c) => ({ ...c, label: c.legs.map((l) => label(l, names)).join(' + ') }));
}

module.exports = { jointProbability, suggestCombinations, marginal, CANDIDATE_LEGS, pairRelation, dependencyAudit };
