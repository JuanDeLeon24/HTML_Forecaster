'use strict';
/**
 * Proveedor Football-Data.co.uk — Datos gratuitos de fútbol con cuotas de apertura y cierre.
 *
 * Fuente: https://www.football-data.co.uk
 * Proporciona:
 *   - Partidos históricos de múltiples ligas europeas
 *   - Cuotas de apertura (Opening Odds) y cierre (Closing Odds) de varios bookmakers
 *   - Resultados, goleadores, tarjetas, corners
 *
 * No requiere API key (datos CSV públicos). Ideal para alimentar CLV y análisis de movimiento de mercado.
 */
const config = require('../../config');
const { BaseProvider } = require('../BaseProvider');

const CSV_BASE_URL = 'https://www.football-data.co.uk/mmz4281';

const LEAGUE_CODES = {
  'E0': 'Premier League', 'E1': 'Championship', 'E2': 'League One', 'E3': 'League Two',
  'EC': 'Championship', 'SP1': 'LaLiga', 'SP2': 'Segunda Division',
  'D1': 'Bundesliga', 'D2': 'Bundesliga 2',
  'I1': 'Serie A', 'I2': 'Serie B',
  'F1': 'Ligue 1', 'F2': 'Ligue 2',
  'N1': 'Eredivisie',
  'P1': 'Primeira Liga',
  'T1': 'Turkish Super Lig',
  'G1': 'Greek Super League',
  'B1': 'Belgian Pro League',
  'Dutch': 'Eredivisie',
};

const BOOKMAKER_COLS = {
  'B365H': 'bet365', 'B365D': 'bet365', 'B365A': 'bet365',
  'BSH': 'bwin', 'BSD': 'bwin', 'BSA': 'bwin',
  'GBH': 'ladbrokes', 'GBD': 'ladbrokes', 'GBA': 'ladbrokes',
  'WHH': 'williamhill', 'WHD': 'williamhill', 'WHA': 'williamhill',
  'VCH': 'vercosa', 'VCD': 'vercosa', 'VCA': 'vercosa',
  'PSH': 'pinnacle', 'PSD': 'pinnacle', 'PSA': 'pinnacle',
  'PSCH': 'pinnacle', 'PSCD': 'pinnacle', 'PSCA': 'pinnacle',
  'MaxH': 'maxbet', 'MaxD': 'maxbet', 'MaxA': 'maxbet',
  'MaxCH': 'maxbet', 'MaxCD': 'maxbet', 'MaxCA': 'maxbet',
  'AvgH': 'average', 'AvgD': 'average', 'AvgA': 'average',
  'AvgCH': 'average', 'AvgCD': 'average', 'AvgCA': 'average',
};

function parseCsv(text) {
  if (typeof text !== 'string') throw new Error('CSV no disponible');
  const records=[]; let row=[], field='', quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){field+='"';i++;}
      else quoted=!quoted;
    }else if(c===','&&!quoted){row.push(field.trim());field='';}
    else if((c==='\n'||c==='\r')&&!quoted){
      if(c==='\r'&&text[i+1]==='\n')i++;
      row.push(field.trim());if(row.some(Boolean))records.push(row);row=[];field='';
    }else field+=c;
  }
  if(quoted)throw new Error('CSV con comillas incompletas');
  row.push(field.trim());if(row.some(Boolean))records.push(row);
  const header=records.shift()||[];
  if(header.length)header[0]=header[0].replace(/^\uFEFF/,'');
  if(!['Date','HomeTeam','AwayTeam'].every(k=>header.includes(k))&&!['Date','Home','Away'].every(k=>header.includes(k)))throw new Error('CSV sin columnas de partidos');
  return records.filter(r=>r.length<=header.length).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]??null])));
}
const goal = v => typeof v==='string' && /^\d+$/.test(v.trim()) && Number(v)<=30 ? Number(v) : null;
// Encode every UTF-16 code unit to a stable ASCII identifier without collisions.
const key = v => Array.from(String(v),c=>c.codePointAt(0).toString(16)).join('_');

function toDateStr(d, m, y) {
  // Football-Data usa formato DD/MM/YY o similar
  const parts = String(d).split('/');
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    let year = parseInt(parts[2], 10);
    if (year < 50) year += 2000;
    else if (year < 100) year += 1900;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

class FootballDataCoUkProvider extends BaseProvider {
  constructor({ baseUrl = config.footballDataCoUk?.baseUrl || CSV_BASE_URL, http } = {}) {
    super();
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.http = http;
    this._requests = 0;
  }

  get name() { return 'football-data-co-uk'; }
  get requestCount() { return this._requests; }

  async _fetchCsv(path) {
    const url = `${this.baseUrl}/${path}`;
    this._requests++;
    if(this.http?.getText)return this.http.getText(url);
    const res=await fetch(url,{signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw new Error('CSV HTTP '+res.status);
    return res.text();
  }

  async getScheduledMatches(date) {
    // Football-Data.co.uk no tiene endpoint de partidos futuros por fecha simple.
    // Se usa para histórico y cuotas. Devolvemos vacío para scheduled.
    return [];
  }

  async getSeasonMatches(competitionId, seasonId) {
    const code = String(competitionId).replace(/^football-data-co-uk:comp:/, '');
    const season = String(seasonId).replace(/^football-data-co-uk:season:/, '');
    // Temporada: formato YYZZ (ej. 2324 para 2023-2024)
    const file = `${season}/${code}.csv`;
    try {
      const text = await this._fetchCsv(file);
      const rows = parseCsv(text);
      return rows.map((r) => this._mapRow(r, code, season)).filter(Boolean);
    } catch (e) {
      throw new Error('Histórico CSV: '+e.message);
    }
  }

  _mapRow(r, leagueCode, season = 'unknown') {
    const date = toDateStr(r.Date, null, null);
    const home=r.HomeTeam||r.Home, away=r.AwayTeam||r.Away;
    if(!date||!home||!away||home===away||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return null;
    const homeGoals=goal(r.FTHG), awayGoals=goal(r.FTAG);
    const finished = homeGoals !== null && awayGoals !== null;
    const status = finished ? 'finished' : 'notstarted';

    // Keep historical quotes by bookmaker and phase; never mix extrema across books.
    const odds=[];
    for(const [book,prefix] of [['bet365','B365'],['pinnacle','PS'],['bwin','BW']]){
      for(const [selection,suffix] of [['1','H'],['X','D'],['2','A']]){
        const opening=Number(r[prefix+suffix]),closing=Number(r[prefix+'C'+suffix]);
        if(Number.isFinite(opening)&&opening>1&&opening<=1000)odds.push({market:'1X2',selection,line:0,decimalOdds:opening,source:book,phase:'historical_opening'});
        if(Number.isFinite(closing)&&closing>1&&closing<=1000)odds.push({market:'1X2',selection,line:0,decimalOdds:closing,source:book,phase:'historical_closing'});
      }
      for(const [selection,suffix] of [['over','>2.5'],['under','<2.5']]){
        for(const [phase,marker] of [['historical_opening',''],['historical_closing','C']]){
          const decimalOdds=Number(r[prefix+marker+suffix]);
          if(Number.isFinite(decimalOdds)&&decimalOdds>1&&decimalOdds<=1000)odds.push({market:'OU',selection,line:2.5,decimalOdds,source:book,phase});
        }
      }
    }
    return {
      id: `football-data-co-uk:event:${key(leagueCode+'|'+date+'|'+home+'|'+away)}`,
      provider: 'football-data-co-uk',
      providerRef: `${home}-${away}-${date}`,
      tournament: { id: `football-data-co-uk:comp:${leagueCode}`, name: LEAGUE_CODES[leagueCode] || leagueCode, category: null },
      seasonId: `football-data-co-uk:season:${season}`,
      round: null,
      startTime: new Date(date).getTime() / 1000,
      status,
      home: { id: `football-data-co-uk:team:${key(leagueCode+'|'+home)}`, name: home, shortName: null, country: null },
      away: { id: `football-data-co-uk:team:${key(leagueCode+'|'+away)}`, name: away, shortName: null, country: null },
      homeGoals, awayGoals,
      homeGoalsHt: goal(r.HTHG),
      awayGoalsHt: goal(r.HTAG),
      odds,
      historicalOnly:true,
    };
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    const nativeId = String(teamId).split(':').pop();
    // Buscar en todas las ligas configuradas
    const allMatches = [];
    for (const code of Object.keys(LEAGUE_CODES)) {
      try {
        const seasons = (await this.getRecentSeasons(code,4)).map(s=>s.id);
        for (const season of seasons) {
          const matches = await this.getSeasonMatches(`football-data-co-uk:comp:${code}`, `football-data-co-uk:season:${season}`);
          const filtered = matches.filter((m) => m.home.id === teamId || m.away.id === teamId);
          allMatches.push(...filtered);
          if (allMatches.length >= limit * 2) break;
        }
        if (allMatches.length >= limit * 2) break;
      } catch (e) { /* continuar */ }
    }
    allMatches.sort((a, b) => b.startTime - a.startTime);
    return allMatches.slice(0, limit);
  }

  async getMatch(matchId) {
    // Implementación básica: buscar en temporadas recientes
    return null;
  }

  async getMatchStats(matchId) {
    return { available: false };
  }

  async getMatchIncidents(matchId) {
    return [];
  }

  async getH2H(match) {
    return [];
  }

  async getStandings(tournamentId, seasonId) {
    return [];
  }

  async getOdds(matchId) {
    // Devolver las cuotas guardadas en el match si existen
    return [];
  }

  async getLineups(matchId) {
    return null;
  }

  defaultCompetitions() {
    return (config.footballDataCoUk?.leagues || Object.keys(LEAGUE_CODES)).filter(c=>LEAGUE_CODES[c]).map((c) => `football-data-co-uk:comp:${c}`);
  }

  async getRecentSeasons(competitionId, count = 3) {
    const d=new Date(); const currentYear=d.getFullYear()-(d.getMonth()<6?1:0);
    const seasons = [];
    for (let i = 0; i < count; i++) {
      const start = currentYear - i;
      const end = start + 1;
      seasons.push({ id: `${String(start).slice(2)}${String(end).slice(2)}`, name: `${start}/${end}` });
    }
    return seasons;
  }

  async getSeasonMatchesAll(competitionId, seasonId) {
    return this.getSeasonMatches(competitionId, seasonId);
  }
}

module.exports = { FootballDataCoUkProvider, LEAGUE_CODES, parseCsv };
