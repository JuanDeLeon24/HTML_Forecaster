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
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = lines[0].split(',').map((h) => h.trim().replace(/"/g, ''));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = lines[i].split(',').map((v) => v.trim().replace(/"/g, ''));
    const row = {};
    for (let j = 0; j < header.length; j++) {
      row[header[j]] = j < vals.length ? vals[j] : null;
    }
    rows.push(row);
  }
  return rows;
}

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
  constructor({ baseUrl = CSV_BASE_URL, http } = {}) {
    super();
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.http = http;
    this.requestCount = 0;
  }

  get name() { return 'football-data-co-uk'; }

  async _fetchCsv(path) {
    const url = `${this.baseUrl}/${path}`;
    const res = await (this.http ? this.http.getJson(url) : fetch(url).then((r) => r.text()));
    this.requestCount += 1;
    return res;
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
      return rows.map((r) => this._mapRow(r, code));
    } catch (e) {
      return [];
    }
  }

  _mapRow(r, leagueCode) {
    const date = toDateStr(r.Date, null, null);
    if (!date) return null;
    const homeGoals = parseInt(r.FTHG, 10) || null;
    const awayGoals = parseInt(r.FTAG, 10) || null;
    const finished = homeGoals !== null && awayGoals !== null;
    const status = finished ? 'finished' : 'notstarted';

    // Extraer cuotas de apertura y cierre de múltiples bookmakers
    const odds = [];
    const closingOdds = {};
    const openingOdds = {};

    for (const [col, book] of Object.entries(BOOKMAKER_COLS)) {
      const val = r[col];
      if (val && !isNaN(parseFloat(val))) {
        const selection = col.endsWith('H') ? '1' : col.endsWith('D') ? 'X' : '2';
        const odd = parseFloat(val);
        if (odd > 1) {
          odds.push({
            market: '1X2', selection, line: 0, decimalOdds: odd,
            source: book, openingOdds: null, closingOdds: odd,
          });
          if (!closingOdds[selection] || odd < closingOdds[selection]) closingOdds[selection] = odd;
          if (!openingOdds[selection] || odd > openingOdds[selection]) openingOdds[selection] = odd;
        }
      }
    }

    // También buscar cuotas Over/Under 2.5
    const ouCols = ['B365>2.5', 'B365<2.5', 'BS>2.5', 'BS<2.5', 'PS>2.5', 'PS<2.5', 'Max>2.5', 'Max<2.5', 'Avg>2.5', 'Avg<2.5'];
    for (const col of ouCols) {
      const val = r[col];
      if (val && !isNaN(parseFloat(val))) {
        const selection = col.includes('>') ? 'over' : 'under';
        const odd = parseFloat(val);
        if (odd > 1) {
          odds.push({
            market: 'OU', selection, line: 2.5, decimalOdds: odd,
            source: col.replace(/[0-9.]/g, ''), openingOdds: null, closingOdds: odd,
          });
        }
      }
    }

    // BTTS
    const bttsCols = ['B365BTTSYes', 'B365BTTSNo', 'BSYes', 'BSNo', 'PSYes', 'PSNo'];
    for (const col of bttsCols) {
      const val = r[col];
      if (val && !isNaN(parseFloat(val))) {
        const selection = col.includes('Yes') ? 'yes' : 'no';
        const odd = parseFloat(val);
        if (odd > 1) {
          odds.push({
            market: 'BTTS', selection, line: 0, decimalOdds: odd,
            source: col.replace(/[0-9.]/g, ''), openingOdds: null, closingOdds: odd,
          });
        }
      }
    }

    return {
      id: `football-data-co-uk:event:${leagueCode}:${r.Home}${r.Away}:${date}`,
      provider: 'football-data-co-uk',
      providerRef: `${r.Home}-${r.Away}-${date}`,
      tournament: { id: `football-data-co-uk:comp:${leagueCode}`, name: LEAGUE_CODES[leagueCode] || leagueCode, category: null },
      seasonId: `football-data-co-uk:season:${r.Div || leagueCode}`,
      round: null,
      startTime: new Date(date).getTime() / 1000,
      status,
      home: { id: `football-data-co-uk:team:${r.Home}`, name: r.Home, shortName: null, country: null },
      away: { id: `football-data-co-uk:team:${r.Away}`, name: r.Away, shortName: null, country: null },
      homeGoals, awayGoals,
      homeGoalsHt: parseInt(r.HTHG, 10) || null,
      awayGoalsHt: parseInt(r.HTAG, 10) || null,
      odds,
      closingOdds,
      openingOdds,
    };
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    const nativeId = String(teamId).split(':').pop();
    // Buscar en todas las ligas configuradas
    const allMatches = [];
    for (const code of Object.keys(LEAGUE_CODES)) {
      try {
        const seasons = ['2425', '2324', '2223', '2122'];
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
    return Object.keys(LEAGUE_CODES).map((c) => `football-data-co-uk:comp:${c}`);
  }

  async getRecentSeasons(competitionId, count = 3) {
    const currentYear = new Date().getFullYear();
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
