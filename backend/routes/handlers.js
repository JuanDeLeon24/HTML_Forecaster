'use strict';
/**
 * Manejadores de la API independientes del transporte. Los usa Express (servidor)
 * y también el enrutador en memoria de la versión de archivo único (standalone),
 * de modo que ambas versiones ejecutan exactamente la misma lógica.
 */
const config = require('../config');
const services = require('../services');
const jobs = require('../lib/jobs');
const { getProvider } = require('../providers');
const { refreshLive, captureOne, settleFinished, finalStats } = require('../collectors/live');
const { validLeg, liveProbability } = require('../engine/live');
const { evaluateValue } = require('../engine/valueBets');
const { marginal } = require('../engine/combinations');
const { sendWhatsApp, buildTopMessage } = require('../lib/whatsapp');
const { isIsoDate, today, nowSec, localDate, shiftDate } = require('../lib/dates');
const { buildRankings, opportunitiesFor } = require('../engine/ranking');
const { jointProbability } = require('../engine/combinations');
const { fullReport, monitoring } = require('../validation/metrics');
const { auditPicks } = require('../validation/pickAudit');
const { auditLines } = require('../validation/lineAudit');
const { auditSnapshots } = require('../validation/snapshotAudit');
const { runBacktests } = require('../backtesting');
const { collect1X2, blendLoss } = require('../learning/weights');
const { detectDrift } = require('../learning/walkForward');
const { label, legKey } = require('../engine/markets');
const { settleDate } = require('../collectors/settleDate');
const { getModelParams } = require('../learning/params');

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const dateOf = (q, b) => {
  const d = q.date || b?.date || today();
  if (!isIsoDate(d)) throw new ApiError(400, 'Fecha inválida, use YYYY-MM-DD');
  return d;
};
const fromOf = d => {if(!d)return undefined;if(!isIsoDate(d))throw new ApiError(400,'Fecha desde inválida');return services.dayRange(d)[0];};
const toOf = d => {if(!d)return undefined;if(!isIsoDate(d))throw new ApiError(400,'Fecha hasta inválida');return services.dayRange(d)[1];};

/**
 * Fecha cercana (±21 días) que sí tiene partidos guardados, para no dejar la pantalla
 * vacía cuando el día elegido no tiene fútbol. En empate gana la fecha futura.
 */
function nearestDateWithMatches(repos, date) {
  const [from] = services.dayRange(shiftDate(date, -21));
  const [, to] = services.dayRange(shiftDate(date, 22));
  const counts = new Map();
  for (const t of repos.matchTimesBetween(from, to)) {
    const d = localDate(t);
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  const distance = (d) => Math.abs(Date.parse(d) - Date.parse(date));
  const candidates = [...counts.entries()]
    .filter(([d]) => d !== date)
    .map(([d, count]) => ({ date: d, count }))
    .sort((a, b) => distance(a.date) - distance(b.date) || (a.date < b.date ? 1 : -1));
  return candidates[0] ?? null;
}

const routes = [
  ['GET', '/health', () => {
    const repos = services.getRepos();
    return { ok: true, version: config.model.version, provider: config.provider, fallbackProvider: config.fallbackProvider ?? null, timezone: config.timezone, standalone: !!config.standalone, whatsapp: !!config.whatsapp?.enabled, whatsappWebTo: config.whatsapp?.webTo ?? null, counts: repos.counts(), needsBootstrap: repos.counts().finished < 500, lastRuns: repos.lastRuns(5), now: nowSec() };
  }],

  ['GET', '/matches', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const forecasts = new Map(repos.forecastsBetween(from, to).map((f) => [f.matchId, f]));
    const matches = repos.matchesBetween(from, to).map((m) => {
      const f = forecasts.get(m.id);
      const settled=new Map(f?repos.predictionsForForecast(f.id).map(p=>[legKey(p),p]):[]);
      const gradeLeg=leg=>{const p=settled.get(legKey(leg));return !p?'unrecorded':p.void?'void':m.status==='finished'&&p.outcome===1?'won':m.status==='finished'&&p.outcome===0?'lost':'pending';};
      return {
        id: m.id, startTime: m.start_time, status: m.status, tournament: m.tournament_name, category: m.tournament_category,
        home: m.home_name, away: m.away_name, homeGoals: m.home_goals, awayGoals: m.away_goals, updatedAt:m.updated_at, provider:m.provider,
        forecast: f ? {
          status: f.output.status, reason: f.output.reason ?? null, createdAt: f.createdAt,
          p1X2: f.output.probabilities?.['1X2'] ?? null, over25: f.output.probabilities?.OU?.over?.['2.5'] ?? null,
          btts: f.output.probabilities?.BTTS?.yes ?? null, pick: f.output.pick ?? null, lambdas: f.output.lambdas ?? null,
          opportunities:opportunitiesFor(f).map(o=>({...o,result:gradeLeg(o)})),
          pickResult:f.output.pick?gradeLeg(f.output.pick):null,
          quality: { score: f.quality.score, grade: f.quality.grade },
          confidence: f.output.confidence ? { score: f.output.confidence.score, grade: f.output.confidence.grade } : null,
        } : null,
      };
    });
    const run=repos.lastCollectionFor?.(date);let coverage=null;
    try{coverage=JSON.parse(run?.summary_json||'null');}catch{}
    return { date, timezone: config.timezone, count: matches.length, matches, coverage, coverageMode:config.collection.coverageMode||'all', nearest: nearestDateWithMatches(repos, date) };
  }],

  ['GET', '/forecasts/:matchId', ({ params }) => {
    const repos = services.getRepos();
    const matchId = params.matchId;
    const match = repos.getMatch(matchId);
    if (!match) throw new ApiError(404, 'Partido no encontrado');
    const f = repos.latestForecast(matchId);
    const predictions = f ? repos.predictionsForForecast(f.id).map((p) => ({ ...p, label: label(p, { home: match.home_name, away: match.away_name }) })) : [];
    return { match, forecast: f, predictions, odds: repos.oddsFor(match.id), incidents: repos.incidentsFor(match.id), stats: repos.statsFor(match.id), modelPredictions: f && repos.modelPredictionsFor ? repos.modelPredictionsFor(f.id) : [] };
  }],

  ['GET', '/rankings', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const forecasts = repos.forecastsBetween(from, to);
    const picks = repos.settledPredictions({ onlyPicks: true });
    const pastMatches = new Map();
    for (const f of forecasts) {
      f.marketRecord = {};
      for (const p of picks) {
        if (!p.settled_at || p.settled_at >= f.createdAt || p.start_time >= f.createdAt) continue;
        const record = f.marketRecord[p.market] ??= { wins: 0, n: 0 };
        record.wins += p.outcome;
        record.n++;
      }
      for (const team of Object.values(f.inputs?.profiles || {})) {
        for (const game of (team.matches || []).slice(0, 5)) {
          if (Math.abs(game.gf - game.ga) < 4) continue;
          if (!pastMatches.has(game.matchId)) pastMatches.set(game.matchId, repos.getMatch(game.matchId));
          const past = pastMatches.get(game.matchId);
          game.opponentName = game.isHome ? past?.away_name : past?.home_name;
        }
      }
    }
    const rk = buildRankings(forecasts, Math.min(200,Math.max(1,Number.parseInt(query.limit,10)||10)));
    // El ranking de valor refleja la decisión final guardada (incluye el límite de exposición diaria)
    const accepted = new Set(repos.valueBetsBetween(from, to).filter((v) => v.accepted).map((v) => `${v.match_id}|${v.market}|${v.selection}|${v.line}`));
    rk.value = rk.value.filter((v) => accepted.has(`${v.matchId}|${v.market}|${v.selection}|${v.line}`));
    return { date, ...rk };
  }],

  ['POST', '/rankings/snapshot', ({query,body})=>{
    const date=dateOf(query,body),mode=body?.mode;
    if(!['filtered','unfiltered'].includes(mode)||!Array.isArray(body?.rows)||body.rows.length>10)throw new ApiError(400,'Vista de ranking inválida');
    const repos=services.getRepos(),[from,to]=services.dayRange(date),at=nowSec();
    const rk=buildRankings(repos.forecastsBetween(from,to),10);
    const rows=(mode==='filtered'?rk.confidenceReliable:rk.confidence).map(r=>({
      matchId:r.matchId,forecastId:r.forecastId,modelVersion:r.modelVersion,issuedAt:r.issuedAt,startTime:r.startTime,
      market:r.market,selection:r.selection,line:r.line,probability:r.probability,confidenceScore:r.confidenceScore,
      qualityScore:r.qualityScore,riskFlags:r.riskFlags,match:r.match,tournament:r.tournament,label:r.label
    }));
    const identity=r=>[r.matchId,r.forecastId,r.market,r.selection,r.line,r.probability];
    if(JSON.stringify(rows.map(identity))!==JSON.stringify(body.rows.map(r=>r&&identity(r))))throw new ApiError(409,'El ranking cambió; vuelve a cargar para registrar la vista exacta.');
    if(!rows.some(r=>Number.isFinite(r.issuedAt)&&r.issuedAt<=at&&r.startTime>at))return {saved:false,reason:'Sin pronósticos futuros en la vista'};
    const saved=repos.saveRankingSnapshot(date,mode,rows,at);
    return {saved:true,id:saved.id,capturedAt:saved.captured_at};
  }],
  ['GET','/rankings/snapshots',({query})=>{
    const date=query.date?dateOf(query):null;
    return {items:services.getRepos().rankingSnapshots(date)};
  }],

  ['POST', '/combination', ({ body }) => {
    const { matchId, legs } = body || {};
    if (typeof matchId!=='string' || !Array.isArray(legs) || !legs.length || legs.length>12 || legs.some(l=>!l||typeof l!=='object'||!validLeg({...l,line:l.line??0}))) throw new ApiError(400, 'Se requiere matchId y legs[]');
    const f = services.getRepos().latestForecast(matchId);
    if (!f || f.output.status !== 'ok') throw new ApiError(404, 'No hay pronóstico disponible para ese partido');
    return jointProbability(f.output, legs.map((l) => ({ market: l.market, selection: String(l.selection), line: Number(l.line ?? 0) })));
  }],

  ['GET', '/performance', ({ query }) => {
    const repos = services.getRepos();
    const rows = repos.settledPredictions({
      from: fromOf(query.from), to: toOf(query.to), market: query.market || undefined,
      tournamentId: query.tournament || undefined, teamId: query.team || undefined,
    });
    const params = getModelParams(repos);
    const groups = collect1X2(repos);
    const drift = detectDrift(groups.map((g) => blendLoss(g, params.ensemble)).filter((x) => x !== null));
    const filters = { from: fromOf(query.from), to: toOf(query.to), market: query.market || undefined,
      tournamentId: query.tournament || undefined, teamId: query.team || undefined, onlyPicks: true };
    return {
      ...fullReport(rows), params, learnedHistory: repos.allParams(), monitoring: monitoring(rows, config.timezone),
      // Auditoría específica del pick principal: una selección por partido, IC95 y Top confianza diario.
      pickAudit: auditPicks(repos.topConfidenceRows(filters), { topN: 10 }),
      lineAudit: auditLines(rows),
      snapshotAudit: auditSnapshots(repos.firstRankingSnapshots(query.from||null,query.to||null),repos.settledPredictions({from:fromOf(query.from),to:toOf(query.to)})),
      trainingHistory: repos.trainingHistory ? repos.trainingHistory(30) : [], calibrationResults: repos.latestCalibration ? repos.latestCalibration() : [], drift,
    };
  }],

  ['GET', '/history', ({ query }) => {
    const repos = services.getRepos();
    const items = repos.history({ from: fromOf(query.from), to: toOf(query.to), tournamentId: query.tournament || undefined, teamId: query.team || undefined });
    const picks = new Map(repos.picksForForecasts(items.map((i) => i.forecast_id)).map((p) => [p.forecast_id, p]));
    return {
      items: items.map((i) => {
        const p = picks.get(i.forecast_id);
        const post = i.post_analysis_json ? JSON.parse(i.post_analysis_json) : null;
        return {
          forecastId: i.forecast_id, matchId: i.match_id, startTime: i.start_time, status: i.status, tournament: i.tournament_name,
          match: `${i.home_name} vs ${i.away_name}`, score: i.home_goals !== null ? `${i.home_goals}-${i.away_goals}` : null,
          pick: p ? { label: label(p, { home: i.home_name, away: i.away_name }), probability: p.probability, outcome: p.outcome, void: p.void } : null,
          // Acierto del pick principal. El antiguo hitRate contaba todas las selecciones ≥50%
          // (incluidas complementarias) y sobreestimaba el resultado que ve el usuario.
          hitRate: p && !p.void && (p.outcome === 0 || p.outcome === 1) ? p.outcome : null,
          selectionHitRate: i.total_hp ? i.hits_hp / i.total_hp : null,
          graded: i.total_hp, settled: i.settled, modelVersion: i.model_version,
          causes: post?.causes ?? [],
        };
      }),
      tournaments: repos.tournamentsList(),
    };
  }],

  ['GET', '/predictions', ({query})=>{
    const limit=Math.min(1000,Math.max(1,Number.parseInt(query.limit,10)||100)),offset=Math.max(0,Math.min(1000000,Number.parseInt(query.offset,10)||0));
    const filters={from:fromOf(query.from),to:toOf(query.to),market:query.market||undefined,tournamentId:query.tournament||undefined,teamId:query.team||undefined};
    const repos=services.getRepos(), {rows,stats}=repos.predictionPage({...filters,onlyPicks:query.onlyPicks==='1',limit,offset});
    const predictions=rows.map(p=>({forecastId:p.forecast_id,matchId:p.match_id,startTime:p.start_time,status:p.status,tournament:p.tournament_name,match:p.home_name+' vs '+p.away_name,score:p.home_goals!=null&&p.away_goals!=null?p.home_goals+'-'+p.away_goals:null,market:p.market,selection:p.selection,line:p.line,probability:p.probability,outcome:p.outcome,outcomeLabel:p.void?'anulada':p.outcome===1?'acertada':p.outcome===0?'fallada':'pendiente',void:p.void,createdAt:p.created_at,settledAt:p.settled_at}));
    // Precisión sobre picks principales (una fila por partido). La precisión sobre todas
    // las filas mezcla over/under y 1/X/2 complementarios, así que se expone aparte.
    const pickRows=repos.settledPredictions({...filters,onlyPicks:true});
    const pickWins=pickRows.filter(r=>r.outcome===1).length, pickSettled=pickRows.length;
    stats.selectionPrecision=stats.acertadas+stats.falladas?100*stats.acertadas/(stats.acertadas+stats.falladas):null;
    stats.precision=stats.selectionPrecision;
    stats.pickWins=pickWins; stats.pickSettled=pickSettled; stats.pickLosses=pickSettled-pickWins;
    stats.pickPrecision=pickSettled?100*pickWins/pickSettled:null;
    stats.pick={n:pickSettled,wins:pickWins,losses:pickSettled-pickWins,precision:stats.pickPrecision};
    return {predictions,stats,counts:repos.counts(),limit,offset};
  }],

  ['GET', '/backtesting', () => {
    const repos = services.getRepos();
    const bt = runBacktests({ predictions: repos.settledPredictions({}), valueBets: repos.settledValueBets(), bankroll: config.model.bankroll });
    return { bankroll: config.model.bankroll, strategies: bt };
  }],

  ['GET', '/value-bets', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const rows = services.getRepos().valueBetsBetween(from, to).map((v) => ({
      ...v, clv:null, closing_odds:null, closing_implied_no_vig:null, match: `${v.home_name} vs ${v.away_name}`, label: label(v, { home: v.home_name, away: v.away_name }),
    }));
    return { date, bankroll: config.model.bankroll, kellyFraction: config.model.kellyFraction, accepted: rows.filter((v) => v.accepted), discarded: rows.filter((v) => !v.accepted) };
  }],

  ['GET', '/live', async ({ query }) => {
    const date=dateOf(query);
    const {summary,live}=await refreshLive({provider:getProvider(),repos:services.getRepos(),date});
    return {date,count:live.length,refreshed:summary,refreshError:summary.errors?'Una o más capturas fallaron; solo se muestran capturas válidas.':null,matches:live,mode:'paper',calibratedLive:false};
  }],
  // Observación experimental en papel. No ejecuta ni recomienda apuestas reales.
  ['POST', '/live-bet', async ({body})=>{
    const b=body||{}, repos=services.getRepos();
    const leg={market:b.market,selection:b.selection,line:b.line??0};
    if(!validLeg(leg)||typeof b.matchId!=='string'||!Number.isSafeInteger(b.snapshotId))throw new ApiError(400,'Mercado o instantánea inválidos');
    if(typeof b.stake!=='number'||!Number.isFinite(b.stake)||b.stake<.01||b.stake>1||Math.abs(b.stake*100-Math.round(b.stake*100))>1e-8)throw new ApiError(400,'Exposición virtual entre 0,01 y 1 unidad, con dos decimales');
    if(typeof b.odds!=='number'||!Number.isFinite(b.odds)||b.odds<=1||b.odds>1000||typeof b.source!=='string'||!b.source.trim()||b.source.length>80||b.confirmed!==true)throw new ApiError(400,'Introduce una cuota observada manualmente, fuente y confirmación; no se inventan cuotas');
    const old=repos.liveSnapshot(b.snapshotId), now=nowSec();
    if(!old||old.match_id!==b.matchId||now-old.captured_at>45||now<old.captured_at||!Number.isInteger(b.observedAt)||b.observedAt<old.captured_at||b.observedAt>now||now-b.observedAt>30)throw new ApiError(422,'Instantánea o cuota caducada; actualiza y vuelve a confirmar');
    let fresh;
    try{fresh=await captureOne({provider:getProvider(),repos,matchId:b.matchId});}
    catch(e){throw new ApiError(502,'No se pudo verificar el partido; observación rechazada');}
    const prev=old.payload.match, m=fresh?.match;
    if(!m||m.livePeriod!==prev.livePeriod||m.home_goals!==prev.home_goals||m.away_goals!==prev.away_goals||m.liveMinute!==prev.liveMinute||m.minuteEstimated!==false||fresh.live.minute===null||fresh.live.minute>=85||nowSec()-b.observedAt>45)throw new ApiError(422,'Cambió el estado, reloj estimado o cuota caducada; no se registra');
    if(!fresh.stats.available||fresh.incidents===null||fresh.live.quality?.statPairs<2)throw new ApiError(422,'Estadísticas o incidencias insuficientes');
    // Compare red/card/corner state so a material event invalidates a previously observed quote.
    for(const k of ['home_red','away_red','home_yellow','away_yellow','home_corners','away_corners'])if(fresh.stats[k]!==old.payload.stats[k])throw new ApiError(422,'Cambió una estadística relevante; actualiza la cuota');
    const p=liveProbability(fresh.live,leg);
    if(!Number.isFinite(p)||p<=0||p>=1)throw new ApiError(422,'Mercado no disponible o ya resuelto');
    // Prices are self-reported observations only. Raw implied probability is not no-vig.
    const implied=1/b.odds, stake=b.stake;
    const [dayStart,dayEnd]=services.dayRange(today());
    const result=repos.tx(()=>{
      const open=repos.observedOpenLiveBets();
      const day=repos.liveBetsBetween(dayStart,dayEnd).filter(x=>repos.isObservedLiveBet(x.id));
      if(open.some(x=>x.match_id===b.matchId)||day.some(x=>x.match_id===b.matchId&&x.market===leg.market&&x.selection===leg.selection&&x.line===leg.line))throw new ApiError(422,'Ya existe una observación virtual para este partido');
      if(open.reduce((sum,x)=>sum+x.stake,0)+stake>5||day.reduce((sum,x)=>sum+x.stake,0)+stake>5)throw new ApiError(422,'Límite de exposición virtual alcanzado');
      const insert=repos.saveLiveBet({matchId:b.matchId,...leg,odds:b.odds,liveOdds:b.odds,modelProbability:p,impliedProbability:implied,edgePercent:p-implied,expectedValue:p*b.odds-1,kellyFraction:0,stake,confidenceScore:0,minute:fresh.live.minute,homeGoalsAtBet:m.home_goals,awayGoalsAtBet:m.away_goals});
      const betId=Number(insert.lastInsertRowid);
      repos.saveLiveQuote({snapshotId:fresh.snapshotId,betId,observedAt:b.observedAt,source:b.source.trim(),...leg,odds:b.odds});
      return betId;
    });
    return {status:201,body:{betId:result,mode:'paper',provenance:'manual_unverified',calibratedLive:false,message:'Observación simulada registrada. No se realizó ninguna apuesta.'}};
  }],
  ['GET','/live-lab',({query})=>{
    const repos=services.getRepos(),limit=Math.min(10000,Math.max(1,Number.parseInt(query.limit,10)||5000));
    return {...require('../validation/liveLab').report(repos.liveEvaluationRows(limit)),temporal:require('../learning/liveTemporal').evaluate(repos.liveTemporalRows(limit))};
  }],
  ['GET', '/live-bets', ({query})=>{
    const limit=Math.max(1,Math.min(100,Number.parseInt(query.limit,10)||50)),offset=Math.max(0,Math.min(100000,Number.parseInt(query.offset,10)||0));
    return {bets:services.getRepos().liveBetHistory(limit,offset,query.matchId||null),limit,offset,mode:'paper'};
  }],
  ['POST','/live-bet/:id/settle',async({params})=>{
    const repos=services.getRepos(), bet=repos.getLiveBet(Number(params.id));
    if(!bet)throw new ApiError(404,'Observación no encontrada');
    if(!repos.isObservedLiveBet(bet.id))throw new ApiError(422,'Registro legado sin procedencia verificable; excluido de la evaluación');
    if(bet.outcome!==null)throw new ApiError(422,'Observación ya liquidada');
    const m=await getProvider().getMatch(bet.match_id).catch(()=>null);
    if(!m||m.id!==bet.match_id||m.status!=='finished'||!repos.upsertMatch(m))throw new ApiError(422,'Resultado final no confirmado');
    repos.observeLiveFinal(m);
    settleFinished(repos,m,await finalStats(getProvider(),m));
    const result=repos.getLiveBet(bet.id);
    if(result.outcome===null)throw new ApiError(422,'No hay datos o reglas de mercado suficientes para liquidación automática');
    return {ok:true,betId:bet.id,outcome:result.outcome,profit:result.profit,mode:'paper'};
  }],

  /** Texto del resumen para enviarlo desde WhatsApp Web (tu cuenta) sin APIs de pago. */
  ['GET', '/notify/preview', ({ query }) => {
    const date = dateOf(query);
    const [from, to] = services.dayRange(date);
    const repos = services.getRepos();
    const rk = buildRankings(repos.forecastsBetween(from, to), 10);
    const accepted = new Set(repos.valueBetsBetween(from, to).filter((v) => v.accepted).map((v) => `${v.match_id}|${v.market}|${v.selection}|${v.line}`));
    rk.value = rk.value.filter((v) => accepted.has(`${v.matchId}|${v.market}|${v.selection}|${v.line}`));
    return { date, text: buildTopMessage(rk, date), to: config.whatsapp?.webTo ?? null };
  }],

  ['POST', '/notify', async ({ query, body }) => {
    const date = dateOf(query, body);
    const [from, to] = services.dayRange(date);
    const rankings = buildRankings(services.getRepos().forecastsBetween(from, to), 10);
    const text = buildTopMessage(rankings, date);
    const result = await sendWhatsApp(text);
    return { sent: true, text, result };
  }],

  ['GET', '/export', ({ query }) => {
    const repos = services.getRepos();
    const esc = v => {if(v==null)return '';let str=String(v);if(typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(str))str="'"+str;return /[",\r\n]/.test(str)?'"'+str.replace(/"/g,'""')+'"':str;};
    const line = (arr) => arr.map(esc).join(',');
    let rows;
    if (query.type === 'value') {
      rows = [line(['fecha', 'partido', 'mercado', 'seleccion', 'linea', 'cuota', 'prob_modelo', 'prob_implicita', 'edge', 'ev', 'stake', 'confianza', 'aceptada', 'motivo', 'resultado', 'beneficio','match_id','forecast_id','version_modelo','emitido_utc'])];
      for (const v of repos.valueBetsBetween(0, 2 ** 31)) rows.push(line([new Date(v.start_time * 1000).toISOString(), `${v.home_name} vs ${v.away_name}`, v.market, v.selection, v.line, v.odds, v.model_probability, v.bookmaker_probability, v.edge_percent, v.expected_value, v.stake, v.confidence_score, v.accepted, v.discard_reason, v.outcome, v.profit,v.match_id,v.forecast_id,v.model_version,v.created_at?new Date(v.created_at*1000).toISOString():null]));
    } else {
      const filter={from:fromOf(query.from),to:toOf(query.to),market:query.market||undefined,tournamentId:query.tournament||undefined,teamId:query.team||undefined,onlyPicks:query.onlyPicks==='1'};
      const all=[];
      for(let offset=0;offset<100000;offset+=1000){
        const page=repos.predictionPage({...filter,limit:1000,offset});
        for(const p of page.rows)all.push([new Date(p.start_time*1000).toISOString(),p.home_name+' vs '+p.away_name,p.tournament_name,p.market,p.selection,p.line,p.probability,p.raw_probability??p.probability,p.confidence_score,p.odds,p.is_pick?'SI':'NO',p.void?'ANULADA':p.outcome===1?'ACERTADA':p.outcome===0?'FALLADA':'PENDIENTE',p.void?'ANULADA':p.outcome===null?'':p.outcome===1?'ACIERTO':'FALLO',p.match_id,p.forecast_id,p.model_version,p.created_at?new Date(p.created_at*1000).toISOString():null,p.settled_at?new Date(p.settled_at*1000).toISOString():null]);
        if(page.rows.length<1000)break;
        if(offset+1000>=100000&&page.stats.total>100000)throw new ApiError(422,'Acota el rango de exportación a 100000 filas');
      }
      rows = [line(['fecha', 'partido', 'torneo', 'mercado', 'seleccion', 'linea', 'probabilidad', 'prob_cruda', 'confianza', 'cuota', 'pick', 'estado', 'resultado','match_id','forecast_id','version_modelo','emitido_utc','liquidado_utc'])];
      for (const r of all) rows.push(line(r));
    }
    return { type: query.type || 'predictions', filename: `html_forecaster_${query.type || 'predicciones'}.csv`, csv: rows.join('\n') };
  }],

  ['GET', '/teams', ({ query }) => services.getRepos().teamsSearch(String(query.q || ''))],

  ['GET', '/model', () => {
    const repos = services.getRepos();
    return { params: getModelParams(repos), learned: repos.allParams() };
  }],

  // ---- acciones (tareas en segundo plano)
  ['POST', '/collect', ({ query, body }) => {
    const date = dateOf(query, body);
    const mode=body?.coverageMode??config.collection.coverageMode??'all';
    if(!['all','selected'].includes(mode))throw new ApiError(400,'Cobertura inválida');
    const r = jobs.start('collect', async (progress) => {
      const collected = await services.collect(date, progress, {coverageMode:mode});
      const forecasted = await services.forecastAndSettle(date);
      return { collected, forecasted };
    });
    return { status: r.alreadyRunning ? 409 : 202, body: r };
  }],
  ['POST', '/forecast', ({ query, body }) => services.forecastAndSettle(dateOf(query, body))],
  ['POST', '/bootstrap', () => {
    const r = jobs.start('bootstrap', (progress) => services.bootstrap(progress));
    return { status: r.alreadyRunning ? 409 : 202, body: r };
  }],
  ['POST', '/settle', () => ({ status: 202, body: jobs.start('settle', async () => ({ settled: await services.settle(), learned: services.learn() })) })],
  ['POST','/settle-date',async({query,body})=>{
    const date=query.date??body?.date;
    if(!isIsoDate(date))throw new ApiError(400,'Fecha inválida, use YYYY-MM-DD');
    return settleDate(date,{provider:getProvider(),repos:services.getRepos(),maxRequests:config.collection.maxRequestsPerRun??85});
  }],
  ['POST', '/learn', () => services.learn()],
  ['GET', '/jobs', () => jobs.list()],
  ['GET', '/jobs/:id', ({ params }) => {
    const j = jobs.get(params.id);
    if (!j) throw new ApiError(404, 'Job no encontrado');
    return j;
  }],
];

/** Compila '/forecasts/:matchId' → { regex, keys } */
const compiled = routes.map(([method, path, handler]) => {
  const keys = [];
  const regex = new RegExp(`^${path.replace(/:(\w+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; })}$`);
  return { method, path, regex, keys, handler };
});

/**
 * Despacha una petición. Devuelve { status, body }. Los manejadores pueden devolver
 * directamente el cuerpo (status 200) o { status, body } explícito.
 */
async function dispatch(method, pathname, query = {}, body = null) {
  // Si body es null pero query.body existe, usarlo como body (para compatibilidad con tests)
  if (body == null && query && query.body) {
    body = query.body;
    query = { ...query };
    delete query.body;
  }
  for (const r of compiled) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try {
      const out = await r.handler({ params, query, body });
      if (out && typeof out === 'object' && 'status' in out && 'body' in out && Object.keys(out).length === 2) return out;
      return { status: 200, body: out };
    } catch (err) {
      return { status: err.status || 500, body: { error: err.message || 'Error interno' }, error: err };
    }
  }
  return { status: 404, body: { error: 'Ruta no encontrada' } };
}

module.exports = { dispatch, routes, ApiError };
