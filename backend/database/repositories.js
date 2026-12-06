'use strict';
/**
 * Repositorios: TODO el SQL de la aplicación. El resto del código trabaja con
 * objetos canónicos independientes del proveedor de datos.
 */
const { nowSec } = require('../lib/dates');
const { validateMatch, sanitizeStats, validateOdds } = require('../validators');
const { recordError } = require('../lib/logger');
const { migrate } = require('./migrations');

const STAT_COLS = ['corners', 'yellow', 'red', 'shots', 'sot', 'possession', 'fouls', 'xg'];

function createRepositories(db) {
  migrate(db);
  // ---------------------------------------------------------------- escritura
  function upsertTeam(t) {
    db.run(`INSERT INTO teams(id, provider, name, short_name, country, updated_at)
            VALUES(?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, short_name=excluded.short_name,
              country=COALESCE(excluded.country, teams.country), updated_at=excluded.updated_at`,
    t.id, t.provider, t.name, t.shortName ?? null, t.country ?? null, nowSec());
  }

  function upsertTournament(t) {
    if (!t?.id) return;
    db.run(`INSERT INTO tournaments(id, provider, name, category, updated_at) VALUES(?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category, updated_at=excluded.updated_at`,
    t.id, t.provider, t.name, t.category ?? null, nowSec());
  }

  /** Guarda un partido SOLO si supera la validación; si no, lo registra en errors.log y devuelve false. */
  function upsertMatch(m) {
    const errors = validateMatch(m);
    if (errors.length) {
      recordError({ source: m?.provider ?? 'desconocido', endpoint: m?.id ?? null, error: `partido rechazado: ${errors.join('; ')}`, impact: 'el partido no se guarda ni se usa en el análisis' });
      return false;
    }
    const old=getMatch(m.id);
    if(old&&(old.provider!==m.provider||old.home_team_id!==m.home.id||old.away_team_id!==m.away.id||
      (old.status==='finished'&&m.status!=='finished')||
      (old.status==='inprogress'&&['notstarted','unknown'].includes(m.status))))return false;
    upsertTeam({ ...m.home, provider: m.provider });
    upsertTeam({ ...m.away, provider: m.provider });
    if (m.tournament) upsertTournament({ ...m.tournament, provider: m.provider });
    db.run(`INSERT INTO matches(id, provider, provider_ref, tournament_id, tournament_name, season_id, round, start_time,
              status, home_team_id, away_team_id, home_goals, away_goals, home_goals_ht, away_goals_ht, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET provider_ref=COALESCE(excluded.provider_ref, matches.provider_ref),
              tournament_id=excluded.tournament_id, tournament_name=excluded.tournament_name,
              season_id=excluded.season_id, round=excluded.round, start_time=excluded.start_time,
              status=excluded.status, home_goals=excluded.home_goals, away_goals=excluded.away_goals,
              home_goals_ht=excluded.home_goals_ht, away_goals_ht=excluded.away_goals_ht, updated_at=excluded.updated_at`,
    m.id, m.provider, m.providerRef ?? null, m.tournament?.id ?? null, m.tournament?.name ?? null,
    m.seasonId ?? null, m.round ?? null, m.startTime, m.status, m.home.id, m.away.id,
    m.homeGoals ?? null, m.awayGoals ?? null, m.homeGoalsHt ?? null, m.awayGoalsHt ?? null, nowSec());
    return true;
  }

  function saveStats(matchId, raw, ctx = {}) {
    const s = sanitizeStats(raw, { source: ctx.source, endpoint: ctx.endpoint ?? `${matchId}/statistics` });
    if(!s.available&&statsFor(matchId)?.available===1)return;
    const cols = [];
    const vals = [];
    for (const c of STAT_COLS) {
      const k = c[0].toUpperCase() + c.slice(1);
      cols.push(`home_${c}`, `away_${c}`);
      vals.push(s?.[`home${k}`] ?? null, s?.[`away${k}`] ?? null);
    }
    db.run(`INSERT OR REPLACE INTO match_stats(match_id, available, ${cols.join(',')}, fetched_at)
            VALUES(?,?,${cols.map(() => '?').join(',')},?)`,
    matchId, s?.available ? 1 : 0, ...vals, nowSec());
  }

  function saveIncidents(matchId, incidents) {
    if(!Array.isArray(incidents)||incidents.some(i=>!i||typeof i.type!=='string'||(i.minute!=null&&(!Number.isInteger(i.minute)||i.minute<0||i.minute>180))))return false;
    return db.tx(()=>{
    db.run('DELETE FROM match_incidents WHERE match_id=?', matchId);
    for (const i of incidents) {
      db.run('INSERT INTO match_incidents(match_id,type,minute,side,player,detail) VALUES(?,?,?,?,?,?)',
        matchId, i.type, i.minute ?? null, i.side ?? null, i.player ?? null, i.detail ?? null);
    }
    return true;
    });
  }

  function linkH2H(matchId, h2hIds) {
    for (const id of h2hIds) db.run('INSERT OR IGNORE INTO h2h_links(match_id,h2h_match_id) VALUES(?,?)', matchId, id);
  }

  function saveStandings(tournamentId, seasonId, rows) {
    for (const r of rows) {
      db.run(`INSERT OR REPLACE INTO standings(tournament_id,season_id,team_id,position,points,played,wins,draws,losses,
                goals_for,goals_against,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      tournamentId, seasonId, r.teamId, r.position, r.points, r.played, r.wins, r.draws, r.losses,
      r.goalsFor, r.goalsAgainst, nowSec());
    }
  }

  function saveHistoricalOdds(matchId, rows) {
    for(const o of rows||[]){
      if(validateOdds(o).length||!['historical_opening','historical_closing'].includes(o.phase)||typeof o.source!=='string'||!o.source)continue;
      db.run('INSERT OR REPLACE INTO historical_odds(match_id,market,selection,line,source,phase,decimal_odds,imported_at) VALUES(?,?,?,?,?,?,?,?)',matchId,o.market,o.selection,o.line??0,o.source,o.phase,o.decimalOdds,nowSec());
    }
  }
  function historicalOddsFor(matchId) {return db.all('SELECT * FROM historical_odds WHERE match_id=?',matchId);}
  function saveOdds(matchId, odds, matchStartTime = null) {
    const now=nowSec(), match=getMatch(matchId), kickoff=match?.start_time??matchStartTime;
    if(!match||match.status!=='notstarted'||!Number.isFinite(kickoff)||now>=kickoff)return;
    // One acquisition batch replaces each market group; no combining stale outcomes.
    const groups=new Map();
    for(const o of odds){
      if(validateOdds(o).length||o.phase||!({'1X2':['1','X','2'],DC:['1X','X2','12'],OU:['over','under'],BTTS:['yes','no']}[o.market]||[]).includes(o.selection))continue;
      const k=o.market+'|'+(o.line??0);
      if(!groups.has(k))groups.set(k,[]);groups.get(k).push(o);
    }
    for(const rows of groups.values()){
      const source=rows[0].source??null;
      const selections=new Set(rows.map(o=>o.selection));
      if(selections.size!==rows.length||rows.some(o=>(o.source??null)!==source))continue;
      const market=rows[0].market,line=rows[0].line??0;
      const existing=db.all('SELECT * FROM odds WHERE match_id=? AND market=? AND line=?',matchId,market,line);
      db.run('DELETE FROM odds WHERE match_id=? AND market=? AND line=?',matchId,market,line);
      for(const o of rows){
        const old=existing.find(x=>x.selection===o.selection&&x.source===source&&x.fetched_at<kickoff);
        const opening=old?.opening_odds??o.decimalOdds,openingFetched=old?.opening_fetched_at??now;
        // Last observed pre-kickoff quote, not an official closing price.
        db.run('INSERT INTO odds(match_id,market,selection,line,decimal_odds,opening_odds,opening_fetched_at,source,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)',matchId,market,o.selection,line,o.decimalOdds,opening,openingFetched,source,now);
      }
    }
  }

  // ---------------------------------------------------------------- lectura
  const MATCH_SELECT = `SELECT m.*, ht.name AS home_name, ht.short_name AS home_short, at.name AS away_name,
      at.short_name AS away_short, t.category AS tournament_category
    FROM matches m JOIN teams ht ON ht.id=m.home_team_id JOIN teams at ON at.id=m.away_team_id
    LEFT JOIN tournaments t ON t.id=m.tournament_id`;

  function getMatch(id) { return db.get(`${MATCH_SELECT} WHERE m.id=?`, id); }

  function matchesBetween(fromSec, toSec) {
    return db.all(`${MATCH_SELECT} WHERE m.start_time >= ? AND m.start_time < ? ORDER BY m.start_time`, fromSec, toSec);
  }

  /** Timestamps de partidos en un rango (para sugerir la fecha más cercana con datos). */
  function matchTimesBetween(fromSec, toSec) {
    return db.all('SELECT start_time FROM matches WHERE start_time >= ? AND start_time < ? ORDER BY start_time', fromSec, toSec)
      .map((r) => r.start_time);
  }

  /** Últimos partidos terminados de un equipo antes de `beforeSec`, con estadísticas si existen. */
  function teamHistory(teamId, beforeSec, limit) {
    return db.all(`SELECT m.*, s.available AS stats_available,
        s.home_corners, s.away_corners, s.home_yellow, s.away_yellow, s.home_red, s.away_red,
        s.home_shots, s.away_shots, s.home_sot, s.away_sot, s.home_xg, s.away_xg, s.home_fouls, s.away_fouls,
        s.home_possession, s.away_possession
      FROM matches m LEFT JOIN match_stats s ON s.match_id=m.id
      WHERE (m.home_team_id=? OR m.away_team_id=?) AND m.status='finished' AND m.start_time < ?
        AND m.home_goals IS NOT NULL
      ORDER BY m.start_time DESC LIMIT ?`, teamId, teamId, beforeSec, limit);
  }

  function h2hHistory(homeId, awayId, beforeSec, limit = 20) {
    return db.all(`SELECT m.*, s.available AS stats_available, s.home_corners, s.away_corners,
        s.home_yellow, s.away_yellow, s.home_red, s.away_red
      FROM matches m LEFT JOIN match_stats s ON s.match_id=m.id
      WHERE ((m.home_team_id=? AND m.away_team_id=?) OR (m.home_team_id=? AND m.away_team_id=?))
        AND m.status='finished' AND m.start_time < ? AND m.home_goals IS NOT NULL
      ORDER BY m.start_time DESC LIMIT ?`, homeId, awayId, awayId, homeId, beforeSec, limit);
  }

  function hasStats(matchId) { return !!db.get('SELECT 1 AS x FROM match_stats WHERE match_id=? AND available=1', matchId); }

  function allFinishedMatches(beforeSec = 2 ** 31) {
    return db.all(`SELECT id, tournament_id, start_time, home_team_id, away_team_id, home_goals, away_goals
      FROM matches WHERE status='finished' AND home_goals IS NOT NULL AND start_time < ? ORDER BY start_time`, beforeSec);
  }

  /** Medias de goles del "pool" (torneo si hay muestra; si no, global) para normalizar fuerzas. */
  function goalBaseline(tournamentId, beforeSec, minSample = 40) {
    const since = beforeSec - 400 * 86400;
    const q = `SELECT COUNT(*) AS n, AVG(home_goals) AS home, AVG(away_goals) AS away,
        AVG(CASE WHEN home_goals=away_goals THEN 1.0 ELSE 0 END) AS draw_rate
      FROM matches WHERE status='finished' AND home_goals IS NOT NULL AND start_time < ? AND start_time >= ?`;
    if (tournamentId) {
      const r = db.get(`${q} AND tournament_id=?`, beforeSec, since, tournamentId);
      if (r && r.n >= minSample) return { ...r, scope: 'tournament' };
    }
    const g = db.get(q, beforeSec, since);
    return { ...g, scope: 'global' };
  }

  /** xG medio por equipo y partido del pool (para normalizar el modelo xG). */
  function xgBaseline(tournamentId, beforeSec, minSample = 30) {
    const since = beforeSec - 400 * 86400;
    const q = `SELECT COUNT(*) AS n, AVG(s.home_xg) AS home, AVG(s.away_xg) AS away FROM match_stats s JOIN matches m ON m.id=s.match_id
      WHERE s.home_xg IS NOT NULL AND s.away_xg IS NOT NULL AND m.status='finished' AND m.start_time < ? AND m.start_time >= ?`;
    if (tournamentId) {
      const r = db.get(`${q} AND m.tournament_id=?`, beforeSec, since, tournamentId);
      if (r && r.n >= minSample) return { ...r, scope: 'tournament' };
    }
    return { ...db.get(q, beforeSec, since), scope: 'global' };
  }

  function standingFor(tournamentId, seasonId, teamId) {
    return db.get('SELECT * FROM standings WHERE tournament_id=? AND season_id=? AND team_id=?', tournamentId, seasonId, teamId);
  }

  function oddsFor(matchId) { return db.all('SELECT * FROM odds WHERE match_id=?', matchId); }

  function incidentsFor(matchId) { return db.all('SELECT * FROM match_incidents WHERE match_id=? ORDER BY minute', matchId); }

  function statsFor(matchId) { return db.get('SELECT * FROM match_stats WHERE match_id=?', matchId); }

  // ---------------------------------------------------------------- pronósticos
  function saveForecast(f, predictions) {
    return db.tx(() => {
      db.run('UPDATE forecasts SET is_latest=0 WHERE match_id=?', f.matchId);
      // Las predicciones pendientes de pronósticos anteriores se anulan: solo cuenta la última versión antes del partido
      db.run(`UPDATE predictions SET void=1 WHERE match_id=? AND outcome IS NULL`, f.matchId);
      const r = db.run(`INSERT INTO forecasts(match_id, created_at, model_version, params_json, inputs_json, output_json, quality_json)
                        VALUES(?,?,?,?,?,?,?)`, f.matchId, nowSec(), f.modelVersion, JSON.stringify(f.params),
      JSON.stringify(f.inputs), JSON.stringify(f.output), JSON.stringify(f.quality));
      const forecastId = Number(r.lastInsertRowid);
      for (const p of predictions) {
        db.run(`INSERT INTO predictions(forecast_id, match_id, market, selection, line, probability, raw_probability, calibrated, confidence_score,
                  components_json, odds, is_pick, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, forecastId, f.matchId, p.market, p.selection, p.line ?? 0,
        p.probability, p.rawProbability ?? p.probability, p.calibrated ? 1 : 0, p.confidence ?? null,
        p.components ? JSON.stringify(p.components) : null, p.odds ?? null, p.isPick ? 1 : 0, nowSec());
      }
      if (f.modelPredictions) saveModelPredictions(forecastId, f.matchId, f.modelPredictions);
      if (f.valueBets) saveValueBets(forecastId, f.matchId, f.valueBets);
      return forecastId;
    });
  }

  function preKickoffForecast(matchId, kickoff) {
    const r = db.get('SELECT * FROM forecasts WHERE match_id=? AND created_at<? ORDER BY created_at DESC,id DESC LIMIT 1',matchId,kickoff);
    return r ? parseForecast(r) : null;
  }
  function saveLiveSnapshot(matchId, capturedAt, forecastId, payload) {
    const r=db.run('INSERT INTO live_snapshots(match_id,captured_at,forecast_id,payload_json) VALUES(?,?,?,?)',matchId,capturedAt,forecastId??null,JSON.stringify(payload));
    return Number(r.lastInsertRowid);
  }
  function liveSnapshot(id) {
    const r=db.get('SELECT * FROM live_snapshots WHERE id=?',id);
    return r?{...r,payload:JSON.parse(r.payload_json)}:null;
  }
  function saveLiveQuote(q) {
    return db.run('INSERT INTO live_quote_observations(snapshot_id,bet_id,observed_at,source,market,selection,line,odds,provenance) VALUES(?,?,?,?,?,?,?,?,?)',q.snapshotId,q.betId,q.observedAt,q.source,q.market,q.selection,q.line,q.odds,'manual_unverified');
  }
  function latestLiveSnapshot(matchId) {
    const r=db.get('SELECT * FROM live_snapshots WHERE match_id=? ORDER BY captured_at DESC,id DESC LIMIT 1',matchId);
    return r?{...r,payload:JSON.parse(r.payload_json)}:null;
  }
  function observeLiveFinal(m, at=nowSec()) {
    if(m.status!=='finished'||!Number.isInteger(m.homeGoals)||!Number.isInteger(m.awayGoals)||m.homeGoals<0||m.awayGoals<0)return false;
    const prior=db.get('SELECT * FROM live_final_observations WHERE match_id=? ORDER BY id DESC LIMIT 1',m.id);
    if(prior&&prior.home_goals===m.homeGoals&&prior.away_goals===m.awayGoals&&prior.provider===m.provider)return false;
    db.run('INSERT INTO live_final_observations(match_id,observed_at,home_goals,away_goals,provider) VALUES(?,?,?,?,?)',m.id,at,m.homeGoals,m.awayGoals,m.provider);
    return true;
  }
  function liveTemporalRows(limit=5000) {
    return db.all("SELECT s.*,f.home_goals AS final_home,f.away_goals AS final_away,f.observed_at AS final_observed_at,m.tournament_id FROM live_snapshots s JOIN matches m ON m.id=s.match_id JOIN live_final_observations f ON f.id=(SELECT MAX(x.id) FROM live_final_observations x WHERE x.match_id=s.match_id) WHERE m.status='finished' AND s.forecast_id IS NOT NULL AND s.captured_at<f.observed_at AND f.home_goals=m.home_goals AND f.away_goals=m.away_goals ORDER BY s.captured_at DESC,s.id DESC LIMIT ?",limit).map(r=>({...r,payload:JSON.parse(r.payload_json)}));
  }
  function liveEvaluationRows(limit=5000) {
    return db.all("SELECT s.*,m.home_goals AS final_home,m.away_goals AS final_away,m.start_time,m.tournament_name FROM live_snapshots s JOIN matches m ON m.id=s.match_id WHERE m.status='finished' AND m.home_goals IS NOT NULL AND m.away_goals IS NOT NULL AND s.forecast_id IS NOT NULL ORDER BY s.captured_at DESC,s.id DESC LIMIT ?",limit).map(r=>({...r,payload:JSON.parse(r.payload_json)}));
  }
  function observedOpenLiveBets() {
    return db.all("SELECT l.* FROM live_bets l WHERE l.outcome IS NULL AND EXISTS(SELECT 1 FROM live_quote_observations q WHERE q.bet_id=l.id)");
  }
  function isObservedLiveBet(id) { return !!db.get('SELECT id FROM live_quote_observations WHERE bet_id=? LIMIT 1',id); }
  function getLiveBet(id) {return db.get('SELECT * FROM live_bets WHERE id=?',id);}
  function liveBetHistory(limit=100,offset=0,matchId=null) {
    return db.all('SELECT l.*,ht.name AS home_name,at.name AS away_name, q.provenance FROM live_bets l JOIN matches m ON m.id=l.match_id JOIN teams ht ON ht.id=m.home_team_id JOIN teams at ON at.id=m.away_team_id LEFT JOIN live_quote_observations q ON q.bet_id=l.id WHERE (? IS NULL OR l.match_id=?) ORDER BY l.created_at DESC,l.id DESC LIMIT ? OFFSET ?',matchId,matchId,limit,offset);
  }
  function latestForecast(matchId) {
    const r = db.get('SELECT * FROM forecasts WHERE match_id=? AND is_latest=1', matchId);
    return r ? parseForecast(r) : null;
  }

  function forecastsBetween(fromSec, toSec) {
    return db.all(`SELECT f.* FROM forecasts f JOIN matches m ON m.id=f.match_id
      WHERE f.is_latest=1 AND m.start_time >= ? AND m.start_time < ? ORDER BY m.start_time`, fromSec, toSec).map(parseForecast);
  }

  function parseForecast(r) {
    return {
      id: r.id, matchId: r.match_id, createdAt: r.created_at, modelVersion: r.model_version,
      params: JSON.parse(r.params_json), inputs: JSON.parse(r.inputs_json), output: JSON.parse(r.output_json),
      quality: JSON.parse(r.quality_json), postAnalysis: r.post_analysis_json ? JSON.parse(r.post_analysis_json) : null,
    };
  }

  function predictionsForForecast(forecastId) {
    return db.all('SELECT * FROM predictions WHERE forecast_id=? ORDER BY id', forecastId);
  }

  function openPredictionMatches(beforeSec) {
    return db.all(`SELECT DISTINCT m.id, m.start_time, m.status FROM predictions p JOIN matches m ON m.id=p.match_id
      WHERE p.outcome IS NULL AND p.void=0 AND m.start_time < ? ORDER BY m.start_time`, beforeSec);
  }

  function openPredictionsFor(matchId) {
    return db.all('SELECT * FROM predictions WHERE match_id=? AND outcome IS NULL AND void=0', matchId);
  }

  function settlePrediction(id, outcome) {
    if(![0,1,null].includes(outcome))throw new Error('Resultado inválido');
    if (outcome === null) db.run('UPDATE predictions SET void=1, settled_at=? WHERE id=? AND outcome IS NULL AND void=0', nowSec(), id);
    else db.run('UPDATE predictions SET outcome=?, settled_at=? WHERE id=? AND outcome IS NULL AND void=0', outcome, nowSec(), id);
  }

  function setPostAnalysis(forecastId, analysis) {
    db.run('UPDATE forecasts SET post_analysis_json=? WHERE id=?', JSON.stringify(analysis), forecastId);
  }

  // Latest forecast only for display; void rows are visible but never used for learning.
  function predictionPage({from,to,market,tournamentId,teamId,onlyPicks,limit=100,offset=0}={}){
    const where=['f.is_latest=1'],args=[];
    if(from!=null){where.push('m.start_time>=?');args.push(from);}
    if(to!=null){where.push('m.start_time<?');args.push(to);}
    if(market){where.push('p.market=?');args.push(market);}
    if(tournamentId){where.push('m.tournament_id=?');args.push(tournamentId);}
    if(teamId){where.push('(m.home_team_id=? OR m.away_team_id=?)');args.push(teamId,teamId);}
    if(onlyPicks)where.push('p.is_pick=1');
    const join=' FROM predictions p JOIN forecasts f ON f.id=p.forecast_id JOIN matches m ON m.id=p.match_id JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id WHERE '+where.join(' AND ');
    const stats=db.get('SELECT COUNT(*) total, COALESCE(SUM(p.void=0 AND p.outcome IS NULL),0) pendientes, COALESCE(SUM(p.void=0 AND p.outcome=1),0) acertadas, COALESCE(SUM(p.void=0 AND p.outcome=0),0) falladas, COALESCE(SUM(p.void=1),0) anuladas'+join,...args);
    const rows=db.all('SELECT p.*,f.model_version,f.created_at forecast_created_at,m.start_time,m.status,m.tournament_name,m.home_goals,m.away_goals,h.name home_name,a.name away_name'+join+' ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?',...args,limit,offset);
    return {rows,stats};
  }
  function topConfidenceRows({from,to,market,tournamentId,teamId}={}) {
    const where=['p.is_pick=1','p.created_at<m.start_time',
      'f.id=(SELECT x.id FROM forecasts x WHERE x.match_id=m.id AND x.created_at<m.start_time ORDER BY x.created_at DESC,x.id DESC LIMIT 1)'];
    const args=[];
    if(from!=null){where.push('m.start_time>=?');args.push(from);}
    if(to!=null){where.push('m.start_time<?');args.push(to);}
    if(market){where.push('p.market=?');args.push(market);}
    if(tournamentId){where.push('m.tournament_id=?');args.push(tournamentId);}
    if(teamId){where.push('(m.home_team_id=? OR m.away_team_id=?)');args.push(teamId,teamId);}
    return db.all(`SELECT p.*,m.start_time,f.model_version,f.quality_json FROM predictions p JOIN forecasts f ON f.id=p.forecast_id JOIN matches m ON m.id=p.match_id WHERE ${where.join(' AND ')} ORDER BY m.start_time,m.id`,...args).map(r=>{
      let quality=null;try{quality=JSON.parse(r.quality_json)?.score??null;}catch{}
      const {quality_json,...rest}=r;return {...rest,confidence_score:r.confidence_score??quality};
    });
  }
  function saveRankingSnapshot(date,mode,rows,capturedAt) {
    const payload=JSON.stringify(rows);
    db.run('INSERT OR IGNORE INTO ranking_snapshots(day,mode,captured_at,payload_json) VALUES(?,?,?,?)',date,mode,capturedAt,payload);
    return db.get('SELECT id,captured_at FROM ranking_snapshots WHERE day=? AND mode=? AND payload_json=?',date,mode,payload);
  }
  function rankingSnapshots(date,limit=100) {
    return db.all('SELECT id,day,mode,captured_at,payload_json FROM ranking_snapshots WHERE (? IS NULL OR day=?) ORDER BY captured_at DESC,id DESC LIMIT ?',date??null,date??null,limit).map(({payload_json,...r})=>({...r,rows:JSON.parse(payload_json)}));
  }

  function firstRankingSnapshots(from=null,to=null) {
    return db.all(`SELECT s.* FROM ranking_snapshots s WHERE (? IS NULL OR s.day>=?) AND (? IS NULL OR s.day<=?)
      AND s.id=(SELECT x.id FROM ranking_snapshots x WHERE x.day=s.day AND x.mode=s.mode ORDER BY x.captured_at,x.id LIMIT 1)
      ORDER BY s.day,s.mode`,from,from,to,to).map(({payload_json,...r})=>({...r,rows:JSON.parse(payload_json)}));
  }

  /** Predicciones liquidadas con filtros opcionales (para métricas e historial). */
  function settledPredictions({ from, to, market, tournamentId, teamId, onlyPicks, limit } = {}) {
    const where = ['p.outcome IS NOT NULL', 'p.void=0', 'p.created_at < m.start_time', `p.forecast_id=(SELECT f.id FROM forecasts f WHERE f.match_id=m.id AND f.created_at<m.start_time ORDER BY f.created_at DESC,f.id DESC LIMIT 1)`];
    const args = [];
    if (from) { where.push('m.start_time >= ?'); args.push(from); }
    if (to) { where.push('m.start_time < ?'); args.push(to); }
    if (market) { where.push('p.market = ?'); args.push(market); }
    if (tournamentId) { where.push('m.tournament_id = ?'); args.push(tournamentId); }
    if (teamId) { where.push('(m.home_team_id = ? OR m.away_team_id = ?)'); args.push(teamId, teamId); }
    if (onlyPicks) where.push('p.is_pick = 1');
    return db.all(`SELECT p.*, m.start_time, m.tournament_name, m.tournament_id FROM predictions p JOIN matches m ON m.id=p.match_id
      WHERE ${where.join(' AND ')} ORDER BY m.start_time DESC ${limit ? 'LIMIT ' + Number(limit) : ''}`, ...args);
  }

  /** Historial: pronósticos (última versión) con su pick principal y estado. */
  function history({ from, to, tournamentId, teamId, limit = 500 } = {}) {
    const where = ['f.is_latest=1'];
    const args = [];
    if (from) { where.push('m.start_time >= ?'); args.push(from); }
    if (to) { where.push('m.start_time < ?'); args.push(to); }
    if (tournamentId) { where.push('m.tournament_id = ?'); args.push(tournamentId); }
    if (teamId) { where.push('(m.home_team_id = ? OR m.away_team_id = ?)'); args.push(teamId, teamId); }
    return db.all(`SELECT f.id AS forecast_id, f.created_at, f.model_version, f.post_analysis_json, m.id AS match_id, m.start_time,
        m.status, m.tournament_id, m.tournament_name, m.home_goals, m.away_goals, ht.name AS home_name, at.name AS away_name,
        (SELECT COUNT(*) FROM predictions p WHERE p.forecast_id=f.id AND p.outcome IS NOT NULL AND p.void=0) AS settled,
        (SELECT SUM(p.outcome) FROM predictions p WHERE p.forecast_id=f.id AND p.outcome IS NOT NULL AND p.void=0
            AND p.probability >= 0.5) AS hits_hp,
        (SELECT COUNT(*) FROM predictions p WHERE p.forecast_id=f.id AND p.outcome IS NOT NULL AND p.void=0
            AND p.probability >= 0.5) AS total_hp
      FROM forecasts f JOIN matches m ON m.id=f.match_id JOIN teams ht ON ht.id=m.home_team_id JOIN teams at ON at.id=m.away_team_id
      WHERE ${where.join(' AND ')} ORDER BY m.start_time DESC LIMIT ?`, ...args, limit);
  }

  /** λ de cada pronóstico (última versión) cuyo partido terminó: para ajustar ρ de Dixon-Coles. */
  function settledLambdas() {
    return db.all(`SELECT f.output_json, m.home_goals, m.away_goals FROM forecasts f JOIN matches m ON m.id=f.match_id
      WHERE f.is_latest=1 AND f.created_at<m.start_time AND m.status='finished' AND m.home_goals IS NOT NULL`)
      .map((r) => ({ o: JSON.parse(r.output_json), homeGoals: r.home_goals, awayGoals: r.away_goals }))
      .filter((r) => r.o.status === 'ok' && r.o.lambdas)
      .map((r) => ({ lambdaHome: r.o.lambdas.home, lambdaAway: r.o.lambdas.away, homeGoals: r.homeGoals, awayGoals: r.awayGoals }));
  }

  /** Pronósticos (última versión) de partidos terminados con su resultado 1X2: para entrenar ML. */
  function settledForecastOutputs() {
    return db.all(`SELECT f.output_json, m.home_goals, m.away_goals, m.start_time,
      (SELECT MAX(p.settled_at) FROM predictions p WHERE p.forecast_id=f.id AND p.outcome IS NOT NULL AND p.void=0) AS known_at
      FROM forecasts f JOIN matches m ON m.id=f.match_id
      WHERE f.id=(SELECT f2.id FROM forecasts f2 WHERE f2.match_id=m.id AND f2.created_at<m.start_time ORDER BY f2.created_at DESC,f2.id DESC LIMIT 1)
      AND f.created_at<m.start_time AND m.status='finished' AND m.home_goals IS NOT NULL AND m.away_goals IS NOT NULL ORDER BY m.start_time`)
      .map((r) => ({ output: JSON.parse(r.output_json), t: r.start_time, knownAt: r.known_at, result: r.home_goals > r.away_goals ? '1' : r.home_goals === r.away_goals ? 'X' : '2' }))
      .filter((r) => r.output.status === 'ok');
  }

  function saveModelPredictions(forecastId, matchId, rows) {
    for (const r of rows) {
      db.run(`INSERT INTO model_predictions(forecast_id, match_id, model_name, home_probability, draw_probability, away_probability,
        expected_home_goals, expected_away_goals, generated_at) VALUES(?,?,?,?,?,?,?,?,?)`, forecastId, matchId, r.model, r.p['1'], r.p.X, r.p['2'],
      r.lambdaHome ?? null, r.lambdaAway ?? null, nowSec());
    }
  }

  function saveValueBets(forecastId, matchId, rows) {
    db.run('DELETE FROM value_bets WHERE match_id=? AND outcome IS NULL', matchId);
    for (const v of rows) {
      // Sin probabilidad numérica no hay fila válida (SQLite guardaría NaN como NULL y
      // la restricción NOT NULL tumbaría todo el pronóstico del partido).
      if (!Number.isFinite(v.probability) || !Number.isFinite(v.odds)) continue;
      db.run(`INSERT INTO value_bets(forecast_id, match_id, market, selection, line, odds, closing_odds, model_probability, bookmaker_probability, closing_implied_no_vig, edge_percent,
        expected_value, kelly_fraction, stake, confidence_score, accepted, discard_reason, clv, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      forecastId, matchId, v.market, v.selection, v.line ?? 0, v.odds, v.closingOdds ?? null, v.probability, v.impliedNoVig ?? v.implied, v.closingImpliedNoVig ?? null, v.edge, v.ev, v.kelly, v.stake,
      v.confidence, v.accepted ? 1 : 0, v.discardReason ?? null, v.clv ?? null, nowSec());
    }
  }

  /** Mantiene aceptadas solo las mejores (EV) hasta el límite diario de apuestas y de stake. */
  function applyDailyExposure(fromSec, toSec, { maxBets, maxStake }) {
    const rows = db.all(`SELECT v.id, v.stake, v.expected_value FROM value_bets v JOIN matches m ON m.id=v.match_id
      JOIN forecasts f ON f.id=v.forecast_id AND f.is_latest=1
      WHERE v.accepted=1 AND v.outcome IS NULL AND m.start_time >= ? AND m.start_time < ? ORDER BY v.expected_value DESC`, fromSec, toSec);
    let n = 0, stake = 0, cut = 0;
    for (const r of rows) {
      if (n + 1 > maxBets || stake + r.stake > maxStake + 1e-9) {
        db.run("UPDATE value_bets SET accepted=0, stake=0, discard_reason=? WHERE id=?", `límite de exposición diaria (${maxBets} apuestas / ${maxStake} u)`, r.id);
        cut++;
      } else { n++; stake += r.stake; }
    }
    return { accepted: n, stake: Math.round(stake * 100) / 100, cut };
  }

  function openValueBets(matchId) { return db.all('SELECT * FROM value_bets WHERE match_id=? AND outcome IS NULL', matchId); }
  function settleValueBet(id, outcome, profit) { db.run('UPDATE value_bets SET outcome=?, profit=? WHERE id=?', outcome, profit, id); }

  function valueBetsBetween(fromSec, toSec) {
    return db.all(`SELECT v.*, f.model_version, m.start_time, m.tournament_name, ht.name AS home_name, at.name AS away_name FROM value_bets v
      JOIN matches m ON m.id=v.match_id JOIN teams ht ON ht.id=m.home_team_id JOIN teams at ON at.id=m.away_team_id
      JOIN forecasts f ON f.id=v.forecast_id AND f.is_latest=1
      WHERE m.start_time >= ? AND m.start_time < ? ORDER BY v.accepted DESC, v.expected_value DESC`, fromSec, toSec);
  }

  function settledValueBets() {
    return db.all(`SELECT v.*, m.start_time FROM value_bets v JOIN matches m ON m.id=v.match_id WHERE v.outcome IS NOT NULL AND v.created_at<m.start_time ORDER BY m.start_time`);
  }

  // ---------------------------------------------------------------- apuestas en vivo
  function saveLiveBet(bet) {
    const now = nowSec();
    return db.run(`INSERT INTO live_bets(match_id, market, selection, line, odds, live_odds, model_probability,
      implied_probability, edge_percent, expected_value, kelly_fraction, stake, confidence_score, minute,
      home_goals_at_bet, away_goals_at_bet, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      bet.matchId, bet.market, bet.selection, bet.line ?? 0, bet.odds, bet.liveOdds ?? null,
      bet.modelProbability, bet.impliedProbability, bet.edgePercent, bet.expectedValue,
      bet.kellyFraction, bet.stake, bet.confidenceScore, bet.minute,
      bet.homeGoalsAtBet ?? null, bet.awayGoalsAtBet ?? null, now);
  }

  function openLiveBets(matchId) {
    return db.all('SELECT * FROM live_bets WHERE match_id=? AND outcome IS NULL ORDER BY created_at', matchId);
  }

  function openLiveBetsAll() {
    return db.all('SELECT * FROM live_bets WHERE outcome IS NULL ORDER BY created_at DESC');
  }

  function settleLiveBet(id, outcome) {
    if(![0,1,2].includes(outcome)) throw new Error('Resultado inválido');
    const bet=getLiveBet(id);
    if(!bet || bet.outcome!==null) return null;
    const profit=outcome===1?bet.stake*(bet.odds-1):outcome===0?-bet.stake:0;
    const result=db.run('UPDATE live_bets SET outcome=?, profit=?, settled_at=? WHERE id=? AND outcome IS NULL',outcome,profit,nowSec(),id);
    return Number(result.changes)===1?getLiveBet(id):null;
  }

  function liveBetsBetween(fromSec, toSec) {
    return db.all(`SELECT l.*, m.start_time, m.tournament_name, ht.name AS home_name, at.name AS away_name FROM live_bets l
      JOIN matches m ON m.id=l.match_id JOIN teams ht ON ht.id=m.home_team_id JOIN teams at ON at.id=m.away_team_id
      WHERE l.created_at >= ? AND l.created_at < ? ORDER BY l.created_at DESC`, fromSec, toSec);
  }

  function liveBetsForMatch(matchId) {
    return db.all('SELECT * FROM live_bets WHERE match_id=? ORDER BY created_at DESC', matchId);
  }

  function modelPredictionsFor(forecastId) { return db.all('SELECT * FROM model_predictions WHERE forecast_id=?', forecastId); }

  function saveEloSnapshot(teamId, r) {
    db.run(`INSERT INTO elo_ratings(team_id, elo_overall, elo_attack, elo_defense, elo_home, elo_away, games, calculated_at) VALUES(?,?,?,?,?,?,?,?)`,
      teamId, r.elo, r.atk, r.def, r.home ?? null, r.away ?? null, r.games, nowSec());
  }

  function recordTraining(r) {
    db.run(`INSERT INTO ml_training_history(model_name, training_samples, validation_samples, accuracy, logloss, brier, baseline_brier, adopted, reason, started_at, finished_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, r.model_name, r.training_samples ?? 0, r.validation_samples ?? 0, r.accuracy ?? null, r.logloss ?? null,
    r.brier ?? null, r.baseline_brier ?? null, r.adopted ? 1 : 0, r.reason ?? null, r.started_at ?? nowSec(), nowSec());
  }
  function recordCalibration(r) {
    db.run(`INSERT INTO calibration_results(scope, n, brier_score, logloss, rps, ece, mce, sharpness, method, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      r.scope, r.n, r.brier_score ?? null, r.logloss ?? null, r.rps ?? null, r.ece ?? null, r.mce ?? null, r.sharpness ?? null, r.method ?? 'none', nowSec());
  }
  function recordBacktest(r) {
    db.run(`INSERT INTO backtesting_results(strategy, total_bets, wins, losses, staked, profit, roi, yield, max_drawdown, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      r.strategy, r.totalBets, r.wins, r.losses, r.staked, r.profit, r.roi ?? null, r.yield ?? null, r.maxDrawdown ?? null, nowSec());
  }
  function trainingHistory(limit = 30) { return db.all('SELECT * FROM ml_training_history ORDER BY id DESC LIMIT ?', limit); }
  function latestCalibration() { return db.all('SELECT c.* FROM calibration_results c WHERE c.id IN (SELECT MAX(id) FROM calibration_results GROUP BY scope)'); }

  function picksForForecasts(ids) {
    if (!ids.length) return [];
    return db.all(`SELECT * FROM predictions WHERE is_pick=1 AND forecast_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  }

  function tournamentsList() {
    return db.all(`SELECT DISTINCT m.tournament_id AS id, m.tournament_name AS name FROM forecasts f
      JOIN matches m ON m.id=f.match_id WHERE m.tournament_id IS NOT NULL ORDER BY name`);
  }

  function teamsSearch(q) {
    return db.all('SELECT id, name FROM teams WHERE name LIKE ? ORDER BY name LIMIT 20', `%${q}%`);
  }

  // ---------------------------------------------------------------- parámetros / jobs
  function getParam(key) {
    const r = db.get('SELECT * FROM model_params WHERE key=?', key);
    return r ? { value: JSON.parse(r.value_json), sampleSize: r.sample_size, metric: r.metric_json ? JSON.parse(r.metric_json) : null, updatedAt: r.updated_at } : null;
  }

  function setParam(key, value, sampleSize, metric) {
    const v = JSON.stringify(value);
    const m = metric ? JSON.stringify(metric) : null;
    db.run(`INSERT OR REPLACE INTO model_params(key,value_json,sample_size,metric_json,updated_at) VALUES(?,?,?,?,?)`, key, v, sampleSize ?? null, m, nowSec());
    db.run('INSERT INTO model_params_history(key,value_json,sample_size,metric_json,created_at) VALUES(?,?,?,?,?)', key, v, sampleSize ?? null, m, nowSec());
  }

  function allParams() {
    return db.all('SELECT * FROM model_params').map((r) => ({ key: r.key, value: JSON.parse(r.value_json), sampleSize: r.sample_size, metric: r.metric_json ? JSON.parse(r.metric_json) : null, updatedAt: r.updated_at }));
  }

  function startRun(kind, targetDate) {
    return Number(db.run('INSERT INTO collection_runs(kind,target_date,started_at,status) VALUES(?,?,?,?)', kind, targetDate ?? null, nowSec(), 'running').lastInsertRowid);
  }

  function finishRun(id, status, { requests, summary, error } = {}) {
    db.run('UPDATE collection_runs SET finished_at=?, status=?, requests=?, summary_json=?, error=? WHERE id=?',
      nowSec(), status, requests ?? null, summary ? JSON.stringify(summary) : null, error ?? null, id);
  }

  function readyTeamIds(beforeSec,minSample,maxAgeSec){return db.all(`SELECT team_id FROM (SELECT home_team_id team_id,start_time FROM matches WHERE status='finished' AND start_time<? UNION ALL SELECT away_team_id team_id,start_time FROM matches WHERE status='finished' AND start_time<?) GROUP BY team_id HAVING COUNT(*)>=? AND MAX(start_time)>=?`,beforeSec,beforeSec,minSample,beforeSec-maxAgeSec).map(r=>r.team_id);}
  function lastCollectionFor(date){return db.get("SELECT * FROM collection_runs WHERE kind='collect' AND target_date=? AND status='ok' ORDER BY id DESC LIMIT 1",date);}

  function lastRuns(limit = 10) { return db.all('SELECT * FROM collection_runs ORDER BY id DESC LIMIT ?', limit); }

  function counts() {
    return db.get(`SELECT (SELECT COUNT(*) FROM matches) AS matches, (SELECT COUNT(*) FROM matches WHERE status='finished') AS finished,
      (SELECT COUNT(*) FROM teams) AS teams, (SELECT COUNT(*) FROM match_stats WHERE available=1) AS stats,
      (SELECT COUNT(*) FROM forecasts) AS forecasts, (SELECT COUNT(*) FROM predictions WHERE outcome IS NOT NULL AND void=0) AS settled,
      -- Reemplazadas: filas pendientes de una versión anterior del pronóstico.
      -- Anuladas: filas de la versión vigente anuladas al liquidar (partido cancelado).
      (SELECT COUNT(*) FROM predictions p JOIN forecasts f ON f.id=p.forecast_id WHERE f.is_latest=0 AND p.void=1) AS superseded,
      (SELECT COUNT(*) FROM predictions p JOIN forecasts f ON f.id=p.forecast_id WHERE f.is_latest=1 AND p.void=1) AS annulled`);
  }

  return {
    tx: (fn) => db.tx(fn),
    upsertTeam, upsertTournament, upsertMatch, saveStats, saveIncidents, linkH2H, saveStandings, saveOdds, saveHistoricalOdds, historicalOddsFor,
    getMatch, matchesBetween, matchTimesBetween, teamHistory, h2hHistory, hasStats, allFinishedMatches, goalBaseline, xgBaseline, standingFor,
    oddsFor, incidentsFor, statsFor, saveForecast, latestForecast, forecastsBetween, predictionsForForecast,
    openPredictionMatches, openPredictionsFor, predictionPage, settlePrediction, setPostAnalysis, settledPredictions, topConfidenceRows, saveRankingSnapshot, rankingSnapshots, firstRankingSnapshots, history,
    picksForForecasts, settledLambdas, settledForecastOutputs, saveModelPredictions, saveValueBets, openValueBets, settleValueBet, applyDailyExposure,
    valueBetsBetween, settledValueBets, modelPredictionsFor, saveEloSnapshot, recordTraining, recordCalibration, recordBacktest, trainingHistory,
    latestCalibration, tournamentsList, teamsSearch, getParam, setParam, allParams, startRun, finishRun, lastRuns, lastCollectionFor, readyTeamIds, counts,
    saveLiveBet, openLiveBets, openLiveBetsAll, settleLiveBet, liveBetsBetween, liveBetsForMatch, preKickoffForecast, saveLiveSnapshot, liveSnapshot, saveLiveQuote, getLiveBet, liveBetHistory, latestLiveSnapshot, liveEvaluationRows, liveTemporalRows, observeLiveFinal, observedOpenLiveBets, isObservedLiveBet,
  };
}

module.exports = { createRepositories };
