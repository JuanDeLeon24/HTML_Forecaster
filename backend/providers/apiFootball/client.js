'use strict';
const config = require('../../config');
const { BaseProvider } = require('../BaseProvider');
const { RateLimitedClient } = require('../../lib/http');

const STATUS = { NS: 'notstarted', '1H': 'inprogress', HT: 'inprogress', '2H': 'inprogress', ET: 'inprogress', BT: 'inprogress', P: 'inprogress', SUSP: 'postponed', INT: 'postponed', FT: 'finished', AET: 'finished', PEN: 'finished', PST: 'postponed', CANC: 'canceled', ABD: 'canceled', AWD: 'finished', WO: 'finished', TBD: 'notstarted' };

// API-Football también publica "Goals Over/Under First Half", "… - Second
// Half", "… Home", "… Away" y variantes de BTTS/DC por periodo. Esos mercados
// no son comparables con el modelo de partido completo: mezclarlos producía
// cuotas de 4.5 para un over 2.5 y value bets falsas. Solo se aceptan los
// nombres exactos de partido completo.
const FULL_TIME_MARKETS = new Set(['match winner', 'goals over/under', 'both teams score', 'double chance']);

class ApiFootballProvider extends BaseProvider {
  constructor({ baseUrl = config.apiFootball.baseUrl, apiKey = config.apiFootball.apiKey, http } = {}) {
    super();
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.http = http ?? new RateLimitedClient({ headers: { 'x-apisports-key': apiKey || '' }, minIntervalMs: Math.max(config.http.minIntervalMs, config.apiFootball.minIntervalMs) });
  }
  get name() { return 'api-football'; }
  get requestCount() { return this.http.requestCount; }
  /**
   * API-Football devuelve HTTP 200 incluso cuando falla (cuota agotada, plan sin acceso,
   * parámetros inválidos): el error viaja en `errors`. Si no se lanza, el failover nunca
   * se activa y la recolección termina con 0 partidos como si fuera un día sin fútbol.
   */
  async get(path) {
    if(this.quotaBlockedUntil>Date.now()){const e=new Error('API-Football: cuota temporalmente agotada');e.code='QUOTA';throw e;}
    const json = await this.http.getJson(`${this.baseUrl}${path}`);
    const raw = json?.errors;
    const messages = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw) : [];
    const clean = messages.map((m) => String(m ?? '').trim()).filter(Boolean);
    if (clean.length) {
      const text = clean.join('; ');
      const err = new Error(`API-Football: ${text}`);
      err.provider = 'api-football';
      err.code = /request limit|rate limit|too many requests/i.test(text) ? 'QUOTA' : 'PROVIDER';
      if(err.code==='QUOTA')this.quotaBlockedUntil=Date.now()+(/day|daily/i.test(text)?3600000:60000);
      throw err;
    }
    return json;
  }

  _mapTeam(t) { return { id: `api-football:team:${t.id}`, name: t.name, shortName: t.code ?? null, country: t.country ?? null }; }
  _mapFixture(f) {
    const status = STATUS[f.fixture?.status?.short] ?? 'unknown';
    const finished = status === 'finished';
    return {
      id: `api-football:event:${f.fixture.id}`, provider: 'api-football', providerRef: String(f.fixture.id),
      tournament: f.league ? { id: `api-football:comp:${f.league.id}`, name: f.league.name, category: f.league.country ?? null } : null,
      seasonId: f.league?.season ? `api-football:season:${f.league.season}` : null,
      round: f.league?.round ?? null,
      startTime: f.fixture.timestamp,
      status,
      regulationOnly: f.fixture?.status?.short === 'FT',
      livePeriod: ['1H','2H','HT'].includes(f.fixture?.status?.short) ? f.fixture.status.short : null,
      liveMinute: f.fixture?.status?.short === 'HT' ? 45 : f.fixture?.status?.elapsed ?? null,
      minuteEstimated: false,
      home: this._mapTeam(f.teams.home), away: this._mapTeam(f.teams.away),
      homeGoals: finished ? (f.score?.fulltime?.home ?? null) : status === 'inprogress' ? f.goals?.home ?? null : null,
      awayGoals: finished ? (f.score?.fulltime?.away ?? null) : status === 'inprogress' ? f.goals?.away ?? null : null,
      homeGoalsHt: finished && f.score?.halftime?.home != null ? f.score.halftime.home : null,
      awayGoalsHt: finished && f.score?.halftime?.away != null ? f.score.halftime.away : null,
      referee: f.fixture?.referee ?? null,
    };
  }

  async getScheduledMatches(date) {
    const timezone=encodeURIComponent(config.timezone||'UTC');
    const path=`/fixtures?date=${date}&timezone=${timezone}`;
    const json=await this.get(path),all=[...(json?.response??[])];
    const total=Number(json?.paging?.total)||1;
    if(total>1){for(let page=2;page<=Math.min(total,20);page++){const next=await this.get(path+'&page='+page);all.push(...(next?.response??[]));}if(total>20)throw new Error('Jornada paginada supera el límite de 20 páginas');}
    return [...new Map(all.map(f=>[f.fixture.id,this._mapFixture(f)])).values()];
  }
  async getTeamRecentMatches(teamId, limit) {
    const id = String(teamId).split(':').pop();
    const json = await this.get(`/fixtures?team=${id}&last=${limit}`);
    return (json?.response ?? []).map((f) => this._mapFixture(f)).sort((a, b) => b.startTime - a.startTime);
  }
  async getMatch(matchId) {
    const id = String(matchId).split(':').pop();
    const json = await this.get(`/fixtures?id=${id}`);
    return json?.response?.[0] ? this._mapFixture(json.response[0]) : null;
  }
  async getMatchStats(matchId) {
    const id = String(matchId).split(':').pop();
    const json = await this.get(`/fixtures/statistics?fixture=${id}`);
    const arr = json?.response ?? [];
    if (!arr.length) return { available: false };
    const home = arr[0]?.statistics ?? [];
    const away = arr[1]?.statistics ?? [];
    const get = (stats, type) => {
      const it = stats.find((s) => String(s.type).toLowerCase() === type);
      const v = it?.value;
      if (v === null || v === undefined) return null;
      const n = typeof v === 'string' ? parseFloat(v.replace('%', '')) : v;
      return Number.isFinite(n) ? n : null;
    };
    const out = {
      available: true,
      homeShots: get(home, 'total shots'), awayShots: get(away, 'total shots'),
      homeSot: get(home, 'shots on goal'), awaySot: get(away, 'shots on goal'),
      homePossession: get(home, 'ball possession'), awayPossession: get(away, 'ball possession'),
      homeCorners: get(home, 'corner kicks'), awayCorners: get(away, 'corner kicks'),
      homeFouls: get(home, 'fouls'), awayFouls: get(away, 'fouls'),
      homeYellow: get(home, 'yellow cards'), awayYellow: get(away, 'yellow cards'),
      homeRed: get(home, 'red cards'), awayRed: get(away, 'red cards'),
      homeXg: get(home, 'expected goals'), awayXg: get(away, 'expected goals'),
    };
    if (out.homeCorners === null && out.homeYellow === null) out.available = false;
    // red cards ausentes = 0
    if (out.homeYellow !== null && out.homeRed === null) { out.homeRed = 0; out.awayRed = 0; }
    return out;
  }
  /**
   * Incidencias. El lado (local/visitante) se deduce del ID del equipo local del partido ya conocido,
   * sin repetir la petición del partido (el plan gratuito tiene 100 peticiones/día).
   */
  async getMatchIncidents(matchId, match = null) {
    const id = String(matchId).split(':').pop();
    const json = await this.get(`/fixtures/events?fixture=${id}`);
    if (!Array.isArray(json?.response)) throw new Error('Incidencias no disponibles');
    const homeId = match?.home?.id ? String(match.home.id).split(':').pop() : null;
    const out = [];
    for (const e of json?.response ?? []) {
      const side = homeId && e.team?.id !== undefined ? (String(e.team.id) === homeId ? 'home' : 'away') : null;
      const minute = e.time?.elapsed ?? null;
      const base = { minute, side, player: e.player?.name ?? null, detail: e.detail ?? null };
      if (e.type === 'Goal' && !/missed/i.test(e.detail || '')) out.push({ type: 'goal', ...base });
      else if (e.type === 'Goal' && /missed/i.test(e.detail || '')) out.push({ type: 'penalty_miss', ...base });
      else if (e.type === 'Card') out.push({ type: /red/i.test(e.detail || '') ? 'red_card' : 'yellow_card', ...base });
    }
    return out;
  }
  async getH2H(match) {
    // match has home/away with ids
    const h = String(match.home.id).split(':').pop();
    const a = String(match.away.id).split(':').pop();
    const json = await this.get(`/fixtures/headtohead?h2h=${h}-${a}`);
    return (json?.response ?? []).map((f) => this._mapFixture(f)).filter((m) => m.id !== match.id);
  }
  async getStandings(tournamentId, seasonId) {
    const leagueId = String(tournamentId).split(':').pop();
    const season = seasonId ? String(seasonId).split(':').pop() : new Date().getFullYear();
    const json = await this.get(`/standings?league=${leagueId}&season=${season}`);
    const table = json?.response?.[0]?.league?.standings?.[0] ?? [];
    return table.map((r) => ({
      teamId: `api-football:team:${r.team.id}`, teamName: r.team.name, position: r.rank, points: r.points, played: r.all.played,
      wins: r.all.win, draws: r.all.draw, losses: r.all.lose, goalsFor: r.all.goals.for, goalsAgainst: r.all.goals.against,
    }));
  }
  async getOdds(matchId) {
    const id = String(matchId).split(':').pop();
    const json = await this.get(`/odds?fixture=${id}`);
    const out = [];
    for (const b of json?.response ?? []) {
      for (const bk of b.bookmakers ?? []) {
        for (const bet of bk.bets ?? []) {
          const name = String(bet.name).toLowerCase().trim();
          if (!FULL_TIME_MARKETS.has(name)) continue;
          for (const v of bet.values ?? []) {
            const odd = parseFloat(v.odd);
            if (!Number.isFinite(odd) || odd <= 1) continue;
            if (name === 'match winner') {
              const sel = v.value === 'Home' ? '1' : v.value === 'Draw' ? 'X' : v.value === 'Away' ? '2' : null;
              if (sel) out.push({ market: '1X2', selection: sel, line: 0, decimalOdds: odd, source: 'api-football:'+String(bk.id??bk.name??'unknown') });
            } else if (name === 'goals over/under') {
              const m = String(v.value).match(/(Over|Under)\s+([\d.]+)/i);
              if (m) out.push({ market: 'OU', selection: m[1].toLowerCase() === 'over' ? 'over' : 'under', line: parseFloat(m[2]), decimalOdds: odd, source: 'api-football:'+String(bk.id??bk.name??'unknown') });
            } else if (name === 'both teams score') {
              const sel = /^yes$/i.test(v.value) ? 'yes' : /^no$/i.test(v.value) ? 'no' : null;
              if(!sel)continue;
              out.push({ market: 'BTTS', selection: sel, line: 0, decimalOdds: odd, source: 'api-football:'+String(bk.id??bk.name??'unknown') });
            } else if (name === 'double chance') {
              const raw = String(v.value).replace(/\s/g, '').toLowerCase();
              const sel = raw === 'home/draw' || raw === '1x' ? '1X'
                : raw === 'draw/away' || raw === 'x2' ? 'X2'
                  : raw === 'home/away' || raw === '12' ? '12' : null;
              if (sel) out.push({ market: 'DC', selection: sel, line: 0, decimalOdds: odd, source: 'api-football:'+String(bk.id??bk.name??'unknown') });
            }
          }
        }
      }
    }
    // Select a complete market from one named bookmaker, never fill missing legs from another.
    const expected={'1X2':['1','X','2'],OU:['over','under'],BTTS:['yes','no'],DC:['1X','X2','12']};
    const groups=new Map();
    for(const o of out){
      if(o.source.endsWith(':unknown')||!expected[o.market]?.includes(o.selection))continue;
      const key=o.source+'|'+o.market+'|'+o.line;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(o);
    }
    const complete=[...groups.values()].filter(rows=>rows.length===expected[rows[0].market].length&&new Set(rows.map(o=>o.selection)).size===rows.length);
    const firstBook=complete.find(rows=>rows[0].market==='1X2')?.[0].source??complete[0]?.[0].source;
    return complete.filter(rows=>rows[0].source===firstBook).flat();
  }
  defaultCompetitions() { return config.apiFootball.leagues.map((id) => `api-football:comp:${id}`); }
  async getRecentSeasons(_competitionId, count = 2) {
    const start = config.apiFootball.seasonStart;
    return Array.from({ length: count }, (_, i) => ({ id: String(start - i), name: `${start - i}/${start - i + 1}` }));
  }
  async getSeasonMatches(competitionId, seasonId) {
    if (String(competitionId).includes(':') && !String(competitionId).startsWith('api-football:')) {
      throw new Error(`API-Football no puede cargar la competición ${competitionId} (ID de otro proveedor)`);
    }
    const id = String(competitionId).split(':').pop();
    const json = await this.get(`/fixtures?league=${id}&season=${seasonId}`);
    return (json?.response ?? []).map((f) => this._mapFixture(f));
  }

  async getLineups(matchId) {
    const id = String(matchId).split(':').pop();
    const json = await this.get(`/fixtures/lineups?fixture=${id}`);
    const arr = json?.response ?? [];
    if (!arr.length) return null;
    const mapSide = (side) => (side?.startXI ?? []).map((p) => ({ player: p.player?.name ?? null, position: p.player?.pos ?? null, isStarter: true }))
      .concat((side?.substitutes ?? []).map((p) => ({ player: p.player?.name ?? null, position: p.player?.pos ?? null, isStarter: false })));
    return { home: mapSide(arr[0]), away: mapSide(arr[1]) };
  }
}

module.exports = { ApiFootballProvider };
