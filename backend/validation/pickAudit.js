'use strict';
/**
 * Auditoría de los picks principales (una selección por partido, última versión
 * anterior al inicio). A diferencia de las métricas sobre todas las filas, aquí
 * no hay selecciones complementarias: el % de acierto es el del pick que ve el
 * usuario en «Top confianza».
 */
const config = require('../config');
const { wilson, valid: validOutcome } = require('./accuracyAudit');
const { grade, rankIndex } = require('../engine/confidence');

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayOf = (unix) => fmt.format(new Date(unix * 1000));

function summarize(rows) {
  rows = rows.filter(r=>!r.void && validOutcome(r));
  const n = rows.length;
  if (!n) return { n: 0, wins: 0, losses: 0, hitRate: null, interval: null, meanProbability: null, calibrationGap: null, brier: null };
  const wins = rows.reduce((s, r) => s + (r.outcome === 1 ? 1 : 0), 0);
  const meanProbability = rows.reduce((s, r) => s + r.probability, 0) / n;
  const hitRate = wins / n;
  const brier = rows.reduce((s, r) => s + (r.probability - r.outcome) ** 2, 0) / n;
  return {
    n, wins, losses: n - wins, hitRate, interval: wilson(wins, n),
    meanProbability, calibrationGap: hitRate - meanProbability, brier,
  };
}

function group(rows, keyFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.entries()].map(([name, list]) => ({ name, ...summarize(list) }))
    .sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
}

function probabilityBucket(p) {
  // 5 puntos porcentuales; el tramo superior se etiqueta 95–100% (no 90–95%).
  const lo = p >= 0.95 ? 0.95 : Math.floor(p * 20) / 20;
  const hi = Math.min(1, lo + 0.05);
  return `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`;
}

function scoreOf(r) {
  return Number.isFinite(r.confidence_score) ? r.confidence_score : null;
}

/**
 * @param rows filas de repos.settledPredictions({ onlyPicks: true })
 * @param topN tamaño del «Top confianza» diario que se quiere auditar
 */
function auditPicks(rows, { topN = 10 } = {}) {
  const unique=new Map(), ambiguous=new Set();
  let invalid=0;
  for(const r of rows){
    if(!r.is_pick)continue;
    if(r.match_id==null || !Number.isFinite(r.start_time) || !Number.isFinite(r.probability) || r.probability<0 || r.probability>1 || (r.created_at!=null && (!Number.isFinite(r.created_at)||r.created_at>=r.start_time))){invalid++;continue;}
    const k=String(r.match_id);
    if(unique.has(k))ambiguous.add(k);else unique.set(k,r);
  }
  for(const k of ambiguous)unique.delete(k);
  const candidates=[...unique.values()];
  const valid=candidates.filter(r=>!r.void&&validOutcome(r));
  const withScore=valid.filter(r=>scoreOf(r)!==null);
  const days=new Map();
  for(const r of candidates){
    const d=dayOf(r.start_time);
    if(!days.has(d))days.set(d,[]);
    days.get(d).push(r);
  }
  const topRows=[], ranked=[];
  const status=list=>{
    const m=summarize(list), voidCount=list.filter(r=>!!r.void).length;
    return {...m,selected:list.length,void:voidCount,pending:list.length-m.n-voidCount,
      coverage:list.length?m.n/list.length:null,
      logLoss:m.n?-list.filter(r=>!r.void&&validOutcome(r)).reduce((a,r)=>{const p=Math.max(1e-12,Math.min(1-1e-12,r.probability));return a+r.outcome*Math.log(p)+(1-r.outcome)*Math.log(1-p)},0)/m.n:null};
  };
  const topDaily=[...days.entries()].map(([date,list])=>{
    const top=list.filter(r=>Number.isFinite(scoreOf(r))).sort((a,b)=>rankIndex(b.probability,scoreOf(b))-rankIndex(a.probability,scoreOf(a))||a.start_time-b.start_time||String(a.match_id).localeCompare(String(b.match_id))).slice(0,topN);
    topRows.push(...top);
    ranked.push(...top.map((r,i)=>({...r,position:i+1})));
    return {date,candidates:list.length,...status(top),all:status(list)};
  }).sort((a,b)=>b.date.localeCompare(a.date));
  const groups=(rs,key)=>{
    const m=new Map();for(const r of rs){const k=String(key(r));if(!m.has(k))m.set(k,[]);m.get(k).push(r);}
    return [...m].map(([name,list])=>({name,...status(list)})).sort((a,b)=>b.selected-a.selected||a.name.localeCompare(b.name));
  };
  return {...status(candidates),topN,topOverall:status(topRows),invalidRows:invalid,ambiguousMatches:ambiguous.size,
    missingConfidence:candidates.filter(r=>scoreOf(r)===null).length,
    byConfidence:group(withScore,r=>grade(scoreOf(r))),
    byProbability:group(valid,r=>probabilityBucket(r.probability)),
    byMarket:group(valid,r=>r.market),byDay:group(valid,r=>dayOf(r.start_time)),
    topByLine:groups(topRows,r=>[r.market,r.selection,r.line??0].join(' / ')),
    topByProbability:groups(topRows,r=>probabilityBucket(r.probability)),
    topByPosition:groups(ranked,r=>r.position).sort((a,b)=>Number(a.name)-Number(b.name)),
    topByVersion:groups(topRows,r=>r.model_version??'desconocida'),topDaily,
    notes:['Reconstrucción retrospectiva SIN filtro de fiabilidad: último pick anterior al inicio de cada partido; no es captura de pantalla.',
      'Se ordena antes de liquidar; pendientes y anulados conservan su posición. Sin confianza no se inventa un índice.',
      'IC95 Wilson orientativo. Brecha = acierto observado − probabilidad media. Negativa = sobreconfianza.']};
}

module.exports = { auditPicks, summarize, probabilityBucket, dayOf };
